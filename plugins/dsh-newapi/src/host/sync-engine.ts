import type {
  BillingMode,
  ExpressionPricingState,
  ManualModelMeta,
  MergedModelCatalogItem,
  NormalizedGroupPricing,
  ReasoningEffortLevel,
  SupportedModality,
} from '../protocol.js'
import { parseBillingExpr } from '../billing-expr.js'
import { formatCompactUsd } from '../pricing-format.js'
import type {
  NewApiGroupDescriptor,
  NewApiPricingResponse,
  NewApiRawPricingItem,
} from './pat-client.js'
import type { ModelsDevCatalog } from './models-dev.js'

/** New API base unit: model_ratio 1.0 === $2.00 / 1M prompt tokens */
export const NEW_API_BASE_USD_PER_1M = 2.0

const CHAT_ENDPOINT_TYPES = new Set([
  'openai',
  'anthropic',
  'gemini',
])

const NON_CHAT_MODEL_PATTERN =
  /(?:^|[-_/])(?:text-embedding|embedding|bge-|rerank|whisper|tts|asr|transcribe|dall-e|midjourney|mj-|flux-|stable-diffusion|sdxl|veo-|sora-|kling-|suno|chirp)(?:$|[-_/:0-9])/i

const VALID_REASONING_EFFORTS = new Set<ReasoningEffortLevel>([
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
])

function roundUsd(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000
  if (rounded === 0 && value > 0) return value
  return rounded
}

export { formatCompactUsd } from '../pricing-format.js'

/**
 * Re-apply the UI override tier to one already-merged catalog item. Used when the catalog
 * cannot be rebuilt (no stored pricing input and no site snapshot): a saved override must
 * still show up at once instead of waiting for the next sync. Mirrors the `modelMeta` tier
 * of {@link buildMergedCatalog}; clearing an override needs the base merge, so it is left to
 * a rebuild.
 */
export function applyManualModelMeta(item: MergedModelCatalogItem, meta: ManualModelMeta | undefined): MergedModelCatalogItem {
  if (!meta) return item
  const reasoning = meta.reasoning ?? item.reasoning
  return {
    ...item,
    contextWindow: meta.contextWindow ?? item.contextWindow,
    maxOutputTokens: meta.maxOutputTokens ?? item.maxOutputTokens,
    inputModalities: meta.inputModalities ?? item.inputModalities,
    toolCall: meta.toolCall ?? item.toolCall,
    reasoning,
    reasoningEfforts: reasoning
      ? meta.reasoningEfforts ?? (item.reasoningEfforts.length > 0 ? item.reasoningEfforts : ['low', 'medium', 'high'])
      : [],
    metadataSource: 'modelMeta',
  }
}

