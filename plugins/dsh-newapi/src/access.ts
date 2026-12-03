/**
 * Personal access token (PAT) permission registry, shared by host and client.
 *
 * New API PATs carry fine-grained scopes (upstream `middleware/access_token_routes.go`), and a
 * PAT cannot read its own grants or expiry: `/api/user/access_tokens*` is session-only. The
 * plugin therefore learns grants by observation. Every scoped request reports `granted` or
 * `denied`; a 401 reports an expired or invalid token. The result is stored per site and reset
 * when the token is replaced.
 *
 * To add a feature that needs more access (for example usage analysis through `usage:read`):
 *   1. register the scope in ACCESS_SCOPES, worded like the New API "create access token" dialog;
 *   2. add an ACCESS_FEATURES entry with `required: false`;
 *   3. pass that scope to `NewApiClient.requestJson` so its grant is recorded;
 *   4. set `released: true` only once a user-facing entry exists. Unreleased features stay out of
 *      the token guide and the README.
 * Optional features must degrade on `denied` (hide the entry, point at token replacement) and
 * must never fail the site sync. Only `required` scopes may block a sync.
 */

export type AccessScope = 'profile:read' | 'api_key:read' | 'api_key:write' | 'api_key:reveal' | 'usage:read'

export interface Localized { zh: string; en: string }

export interface AccessScopeSpec {
  /** Permission row in the New API dialog, e.g. "API 密钥". */
  area: Localized
  /** Checkbox inside that row, e.g. "查看完整密钥". */
  action: Localized
}

export const ACCESS_SCOPES: Readonly<Record<AccessScope, AccessScopeSpec>> = {
  'profile:read': { area: { zh: '个人资料', en: 'Profile' }, action: { zh: '查看', en: 'View' } },
  'api_key:read': { area: { zh: 'API 密钥', en: 'API keys' }, action: { zh: '查看', en: 'View' } },
  'api_key:write': { area: { zh: 'API 密钥', en: 'API keys' }, action: { zh: '编辑', en: 'Edit' } },
  'api_key:reveal': { area: { zh: 'API 密钥', en: 'API keys' }, action: { zh: '查看完整密钥', en: 'View full key' } },
  'usage:read': { area: { zh: '用量', en: 'Usage' }, action: { zh: '查看', en: 'View' } },
}

export type AccessFeatureId = 'account-sync' | 'group-keys' | 'usage-insights'

export interface AccessFeatureSpec {
  id: AccessFeatureId
  scopes: readonly AccessScope[]
  /** Required features block sync when denied; optional ones only hide their entry. */
  required: boolean
  /** Whether a user-facing entry exists. Unreleased features are hidden everywhere in the UI. */
  released: boolean
  purpose: Localized
}

export const ACCESS_FEATURES: readonly AccessFeatureSpec[] = [
  {
    id: 'account-sync', scopes: ['profile:read'], required: true, released: true,
    purpose: { zh: '读取账户、余额和可用分组', en: 'Read the account, balance and available groups' },
  },
  {
    id: 'group-keys', scopes: ['api_key:read', 'api_key:write', 'api_key:reveal'], required: true, released: true,
    purpose: { zh: '创建或复用分组令牌，并读取明文密钥', en: 'Create or reuse group tokens and read their keys' },
  },
  {
    // Reserved: lets DSH read call logs and usage statistics. No entry yet.
    id: 'usage-insights', scopes: ['usage:read'], required: false, released: false,
    purpose: { zh: '读取调用日志与用量统计，供 DSH 分析用量', en: 'Read call logs and usage statistics for DSH to analyze' },
  },
]

export type ScopeGrant = 'granted' | 'denied'
export type TokenProblem = 'expired' | 'invalid'

export interface SiteAccessState {
  scopes: Partial<Record<AccessScope, { grant: ScopeGrant; at: number }>>
  /** Set by a 401 on any account request; cleared by the next successful one. */
  tokenProblem?: TokenProblem
  checkedAt?: number
}

export type AccessEvent =
  | { kind: 'granted' | 'denied'; scope: AccessScope }
  | { kind: TokenProblem }

