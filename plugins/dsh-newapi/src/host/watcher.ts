import { createHash, randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AlertSeverity, ChangelogEvent, ChangeEventKind } from '../protocol.js'
import { normalizeBillingExpr, parseBillingExpr } from '../billing-expr.js'

export interface CanonicalModelSnapshot {
  model_name: string
  quota_type: 0 | 1
  model_ratio?: number
  completion_ratio: number
  model_price?: number
  cache_ratio?: number
  /** Expression billing mode (`tiered_expr`) and its normalized expression. */
  billing_mode?: 'tiered_expr'
  billing_expr?: string
  enable_groups: string[]
  supported_endpoint_types: string[]
}

export interface CanonicalGroupSnapshot {
  name: string
  ratio: number
  description: string
}

export interface NormalizedSitePayload {
  noticeContent: string
  groups: CanonicalGroupSnapshot[]
  models: CanonicalModelSnapshot[]
}

export interface PersistedSiteSnapshot {
  version: 1
  siteId: string
  siteName: string
  sha256: string
  updatedAt: number
  quotaPerUnit: number
  payload: NormalizedSitePayload
}

/**
 * Deterministic recursive key-sorting serializer so identical upstream state
 * always produces the exact same SHA-256 digest regardless of JSON field order.
 */
export function canonicalizeForHash(input: NormalizedSitePayload): string {
  const normalized: NormalizedSitePayload = {
    noticeContent: (input.noticeContent ?? '').trim(),
    groups: [...input.groups]
      .map((g) => ({
        name: g.name,
        ratio: Number(g.ratio.toFixed(6)),
        description: g.description ?? '',
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    models: [...input.models]
      .map((m) => ({
        model_name: m.model_name,
        quota_type: m.quota_type === 1 ? (1 as const) : (0 as const),
        ...(typeof m.model_ratio === 'number' ? { model_ratio: Number(m.model_ratio.toFixed(6)) } : {}),
        completion_ratio: Number((m.completion_ratio ?? 1).toFixed(6)),
        ...(typeof m.model_price === 'number' ? { model_price: Number(m.model_price.toFixed(6)) } : {}),
        ...(m.cache_ratio !== undefined ? { cache_ratio: Number(m.cache_ratio.toFixed(6)) } : {}),
        ...(m.billing_mode === 'tiered_expr' ? { billing_mode: 'tiered_expr' as const } : {}),
        ...(m.billing_mode === 'tiered_expr' && typeof m.billing_expr === 'string' && m.billing_expr.trim()
          ? { billing_expr: normalizeBillingExpr(m.billing_expr) }
          : {}),
        enable_groups: [...m.enable_groups].sort(),
        supported_endpoint_types: [...(m.supported_endpoint_types ?? [])].sort(),
      }))
      .sort((a, b) => a.model_name.localeCompare(b.model_name)),
  }
  return JSON.stringify(normalized)
}

export function computeSnapshotSha256(input: NormalizedSitePayload): string {
  return createHash('sha256').update(canonicalizeForHash(input), 'utf8').digest('hex')
}

type ModelCostBenchmark =
  | { unit: 'token'; usd: number }
  | { unit: 'per_call'; usd: number }
  | { unit: 'unknown' }

const LEGACY_BASE_USD_PER_1M = 2.0

function effectiveModelBaseCost(m: CanonicalModelSnapshot): ModelCostBenchmark {
  if (m.billing_mode === 'tiered_expr') {
    const parsed = parseBillingExpr(m.billing_expr)
    if (parsed.kind === 'per_call') return { unit: 'per_call', usd: parsed.perCallUsd }
    if (parsed.kind === 'token') return { unit: 'token', usd: (parsed.inputUsdPer1M ?? 0) + (parsed.outputUsdPer1M ?? 0) }
    return { unit: 'unknown' }
  }
  if (m.quota_type === 1) {
    return typeof m.model_price === 'number' && Number.isFinite(m.model_price)
      ? { unit: 'per_call', usd: m.model_price }
      : { unit: 'unknown' }
  }
  if (typeof m.model_ratio !== 'number' || !Number.isFinite(m.model_ratio)) {
    return { unit: 'unknown' }
  }
  // Weighted benchmark in USD/1M: 1x input + 1x completion unit
  return { unit: 'token', usd: m.model_ratio * LEGACY_BASE_USD_PER_1M * (1 + (m.completion_ratio ?? 1)) }
}

function pctDelta(oldVal: number, newVal: number): number | null {
  if (oldVal === 0) return newVal > 0 ? 100 : 0
  return Math.round(((newVal - oldVal) / oldVal) * 10000) / 100
}

export interface DiffFilterContext {
  siteId: string
  siteName: string
  /** Empty array means user has not restricted whitelist (all models visible) */
  enabledModels: string[]
  /** Currently active `(bareModel, group)` selections in open sessions, if known */
  activeRoutes?: Array<{ bareModel: string; group: string }>
  now?: number
}

function isModelWatchedForActiveAlert(modelName: string, ctx: DiffFilterContext): boolean {
  if (ctx.activeRoutes?.some((r) => r.bareModel === modelName)) return true
  if (ctx.enabledModels.length > 0) {
    return (
      ctx.enabledModels.includes(modelName) ||
      ctx.enabledModels.includes(`${ctx.siteId}/${modelName}`)
    )
  }
  return false
}

/**
 * Diff two normalized snapshots into the 4 standard `baogutang/api-monitor` event types
 * (`pricing_changed`, `group_catalog_changed`, `model_catalog_changed`, `announcement_changed`)
 * and assign anti-disturb `severity` (`active` vs `silent`).
 */
export function diffSnapshots(
  prev: NormalizedSitePayload,
  next: NormalizedSitePayload,
  ctx: DiffFilterContext,
): ChangelogEvent[] {
  const events: ChangelogEvent[] = []
  const timestamp = ctx.now ?? Date.now()
  const activeGroupSet = new Set((ctx.activeRoutes ?? []).map((r) => r.group))

  const pushEvent = (
    kind: ChangeEventKind,
    severity: AlertSeverity,
    summary: string,
    details: Record<string, unknown>,
  ) => {
    events.push({
      id: randomUUID(),
      siteId: ctx.siteId,
      siteName: ctx.siteName,
      timestamp,
      kind,
      severity,
      summary,
      details,
    })
  }

  // 1. Announcement diff (`/api/notice`)
  const oldNotice = prev.noticeContent.trim()
  const newNotice = next.noticeContent.trim()
  if (oldNotice !== newNotice) {
    const severity: AlertSeverity = newNotice.length > 0 ? 'active' : 'silent'
    const preview = newNotice.slice(0, 80).replace(/\s+/g, ' ')
    pushEvent(
      'announcement_changed',
      severity,
      newNotice
        ? `[${ctx.siteName}] 站点发布新公告：${preview}${newNotice.length > 80 ? '…' : ''}`
        : `[${ctx.siteName}] 站点清空了历史公告`,
      { oldNotice, newNotice },
    )
  }

  // 2. Group catalog & group_ratio diff
  const prevGroups = new Map(prev.groups.map((g) => [g.name, g]))
  const nextGroups = new Map(next.groups.map((g) => [g.name, g]))

  for (const [gName, nextG] of nextGroups) {
    const prevG = prevGroups.get(gName)
    if (!prevG) {
      pushEvent(
        'group_catalog_changed',
        'silent',
        `[${ctx.siteName}] 新增可用分组 ${gName} (${nextG.ratio}x)`,
        { action: 'group_added', group: gName, newRatio: nextG.ratio },
      )
    } else if (Math.abs(prevG.ratio - nextG.ratio) > 1e-6) {
      const increased = nextG.ratio > prevG.ratio
      const deltaPercent = pctDelta(prevG.ratio, nextG.ratio)
      // Active toast if ratio went UP on an active group or when user uses whitelist/default group
      const isWatchedGroup =
        activeGroupSet.size === 0 || activeGroupSet.has(gName) || gName === 'default'
      const severity: AlertSeverity = increased && isWatchedGroup ? 'active' : 'silent'
      pushEvent(
        'group_catalog_changed',
        severity,
        `[${ctx.siteName}] 分组 ${gName} 倍率${increased ? '上调' : '下调'}：${prevG.ratio}x → ${nextG.ratio}x (${deltaPercent !== null && deltaPercent > 0 ? `+${deltaPercent}%` : `${deltaPercent}%`})`,
        {
          action: 'group_ratio_changed',
          group: gName,
          oldRatio: prevG.ratio,
          newRatio: nextG.ratio,
          deltaPercent,
        },
      )
    }
  }

  for (const [gName, prevG] of prevGroups) {
    if (!nextGroups.has(gName)) {
      const severity: AlertSeverity = activeGroupSet.has(gName) ? 'active' : 'silent'
      pushEvent(
        'group_catalog_changed',
        severity,
        `[${ctx.siteName}] 可用分组 ${gName} (${prevG.ratio}x) 已移除`,
        { action: 'group_removed', group: gName, oldRatio: prevG.ratio },
      )
    }
  }

  // 3 & 4. Model catalog & pricing diff
  const prevModels = new Map(prev.models.map((m) => [m.model_name, m]))
  const nextModels = new Map(next.models.map((m) => [m.model_name, m]))

  for (const [mName, nextM] of nextModels) {
    const prevM = prevModels.get(mName)
    if (!prevM) {
      pushEvent(
        'model_catalog_changed',
        'silent',
        `[${ctx.siteName}] 新上架模型 ${mName}（分组：${nextM.enable_groups.join(', ')}）`,
        { action: 'model_added', model: mName, groups: nextM.enable_groups },
      )
      continue
    }

    // Check group membership changes for this model
    const prevGSet = new Set(prevM.enable_groups)
    const nextGSet = new Set(nextM.enable_groups)
    const addedGroups = nextM.enable_groups.filter((g) => !prevGSet.has(g))
    const removedGroups = prevM.enable_groups.filter((g) => !nextGSet.has(g))

    if (addedGroups.length > 0 || removedGroups.length > 0) {
      const droppedActiveRoute = (ctx.activeRoutes ?? []).some(
        (r) => r.bareModel === mName && removedGroups.includes(r.group),
      )
      const watchedRemoved = removedGroups.length > 0 && isModelWatchedForActiveAlert(mName, ctx)
      const severity: AlertSeverity = droppedActiveRoute || watchedRemoved ? 'active' : 'silent'
      const parts: string[] = []
      if (removedGroups.length > 0) parts.push(`移出分组 [${removedGroups.join(', ')}]`)
      if (addedGroups.length > 0) parts.push(`加入分组 [${addedGroups.join(', ')}]`)
      pushEvent(
        'model_catalog_changed',
        severity,
        `[${ctx.siteName}] 模型 ${mName} ${parts.join('，')}`,
        {
          action: 'model_groups_changed',
          model: mName,
          addedGroups,
          removedGroups,
        },
      )
    }

    // Check pricing field changes (`quota_type`, `model_ratio`, `completion_ratio`, `model_price`,
    // and `billing_mode`/`billing_expr` for expression-billed models)
    const quotaChanged = prevM.quota_type !== nextM.quota_type
    const ratioChanged = Math.abs((prevM.model_ratio ?? 0) - (nextM.model_ratio ?? 0)) > 1e-6
    const compChanged = Math.abs(prevM.completion_ratio - nextM.completion_ratio) > 1e-6
    const priceChanged = Math.abs((prevM.model_price ?? 0) - (nextM.model_price ?? 0)) > 1e-6
    const billingModeChanged = (prevM.billing_mode ?? 'ratio') !== (nextM.billing_mode ?? 'ratio')
    const prevExpr = prevM.billing_mode === 'tiered_expr'
    const nextExpr = nextM.billing_mode === 'tiered_expr'
    // Only compare billing_expr when both snapshots are in tiered_expr mode;
    // inert expressions on legacy ratio rows must not trigger pricing_changed.
    const exprChanged = prevExpr && nextExpr
      ? normalizeBillingExpr(prevM.billing_expr ?? '') !== normalizeBillingExpr(nextM.billing_expr ?? '')
      : false
    // Legacy ratio fields are inert under tiered_expr billing, so ignore their
    // noise there and compare the expression itself instead.
    const legacyChanged = prevExpr || nextExpr ? false : quotaChanged || ratioChanged || compChanged || priceChanged

    if (billingModeChanged || exprChanged || legacyChanged) {
      const oldCost = effectiveModelBaseCost(prevM)
      const newCost = effectiveModelBaseCost(nextM)
      const sameKnownUnit = oldCost.unit !== 'unknown' && oldCost.unit === newCost.unit
      const unitSwitched = oldCost.unit !== 'unknown' && newCost.unit !== 'unknown' && oldCost.unit !== newCost.unit
      const deltaPercent = sameKnownUnit && !exprChanged && !billingModeChanged && !quotaChanged
        ? pctDelta(oldCost.usd, newCost.usd)
        : null
      const isPriceIncrease = sameKnownUnit && newCost.usd > oldCost.usd + 1e-9
      const unitSwitchActive = unitSwitched && newCost.usd > 0

      const severity: AlertSeverity =
        (isPriceIncrease || unitSwitchActive) && isModelWatchedForActiveAlert(mName, ctx) ? 'active' : 'silent'

      const describe = (m: CanonicalModelSnapshot): string => {
        if (m.billing_mode === 'tiered_expr') {
          const expr = (m.billing_expr ?? '').trim()
          return expr ? `表达式计费 ${expr.length > 80 ? `${expr.slice(0, 80)}…` : expr}` : '表达式计费（未公开表达式）'
        }
        return m.quota_type === 1
          ? `按次 $${m.model_price ?? 0}`
          : `倍率 ${m.model_ratio ?? 0}x / 补全 ${m.completion_ratio}x`
      }
      const oldDesc = describe(prevM)
      const newDesc = describe(nextM)
      const pctLabel =
        deltaPercent !== null
          ? ` (${deltaPercent > 0 ? `+${deltaPercent}%` : `${deltaPercent}%`})`
          : ''
      const actionLabel = isPriceIncrease ? '价格上调' : unitSwitched ? '计费方式调整' : '价格调整'

      pushEvent(
        'pricing_changed',
        severity,
        `[${ctx.siteName}] 模型 ${mName} ${actionLabel}：${oldDesc} → ${newDesc}${pctLabel}`,
        {
          model: mName,
          isPriceIncrease,
          deltaPercent,
          old: {
            quota_type: prevM.quota_type,
            model_ratio: prevM.model_ratio,
            completion_ratio: prevM.completion_ratio,
            model_price: prevM.model_price,
            billing_mode: prevM.billing_mode,
            billing_expr: prevM.billing_expr,
          },
          new: {
            quota_type: nextM.quota_type,
            model_ratio: nextM.model_ratio,
            completion_ratio: nextM.completion_ratio,
            model_price: nextM.model_price,
            billing_mode: nextM.billing_mode,
            billing_expr: nextM.billing_expr,
          },
        },
      )
    }
  }

  for (const [mName, prevM] of prevModels) {
    if (!nextModels.has(mName)) {
      const severity: AlertSeverity = isModelWatchedForActiveAlert(mName, ctx) ? 'active' : 'silent'
      pushEvent(
        'model_catalog_changed',
        severity,
        `[${ctx.siteName}] 模型 ${mName} 已下架`,
        { action: 'model_removed', model: mName, previousGroups: prevM.enable_groups },
      )
    }
  }

  return events
}

export function siteDataDir(dataDir: string, siteId: string): string {
  const safeId = siteId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return join(dataDir, 'sites', safeId)
}

export class SiteCatalogWatcher {
  private readonly siteDir: string
  private readonly snapshotPath: string
  private readonly changelogPath: string

  constructor(dataDir: string, siteId: string) {
    this.siteDir = siteDataDir(dataDir, siteId)
    this.snapshotPath = join(this.siteDir, 'snapshot.json')
    this.changelogPath = join(this.siteDir, 'changelog.jsonl')
  }

  async loadSnapshot(): Promise<PersistedSiteSnapshot | null> {
    try {
      const raw = await readFile(this.snapshotPath, 'utf8')
      const parsed = JSON.parse(raw) as PersistedSiteSnapshot
      if (parsed?.version === 1 && parsed.sha256 && parsed.payload) {
        return parsed
      }
      return null
    } catch {
      return null
    }
  }

  /**
   * Commit incoming upstream state with SHA-256 short-circuiting.
   * Returns `{ changed: false }` without disk I/O or diffing when identical to `snapshot.json`.
   */
  async commitAndDiff(params: {
    siteId: string
    siteName: string
    quotaPerUnit: number
    payload: NormalizedSitePayload
    enabledModels: string[]
    activeRoutes?: Array<{ bareModel: string; group: string }>
    now?: number
  }): Promise<{
    changed: boolean
    isInitialSnapshot: boolean
    sha256: string
    events: ChangelogEvent[]
    activeAlerts: ChangelogEvent[]
  }> {
    const sha256 = computeSnapshotSha256(params.payload)
    const existing = await this.loadSnapshot()

    if (existing && existing.sha256 === sha256) {
      return {
        changed: false,
        isInitialSnapshot: false,
        sha256,
        events: [],
        activeAlerts: [],
      }
    }

    const now = params.now ?? Date.now()
    const events = existing
      ? diffSnapshots(existing.payload, params.payload, {
          siteId: params.siteId,
          siteName: params.siteName,
          enabledModels: params.enabledModels,
          activeRoutes: params.activeRoutes,
          now,
        })
      : []

    await mkdir(this.siteDir, { recursive: true })

    // Atomic snapshot write
    const nextSnapshot: PersistedSiteSnapshot = {
      version: 1,
      siteId: params.siteId,
      siteName: params.siteName,
      sha256,
      updatedAt: now,
      quotaPerUnit: params.quotaPerUnit,
      payload: JSON.parse(canonicalizeForHash(params.payload)) as NormalizedSitePayload,
    }
    const tmpPath = `${this.snapshotPath}.${process.pid}.${now}.tmp`
    await writeFile(tmpPath, `${JSON.stringify(nextSnapshot, null, 2)}\n`, 'utf8')
    await rename(tmpPath, this.snapshotPath)

    if (events.length > 0) {
      const lines = events.map((e) => JSON.stringify(e)).join('\n') + '\n'
      await appendFile(this.changelogPath, lines, 'utf8')
    }

    return {
      changed: true,
      isInitialSnapshot: !existing,
      sha256,
      events,
      activeAlerts: events.filter((e) => e.severity === 'active'),
    }
  }

  async readRecentChangelog(limit = 50): Promise<ChangelogEvent[]> {
    const boundedLimit = Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.floor(limit))) : 50
    try {
      const raw = await readFile(this.changelogPath, 'utf8')
      const lines = raw
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      const slice = lines.slice(-boundedLimit).reverse()
      const out: ChangelogEvent[] = []
      for (const line of slice) {
        try {
          out.push(JSON.parse(line) as ChangelogEvent)
        } catch {
          // Skip malformed trailing line
        }
      }
      return out
    } catch {
      return []
    }
  }
}