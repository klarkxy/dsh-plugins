/** Shared host/client contracts for the New API account manager. */

import type { SiteAccessState } from './access.js'
import type { MediaServiceKind, NonChatDefaults, NonChatModelItem } from './media-protocol.js'

export const PLUGIN_ID = 'dsh-newapi'
export const PLUGIN_ROOT_CLASS = 'dsh-newapi-root'
export const DEFAULT_PROVIDER_PREFIX = 'newapi'

export type ReasoningEffortLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type SupportedModality = 'text' | 'image'

export interface ManualModelMeta {
  contextWindow?: number
  maxOutputTokens?: number
  inputModalities?: SupportedModality[]
  reasoning?: boolean
  reasoningEfforts?: ReasoningEffortLevel[]
  toolCall?: boolean
  /** Manual non-chat capability tags; undefined means automatic classification, [] explicitly hides non-chat use. */
  nonChatCapabilities?: MediaServiceKind[]
}

export type GroupTokenStatus = 'unknown' | 'ready' | 'missing' | 'invalid'

export interface StoredGroupProvider {
  group: string
  /** Stable pi-ai provider route key for this site × group. */
  providerId: string
  /** Stable credential reference name holding the sk- key. */
  credentialRef: string
  enabled: boolean
  tokenStatus: GroupTokenStatus
  lastError?: string
  createdAt: number
  updatedAt: number
}

export interface StoredSiteRecord {
  id: string
  /** Stable site identity prefix retained for catalog snapshots; generated routes are per group. */
  providerId: string
  baseUrl: string
  relayBaseUrl?: string
  userId: string
  alias?: string
  disabledModels: string[]
  modelMeta: Record<string, ManualModelMeta>
  groupProviders: Record<string, StoredGroupProvider>
  enabled: boolean
  createdAt: number
  updatedAt: number
  lastSyncAt?: number
  lastError?: string
  /** PAT grants observed with the current token; reset when the token is replaced. */
  access?: SiteAccessState
}

export interface PluginConfig {
  syncIntervalMinutes: number
  defaultContextWindow: number
  defaultMaxOutputTokens: number
}

/** How New API bills this model: legacy ratio/per-call or a `billing_expr` expression. */
export type BillingMode = 'ratio' | 'tiered_expr'

/**
 * What the catalog knows about an expression-billed model's price:
 * - `fixed`: expression reduces to one list price (token rates or per-call).
 * - `dynamic`: price depends on request shape (context length, time window, params).
 * - `unavailable`: expression was not disclosed, so no list price can be derived.
 */
export type ExpressionPricingState = 'fixed' | 'dynamic' | 'unavailable'

export interface NormalizedGroupPricing {
  group: string
  description: string
  groupRatio: number
  quotaType: 0 | 1
  /** Defaults to `ratio` when omitted (legacy rows and cached snapshots). */
  billingMode?: BillingMode
  /** Present only for `billingMode: 'tiered_expr'` rows. */
  expressionState?: ExpressionPricingState
  inputUsdPer1M?: number
  outputUsdPer1M?: number
  cacheReadUsdPer1M?: number
  cacheRatio?: number
  perCallUsd?: number
  badgeLabel: string
}

export interface MergedModelCatalogItem {
  siteId: string
  providerId: string
  bareModel: string
  displayName: string
  supportedEndpointTypes: string[]
  groups: NormalizedGroupPricing[]
  contextWindow: number
  maxOutputTokens?: number
  inputModalities: SupportedModality[]
  toolCall: boolean
  reasoning: boolean
  reasoningEfforts: ReasoningEffortLevel[]
  metadataSource: 'modelMeta' | 'configOverride' | 'newapi' | 'models.dev' | 'default'
}

export interface AccountBalanceSnapshot {
  siteId: string
  username?: string
  defaultGroup: string
  quota: number
  usedQuota: number
  quotaPerUnit: number
  displayInCurrency: boolean
  balanceUsd: number
  usedUsd: number
  updatedAt: number
}

export type ChangeEventKind = 'pricing_changed' | 'group_catalog_changed' | 'model_catalog_changed' | 'announcement_changed'
export type AlertSeverity = 'silent' | 'active'

export interface ChangelogEvent {
  id: string
  siteId: string
  siteName: string
  timestamp: number
  kind: ChangeEventKind
  severity: AlertSeverity
  summary: string
  details: Record<string, unknown>
}

export interface GroupRuntimeView {
  name: string
  description: string
  ratio: number
  /** False when the group is no longer in the site's usable groups; its ratio is then unknown. */
  available?: boolean
  enabled: boolean
  providerId?: string
  credentialRef?: string
  tokenStatus: GroupTokenStatus
  lastError?: string
}

export interface SiteStateSnapshot {
  siteId: string
  siteName: string
  providerId: string
  baseUrl: string
  relayBaseUrl?: string
  patMasked?: string
  userId: string
  enabled: boolean
  groups: GroupRuntimeView[]
  catalog: {
    siteId: string
    providerId: string
    usableGroups: Array<{ name: string; ratio: number; description: string }>
    models: MergedModelCatalogItem[]
    nonChatModels?: NonChatModelItem[]
  }
  modelsDevCoverage: { totalChatModels: number; matched: number }
  syncStatus: 'idle' | 'syncing' | 'error'
  noticeText?: string
  usingOfflineSnapshot?: boolean
  online?: boolean
  lastSyncAt?: number
  lastError?: string
  balance?: AccountBalanceSnapshot
  access?: SiteAccessState
  disabledModels: string[]
  modelMeta: Record<string, ManualModelMeta>
}

export interface NewapiStateSnapshot {
  sites: SiteStateSnapshot[]
  activeAlerts: ChangelogEvent[]
  /** Whether the host llm runtime is mounted and accepting adapter registrations. */
  piAiAvailable: boolean
  /** Global default non-chat services (image, TTS, STT, video). */
  nonChatDefaults?: NonChatDefaults
}

export function slugifySiteId(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-') || 'site'
}

export function toProviderRouteId(siteId: string): string {
  return `${DEFAULT_PROVIDER_PREFIX}-${slugifySiteId(siteId)}`
}

export type NewapiSite = StoredSiteRecord
export type ModelMetaOverride = ManualModelMeta

export function maskSecret(secret: string): string {
  const trimmed = secret.trim()
  if (trimmed.length <= 12) return '****'
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`
}
