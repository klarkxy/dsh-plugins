import type { Context } from '@deepseek-ai/cordis'
import { Button, Checkbox, DisclosureRow, IconDataOutlineRegular, IconSettingsOutlineRegular, IconWarningOutlineRegular, Input, Switch, Tag, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { FormField, StatusBanner } from '@klarkxy/dsh-plugin-kit/ui-helpers'
import { registerPluginPageSettings } from '@klarkxy/dsh-plugin-kit/client-utils'
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import type { ChangelogEvent, GroupRuntimeView, GroupTokenStatus, ManualModelMeta, MergedModelCatalogItem, NewapiStateSnapshot, SiteStateSnapshot } from '../protocol.js'
import { guideFeatures, missingRequiredScopes, requiredAccessConfirmed, scopeLabel, scopesByArea, type SiteAccessState } from '../access.js'
import { formatModelPriceTooltip, groupPricingOf, modelsForGroup } from '../pricing-format.js'
import { NonChatCatalogSection, NonChatDefaultsCard } from './non-chat-defaults.js'
import { registerMediaViews } from './media-cards.js'

export const name = 'dsh-newapi-client'
export const inject = ['slots', 'connection', 'locale'] as const
export const CHANNEL = '/dsh-newapi'
/** npm package name of the bundle whose Plugins page shows these settings. */
export const PLUGIN_NAME = '@klarkxy/dsh-newapi'
/** Long catalogs start collapsed so the rest of the site card stays reachable. */
export const MODEL_CATALOG_COLLAPSE_AFTER = 8
/** Show only the first few group price badges per model row; expand on demand. */
export const MODEL_TAG_PREVIEW = 3
/** Default chips per group; the rest fold behind “还有 N 个”. */
export const GROUP_MODEL_PREVIEW = 12
/** How often a mounted entry re-reads host state it cannot observe (periodic sync, new alerts). */
export const IDLE_POLL_MS = 15_000
/** How often a site that is still synchronizing is re-read. */
export const SYNC_POLL_MS = 1_500
/** Changelog rows shown per site; the host caps the read at the same number. */
export const CHANGELOG_LIMIT = 10
/** Alerts shown at once per site; dismissing them clears every alert of the site. */
export const ALERT_PREVIEW = 5

interface RpcValue<T> { ok: boolean; value?: T; error?: { message?: string } }
interface Client {
  slots: {
    inject(name: string, callback: () => unknown): unknown
    register(options: unknown, component: unknown): unknown
  }
  connection: { rpc: { call(channel: string, endpoint: string, payload: unknown): Promise<RpcValue<unknown>> } }
  locale?: { getSnapshot(): { active: string }; subscribe?(listener: () => void): () => void }
  effect?(callback: () => unknown, label?: string): unknown
}
/** One action in flight, named by its site and action so only its own controls wait. */
type Run = (key: string, fn: () => Promise<unknown>, okMessage?: string, syncsAfter?: boolean, doneMessage?: string) => Promise<void>
type BusyKeys = ReadonlySet<string>
const EMPTY_BUSY_KEYS: BusyKeys = new Set()
const NO_MODELS: readonly MergedModelCatalogItem[] = []

export const newapiScopedCss = `
.dsh-newapi-root .newapi-site-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; min-width: 0; }
.dsh-newapi-root .newapi-site-title { display: flex; flex-direction: column; gap: 6px; min-width: 0; flex: 1; }
.dsh-newapi-root .newapi-site-title h4 { overflow-wrap: anywhere; min-width: 0; }
.dsh-newapi-root .newapi-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.dsh-newapi-root .newapi-switch { display: flex; align-items: center; gap: 8px; flex: none; }
.dsh-newapi-root .newapi-section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; min-width: 0; }
.dsh-newapi-root .newapi-span { grid-column: 1 / -1; }
.dsh-newapi-root .newapi-grow { width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; }
.dsh-newapi-root .newapi-block { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding-top: 16px; }
.dsh-newapi-root .newapi-block + .newapi-block { margin-top: 4px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-newapi-root .newapi-check { display: flex; align-items: flex-start; max-width: 100%; min-width: 0; }
.dsh-newapi-root .newapi-check span { min-width: 0; overflow-wrap: anywhere; }
.dsh-newapi-root .newapi-model-row { gap: 6px; padding-top: 10px; }
.dsh-newapi-root .newapi-model-row + .newapi-model-row { margin-top: 2px; }
.dsh-newapi-root .newapi-model-head { display: flex; align-items: center; gap: 6px 8px; min-width: 0; }
.dsh-newapi-root .newapi-model-name { flex: 1; min-width: 0; overflow: hidden; }
.dsh-newapi-root .newapi-model-head > :not(.newapi-model-name) { flex: none; }
.dsh-newapi-root .newapi-check.newapi-model-check { align-items: center; width: 100%; }
.dsh-newapi-root .newapi-check.newapi-model-check span { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; overflow-wrap: normal; font-family: var(--ds-font-family-code); font-size: 12px; }
.dsh-newapi-root .newapi-check.newapi-model-check:focus-within span { white-space: normal; overflow: visible; text-overflow: clip; overflow-wrap: anywhere; }
.dsh-newapi-root .newapi-model-row[data-disabled='true'] .dsh-ui-meta, .dsh-newapi-root .newapi-model-row[data-disabled='true'] .newapi-tags { opacity: .55; }
.dsh-newapi-root .newapi-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.dsh-newapi-root .newapi-tags-more { height: 20px; padding: 0 6px; font-size: 11px; line-height: 17px; color: var(--dsw-alias-label-secondary); }
.dsh-newapi-root .newapi-group-card { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 14px 0 4px; }
.dsh-newapi-root .newapi-group-card + .newapi-group-card { margin-top: 4px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-newapi-root .newapi-group-title { display: flex; align-items: flex-start; gap: 8px; min-width: 0; }
.dsh-newapi-root .newapi-group-name { flex: 1; min-width: 0; }
.dsh-newapi-root .newapi-check.newapi-group-check { align-items: flex-start; width: 100%; }
.dsh-newapi-root .newapi-check.newapi-group-check span { flex: 1; min-width: 0; white-space: normal; overflow: visible; overflow-wrap: anywhere; font-weight: 500; }
.dsh-newapi-root .newapi-group-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.dsh-newapi-root .newapi-group-toolbar .newapi-group-test { margin-left: auto; }
.dsh-newapi-root .newapi-group-models { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.dsh-newapi-root .newapi-group-model { max-width: 100%; overflow-wrap: anywhere; }
.dsh-newapi-root .newapi-caps { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 10px 12px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); }
.dsh-newapi-root .newapi-cap-options { display: flex; flex-wrap: wrap; gap: 12px 16px; min-width: 0; }
.dsh-newapi-root .newapi-notice { overflow-wrap: anywhere; white-space: pre-wrap; }
.dsh-newapi-root .newapi-scope-guide { display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 10px 12px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); }
.dsh-newapi-root .newapi-scope-guide ul { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; min-width: 0; }
.dsh-newapi-root .newapi-scope-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; min-width: 0; }
.dsh-newapi-root .newapi-scope-row strong { font-weight: 600; }
.dsh-newapi-root .newapi-scope-row code { font-size: 12px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsh-newapi-root .newapi-log { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dsh-newapi-root .newapi-log-row { display: flex; justify-content: space-between; gap: 12px; min-width: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-newapi-root .newapi-log-row span { min-width: 0; overflow-wrap: anywhere; }
.dsh-newapi-root .newapi-log-row time { color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.dsh-newapi-root .newapi-remove { color: var(--dsw-alias-state-error-primary); }
.dsh-newapi-root .newapi-remove:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger); }
.dsh-newapi-root .newapi-fold { min-width: 0; }
.dsh-newapi-root .newapi-fold + .newapi-fold { margin-top: 2px; }
.dsh-newapi-root .newapi-disclosure-body { display: flex; flex-direction: column; gap: 12px; padding: 4px 0 8px; min-width: 0; }
.dsh-newapi-root .newapi-acting { display: inline-flex; align-items: center; min-width: 0; max-width: 100%; }
.dsh-newapi-root .newapi-group-name .newapi-acting, .dsh-newapi-root .newapi-model-name .newapi-acting { width: 100%; }
@supports (content-visibility: hidden) {
  .dsh-newapi-root .newapi-disclosure-body[hidden='until-found'] { display: block !important; content-visibility: hidden; padding: 0; }
}
`
const css = `${officialUiCss('dsh-newapi-root')}\n${newapiScopedCss}`

/** The app locale, so timestamps are formatted the way the rest of the UI is. */
function useLocale(client: Client): string {
  const subscribe = useCallback((listener: () => void) => client.locale?.subscribe?.(listener) ?? (() => {}), [client])
  return useSyncExternalStore(
    subscribe,
    () => client.locale?.getSnapshot().active ?? 'zh',
    () => client.locale?.getSnapshot().active ?? 'zh',
  )
}
function text(zh: boolean, zhText: string, enText: string): string {
  return zh ? zhText : enText
}
/**
 * The host answers a failed sync or group test with `{ ok: true, value: { ok: false, error } }`,
 * so a caller that only checks the envelope would report success.
 */
export function assertResultOk(result: unknown): void {
  const row = result as { ok?: unknown; error?: unknown } | null | undefined
  if (!row || row.ok !== false) return
  throw new Error(typeof row.error === 'string' && row.error ? row.error : 'Request failed')
}

/**
 * Server failures reach the entry as plain strings that mix English and Chinese.
 * Only the fixed messages the host itself produces are rewritten; anything else
 * (an upstream reply, a network error) is shown as it arrived.
 */
export function localizeError(zh: boolean, raw: string): string {
  const fixed: Record<string, [string, string]> = {
    'site not found': ['站点不存在或已被移除。', 'The site no longer exists.'],
    'site disabled': ['站点已停用，请先启用站点。', 'The site is disabled; enable it first.'],
    'site removed or disabled': ['站点已移除或停用。', 'The site was removed or disabled.'],
    'site is being removed': ['站点正在移除。', 'The site is being removed.'],
    'site already exists': ['同一站点地址和用户 ID 的站点已存在。', 'A site with the same URL and user ID already exists.'],
    'PAT is required': ['请填写个人访问令牌。', 'A personal access token is required.'],
    'group is required': ['请选择分组。', 'A group is required.'],
    'group provider not found': ['该分组还没有提供商，请先启用分组。', 'This group has no provider yet; enable the group first.'],
    'group no longer available': ['该分组在站点上已不可用。', 'This group is no longer available on the site.'],
    'Request failed': ['请求失败。', 'The request failed.'],
  }
  const pick = (key: string) => text(zh, fixed[key][0], fixed[key][1])
  if (/^site not found: /.test(raw)) return pick('site not found')
  if (/^missing PAT credential for site /.test(raw)) return text(zh, '站点缺少访问令牌，请重新填写令牌。', 'The site has no stored access token; enter it again.')
  const groupUnavailable = /^group is not available: (.+)$/.exec(raw)
  if (groupUnavailable) {
    const name = groupUnavailable[1]
    return zh ? `分组「${name}」在站点上已不可用。` : `Group “${name}” is no longer available on the site.`
  }
  return fixed[raw] ? pick(raw) : raw
}

/** A read that changed nothing must not re-render the catalog: keep the previous objects. */
export function stableSnapshot(previous: NewapiStateSnapshot, next: NewapiStateSnapshot): NewapiStateSnapshot {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  if (same(previous, next)) return previous
  const sites = next.sites.map(site => {
    const old = previous.sites.find(row => row.siteId === site.siteId)
    return old && same(old, site) ? old : site
  })
  return { ...next, sites, activeAlerts: same(previous.activeAlerts, next.activeAlerts) ? previous.activeAlerts : next.activeAlerts }
}

/** The relay origin must be an http(s) origin with no path, query or credentials. */
export function relayOriginError(raw: string, zh: boolean): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  let parsed: URL
  try { parsed = new URL(trimmed) } catch { return text(zh, '请输入完整的 http(s) 地址，例如 https://relay.example.com。', 'Enter a full http(s) URL, e.g. https://relay.example.com.') }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return text(zh, '仅支持 http/https 协议。', 'Only http and https are supported.')
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') return text(zh, '只填 origin，不要带路径、查询或凭据。', 'Enter the origin only, without a path, query or credentials.')
  return undefined
}