function usableRate(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function formatUsdOrDash(value: number | undefined): string {
  return value === undefined ? '—' : formatCompactUsd(value)
}

export function formatGroupBadgeLabel(pricing: {
  group: string
  groupRatio: number
  quotaType: 0 | 1
  billingMode?: BillingMode
  expressionState?: ExpressionPricingState
  inputUsdPer1M?: number
  outputUsdPer1M?: number
  cacheReadUsdPer1M?: number
  perCallUsd?: number
}): string {
  const ratioStr = `${Number(pricing.groupRatio.toFixed(3))}x`
  const hasCacheCharge = (pricing.cacheReadUsdPer1M ?? 0) > 0
  if (pricing.groupRatio === 0) {
    return pricing.quotaType === 1
      ? `${pricing.group} · 免费/次`
      : `${pricing.group} · ${ratioStr} · 免费`
  }
  if (pricing.billingMode === 'tiered_expr') {
    if (pricing.expressionState === 'dynamic') return `${pricing.group} · ${ratioStr} · 动态计价`
    if (pricing.expressionState === 'unavailable') return `${pricing.group} · ${ratioStr} · 未公开计价`
    if (pricing.quotaType === 1) {
      if (pricing.perCallUsd === 0) return `${pricing.group} · 免费/次`
      if (pricing.perCallUsd === undefined) return `${pricing.group} · ${ratioStr}`
      return `${pricing.group} · ${ratioStr} · ${formatCompactUsd(pricing.perCallUsd)}/次`
    }
    if (pricing.inputUsdPer1M === 0 && pricing.outputUsdPer1M === 0 && !hasCacheCharge) {
      return `${pricing.group} · ${ratioStr} · 免费`
    }
    if (pricing.inputUsdPer1M === undefined && pricing.outputUsdPer1M === undefined) {
      return `${pricing.group} · ${ratioStr}`
    }
    return `${pricing.group} · ${ratioStr} · ${formatUsdOrDash(pricing.inputUsdPer1M)}/${formatUsdOrDash(pricing.outputUsdPer1M)}`
  }
  if (pricing.quotaType === 1) {
    if (pricing.perCallUsd === 0) {
      return `${pricing.group} · 免费/次`
    }
    if (pricing.perCallUsd === undefined) return pricing.group
    return `${pricing.group} · ${formatCompactUsd(pricing.perCallUsd)}/次`
  }
  if (pricing.inputUsdPer1M === 0 && pricing.outputUsdPer1M === 0 && !hasCacheCharge) {
    return `${pricing.group} · ${ratioStr} · 免费`
  }
  if (pricing.inputUsdPer1M === undefined && pricing.outputUsdPer1M === undefined) {
    return `${pricing.group} · ${ratioStr}`
  }
  return `${pricing.group} · ${ratioStr} · ${formatUsdOrDash(pricing.inputUsdPer1M)}/${formatUsdOrDash(pricing.outputUsdPer1M)}`
}
export function isChatCapablePricingItem(item: NewApiRawPricingItem): boolean {
  const name = item.model_name?.trim()
  if (!name) return false
  if (NON_CHAT_MODEL_PATTERN.test(name)) return false

  if (Array.isArray(item.supported_endpoint_types) && item.supported_endpoint_types.length > 0) {
    return item.supported_endpoint_types.some((t) =>
      CHAT_ENDPOINT_TYPES.has(String(t).toLowerCase()),
    )
  }
  return true
}

/**
 * Compute USD pricing for one `(model, group)` pair aligned with QuantumNous/new-api billing source:
 * - quota_type === 0 (per-token):
 *   input ($/1M) = model_ratio * 2 * R_g
 *   output ($/1M) = model_ratio * (completion_ratio ?? 1) * 2 * R_g
 *   cacheRead ($/1M) = input * cache_ratio (when disclosed)
 * - quota_type === 1 (per-call):
 *   perCall ($/call) = model_price * R_g
 */
export function computeGroupPricing(params: {
  group: string
  description: string
  groupRatio: number
  item: NewApiRawPricingItem
  topLevelCacheRatios?: Record<string, number>
}): NormalizedGroupPricing {
  const { group, description, groupRatio, item, topLevelCacheRatios } = params
  const quotaType: 0 | 1 = item.quota_type === 1 ? 1 : 0
  const rg = Number.isFinite(groupRatio) ? groupRatio : 1

  // New API `tiered_expr` billing ignores legacy model_ratio/model_price entirely;
  // settlement evaluates billing_expr and multiplies by the group ratio.
  if (item.billing_mode === 'tiered_expr') {
    return computeExpressionGroupPricing({ group, description, groupRatio: rg, item })
  }

  if (quotaType === 1) {
    const modelPrice = usableRate(item.model_price)
    const perCallUsd = modelPrice === undefined ? undefined : roundUsd(modelPrice * rg)
    return {
      group,
      description,
      groupRatio: rg,
      quotaType: 1,
      billingMode: 'ratio',
      ...(perCallUsd !== undefined ? { perCallUsd } : {}),
      badgeLabel: formatGroupBadgeLabel({
        group,
        groupRatio: rg,
        quotaType: 1,
        perCallUsd,
      }),
    }
  }

  const modelRatio = usableRate(item.model_ratio)
  const completionRatio = usableRate(item.completion_ratio) ?? 1
  const inputUsdPer1M = modelRatio === undefined ? undefined : roundUsd(modelRatio * NEW_API_BASE_USD_PER_1M * rg)
  const outputUsdPer1M = modelRatio === undefined
    ? undefined
    : roundUsd(modelRatio * completionRatio * NEW_API_BASE_USD_PER_1M * rg)

  const rawCacheRatio =
    typeof item.cache_ratio === 'number'
      ? item.cache_ratio
      : typeof topLevelCacheRatios?.[item.model_name] === 'number'
        ? topLevelCacheRatios[item.model_name]
        : undefined

  const cacheRatio =
    typeof rawCacheRatio === 'number' && rawCacheRatio >= 0 ? rawCacheRatio : undefined
  const cacheReadUsdPer1M =
    cacheRatio !== undefined && inputUsdPer1M !== undefined ? roundUsd(inputUsdPer1M * cacheRatio) : undefined

  return {
    group,
    description,
    groupRatio: rg,
    quotaType: 0,
    billingMode: 'ratio',
    ...(inputUsdPer1M !== undefined ? { inputUsdPer1M } : {}),
    ...(outputUsdPer1M !== undefined ? { outputUsdPer1M } : {}),
    cacheRatio,
    cacheReadUsdPer1M,
    badgeLabel: formatGroupBadgeLabel({
      group,
      groupRatio: rg,
      quotaType: 0,
      inputUsdPer1M,
      outputUsdPer1M,
    }),
  }
}

/**
 * Price an expression-billed (`tiered_expr`) model from its disclosed `billing_expr`.
 * Coefficients in v1 expressions are USD per 1M tokens (or USD per request via
 * `fixed()`), and the group ratio multiplies the result just like settlement does.
 */
function computeExpressionGroupPricing(params: {
  group: string
  description: string
  groupRatio: number
  item: NewApiRawPricingItem
}): NormalizedGroupPricing {
  const { group, description, groupRatio, item } = params
  const rg = groupRatio
  const parsed = item.billing_expr_redacted === true
    ? { kind: 'unavailable' as const }
    : parseBillingExpr(item.billing_expr)

  if (parsed.kind === 'per_call') {
    const perCallUsd = roundUsd(parsed.perCallUsd * rg)
    return {
      group,
      description,
      groupRatio: rg,
      quotaType: 1,
      billingMode: 'tiered_expr',
      expressionState: 'fixed',
      perCallUsd,
      badgeLabel: formatGroupBadgeLabel({
        group,
        groupRatio: rg,
        quotaType: 1,
        billingMode: 'tiered_expr',
        expressionState: 'fixed',
        perCallUsd,
      }),
    }
  }

  if (parsed.kind === 'token') {
    const inputUsdPer1M = parsed.inputUsdPer1M === undefined ? undefined : roundUsd(parsed.inputUsdPer1M * rg)
    const outputUsdPer1M = parsed.outputUsdPer1M === undefined ? undefined : roundUsd(parsed.outputUsdPer1M * rg)
    const cacheReadUsdPer1M = parsed.cacheReadUsdPer1M === undefined ? undefined : roundUsd(parsed.cacheReadUsdPer1M * rg)
    return {
      group,
      description,
      groupRatio: rg,
      quotaType: 0,
      billingMode: 'tiered_expr',
      expressionState: 'fixed',
      ...(inputUsdPer1M !== undefined ? { inputUsdPer1M } : {}),
      ...(outputUsdPer1M !== undefined ? { outputUsdPer1M } : {}),
      ...(cacheReadUsdPer1M !== undefined ? { cacheReadUsdPer1M } : {}),
      badgeLabel: formatGroupBadgeLabel({
        group,
        groupRatio: rg,
        quotaType: 0,
        billingMode: 'tiered_expr',
        expressionState: 'fixed',
        inputUsdPer1M,
        outputUsdPer1M,
        cacheReadUsdPer1M,
      }),
    }
  }

  const expressionState: ExpressionPricingState = parsed.kind === 'dynamic' ? 'dynamic' : 'unavailable'
  return {
    group,
    description,
    groupRatio: rg,
    quotaType: 0,
    billingMode: 'tiered_expr',
    expressionState,
    badgeLabel: formatGroupBadgeLabel({
      group,
      groupRatio: rg,
      quotaType: 0,
      billingMode: 'tiered_expr',
      expressionState,
    }),
  }
}
function parseNewApiItemMeta(item: NewApiRawPricingItem): Partial<ManualModelMeta> {
  const out: Partial<ManualModelMeta> = {}

  const ctx = item.context_window ?? item.max_prompt_tokens ?? item.context_length
  if (typeof ctx === 'number' && ctx > 0) {
    out.contextWindow = ctx
  }

  const maxOut = item.max_completion_tokens ?? item.max_tokens
  if (typeof maxOut === 'number' && maxOut > 0) {
    out.maxOutputTokens = maxOut
  }

  if (Array.isArray(item.input_modalities) && item.input_modalities.length > 0) {
    const mods = new Set<SupportedModality>(['text'])
    for (const m of item.input_modalities) {
      if (String(m).toLowerCase().includes('image')) mods.add('image')
    }
    out.inputModalities = [...mods]
  }

  const rawTags = [
    ...(Array.isArray(item.function_tags)
      ? item.function_tags
      : typeof item.function_tags === 'string'
        ? item.function_tags.split(',')
        : []),
    ...(typeof item.tags === 'string' ? item.tags.split(',') : []),
  ]
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)

  if (rawTags.some((t) => t.includes('vision') || t.includes('multimodal') || t.includes('image'))) {
    out.inputModalities = ['text', 'image']
  }
  if (rawTags.some((t) => t.includes('tool') || t.includes('function'))) {
    out.toolCall = true
  }
  if (rawTags.some((t) => t.includes('reason') || t.includes('thinking')) || /(?:^|[-_])(?:reason|reasoner|thinking)(?:$|[-_])/i.test(item.model_name || '')) {
    out.reasoning = true
  }

  if (Array.isArray(item.reasoning_levels) && item.reasoning_levels.length > 0) {
    const efforts = item.reasoning_levels.filter((lvl): lvl is ReasoningEffortLevel =>
      VALID_REASONING_EFFORTS.has(lvl as ReasoningEffortLevel),
    )
    if (efforts.length > 0) {
      out.reasoning = true
      out.reasoningEfforts = efforts
    }
  }

  return out
}

