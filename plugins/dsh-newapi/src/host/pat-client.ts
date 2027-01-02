/**
 * Standard QuantumNous/new-api User-Plane PAT HTTP Client.
 *
 * Pitfalls handled:
 * 1. Always sends both `Authorization: Bearer <pat>` and `New-Api-User: <digits>` headers
 *    on every `/api/*` endpoint (including `/api/pricing` for login-gated pricing pages).
 * 2. Normalizes `baseUrl` by stripping trailing slashes, accidental `/v1`, or `/api` suffixes.
 * 3. Handles both New API 1-indexed paginated `{ data: { items: Token[], total } }` AND
 *    legacy One API / Sub2API 0-indexed `{ data: Token[] }` responses on `/api/token/`,
 *    preferring `/api/token/search?keyword=` first so >100 tokens never hide `dsh-auto-<group>`.
 * 4. Handles upstream `POST /api/token/` returning `{ success: true }` without `data.key`
 *    by re-querying `/api/token/search` immediately after creation to capture the plaintext key.
 * 5. Reports PAT scope grants (see ../access.ts): each scoped request emits granted / denied,
 *    and a 401 emits expired / invalid, so the UI can name the exact missing permission.
 */

import { scopeFromDeniedMessage, scopeLabel, type AccessEvent, type AccessScope } from '../access.js'

export function parseRetryAfterMs(raw: string | null | undefined, now = Date.now()): number | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  let ms: number | undefined
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) ms = Number(trimmed) * 1000
  else {
    const at = Date.parse(trimmed)
    if (Number.isFinite(at)) ms = at - now
  }
  return ms !== undefined && Number.isFinite(ms) && ms > 0 ? Math.ceil(ms) : undefined
}

export interface NewApiStatusData {
  system_name?: string
  quota_per_unit?: number
  display_in_currency?: boolean
  usd_exchange_rate?: number
  price?: number
}

export interface NewApiUserSelfData {
  id: number
  username?: string
  display_name?: string
  quota: number
  used_quota: number
  group?: string
}

export interface NewApiGroupDescriptor {
  desc: string
  ratio?: number
}

export interface NewApiRawPricingItem {
  model_name: string
  quota_type?: number
  model_ratio?: number
  completion_ratio?: number
  model_price?: number
  cache_ratio?: number
  create_cache_ratio?: number
  enable_groups?: string[]
  supported_endpoint_types?: string[]
  description?: string
  tags?: string
  /** Expression-based billing (QuantumNous/new-api pkg/billingexpr). */
  billing_mode?: string
  billing_expr?: string
  billing_expr_redacted?: boolean
  /** Upstream QuantumNous/new-api #5931 metadata fields */
  function_tags?: string | string[]
  max_prompt_tokens?: number
  max_completion_tokens?: number
  /** NearToken / Sub2API extended metadata fields */
  context_window?: number
  context_length?: number
  max_tokens?: number
  input_modalities?: string[]
  reasoning_levels?: string[]
}

export interface NewApiPricingResponse {
  success?: boolean
  message?: string
  data: NewApiRawPricingItem[]
  group_ratio?: Record<string, number>
  usable_group?: Record<string, string>
  cache_ratio?: Record<string, number>
  auto_groups?: string[]
}

export interface NewApiTokenRecord {
  id: number
  name: string
  key?: string
  status: number
  group?: string
  unlimited_quota?: boolean
  expired_time?: number
  remain_quota?: number
  model_limits_enabled?: boolean
}

export interface CreateManagedTokenPayload {
  name: string
  group: string
  unlimited_quota: true
  expired_time: -1
  remain_quota: 0
  model_limits_enabled: false
}

export class NewApiError extends Error {
  readonly status?: number
  readonly code: string
  readonly retryAfterMs?: number
  /** Set when code is PAT_SCOPE_DENIED. */
  readonly scope?: AccessScope

  constructor(message: string, code = 'NEWAPI_PAT_ERROR', status?: number, retryAfterMs?: number, scope?: AccessScope) {
    super(message)
    this.name = 'NewApiError'
    this.code = code
    this.status = status
    this.retryAfterMs = retryAfterMs
    this.scope = scope
  }
}

const TOKEN_REPLACE_HINT = '然后在「账号维护」中更换访问令牌。'

