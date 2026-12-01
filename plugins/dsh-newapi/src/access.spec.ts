import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyAccessEvent, featureAccess, guideFeatures, missingRequiredScopes, requiredAccessConfirmed, requiredScopes, scopeFromDeniedMessage,
  type AccessEvent, type AccessScope,
} from './access.js'
import { NewApiClient, NewApiError } from './host/pat-client.js'
import { NewApiRuntime } from './index.js'
import type { NewapiSite } from './protocol.js'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const denied = (scope: string) => json(403, { success: false, message: `The access token lacks the required permission: ${scope}`, code: 'ACCESS_TOKEN_SCOPE_DENIED' })

afterEach(() => { vi.unstubAllGlobals() })

describe('access registry', () => {
  it('requires exactly the scopes the plugin calls and keeps unreleased features out of the guide', () => {
    expect(requiredScopes().sort()).toEqual(['api_key:read', 'api_key:reveal', 'api_key:write', 'profile:read'])
    expect(guideFeatures().flatMap(feature => feature.scopes)).not.toContain('usage:read')
  })

  it('folds observations into per-scope grants and token problems', () => {
    let state = applyAccessEvent(undefined, { kind: 'granted', scope: 'profile:read' }, 1)
    state = applyAccessEvent(state, { kind: 'denied', scope: 'api_key:write' }, 2)
    expect(missingRequiredScopes(state)).toEqual(['api_key:write'])
    expect(requiredAccessConfirmed(state)).toBe(false)
    state = applyAccessEvent(state, { kind: 'expired' }, 3)
    expect(state.tokenProblem).toBe('expired')
    state = applyAccessEvent(state, { kind: 'granted', scope: 'profile:read' }, 4)
    expect(state.tokenProblem).toBeUndefined()
    for (const scope of ['api_key:read', 'api_key:write', 'api_key:reveal'] as AccessScope[]) state = applyAccessEvent(state, { kind: 'granted', scope }, 5)
    expect(requiredAccessConfirmed(state)).toBe(true)
    expect(featureAccess(state, 'usage-insights')).toBe('unknown')
    expect(featureAccess(applyAccessEvent(state, { kind: 'denied', scope: 'usage:read' }), 'usage-insights')).toBe('denied')
  })

  it('reads the scope out of the upstream denial message', () => {
    expect(scopeFromDeniedMessage('The access token lacks the required permission: api_key:reveal')).toBe('api_key:reveal')
    expect(scopeFromDeniedMessage('The access token lacks the required permission: something:else')).toBeUndefined()
  })
})

describe('PAT client access reporting', () => {
  it('reports grants, names a denied scope, and tells expired from invalid tokens', async () => {
    const events: AccessEvent[] = []
    let mode: 'ok' | 'denied' | 'expired' | 'invalid' = 'ok'
    const fetchImpl = async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if (url.pathname === '/api/status') return json(200, { success: true, data: {} })
      if (mode === 'expired') return json(401, { success: false, message: 'Unauthorized, the access token has expired', code: 'ACCESS_TOKEN_EXPIRED' })
      if (mode === 'invalid') return json(401, { success: false, message: 'Unauthorized, invalid access token' })
      if (mode === 'denied') return url.pathname === '/api/token/' ? json(403, { success: false, message: '无权进行此操作' }) : denied('profile:read')
      return json(200, { success: true, data: { id: 1, quota: 1, used_quota: 0 } })
    }
    const client = new NewApiClient({ baseUrl: 'http://newapi.test', pat: 'nap_x', userId: 1, fetchImpl: fetchImpl as never, onAccess: event => events.push(event) })

    await client.getStatus()
    await client.getUserSelf()
    expect(events).toEqual([{ kind: 'granted', scope: 'profile:read' }])

    mode = 'denied'
    const scopeError = await client.getUserSelf().catch(error => error) as NewApiError
    expect(scopeError).toMatchObject({ code: 'PAT_SCOPE_DENIED', scope: 'profile:read', status: 403 })
    expect(scopeError.message).toContain('个人资料「查看」')
    // A localized 403 without the upstream wording still maps to the route's scope.
    expect(await client.listTokensPage().catch(error => error)).toMatchObject({ code: 'PAT_SCOPE_DENIED', scope: 'api_key:read' })

    mode = 'expired'
    expect(await client.getUserSelf().catch(error => error)).toMatchObject({ code: 'PAT_EXPIRED', status: 401 })
    mode = 'invalid'
    expect(await client.getUserSelf().catch(error => error)).toMatchObject({ code: 'PAT_AUTH_FAILED', status: 401 })
    expect(events.slice(1)).toEqual([
      { kind: 'denied', scope: 'profile:read' }, { kind: 'denied', scope: 'api_key:read' }, { kind: 'expired' }, { kind: 'invalid' },
    ])
  })
})

function memoryCredentials() {
  const records = new Map<string, unknown>()
  const refs = new Map<string, string>()
  return {
    async readRecord(key: string) { return records.get(String(key)) as never },
    async modifyRecord(key: string, mutate: (current: unknown) => Promise<unknown>) { const next = await mutate(records.get(String(key))); if (next) records.set(String(key), next); return next as never },
    async deleteRecord(key: string) { records.delete(String(key)) },
    async listRecords() { return [...records.keys()].map(key => ({ key, kind: 'grant' })) as never },
    async resolve(ref: string) { const value = refs.get(String(ref)); return value ? { value, source: 'test' } : undefined },
    async set(ref: string, value: string) { refs.set(String(ref), value) },
    async unset(ref: string) { refs.delete(String(ref)) },
  }
}