export interface SyncCatalogInput {
  siteId: string
  providerId: string
  userDefaultGroup?: string
  /** Result of GET /api/user/self/groups (null if 404 on older New API) */
  userGroups: Record<string, NewApiGroupDescriptor> | null
  pricing: NewApiPricingResponse
  modelsDev?: ModelsDevCatalog
  configOverrides?: Record<string, ManualModelMeta>
  modelMeta?: Record<string, ManualModelMeta>
  defaultContextWindow?: number
  defaultMaxOutputTokens?: number
}

export interface SyncCatalogResult {
  usableGroups: Array<{ name: string; description: string; ratio: number }>
  models: MergedModelCatalogItem[]
}

/**
 * Execute full catalog intersection (`G_user ∩ enable_groups`), USD conversion,
 * and 5-level metadata priority merge:
 * `modelMeta` (UI volatile) > `configOverrides` > New API fields > `models.dev` > defaults (128k / 8k).
 */
export function buildMergedCatalog(input: SyncCatalogInput): SyncCatalogResult {
  const {
    siteId,
    providerId,
    userDefaultGroup = 'default',
    userGroups,
    pricing,
    modelsDev,
    configOverrides = {},
    modelMeta = {},
    defaultContextWindow = 128_000,
    defaultMaxOutputTokens = 8_192,
  } = input

  const groupRatioMap = pricing.group_ratio ?? {}
  const pricingUsableGroup = pricing.usable_group ?? {}

  // Resolve G_user (user-accessible group set)
  const usableGroupMap = new Map<string, { description: string; ratio: number }>()
  if (userGroups && Object.keys(userGroups).length > 0) {
    for (const [gName, descObj] of Object.entries(userGroups)) {
      if (!gName) continue
      const ratio =
        typeof groupRatioMap[gName] === 'number'
          ? groupRatioMap[gName]
          : typeof descObj.ratio === 'number'
            ? descObj.ratio
            : 1
      usableGroupMap.set(gName, {
        description: descObj.desc || pricingUsableGroup[gName] || gName,
        ratio,
      })
    }
  } else if (Object.keys(pricingUsableGroup).length > 0) {
    for (const [gName, desc] of Object.entries(pricingUsableGroup)) {
      if (!gName) continue
      usableGroupMap.set(gName, {
        description: desc || gName,
        ratio: typeof groupRatioMap[gName] === 'number' ? groupRatioMap[gName] : 1,
      })
    }
  } else {
    // Minimal fallback when both endpoints omit group dictionaries
    usableGroupMap.set(userDefaultGroup, {
      description: userDefaultGroup,
      ratio: typeof groupRatioMap[userDefaultGroup] === 'number' ? groupRatioMap[userDefaultGroup] : 1,
    })
  }

  const usableGroups = [...usableGroupMap.entries()].map(([name, info]) => ({
    name,
    description: info.description,
    ratio: info.ratio,
  }))

  const models: MergedModelCatalogItem[] = []
  const seenModels = new Set<string>()

  for (const item of pricing.data ?? []) {
    if (!isChatCapablePricingItem(item)) continue
    const bareModel = item.model_name.trim()
    if (seenModels.has(bareModel)) continue
    seenModels.add(bareModel)

    // Intersect model.enable_groups with G_user
    const rawEnableGroups =
      Array.isArray(item.enable_groups) && item.enable_groups.length > 0
        ? item.enable_groups
        : [userDefaultGroup]

    const allowedGroups = rawEnableGroups.filter((g) => usableGroupMap.has(g))
    if (allowedGroups.length === 0) continue

    const groupPricings: NormalizedGroupPricing[] = allowedGroups.map((gName) => {
      const gMeta = usableGroupMap.get(gName)!
      return computeGroupPricing({
        group: gName,
        description: gMeta.description,
        groupRatio: gMeta.ratio,
        item,
        topLevelCacheRatios: pricing.cache_ratio,
      })
    })

    // Metadata resolution across 5 priority tiers
    const rawUiOverride = modelMeta[bareModel]
    const uiOverride = rawUiOverride && (
      rawUiOverride.contextWindow !== undefined ||
      rawUiOverride.maxOutputTokens !== undefined ||
      rawUiOverride.inputModalities !== undefined ||
      rawUiOverride.reasoning !== undefined ||
      rawUiOverride.reasoningEfforts !== undefined ||
      rawUiOverride.toolCall !== undefined
    ) ? rawUiOverride : undefined
    const staticOverride = configOverrides[bareModel]
    const gatewayMeta = parseNewApiItemMeta(item)
    const mdLookup = modelsDev?.lookup(bareModel)
    const mdEntry = mdLookup?.entry

    const contextWindow =
      uiOverride?.contextWindow ??
      staticOverride?.contextWindow ??
      gatewayMeta.contextWindow ??
      mdEntry?.contextWindow ??
      defaultContextWindow

    const maxOutputTokens =
      uiOverride?.maxOutputTokens ??
      staticOverride?.maxOutputTokens ??
      gatewayMeta.maxOutputTokens ??
      mdEntry?.maxOutputTokens ??
      defaultMaxOutputTokens

    const inputModalities: SupportedModality[] =
      uiOverride?.inputModalities ??
      staticOverride?.inputModalities ??
      gatewayMeta.inputModalities ??
      mdEntry?.inputModalities ??
      ['text']

    const toolCall =
      uiOverride?.toolCall ??
      staticOverride?.toolCall ??
      gatewayMeta.toolCall ??
      mdEntry?.toolCall ??
      true

    const reasoning =
      uiOverride?.reasoning ??
      staticOverride?.reasoning ??
      gatewayMeta.reasoning ??
      (mdLookup?.inferredReasoningFromSuffix ? true : undefined) ??
      mdEntry?.reasoning ??
      false

    const reasoningEfforts: ReasoningEffortLevel[] = reasoning
      ? uiOverride?.reasoningEfforts ??
        staticOverride?.reasoningEfforts ??
        gatewayMeta.reasoningEfforts ??
        mdEntry?.reasoningEfforts ??
        ['low', 'medium', 'high']
      : []

    const metadataSource: MergedModelCatalogItem['metadataSource'] = uiOverride
      ? 'modelMeta'
      : staticOverride
        ? 'configOverride'
        : gatewayMeta.contextWindow !== undefined ||
            gatewayMeta.maxOutputTokens !== undefined ||
            gatewayMeta.inputModalities !== undefined ||
            gatewayMeta.reasoningEfforts !== undefined
          ? 'newapi'
          : mdEntry
            ? 'models.dev'
            : 'default'

    models.push({
      siteId,
      providerId,
      bareModel,
      displayName: mdEntry?.displayName?.trim() || bareModel,
      supportedEndpointTypes: item.supported_endpoint_types ?? ['openai'],
      groups: groupPricings,
      contextWindow,
      maxOutputTokens,
      inputModalities,
      toolCall,
      reasoning,
      reasoningEfforts,
      metadataSource,
    })
  }

  return {
    usableGroups,
    models,
  }
}