export function scopeDeniedMessage(scope: AccessScope): string {
  return `访问令牌缺少${scopeLabel(scope, true)}权限（${scope}）。请在 New API 新建勾选该权限的访问令牌，${TOKEN_REPLACE_HINT}`
}

/** Read the machine code New API attaches to auth failures, wherever the envelope puts it. */
function upstreamErrorCode(parsed: any): string | undefined {
  for (const value of [parsed?.code, parsed?.data?.code, parsed?.error?.code]) {
    if (typeof value === 'string' && value) return value
  }
  return undefined
}

function isExpiredAuth(msg: string, upstreamCode?: string): boolean {
  return upstreamCode === 'ACCESS_TOKEN_EXPIRED' || /expired|过期/i.test(msg)
}

/**
 * Old New API auth middleware answers HTTP 200 + `{ success: false }` for a bad PAT.
 * Match invalid/expired tokens and auth-related upstream codes; leave unrelated business errors alone.
 */
function isAuthRejectionEnvelope(msg: string, upstreamCode?: string): boolean {
  if (upstreamCode && /^(ACCESS_TOKEN_|AUTH_)/.test(upstreamCode)) return true
  return /unauthorized|invalid access token|access token has expired|(访问)?令牌(已)?过期|无效(的)?访问令牌|访问令牌无效|未授权/i.test(msg)
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new NewApiError('baseUrl 不能为空', 'INVALID_BASE_URL')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new NewApiError(`无效的站点地址：${trimmed}`, 'INVALID_BASE_URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new NewApiError(`仅支持 http/https 协议：${trimmed}`, 'INVALID_BASE_URL')
  }
  let pathname = parsed.pathname.replace(/\/+$/, '')
  pathname = pathname
    .replace(/\/v1(?:\/chat\/completions|\/models|\/responses|\/messages)?$/i, '')
    .replace(/\/api$/i, '')
  return `${parsed.origin}${pathname}`
}

export function normalizeRelayBaseUrl(rawUrl: string | undefined): string | undefined {
  const trimmed = rawUrl?.trim()
  if (!trimmed) return undefined
  let parsed: URL
  try { parsed = new URL(trimmed) } catch { throw new NewApiError(`无效的模型 API 地址：${trimmed}`, 'INVALID_RELAY_BASE_URL') }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new NewApiError(`模型 API 地址仅支持 http/https：${trimmed}`, 'INVALID_RELAY_BASE_URL')
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') throw new NewApiError('模型 API 地址必须是 http(s) origin，不含路径、查询或凭据', 'INVALID_RELAY_BASE_URL')
  return parsed.origin
}

export function normalizeUserId(userId: string | number): string {
  const raw = String(userId ?? '').trim()
  if (!/^\d+$/.test(raw)) {
    throw new NewApiError(
      `New-Api-User 必须为正整数用户 ID（当前值：${JSON.stringify(raw)}）`,
      'INVALID_USER_ID',
    )
  }
  return raw
}

export function ensureSkPrefix(rawKey: string): string {
  const trimmed = rawKey.trim()
  if (!trimmed) {
    throw new NewApiError('服务端返回的令牌 Key 为空', 'EMPTY_TOKEN_KEY')
  }
  return trimmed.startsWith('sk-') ? trimmed : `sk-${trimmed}`
}

export function isMaskedOrInvalidKey(rawKey: string | undefined | null): boolean {
  if (!rawKey || typeof rawKey !== 'string') return true
  const trimmed = rawKey.trim()
  if (!trimmed) return true
  if (trimmed.includes('*') || trimmed.includes('••') || trimmed.includes('…')) return true
  const bare = trimmed.startsWith('sk-') ? trimmed.slice(3) : trimmed
  return bare.length < 16
}

export interface PatClientOptions {
  baseUrl: string
  relayBaseUrl?: string
  pat: string
  userId: string | number
  fetchImpl?: typeof fetch
  timeoutMs?: number
  userAgent?: string
  /** Receives PAT grant observations; must not throw. */
  onAccess?: (event: AccessEvent) => void
}

export class NewApiClient {
  readonly baseUrl: string
  readonly relayBaseUrl: string
  readonly userId: string
  private readonly pat: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly userAgent?: string
  private readonly onAccess?: (event: AccessEvent) => void