export function isAccessScope(value: unknown): value is AccessScope {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ACCESS_SCOPES, value)
}

export function requiredScopes(): AccessScope[] {
  return [...new Set(ACCESS_FEATURES.filter(feature => feature.required).flatMap(feature => feature.scopes))]
}

/** Features listed in the token guide: required ones first, then released optional ones. */
export function guideFeatures(): AccessFeatureSpec[] {
  return ACCESS_FEATURES.filter(feature => feature.released)
    .sort((a, b) => Number(b.required) - Number(a.required))
}

export function missingRequiredScopes(state: SiteAccessState | undefined): AccessScope[] {
  if (!state) return []
  return requiredScopes().filter(scope => state.scopes[scope]?.grant === 'denied')
}

export function requiredAccessConfirmed(state: SiteAccessState | undefined): boolean {
  return Boolean(state) && !state!.tokenProblem && requiredScopes().every(scope => state!.scopes[scope]?.grant === 'granted')
}

/** For optional features: 'unknown' means not tried yet with the current token. */
export function featureAccess(state: SiteAccessState | undefined, id: AccessFeatureId): 'available' | 'denied' | 'unknown' {
  const feature = ACCESS_FEATURES.find(row => row.id === id)
  if (!feature || !state || state.tokenProblem) return 'unknown'
  if (feature.scopes.some(scope => state.scopes[scope]?.grant === 'denied')) return 'denied'
  return feature.scopes.every(scope => state.scopes[scope]?.grant === 'granted') ? 'available' : 'unknown'
}

/** Pure reducer so the host can persist the result and the client can be tested against it. */
export function applyAccessEvent(state: SiteAccessState | undefined, event: AccessEvent, now = Date.now()): SiteAccessState {
  const next: SiteAccessState = { scopes: { ...(state?.scopes ?? {}) }, tokenProblem: state?.tokenProblem, checkedAt: now }
  if (event.kind === 'granted' || event.kind === 'denied') next.scopes[event.scope] = { grant: event.kind, at: now }
  if (event.kind === 'granted') delete next.tokenProblem
  if (event.kind === 'expired' || event.kind === 'invalid') next.tokenProblem = event.kind
  if (!next.tokenProblem) delete next.tokenProblem
  return next
}

export function sameAccessState(a: SiteAccessState | undefined, b: SiteAccessState | undefined): boolean {
  const view = (state: SiteAccessState | undefined) => JSON.stringify({
    p: state?.tokenProblem ?? null,
    s: Object.entries(state?.scopes ?? {}).map(([scope, row]) => [scope, row?.grant]).sort(),
  })
  return view(a) === view(b)
}

export function scopeLabel(scope: AccessScope, zh: boolean): string {
  const spec = ACCESS_SCOPES[scope]
  return zh ? `${spec.area.zh}「${spec.action.zh}」` : `${spec.area.en} "${spec.action.en}"`
}

/** Group scopes by dialog row, keeping first-seen order: [{ area, actions, scopes }]. */
export function scopesByArea(scopes: readonly AccessScope[], zh: boolean): Array<{ area: string; actions: string[]; scopes: AccessScope[] }> {
  const rows = new Map<string, { area: string; actions: string[]; scopes: AccessScope[] }>()
  for (const scope of scopes) {
    const spec = ACCESS_SCOPES[scope]
    const area = zh ? spec.area.zh : spec.area.en
    const row = rows.get(area) ?? { area, actions: [], scopes: [] }
    row.actions.push(zh ? spec.action.zh : spec.action.en)
    row.scopes.push(scope)
    rows.set(area, row)
  }
  return [...rows.values()]
}

const SCOPE_DENIED_PATTERN = /lacks the required permission:\s*([a-z_]+:[a-z_]+)/i

/** Pull the scope out of New API's ACCESS_TOKEN_SCOPE_DENIED message, if it is one we know. */
export function scopeFromDeniedMessage(message: unknown): AccessScope | undefined {
  if (typeof message !== 'string') return undefined
  const scope = SCOPE_DENIED_PATTERN.exec(message)?.[1]?.toLowerCase()
  return isAccessScope(scope) ? scope : undefined
}