export function syncStatusLabel(zh: boolean, status: SiteStateSnapshot['syncStatus'], lastSyncAt?: number): string {
  if (status === 'syncing') return text(zh, '同步中', 'Syncing')
  if (status === 'error') return text(zh, '同步失败', 'Sync failed')
  if (!lastSyncAt) return text(zh, '尚未同步', 'Not synced yet')
  return text(zh, '已同步', 'Up to date')
}

export function tokenStatusLabel(zh: boolean, status: GroupTokenStatus): string {
  if (status === 'ready') return text(zh, '可用', 'Ready')
  if (status === 'missing') return text(zh, '未创建', 'Not created')
  if (status === 'invalid') return text(zh, '已失效', 'Failed')
  return text(zh, '未测试', 'Untested')
}

export function filterModels(models: readonly MergedModelCatalogItem[], query: string): MergedModelCatalogItem[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...models]
  return models.filter(model => model.bareModel.toLowerCase().includes(needle) || model.displayName.toLowerCase().includes(needle))
}

function aliasFromSite(site: SiteStateSnapshot): string {
  return site.siteName === site.baseUrl ? '' : site.siteName
}

async function callRpc<T>(client: Client, endpoint: string, payload: unknown): Promise<T> {
  const result = await client.connection.rpc.call(CHANNEL, endpoint, payload)
  if (!result?.ok) throw new Error(result?.error?.message || 'Request failed')
  return result.value as T
}
export function fmtTime(timestamp: number | undefined, locale: string): string {
  return timestamp ? new Date(timestamp).toLocaleString(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
}
export function compactTokens(n?: number): string {
  if (!n || !Number.isFinite(n) || n <= 0) return '—'
  const format = (unit: number, suffix: string) => `${String(Math.round((n / unit) * 10) / 10).replace(/\.0$/, '')}${suffix}`
  if (n >= 999_950) return format(1_000_000, 'M')
  if (n >= 1_000) return format(1_000, 'K')
  return String(Math.round(n))
}
function tokenTone(status: GroupTokenStatus): 'success' | 'danger' | 'neutral' {
  if (status === 'ready') return 'success'
  if (status === 'invalid') return 'danger'
  return 'neutral'
}

function Field({ label, hint, children, className, testId }: {
  label: string
  hint?: string
  children: ReactNode
  className?: string
  testId?: string
}) {
  return <label className={className ? `dsh-ui-field ${className}` : 'dsh-ui-field'} data-testid={testId}>
    <span className="dsh-ui-label">{label}</span>
    {children}
    {hint ? <span className="dsh-ui-hint">{hint}</span> : null}
  </label>
}

function GrowInput(props: ComponentProps<typeof Input>) {
  return <Input {...props} className={props.className ? `newapi-grow ${props.className}` : 'newapi-grow'} />
}

/** Checkbox and Switch take no extra attributes, so their acting state sits on a wrapper. */
function Acting({ busy, title, children }: { busy: boolean; title: string; children: ReactNode }) {
  return <span className="newapi-acting" aria-busy={busy || undefined} title={busy ? title : undefined}>{children}</span>
}

/**
 * What to tick in New API's "create access token" dialog. Rows come from access.ts, so a newly
 * released optional feature shows up here with its purpose and no copy changes elsewhere.
 */
export function TokenScopeGuide({ zh }: { zh: boolean }) {
  const features = guideFeatures()
  const row = (feature: (typeof features)[number]) => scopesByArea(feature.scopes, zh).map(area => <li className="newapi-scope-row" key={`${feature.id}-${area.area}`}>
    <strong>{area.area}</strong>
    <span>{area.actions.join(zh ? '、' : ', ')}</span>
    <span className="dsh-ui-meta">{zh ? feature.purpose.zh : feature.purpose.en}</span>
    <code>{area.scopes.join(' ')}</code>
  </li>)
  const optional = features.filter(feature => !feature.required)
  return <div className="newapi-scope-guide" data-testid="newapi-scope-guide">
    <span className="dsh-ui-label">{text(zh, '创建访问令牌时勾选', 'Permissions to tick when creating the token')}</span>
    <ul>{features.filter(feature => feature.required).flatMap(row)}</ul>
    {optional.length ? <>
      <span className="dsh-ui-label">{text(zh, '可选', 'Optional')}</span>
      <ul>{optional.flatMap(row)}</ul>
    </> : null}
    <p className="dsh-ui-hint">{text(zh, '其余权限保持不勾选。过期时间可任选，到期后在「账号维护」中更换令牌即可。', 'Leave every other permission unticked. Any expiry works; when it lapses, replace the token under Account.')}</p>
  </div>
}

export function accessStatusLabel(zh: boolean, access: SiteAccessState | undefined): string {
  if (access?.tokenProblem === 'expired') return text(zh, '令牌已过期', 'Token expired')
  if (access?.tokenProblem === 'invalid') return text(zh, '令牌无效', 'Token rejected')
  const missing = missingRequiredScopes(access)
  if (missing.length) return text(zh, `缺少 ${missing.length} 项权限`, missing.length === 1 ? '1 permission missing' : `${missing.length} permissions missing`)
  return requiredAccessConfirmed(access) ? text(zh, '权限齐全', 'All permissions granted') : text(zh, '待确认', 'Not checked yet')
}

/** Names the exact problem with the site's token and where to fix it. */
export function AccessBanner({ zh, access }: { zh: boolean; access: SiteAccessState | undefined }) {
  const missing = missingRequiredScopes(access)
  if (!access?.tokenProblem && missing.length === 0) return null
  const title = access?.tokenProblem === 'expired'
    ? text(zh, '访问令牌已过期', 'Access token expired')
    : access?.tokenProblem === 'invalid'
      ? text(zh, '访问令牌无效', 'Access token rejected')
      : text(zh, '访问令牌权限不足', 'Access token lacks permissions')
  return <div className="dsh-ui-banner dsh-ui-banner--danger" role="alert" data-testid="newapi-access-banner">
    <strong className="dsh-ui-banner-title">{title}</strong>
    {access?.tokenProblem === 'invalid' ? <p>{text(zh, '站点拒绝了这个令牌。请确认它未被删除，且与用户 ID 属于同一账号。', 'The site rejected this token. Check that it still exists and belongs to the same user id.')}</p> : null}
    {missing.length ? <p>{text(zh, `缺少：${missing.map(scope => scopeLabel(scope, true)).join('、')}。`, `Missing: ${missing.map(scope => scopeLabel(scope, false)).join(', ')}.`)}</p> : null}
    <p>{text(zh, '请按「账号维护」里的指引在 New API 新建访问令牌，然后在那里更换。', 'Create a new access token in New API with the permissions listed under Account, then replace it there.')}</p>
  </div>
}

export function NewApiSettingsPage({ client }: { client: Client }) {
  const locale = useLocale(client)
  const zh = locale.toLowerCase().startsWith('zh')
  const [state, setState] = useState<NewapiStateSnapshot>({ sites: [], activeAlerts: [], piAiAvailable: true })
  const [loaded, setLoaded] = useState(false)
  const [baseUrl, setBaseUrl] = useState('')
  const [pat, setPat] = useState('')
  const [userId, setUserId] = useState('')
  const [alias, setAlias] = useState('')
  const [relayBaseUrl, setRelayBaseUrl] = useState('')
  const [showAdd, setShowAdd] = useState(true)
  const [busyKeys, setBusyKeys] = useState<BusyKeys>(EMPTY_BUSY_KEYS)
  const busyKeysRef = useRef(new Set<string>())
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [awaitingSyncSiteId, setAwaitingSyncSiteId] = useState<string | null>(null)
  // Only the newest read may apply: two overlapping reloads can resolve out of order.
  const requestSeq = useRef(0)
  const stateRef = useRef<NewapiStateSnapshot>(state)

  const refresh = useCallback(async (): Promise<'applied' | 'stale'> => {
    const seq = ++requestSeq.current
    let next: NewapiStateSnapshot
    try {
      next = await callRpc<NewapiStateSnapshot>(client, 'newapi.state.get', {})
    } catch (err) {
      // A newer read decides what the entry shows, so an older failure goes with its snapshot.
      if (seq !== requestSeq.current) return 'stale'
      throw err
    }
    if (seq !== requestSeq.current) return 'stale'
    stateRef.current = next
    setState(previous => stableSnapshot(previous, next))
    setLoaded(true)
    setLoadError('')
    return 'applied'
  }, [client])
  const reload = useCallback(async (isInitial = false) => {
    try {
      const outcome = await refresh()
      if (outcome === 'applied') {
        setError('')
        setLoadError('')
      }
      return outcome === 'applied'
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (isInitial) setLoadError(message)
      else setError(message)
      setNotice('')
      setAwaitingSyncSiteId(null)
      return false
    }
  }, [refresh])
  // A background read keeps the last good snapshot and lets the next tick try again.
  const poll = useCallback(async () => { try { await refresh() } catch {} }, [refresh])

  const syncing = useMemo(() => state.sites.some(site => site.syncStatus === 'syncing'), [state.sites])
  const awaitingSync = awaitingSyncSiteId !== null
    && state.sites.some(site => site.siteId === awaitingSyncSiteId && site.syncStatus === 'syncing')

  useEffect(() => { void reload(true) }, [reload])
  useEffect(() => { setShowAdd(state.sites.length === 0) }, [state.sites.length])
  useEffect(() => {
    if (awaitingSyncSiteId === null || awaitingSync) return
    // The background sync the notice promised for this site has ended or failed.
    setAwaitingSyncSiteId(null)
    setNotice('')
  }, [awaitingSyncSiteId, awaitingSync])
  useEffect(() => {
    if (!syncing) return undefined
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      // Reschedule even when the read failed: one failure must not stop polling for good.
      try { await poll() } finally { if (!cancelled) timer = setTimeout(() => void tick(), SYNC_POLL_MS) }
    }
    timer = setTimeout(() => void tick(), SYNC_POLL_MS)
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [syncing, poll])
  useEffect(() => {
    // Host-side changes (periodic sync, new alerts, prices) arrive without any client event.
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
      try { if (!hidden) await poll() }
      finally { if (!cancelled) timer = setTimeout(() => void tick(), IDLE_POLL_MS) }
    }
    timer = setTimeout(() => void tick(), IDLE_POLL_MS)
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [poll])

  const run = useCallback<Run>(async (key, fn, okMessage, syncsAfter, doneMessage) => {
    if (busyKeysRef.current.has(key)) return
    busyKeysRef.current.add(key)
    setBusyKeys(new Set(busyKeysRef.current))
    setError(''); setNotice(''); setAwaitingSyncSiteId(null)
    try {
      const value = await fn()
      // The notice describes what the refresh shows, so it waits for a refresh that worked.
      if (!await reload() || !okMessage) return
      const createdSiteId = value && typeof value === 'object' && 'id' in value && typeof (value as { id?: unknown }).id === 'string'
        ? (value as { id: string }).id
        : null
      const siteIsSyncing = createdSiteId
        ? stateRef.current.sites.some(site => site.siteId === createdSiteId && site.syncStatus === 'syncing')
        : stateRef.current.sites.some(site => site.syncStatus === 'syncing')
      if (!syncsAfter) setNotice(okMessage)
      else if (siteIsSyncing) { setNotice(okMessage); setAwaitingSyncSiteId(createdSiteId ?? stateRef.current.sites.find(s => s.syncStatus === 'syncing')?.siteId ?? null) }
      else setNotice(doneMessage ?? okMessage)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      // A failed action can still change host state (e.g. a newly denied scope); show it without clearing the error.
      await refresh().catch(() => {})
    }
    finally {
      busyKeysRef.current.delete(key)
      setBusyKeys(new Set(busyKeysRef.current))
    }
  }, [refresh, reload])

  const addSite = () => run('add', async () => {
    const added = await callRpc<{ id?: string }>(client, 'newapi.site.add', { baseUrl, pat, userId, alias, relayBaseUrl })
    setBaseUrl(''); setPat(''); setUserId(''); setAlias(''); setRelayBaseUrl('')
    return added
  }, text(zh, '站点已保存，正在同步', 'Site saved; syncing'), true, text(zh, '站点已保存', 'Site saved'))

  const shownError = error || loadError
  // The first read decides whether there is anything to show; after a failed one the form stays usable.
  const ready = loaded || shownError !== ''

  // The host draws the plugin title and description above this entry, so the
  // entry carries no title of its own and stays as wide as the host column.
  return <div className="dsh-newapi-root dsh-ui-panel" data-testid="newapi-settings">
    <style>{css}</style>
    {!state.piAiAvailable ? <div className="dsh-ui-banner dsh-ui-banner--danger" role="alert"><strong className="dsh-ui-banner-title">{text(zh, '宿主模型服务不可用', 'Host LLM runtime unavailable')}</strong><p>{text(zh, '未找到宿主 llm 服务；请升级或启用宿主内置模型运行时。分组令牌可以管理，但不会注册模型提供商。', 'The host llm service is missing; upgrade or enable the host LLM runtime. Group keys can be managed, but no model providers will be registered.')}</p></div> : null}
    {shownError ? <div className="dsh-ui-banner dsh-ui-banner--danger" role="alert"><strong className="dsh-ui-banner-title">{text(zh, error ? '操作失败' : '读取失败', error ? 'Operation failed' : 'Could not load')}</strong><p>{localizeError(zh, shownError)}</p></div> : null}
    {notice ? <div className="dsh-ui-banner dsh-ui-banner--success" role="status"><p>{notice}</p></div> : null}
    {!ready ? <div className="dsh-ui-loading" role="status">{text(zh, '正在读取站点…', 'Loading sites…')}</div> : null}

    {ready && !showAdd ? <div className="dsh-ui-actions"><Button variant="outline" onClick={() => setShowAdd(true)}>{text(zh, '添加站点', 'Add site')}</Button></div> : null}
    {ready && showAdd ? <section className="dsh-ui-card" data-testid="newapi-add-form">
      <div className="newapi-site-head"><h4 className="dsh-ui-heading">{text(zh, '添加站点', 'Add site')}</h4>{state.sites.length > 0 ? <Button size="sm" variant="outline" onClick={() => setShowAdd(false)}>{text(zh, '收起', 'Collapse')}</Button> : null}</div>
      <div className="dsh-ui-fields-grid">
        <Field className="newapi-span" label={text(zh, '站点地址', 'Base URL')} hint={text(zh, '站点根地址，不要带 /v1 或 /api。', 'Site origin, without /v1 or /api.')}>
          <GrowInput value={baseUrl} onChange={event => setBaseUrl(event.target.value)} placeholder="http://127.0.0.1:13300" />
        </Field>
        <Field label={text(zh, '用户 ID', 'User ID')} hint={text(zh, 'New API 的数字用户 ID。', 'Numeric New API user id.')}>
          <GrowInput value={userId} onChange={event => setUserId(event.target.value)} placeholder="1" inputMode="numeric" />
        </Field>
        <Field label={text(zh, '别名（可选）', 'Alias (optional)')} hint={text(zh, '显示名称。留空则使用站点地址。', 'Display name. Leave blank to use the site URL.')}>
          <GrowInput value={alias} onChange={event => setAlias(event.target.value)} placeholder={text(zh, '例如：公司网关', 'e.g. Company gateway')} />
        </Field>
        <Field className="newapi-span" label={text(zh, '个人访问令牌', 'Personal access token')} hint={text(zh, '以 nap_ 开头，在 New API 个人设置里创建。', 'Starts with nap_. Create it in your New API personal settings.')}>
          <GrowInput value={pat} onChange={event => setPat(event.target.value)} type="password" placeholder="nap_…" autoComplete="off" />
        </Field>
        <div className="newapi-span"><TokenScopeGuide zh={zh} /></div>
        <Field className="newapi-span" label={text(zh, '模型 API 地址（可选）', 'Model API origin (optional)')} hint={text(zh, '只填 http 或 https 的 origin。推理走这里，账号接口仍用站点地址。', 'An http(s) origin only. Inference uses it; account APIs stay on the site URL.')}>
          <GrowInput value={relayBaseUrl} onChange={event => setRelayBaseUrl(event.target.value)} placeholder="https://relay.example.com" />
        </Field>
      </div>
      <div className="dsh-ui-actions"><Button variant="primary" disabled={busyKeys.has('add') || !baseUrl.trim() || !pat.trim() || !userId.trim()} aria-busy={busyKeys.has('add') || undefined} onClick={() => void addSite()}>{text(zh, '保存并同步', 'Save and sync')}</Button></div>
    </section> : null}

    {ready ? <NonChatDefaultsCard zh={zh} sites={state.sites} defaults={state.nonChatDefaults} busy={busyKeys.has('nonchat:defaults')} client={client} run={(fn, okMessage) => run('nonchat:defaults', fn, okMessage)} /> : null}
    {ready && state.sites.length === 0 && !showAdd ? <div className="dsh-ui-empty">{text(zh, '尚未配置 New API 站点。', 'No New API site configured yet.')}</div> : null}
    {ready ? state.sites.map(site => <SiteCard key={site.siteId} zh={zh} locale={locale} site={site} activeAlerts={state.activeAlerts} busyKeys={busyKeys} run={run} client={client} />) : null}
  </div>
}
function Fold({ title, icon, testId, section, quiet, children }: {
  title: string
  icon: ReactNode
  testId?: string
  section?: string
  quiet?: boolean
  children: ReactNode | ((open: boolean) => ReactNode)
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const toggle = useCallback(() => {
    // Collapsing hides the body, and focus inside it would be dropped to the document with it.
    const root = rootRef.current
    const active = root?.ownerDocument.activeElement
    if (open && root && active && bodyRef.current?.contains(active)) {
      (root.querySelector<HTMLElement>('[aria-expanded]') ?? root).focus()
    }
    setOpen(!open)
  }, [open])
  useEffect(() => {
    const node = bodyRef.current
    if (!node) return undefined
    const reveal = () => setOpen(true)
    node.addEventListener('beforematch', reveal)
    return () => node.removeEventListener('beforematch', reveal)
  }, [])
  useLayoutEffect(() => {
    const node = bodyRef.current
    if (!node) return
    // React 18 treats hidden as a boolean, which would drop the until-found value
    // Chrome needs in order to search the collapsed body and fire beforematch.
    if (open) node.removeAttribute('hidden')
    else node.setAttribute('hidden', 'until-found')
  }, [open])
  return <div ref={rootRef} className={quiet ? 'newapi-fold' : 'dsh-ui-section newapi-fold'} data-testid={testId} data-section={section}>
    <DisclosureRow icon={icon} title={title} open={open} expandable expandOnRowClick onToggle={toggle} />
    <div ref={bodyRef} className="newapi-disclosure-body">{typeof children === 'function' ? children(open) : children}</div>
  </div>
}
function Readout({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return <div className={wide ? 'dsh-ui-readonly newapi-span' : 'dsh-ui-readonly'}><dt>{label}</dt><dd>{value}</dd></div>
}

const SiteCard = memo(function SiteCard({ zh, locale, site, activeAlerts, busyKeys, run, client }: {
  zh: boolean
  locale: string
  site: SiteStateSnapshot
  activeAlerts: readonly ChangelogEvent[]
  busyKeys: BusyKeys
  run: Run
  client: Client
}) {
  const [replacement, setReplacement] = useState('')
  const [aliasEdit, setAliasEdit] = useState(aliasFromSite(site))
  const [relayEdit, setRelayEdit] = useState(site.relayBaseUrl ?? '')
  const [logs, setLogs] = useState<ChangelogEvent[]>([])
  const [logError, setLogError] = useState('')
  const [query, setQuery] = useState('')
  const [catalogPref, setCatalogPref] = useState<'auto' | 'open' | 'closed'>('auto')
  const relayErrorId = useId()
  const models = site.catalog?.models ?? NO_MODELS
  const filtered = useMemo(() => filterModels(models, query), [models, query])
  const filtering = query.trim().length > 0
  // A short catalog is always shown. Collapse applies only while the list is still long,
  // so a sync that drops the count cannot leave the remaining models unreachable.
  const catalogOpen = models.length <= MODEL_CATALOG_COLLAPSE_AFTER || catalogPref === 'open'
  const showModels = filtering || catalogOpen
  const alerts = useMemo(() => activeAlerts.filter(alert => alert.siteId === site.siteId), [activeAlerts, site.siteId])
  const visibleAlerts = alerts.slice(0, ALERT_PREVIEW)
  const statusLabel = syncStatusLabel(zh, site.syncStatus, site.lastSyncAt)
  const relayError = relayOriginError(relayEdit, zh)
  const detailsDirty = aliasEdit !== aliasFromSite(site) || relayEdit !== (site.relayBaseUrl ?? '')
  const busyTitle = text(zh, '正在处理…', 'Working…')
  const acting = (action: string) => busyKeys.has(`${site.siteId}:${action}`)
  useEffect(() => { setAliasEdit(aliasFromSite(site)) }, [site.siteName, site.baseUrl])
  useEffect(() => { setRelayEdit(site.relayBaseUrl ?? '') }, [site.relayBaseUrl])
  useEffect(() => {
    let alive = true
    void callRpc<ChangelogEvent[]>(client, 'newapi.changelog.list', { siteId: site.siteId, limit: CHANGELOG_LIMIT })
      .then(rows => { if (alive) { setLogs(rows.slice(0, CHANGELOG_LIMIT)); setLogError('') } })
      .catch((err: unknown) => { if (alive) setLogError(err instanceof Error ? err.message : String(err)) })
    return () => { alive = false }
  }, [client, site.siteId, site.lastSyncAt])
  const saveReplacement = () => run(`${site.siteId}:token`, async () => {
    await callRpc(client, 'newapi.site.update', { siteId: site.siteId, pat: replacement })
    setReplacement('')
  }, text(zh, '令牌已更换', 'Token replaced'))
  const syncSite = () => run(`${site.siteId}:sync`, async () => {
    assertResultOk(await callRpc(client, 'newapi.site.sync', { siteId: site.siteId }))
  }, text(zh, '同步完成', 'Sync finished'))
  const heading = (suffix: string) => `newapi-${site.siteId}-${suffix}`

  return <section className="dsh-ui-card" data-testid={`newapi-site-${site.siteId}`} aria-label={site.siteName}>
    <div data-section="overview">
      <div className="newapi-site-head">
        <div className="newapi-site-title">
          <div className="newapi-title-row">
            <h4 className="dsh-ui-heading">{site.siteName}</h4>
            <Tag tone={site.syncStatus === 'error' ? 'danger' : site.syncStatus === 'syncing' ? 'info' : 'success'}>{statusLabel}</Tag>
            {site.usingOfflineSnapshot ? <Tag tone="neutral">{text(zh, '使用缓存', 'Using cache')}</Tag> : null}
          </div>
        </div>
        <div className="newapi-switch">
          <span className="dsh-ui-label" aria-hidden="true">{text(zh, '启用站点', 'Enable site')}</span>
          <Acting busy={acting('enabled')} title={busyTitle}>
            <Switch checked={site.enabled !== false} disabled={acting('enabled')} label={text(zh, '启用站点', 'Enable site')} onChange={enabled => void run(`${site.siteId}:enabled`, () => callRpc(client, 'newapi.site.update', { siteId: site.siteId, enabled }), enabled ? text(zh, '站点已启用', 'Site enabled') : text(zh, '站点已停用', 'Site disabled'))} />
          </Acting>
        </div>
      </div>

      {visibleAlerts.length ? <StatusBanner tone="info" title={text(zh, '站点变化提醒', 'Site change alerts')}>{visibleAlerts.map(alert => <p key={alert.id}>{alert.summary}</p>)}<div className="dsh-ui-actions"><Button size="sm" variant="outline" disabled={acting('alerts')} aria-busy={acting('alerts') || undefined} onClick={() => void run(`${site.siteId}:alerts`, () => callRpc(client, 'newapi.changelog.dismissAlerts', { ids: visibleAlerts.map(alert => alert.id) }), text(zh, '提醒已忽略', 'Alerts dismissed'))}>{text(zh, '忽略提醒', 'Dismiss')}</Button></div></StatusBanner> : null}
      {site.lastError && !(site.access?.tokenProblem || missingRequiredScopes(site.access).length) ? <StatusBanner tone="danger"><p>{site.lastError}</p></StatusBanner> : null}
      <AccessBanner zh={zh} access={site.access} />

      <dl className="dsh-ui-fields-grid" data-section="glance">
        <Readout label={text(zh, '余额', 'Balance')} value={site.balance ? `$${site.balance.balanceUsd.toFixed(2)}` : text(zh, '未知', 'Unknown')} />
        <Readout label={text(zh, '最近同步', 'Last sync')} value={fmtTime(site.lastSyncAt, locale)} />
      </dl>
      <Fold quiet testId={`newapi-site-details-${site.siteId}`} title={text(zh, '站点详情', 'Site details')} icon={<IconDataOutlineRegular />}>
        <dl className="dsh-ui-fields-grid">
          <Readout label={text(zh, '用户 ID', 'User ID')} value={site.userId} />
          {site.balance?.username ? <Readout label={text(zh, '账户', 'Account')} value={site.balance.username} /> : null}
          {site.patMasked ? <Readout label={text(zh, '访问令牌', 'Access token')} value={site.patMasked} /> : null}
          <Readout label={text(zh, '令牌权限', 'Token permissions')} value={accessStatusLabel(zh, site.access)} />
          <Readout wide label={text(zh, '站点地址', 'Site URL')} value={site.baseUrl} />
          {site.relayBaseUrl ? <Readout wide label={text(zh, '模型 API 地址', 'Model API origin')} value={site.relayBaseUrl} /> : null}
          <Readout wide label={text(zh, '站点标识', 'Site id')} value={site.providerId} />
        </dl>
      </Fold>
      {site.noticeText ? <Fold quiet testId={`newapi-notice-${site.siteId}`} title={text(zh, '站点公告', 'Site notice')} icon={<IconDataOutlineRegular />}>
        <p className="dsh-ui-help newapi-notice">{site.noticeText}</p>
      </Fold> : null}
    </div>

    <section className="dsh-ui-section" data-section="groups" aria-labelledby={heading('groups')}>
      <div className="newapi-section-head">
        <h5 id={heading('groups')} className="dsh-ui-heading">{text(zh, '分组与提供商', 'Groups and providers')}</h5>
        <span className="dsh-ui-meta">{site.groups?.length ?? 0}</span>
      </div>
      {site.groups?.length ? site.groups.map(group => <GroupCard
        key={group.name}
        zh={zh}
        busyKeys={busyKeys}
        run={run}
        client={client}
        siteId={site.siteId}
        group={group}
        models={models}
      />) : <p className="dsh-ui-muted">{text(zh, '同步后显示分组。', 'Groups appear after synchronization.')}</p>}
    </section>

    <section className="dsh-ui-section" data-section="models" aria-labelledby={heading('models')}>
      <div className="newapi-section-head">
        <h5 id={heading('models')} className="dsh-ui-heading">{text(zh, '模型目录', 'Model catalog')}</h5>
        <span className="dsh-ui-meta">{text(zh, `${models.length} 个`, models.length === 1 ? '1 model' : `${models.length} models`)}</span>
      </div>
      {models.length ? <>
        <Field label={text(zh, '搜索模型', 'Search models')} testId={`newapi-model-filter-${site.siteId}`}>
          <GrowInput type="search" value={query} placeholder={text(zh, '输入模型名', 'Model name')} onChange={event => setQuery(event.target.value)} />
        </Field>
        {models.length > MODEL_CATALOG_COLLAPSE_AFTER && !filtering ? <div className="dsh-ui-actions">
          <Button size="sm" variant="outline" onClick={() => setCatalogPref(catalogOpen ? 'closed' : 'open')}>
            {catalogOpen ? text(zh, '收起目录', 'Hide catalog') : text(zh, `展开目录（${models.length}）`, `Show catalog (${models.length})`)}
          </Button>
        </div> : null}
        {showModels && filtered.length === 0 ? <p className="dsh-ui-muted">{text(zh, '没有匹配的模型。', 'No matching models.')}</p> : null}
        {showModels ? filtered.map(model => <ModelRow key={model.bareModel} zh={zh} busyKeys={busyKeys} client={client} run={run} siteId={site.siteId} model={model} disabled={(site.disabledModels ?? []).includes(model.bareModel)} override={(site.modelMeta ?? {})[model.bareModel] as ManualModelMeta | undefined} />) : null}
      </> : <p className="dsh-ui-muted">{text(zh, '同步后显示可用模型。', 'Available models appear after synchronization.')}</p>}
    </section>

    <NonChatCatalogSection zh={zh} site={site} busy={busyKeys.has(`${site.siteId}:nonchat`)} client={client} run={(fn, okMessage) => run(`${site.siteId}:nonchat`, fn, okMessage)} />

    <Fold section="account" title={text(zh, '账号维护', 'Account')} icon={<IconSettingsOutlineRegular />}>
      <div className="dsh-ui-fields-grid">
        <Field label={text(zh, '站点别名', 'Site alias')} hint={text(zh, '留空则用站点地址作为名称。', 'Leave blank to use the site URL as the name.')}>
          <GrowInput value={aliasEdit} onChange={event => setAliasEdit(event.target.value)} placeholder={text(zh, '例如：公司网关', 'e.g. Company gateway')} />
        </Field>
        <Field label={text(zh, '模型 API 地址', 'Model API origin')} hint={text(zh, '可选。只填 http 或 https 的 origin。', 'Optional. An http(s) origin only.')}>
          <GrowInput value={relayEdit} placeholder="https://relay.example.com" aria-invalid={relayError ? true : undefined} aria-describedby={relayError ? relayErrorId : undefined} onChange={event => setRelayEdit(event.target.value)} />
          {relayError ? <span id={relayErrorId} className="dsh-ui-error">{relayError}</span> : null}
        </Field>
      </div>
      <div className="dsh-ui-actions">
        <Button size="sm" variant="outline" disabled={acting('details') || !detailsDirty || Boolean(relayError)} aria-busy={acting('details') || undefined} title={acting('details') ? busyTitle : undefined} onClick={() => void run(`${site.siteId}:details`, () => callRpc(client, 'newapi.site.update', { siteId: site.siteId, alias: aliasEdit, relayBaseUrl: relayEdit }), text(zh, '站点信息已保存', 'Site details saved'))}>{text(zh, '保存信息', 'Save details')}</Button>
      </div>
      <Field label={text(zh, '更换访问令牌', 'Replace access token')} hint={text(zh, '以 nap_ 开头。保存前会先验证新令牌，通过后替换并重新同步。', 'Starts with nap_. The new token is checked first, then replaced and synced again.')}>
        <GrowInput className="newapi-token-input" type="password" value={replacement} placeholder="nap_…" autoComplete="off" onChange={event => setReplacement(event.target.value)} />
      </Field>
      <TokenScopeGuide zh={zh} />
      <div className="dsh-ui-actions">
        <Button size="sm" variant="outline" disabled={acting('token') || !replacement.trim()} aria-busy={acting('token') || undefined} title={acting('token') ? busyTitle : undefined} onClick={() => void saveReplacement()}>{text(zh, '更换令牌', 'Replace token')}</Button>
        <Button size="sm" disabled={acting('sync') || site.enabled === false} aria-busy={acting('sync') || undefined} title={acting('sync') ? busyTitle : undefined} onClick={() => void syncSite()}>{text(zh, '同步', 'Sync')}</Button>
      </div>
    </Fold>

    <Fold section="remove" title={text(zh, '移除站点', 'Remove site')} icon={<IconWarningOutlineRegular />}>
      {open => <>
        <p className="dsh-ui-hint">{text(zh, '删除本机上的站点、生成的提供商和密钥引用。远端已创建的分组令牌不会吊销。', 'Deletes the local site, generated providers and credential references. Remote group tokens are not revoked.')}</p>
        <RemoveControls shown={open} zh={zh} busy={acting('remove')} siteName={site.siteName} onRemove={() => void run(`${site.siteId}:remove`, () => callRpc(client, 'newapi.site.remove', { siteId: site.siteId }))} />
      </>}
    </Fold>

    {logs.length || logError ? <Fold title={text(zh, `最近 ${CHANGELOG_LIMIT} 条变化`, `Latest ${CHANGELOG_LIMIT} changes`)} icon={<IconDataOutlineRegular />}>
      {logError ? <p className="dsh-ui-muted">{localizeError(zh, logError)}</p> : null}
      {logs.length ? <div className="newapi-log">{logs.map(log => <div className="newapi-log-row" key={log.id}><span>{log.summary}</span><time>{fmtTime(log.timestamp, locale)}</time></div>)}</div> : null}
    </Fold> : null}
  </section>
})
const GroupCard = memo(function GroupCard({ zh, busyKeys, run, client, siteId, group, models }: {
  zh: boolean
  busyKeys: BusyKeys
  run: Run
  client: Client
  siteId: string
  group: GroupRuntimeView
  models: readonly MergedModelCatalogItem[]
}) {
  const [modelsOpen, setModelsOpen] = useState(false)
  const groupModels = useMemo(() => modelsForGroup(models, group.name), [models, group.name])
  const hiddenCount = groupModels.length - GROUP_MODEL_PREVIEW
  const visibleModels = modelsOpen || hiddenCount <= 0 ? groupModels : groupModels.slice(0, GROUP_MODEL_PREVIEW)
  const groupMeta = [
    group.description && group.description !== group.name ? group.description : '',
    group.providerId ? `${text(zh, '提供商', 'Provider')} ${group.providerId}` : '',
  ].filter(Boolean).join(' · ')
  const unavailable = group.available === false
  const busyTitle = text(zh, '正在处理…', 'Working…')
  const toggling = busyKeys.has(`${siteId}:group:${group.name}:enabled`)
  const testing = busyKeys.has(`${siteId}:group:${group.name}:test`)
  return <article className="newapi-block newapi-group-card" data-group={group.name}>
    <div className="newapi-group-title">
      <div className="newapi-group-name" title={group.name}>
        <Acting busy={toggling} title={busyTitle}>
          <Checkbox className="newapi-check newapi-group-check" checked={group.enabled} disabled={toggling} label={group.name} onChange={enabled => void run(`${siteId}:group:${group.name}:enabled`, () => callRpc(client, 'newapi.groups.setEnabled', { siteId, group: group.name, enabled }), enabled ? text(zh, '分组已启用', 'Group enabled') : text(zh, '分组已停用', 'Group disabled'))} />
        </Acting>
      </div>
    </div>
    <div className="newapi-group-toolbar">
      {unavailable ? <Tag tone="neutral">{text(zh, '已不可用', 'Unavailable')}</Tag> : <Tag tone={group.ratio < 1 ? 'info' : group.ratio > 1 ? 'warning' : 'neutral'}>{text(zh, '倍率', 'Ratio')} ×{group.ratio}</Tag>}
      <Tag tone={tokenTone(group.tokenStatus)}>{tokenStatusLabel(zh, group.tokenStatus)}</Tag>
      <Button className="newapi-group-test" size="sm" variant="outline" disabled={testing || !group.enabled} aria-busy={testing || undefined} title={testing ? busyTitle : undefined} onClick={() => void run(`${siteId}:group:${group.name}:test`, async () => {
        assertResultOk(await callRpc(client, 'newapi.groups.test', { siteId, group: group.name }))
      }, text(zh, '分组测试完成', 'Group test finished'))}>{text(zh, '测试', 'Test')}</Button>
    </div>
    {groupMeta ? <p className="dsh-ui-meta dsh-ui-wrap">{groupMeta}</p> : null}
    {group.lastError ? <p className="dsh-ui-error">{group.lastError}</p> : null}
    {groupModels.length ? <div className="newapi-group-models" data-testid={`newapi-group-models-${siteId}-${group.name}`}>
      {visibleModels.map(model => {
        const pricing = groupPricingOf(model, group.name)
        const label = model.displayName && model.displayName !== model.bareModel ? model.displayName : model.bareModel
        const chip = <Tag className="newapi-group-model" tone={pricing && pricing.groupRatio < 1 ? 'info' : 'neutral'}>{label}</Tag>
        return pricing
          ? <Tooltip key={model.bareModel} label={() => formatModelPriceTooltip(zh, model, pricing)} side="top">{chip}</Tooltip>
          : <span key={model.bareModel}>{chip}</span>
      })}
      {hiddenCount > 0 ? <Button className="newapi-tags-more" size="sm" variant="ghost" aria-expanded={modelsOpen} onClick={() => setModelsOpen(open => !open)}>
        {modelsOpen ? text(zh, '收起', 'Less') : text(zh, `还有 ${hiddenCount} 个`, `${hiddenCount} more`)}
      </Button> : null}
    </div> : <p className="dsh-ui-muted">{text(zh, '该分组暂无模型。', 'No models in this group.')}</p>}
  </article>
})
function modelSummary(zh: boolean, model: MergedModelCatalogItem): string {
  const parts = [`${text(zh, '上下文', 'Context')} ${compactTokens(model.contextWindow)}`]
  if (model.maxOutputTokens) parts.push(`${text(zh, '输出', 'Output')} ${compactTokens(model.maxOutputTokens)}`)
  if (model.reasoning) parts.push(text(zh, '推理', 'Reasoning'))
  if (model.inputModalities.includes('image')) parts.push(text(zh, '图像', 'Image'))
  return parts.join(' · ')
}

const ModelRow = memo(function ModelRow({ zh, busyKeys, client, run, siteId, model, disabled, override }: {
  zh: boolean
  busyKeys: BusyKeys
  client: Client
  run: Run
  siteId: string
  model: MergedModelCatalogItem
  disabled: boolean
  override?: ManualModelMeta
}) {
  const [capsOpen, setCapsOpen] = useState(false)
  const [tagsOpen, setTagsOpen] = useState(false)
  const hiddenCount = model.groups.length - MODEL_TAG_PREVIEW
  const visibleGroups = tagsOpen || hiddenCount <= 0 ? model.groups : model.groups.slice(0, MODEL_TAG_PREVIEW)
  const toggling = busyKeys.has(`${siteId}:model:${model.bareModel}:enabled`)
  const hasChatOverride = Boolean(override && (
    override.contextWindow !== undefined ||
    override.maxOutputTokens !== undefined ||
    override.inputModalities !== undefined ||
    override.reasoning !== undefined ||
    override.reasoningEfforts !== undefined ||
    override.toolCall !== undefined
  ))
  const busyTitle = text(zh, '正在处理…', 'Working…')
  return <article className="newapi-block newapi-model-row" data-model={model.bareModel} data-disabled={disabled ? 'true' : undefined}>
    <div className="newapi-model-head">
      <div className="newapi-model-name" title={model.bareModel}>
        <Acting busy={toggling} title={busyTitle}>
          <Checkbox className="newapi-check newapi-model-check" checked={!disabled} disabled={toggling} label={model.bareModel} onChange={enabled => void run(`${siteId}:model:${model.bareModel}:enabled`, () => callRpc(client, 'newapi.models.setEnabled', { siteId, id: model.bareModel, enabled }), enabled ? text(zh, '模型已启用', 'Model enabled') : text(zh, '模型已停用', 'Model disabled'))} />
        </Acting>
      </div>
      {hasChatOverride ? <Tag tone="neutral">{text(zh, '已覆盖', 'Overridden')}</Tag> : null}
      <Button size="sm" variant="ghost" aria-expanded={capsOpen} onClick={() => setCapsOpen(open => !open)}>{capsOpen ? text(zh, '收起能力', 'Hide capabilities') : text(zh, '能力覆盖', 'Capabilities')}</Button>
    </div>
    <p className="dsh-ui-meta">{modelSummary(zh, model)}</p>
    {model.groups.length ? <div className="newapi-tags">
      {visibleGroups.map(group => <Tag key={group.group} tone={group.groupRatio < 1 ? 'info' : 'neutral'}>{group.badgeLabel}</Tag>)}
      {hiddenCount > 0 ? <Button className="newapi-tags-more" size="sm" variant="ghost" aria-expanded={tagsOpen} onClick={() => setTagsOpen(open => !open)}>{tagsOpen ? text(zh, '收起', 'Less') : `+${hiddenCount}`}</Button> : null}
    </div> : null}
    {capsOpen ? <CapabilityEditor zh={zh} busyKeys={busyKeys} client={client} run={run} siteId={siteId} model={model} override={override} /> : null}
  </article>
})
function RemoveControls({ shown, zh, busy, siteName, onRemove }: {
  shown: boolean
  zh: boolean
  busy: boolean
  siteName: string
  onRemove: () => void
}) {
  const [armed, setArmed] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!shown) setArmed(false) }, [shown])
  useEffect(() => { if (armed) cancelRef.current?.focus() }, [armed])
  if (!armed) {
    return <div className="dsh-ui-actions">
      <Button size="sm" variant="outline" className="newapi-remove" disabled={busy} onClick={event => { event.currentTarget.blur(); setArmed(true) }}>{text(zh, '移除站点', 'Remove site')}</Button>
    </div>
  }
  return <>
    <p className="dsh-ui-help" role="status">{text(zh, `确认移除「${siteName}」？本地提供商和密钥引用会被删除。`, `Remove “${siteName}”? Local providers and credential references will be deleted.`)}</p>
    <div className="dsh-ui-actions">
      <Button ref={cancelRef} size="sm" variant="outline" disabled={busy} onClick={() => setArmed(false)}>{text(zh, '取消', 'Cancel')}</Button>
      <Button size="sm" variant="outline" className="newapi-remove" disabled={busy} onClick={() => { setArmed(false); onRemove() }}>{text(zh, '确认移除', 'Confirm remove')}</Button>
    </div>
  </>
}