  constructor(options: PatClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl)
    this.relayBaseUrl = normalizeRelayBaseUrl(options.relayBaseUrl) ?? this.baseUrl
    this.userId = normalizeUserId(options.userId)
    const cleanPat = options.pat.trim().replace(/^Bearer\s+/i, '')
    if (!cleanPat) {
      throw new NewApiError('系统访问令牌 (PAT) 不能为空', 'INVALID_PAT')
    }
    this.pat = cleanPat
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? 20_000
    this.userAgent = options.userAgent
    this.onAccess = options.onAccess
  }

  private report(event: AccessEvent): void {
    try { this.onAccess?.(event) } catch {}
  }

  /** Same expired/invalid classification used for HTTP 401 and for HTTP 200 auth envelopes. */
  private rejectPatAuth(path: string, status: number, msg: string, upstreamCode?: string): never {
    const expired = isExpiredAuth(String(msg), upstreamCode)
    this.report({ kind: expired ? 'expired' : 'invalid' })
    throw new NewApiError(
      expired
        ? `访问令牌已过期。请在 New API 新建访问令牌，${TOKEN_REPLACE_HINT}`
        : `${path} 请求失败 (${status}): ${msg}。请确认访问令牌与用户 ID 属于同一账号，必要时${TOKEN_REPLACE_HINT.replace(/^然后/, '')}`,
      expired ? 'PAT_EXPIRED' : 'PAT_AUTH_FAILED',
      status,
    )
  }

  buildManagementHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.pat}`,
      'New-Api-User': this.userId,
      Accept: 'application/json',
      ...extra,
    }
    if (this.userAgent) {
      headers['User-Agent'] = this.userAgent
    }
    return headers
  }

  /** `scope` is the PAT permission New API checks on this route, if any. */
  private async requestJson<T>(
    path: string,
    init: RequestInit = {},
    signal?: AbortSignal,
    scope?: AccessScope,
  ): Promise<T> {
    if (signal?.aborted) {
      throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
    }

    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`
    const timeoutController = new AbortController()
    const timer = setTimeout(
      () => timeoutController.abort(new DOMException('Request timed out', 'TimeoutError')),
      this.timeoutMs,
    )
    const requestSignal = signal
      ? AbortSignal.any([timeoutController.signal, signal])
      : timeoutController.signal

    try {
      const headers = this.buildManagementHeaders(
        init.body
          ? { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) }
          : (init.headers as Record<string, string>),
      )
      const res = await this.fetchImpl(url, {
        ...init,
        redirect: 'manual',
        headers,
        signal: requestSignal,
      })

      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {})
        throw new NewApiError(`接口 ${path} 返回重定向 (HTTP ${res.status})，请检查站点地址是否正确`, 'REDIRECT', res.status)
      }

      const text = await res.text()
      let parsed: any = null
      if (text) {
        try {
          parsed = JSON.parse(text)
        } catch {
          throw new NewApiError(
            `接口 ${path} 返回非 JSON 响应 (HTTP ${res.status})`,
            res.status >= 500 ? 'UPSTREAM_5XX' : 'INVALID_JSON',
            res.status,
          )
        }
      }

      if (!res.ok) {
        const msg = parsed?.message || parsed?.error?.message || `HTTP ${res.status}`
        const upstreamCode = upstreamErrorCode(parsed)
        if (res.status === 401) {
          this.rejectPatAuth(path, 401, msg, upstreamCode)
        }
        if (res.status === 403) {
          // Named-scope wording, or ACCESS_TOKEN_SCOPE_DENIED with the route scope as fallback.
          // Proxy/WAF and other business 403s must not be reported as a missing required scope.
          const denied = scopeFromDeniedMessage(msg)
            ?? (upstreamCode === 'ACCESS_TOKEN_SCOPE_DENIED' ? scope : undefined)
          if (denied) {
            this.report({ kind: 'denied', scope: denied })
            throw new NewApiError(scopeDeniedMessage(denied), 'PAT_SCOPE_DENIED', 403, undefined, denied)
          }
        }
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'))
        const code =
          res.status === 429
            ? 'RATE_LIMIT'
            : res.status === 401 || res.status === 403
              ? 'PAT_AUTH_FAILED'
              : res.status === 404
                ? 'ENDPOINT_NOT_FOUND'
                : res.status >= 500
                  ? 'UPSTREAM_5XX'
                  : 'HTTP_ERROR'
        throw new NewApiError(`${path} 请求失败 (${res.status}): ${msg}`, code, res.status, retryAfterMs)
      }

      if (parsed && parsed.success === false) {
        const msg = parsed.message || parsed.error?.message || '未知原因'
        const upstreamCode = upstreamErrorCode(parsed)
        if (isAuthRejectionEnvelope(String(msg), upstreamCode)) {
          this.rejectPatAuth(path, res.status, String(msg), upstreamCode)
        }
        throw new NewApiError(
          `${path} 业务错误: ${parsed.message || '未知原因'}`,
          'API_BUSINESS_ERROR',
          res.status,
        )
      }

      // Anonymous routes (/api/status, /api/notice) never check the token, so only scoped
      // successes count as evidence about it.
      if (scope) this.report({ kind: 'granted', scope })
      return parsed as T
    } catch (err) {
      if (err instanceof NewApiError) throw err
      const isAbort =
        (err as Error)?.name === 'AbortError' ||
        (err as Error)?.name === 'TimeoutError' ||
        requestSignal.aborted
      throw new NewApiError(
        `${path} 网络请求异常: ${(err as Error)?.message || String(err)}`,
        isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      )
    } finally {
      clearTimeout(timer)
    }
  }

  async getStatus(signal?: AbortSignal): Promise<NewApiStatusData> {
    const res = await this.requestJson<{ data?: NewApiStatusData }>('/api/status', {}, signal)
    return res.data ?? {}
  }

  async getNotice(signal?: AbortSignal): Promise<string> {
    try {
      const res = await this.requestJson<{ data?: unknown }>('/api/notice', {}, signal)
      return typeof res.data === 'string' ? res.data : ''
    } catch (err) {
      if (err instanceof NewApiError && err.status === 404) return ''
      throw err
    }
  }

  async getUserSelf(signal?: AbortSignal): Promise<NewApiUserSelfData> {
    const res = await this.requestJson<{ data?: NewApiUserSelfData }>('/api/user/self', {}, signal, 'profile:read')
    if (!res.data || typeof res.data.quota !== 'number') {
      throw new NewApiError('/api/user/self 未返回有效账户额度字段', 'INVALID_SELF_DATA')
    }
    return res.data
  }

  async getUserGroups(signal?: AbortSignal): Promise<Record<string, NewApiGroupDescriptor> | null> {
    try {
      const res = await this.requestJson<{ data?: Record<string, unknown> }>(
        '/api/user/self/groups',
        {},
        signal,
        'profile:read',
      )
      if (!res.data || typeof res.data !== 'object') return null
      const out: Record<string, NewApiGroupDescriptor> = {}
      for (const [groupName, val] of Object.entries(res.data)) {
        if (typeof val === 'string') {
          out[groupName] = { desc: val }
        } else if (val && typeof val === 'object') {
          const obj = val as Record<string, unknown>
          out[groupName] = {
            desc: typeof obj.desc === 'string' ? obj.desc : typeof obj.name === 'string' ? obj.name : '',
            ratio: typeof obj.ratio === 'number' ? obj.ratio : undefined,
          }
        }
      }
      return out
    } catch (err) {
      if (err instanceof NewApiError && err.status === 404) {
        return null
      }
      throw err
    }
  }

  async getPricing(signal?: AbortSignal): Promise<NewApiPricingResponse> {
    const res = await this.requestJson<NewApiPricingResponse>('/api/pricing', {}, signal)
    const list = Array.isArray(res?.data) ? res.data : []
    return {
      ...res,
      data: list,
      group_ratio: res?.group_ratio ?? {},
      usable_group: res?.usable_group ?? {},
      cache_ratio: res?.cache_ratio ?? {},
    }
  }

  static extractTokenList(payload: unknown): NewApiTokenRecord[] {
    if (!payload || typeof payload !== 'object') return []
    const root = payload as Record<string, unknown>
    const data = root.data
    if (Array.isArray(data)) return data as NewApiTokenRecord[]
    if (data && typeof data === 'object') {
      const nested = data as Record<string, unknown>
      if (Array.isArray(nested.items)) return nested.items as NewApiTokenRecord[]
      if (Array.isArray(nested.data)) return nested.data as NewApiTokenRecord[]
      if (Array.isArray(nested.list)) return nested.list as NewApiTokenRecord[]
    }
    if (Array.isArray(root.items)) return root.items as NewApiTokenRecord[]
    return []
  }

  /** List the first token page. rc.51 orders it by id desc and does not apply SearchRateLimit here. */
  async listTokensPage(page = 1, size = 100, signal?: AbortSignal): Promise<NewApiTokenRecord[]> {
    const res = await this.requestJson<unknown>(`/api/token/?p=${page}&size=${size}`, {}, signal, 'api_key:read')
    return NewApiClient.extractTokenList(res)
  }

  /**
   * Find exact-name tokens through the unthrottled newest-first list first.
   * The search endpoint is only a fallback for tokens outside the first page;
   * apart from an absent endpoint (404), HTTP failures intentionally propagate.
   */
  async findTokensByName(exactName: string, signal?: AbortSignal): Promise<NewApiTokenRecord[]> {
    const matched = new Map<number, NewApiTokenRecord>()
    const collect = (items: NewApiTokenRecord[]) => {
      for (const item of items) {
        if (item && item.name === exactName) matched.set(item.id, item)
      }
    }

    const page1Items = await this.listTokensPage(1, 100, signal)
    collect(page1Items)
    if (matched.size > 0) return [...matched.values()]

    try {
      const searchRes = await this.requestJson<unknown>(
        `/api/token/search?keyword=${encodeURIComponent(exactName)}&token=`,
        {},
        signal,
        'api_key:read',
      )
      collect(NewApiClient.extractTokenList(searchRes))
      return [...matched.values()]
    } catch (err) {
      if (!(err instanceof NewApiError && err.status === 404)) throw err
    }

    try {
      const page0Res = await this.listTokensPage(0, 100, signal)
      collect(page0Res)
    } catch (err) {
      if (!(err instanceof NewApiError && err.status === 404)) throw err
    }
    return [...matched.values()]
  }

  async getTokenKey(id: number, signal?: AbortSignal): Promise<string | undefined> {
    const res = await this.requestJson<{ data?: { key?: string }; key?: string }>(`/api/token/${id}/key`, { method: 'POST' }, signal, 'api_key:reveal')
    const key = typeof res?.data?.key === 'string' ? res.data.key : typeof res?.key === 'string' ? res.key : undefined
    return key && !isMaskedOrInvalidKey(key) ? ensureSkPrefix(key) : undefined
  }

  async createGroupToken(group: string, tokenName: string, signal?: AbortSignal): Promise<string> {
    const payload: CreateManagedTokenPayload = {
      name: tokenName,
      group,
      unlimited_quota: true,
      expired_time: -1,
      remain_quota: 0,
      model_limits_enabled: false,
    }

    const createRes = await this.requestJson<{
      data?: { key?: string } | string
      key?: string
    }>(
      '/api/token/',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      signal,
      'api_key:write',
    )

    const directKey =
      typeof createRes?.data === 'string'
        ? createRes.data
        : typeof createRes?.data?.key === 'string'
          ? createRes.data.key
          : typeof createRes?.key === 'string'
            ? createRes.key
            : undefined

    if (directKey && !isMaskedOrInvalidKey(directKey)) {
      return ensureSkPrefix(directKey)
    }

    const candidates = await this.findTokensByName(tokenName, signal)
    const valid = candidates
      .filter((t) => t.status === 1 && (!t.group || t.group === group))
      .sort((a, b) => b.id - a.id)

    for (const item of valid) {
      if (!isMaskedOrInvalidKey(item.key)) return ensureSkPrefix(item.key!)
      const revealed = await this.getTokenKey(item.id, signal)
      if (revealed) return revealed
    }

    throw new NewApiError(
      `已在站点创建或发现分组令牌 ${tokenName}，但站点开启了令牌列表脱敏，接口无法读取明文 Key。请关闭站点令牌脱敏，或检查个人访问令牌是否具备 api_key:reveal 权限；处理后回到设置页重新同步。`,
      'MASKED_TOKEN_KEY',
    )
  }
}