async function runtimeWithSite() {
  const user = { providers: {} as Record<string, unknown> }
  const settings = { describe: () => [{ ns: 'llm-pi-ai', revision: 1, user, value: user }], async mutate() {} }
  const ctx = { credentials: memoryCredentials(), get: (name: string) => name === 'settings' ? settings : undefined, logger: { warn() {} } }
  const runtime = new NewApiRuntime(ctx as never, { syncIntervalMinutes: 60, defaultContextWindow: 128000, defaultMaxOutputTokens: 8192 }, await mkdtemp(join(tmpdir(), 'newapi-access-')))
  const site: NewapiSite = { id: 'lab', providerId: 'newapi-lab', baseUrl: 'http://newapi.test', userId: '1', enabled: true, disabledModels: [], modelMeta: {}, groupProviders: {}, createdAt: 1, updatedAt: 1 }
  runtime.state.sites.push(site)
  await runtime.secrets.writePat(site.id, 'nap_old_token_value')
  return { runtime, site }
}

/** New API stand-in where each PAT carries its own scope list. */
function scopedNewApi(grants: Record<string, AccessScope[]>) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.origin === 'https://models.dev') return json(200, {})
    const pat = String((init?.headers as Record<string, string>)?.Authorization ?? '').replace(/^Bearer /, '')
    const has = (scope: AccessScope) => (grants[pat] ?? []).includes(scope)
    if (url.pathname === '/api/status') return json(200, { success: true, data: { quota_per_unit: 500000 } })
    if (url.pathname === '/api/notice') return json(200, { success: true, data: '' })
    if (url.pathname === '/api/pricing') return json(200, { success: true, data: [], group_ratio: { default: 1 }, usable_group: { default: 'Default' } })
    if (url.pathname.startsWith('/api/user/self')) {
      if (!has('profile:read')) return denied('profile:read')
      return url.pathname === '/api/user/self/groups'
        ? json(200, { success: true, data: { default: { desc: 'Default', ratio: 1 } } })
        : json(200, { success: true, data: { id: 1, quota: 1, used_quota: 0, group: 'default' } })
    }
    if (url.pathname === '/api/token/') {
      if (init?.method === 'POST') return has('api_key:write') ? json(200, { success: true, data: { key: 'sk-created-key-00000000' } }) : denied('api_key:write')
      return has('api_key:read') ? json(200, { success: true, data: { items: [] } }) : denied('api_key:read')
    }
    return json(404, { message: 'not found' })
  }
}

describe('runtime access state', () => {
  it('records a missing required scope from sync and shows it in the snapshot', async () => {
    const { runtime } = await runtimeWithSite()
    vi.stubGlobal('fetch', scopedNewApi({ nap_old_token_value: ['api_key:read'] }))
    const result = await runtime.syncSite('lab')
    expect(result.ok).toBe(false)
    const view = runtime.getStateSnapshot().sites[0]
    expect(missingRequiredScopes(view.access)).toEqual(['profile:read'])
    expect(view.lastError).toContain('profile:read')
    runtime.dispose()
  })

  it('keeps the current token when a replacement lacks permissions, and resets grants when one is accepted', async () => {
    const { runtime, site } = await runtimeWithSite()
    vi.stubGlobal('fetch', scopedNewApi({
      nap_old_token_value: ['profile:read'],
      nap_profile_only_value: ['profile:read'],
      nap_complete_value_x: ['profile:read', 'api_key:read', 'api_key:write', 'api_key:reveal'],
    }))
    await runtime.syncSite('lab')
    site.access = applyAccessEvent(site.access, { kind: 'denied', scope: 'api_key:write' })

    await expect(runtime.updateSite({ siteId: 'lab', pat: 'nap_profile_only_value' })).rejects.toThrow('API 密钥「查看」')
    expect(await runtime.secrets.readPat('lab')).toBe('nap_old_token_value')

    await runtime.updateSite({ siteId: 'lab', pat: 'nap_complete_value_x' })
    expect(await runtime.secrets.readPat('lab')).toBe('nap_complete_value_x')
    expect(site.access?.scopes['api_key:write']).toBeUndefined()
    runtime.dispose()
  })

  it('updates access and group error snapshot when enabling a group fails for missing scope', async () => {
    const { runtime } = await runtimeWithSite()
    vi.stubGlobal('fetch', scopedNewApi({ nap_old_token_value: ['profile:read', 'api_key:read'] }))
    expect((await runtime.syncSite('lab')).ok).toBe(true)

    await expect(runtime.setGroupEnabled('lab', 'default', true)).rejects.toThrow('api_key:write')
    const view = runtime.getStateSnapshot().sites[0]
    expect(missingRequiredScopes(view.access)).toEqual(['api_key:write'])
    expect(view.groups.find(group => group.name === 'default')).toMatchObject({ tokenStatus: 'missing' })
    expect(view.groups.find(group => group.name === 'default')?.lastError).toContain('api_key:write')
    runtime.dispose()
  })
})