export function draftInt(raw: string): { ok: true; value?: number } | { ok: false } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true }
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value < 0) return { ok: false }
  return value === 0 ? { ok: true } : { ok: true, value }
}

function CapabilityEditor({ zh, busyKeys, client, run, siteId, model, override }: {
  zh: boolean
  busyKeys: BusyKeys
  client: Client
  run: Run
  siteId: string
  model: MergedModelCatalogItem
  override?: ManualModelMeta
}) {
  const labelId = useId()
  const contextBase = override?.contextWindow ?? model.contextWindow
  const outputBase = override?.maxOutputTokens ?? model.maxOutputTokens
  const imageBase = override?.inputModalities?.includes('image') ?? model.inputModalities.includes('image')
  const reasoningBase = override?.reasoning ?? model.reasoning
  const [ctx, setCtx] = useState(String(contextBase ?? ''))
  const [out, setOut] = useState(String(outputBase ?? ''))
  const [image, setImage] = useState(imageBase)
  const [reasoning, setReasoning] = useState(reasoningBase)
  const dirtyRef = useRef({ ctx: false, out: false, image: false, reasoning: false })
  // Only sync clean fields from background polls so active edits are never clobbered.
  useEffect(() => {
    if (!dirtyRef.current.ctx) setCtx(String(contextBase ?? ''))
  }, [contextBase])
  useEffect(() => {
    if (!dirtyRef.current.out) setOut(String(outputBase ?? ''))
  }, [outputBase])
  useEffect(() => {
    if (!dirtyRef.current.image) setImage(imageBase)
  }, [imageBase])
  useEffect(() => {
    if (!dirtyRef.current.reasoning) setReasoning(reasoningBase)
  }, [reasoningBase])
  const context = draftInt(ctx)
  const output = draftInt(out)
  const saving = busyKeys.has(`${siteId}:meta:${model.bareModel}`)
  const save = () => {
    if (!context.ok || !output.ok) return
    const d = dirtyRef.current
    const ctxChanged = d.ctx && context.value !== contextBase
    const outChanged = d.out && output.value !== outputBase
    const imageChanged = d.image && image !== imageBase
    const reasoningChanged = d.reasoning && reasoning !== reasoningBase
    if (!ctxChanged && !outChanged && !imageChanged && !reasoningChanged) return
    // Start from the existing override so saving one field never drops other saved overrides
    // (or fields the editor does not show, like reasoningEfforts or toolCall).
    const meta: ManualModelMeta = { ...(override ?? {}) }
    if (ctxChanged) {
      if (context.value === undefined) delete meta.contextWindow
      else meta.contextWindow = context.value
    }
    if (outChanged) {
      if (output.value === undefined) delete meta.maxOutputTokens
      else meta.maxOutputTokens = output.value
    }
    if (imageChanged) meta.inputModalities = image ? ['text', 'image'] : ['text']
    if (reasoningChanged) meta.reasoning = reasoning
    // The host drops an override whose every field is undefined, so that is what clearing sends.
    const allCleared = Object.values(meta).every(value => value === undefined)
    const chatCleared = meta.contextWindow === undefined && meta.maxOutputTokens === undefined && meta.inputModalities === undefined && meta.reasoning === undefined && meta.reasoningEfforts === undefined && meta.toolCall === undefined
    void run(`${siteId}:meta:${model.bareModel}`, async () => {
      await callRpc(client, 'newapi.models.setMeta', { siteId, model: model.bareModel, meta: allCleared ? undefined : meta })
      dirtyRef.current = { ctx: false, out: false, image: false, reasoning: false }
    }, chatCleared ? text(zh, '能力覆盖已清除', 'Capability override cleared') : text(zh, '能力覆盖已保存', 'Capability override saved'))
  }
  return <div className="newapi-caps" role="group" aria-labelledby={labelId}>
    <span id={labelId} className="dsh-ui-label">{text(zh, '能力覆盖', 'Capability override')}</span>
    <div className="dsh-ui-fields-grid">
      <FormField
        label={text(zh, '上下文窗口', 'Context window')}
        error={!context.ok ? text(zh, '请输入非负整数（留空或填 0 表示清除）', 'Enter a non-negative whole number (leave blank or 0 to clear)') : undefined}
        errorRole={false}
      >
        {field => <GrowInput type="number" min={0} value={ctx} onChange={event => { dirtyRef.current.ctx = true; setCtx(event.target.value) }} {...field.controlProps} />}
      </FormField>
      <FormField
        label={text(zh, '最大输出', 'Max output')}
        error={!output.ok ? text(zh, '请输入非负整数（留空或填 0 表示清除）', 'Enter a non-negative whole number (leave blank or 0 to clear)') : undefined}
        errorRole={false}
      >
        {field => <GrowInput type="number" min={0} value={out} onChange={event => { dirtyRef.current.out = true; setOut(event.target.value) }} {...field.controlProps} />}
      </FormField>
    </div>
    <div className="newapi-cap-options">
      <Checkbox checked={image} disabled={saving} label={text(zh, '图像输入', 'Image input')} onChange={next => { dirtyRef.current.image = true; setImage(next) }} />
      <Checkbox checked={reasoning} disabled={saving} label={text(zh, '推理', 'Reasoning')} onChange={next => { dirtyRef.current.reasoning = true; setReasoning(next) }} />
    </div>
    <div className="dsh-ui-actions"><Button size="sm" variant="outline" disabled={saving || !context.ok || !output.ok} aria-busy={saving || undefined} onClick={save}>{text(zh, '保存能力', 'Save capabilities')}</Button></div>
  </div>
}
export function apply(ctx: unknown): void {
  const client = ctx as Client
  const register = () => registerPluginPageSettings(ctx as Context, { bundle: PLUGIN_NAME }, () => (
    <NewApiSettingsPage client={client} />
  ))
  if (client.effect) client.effect(register, 'newapi.settings')
  else register()
  registerMediaViews(client as never)
}
