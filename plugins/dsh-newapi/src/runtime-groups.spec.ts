import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NewApiRuntime, type SiteCatalogContext } from './index.js'
import type { MergedModelCatalogItem, NewapiSite } from './protocol.js'

const options = { syncIntervalMinutes: 60, defaultContextWindow: 128000, defaultMaxOutputTokens: 8192 }
const userProvider = { displayName: 'Mine', api: 'openai-completions', models: [] }

function memorySettings(missing = false) {
  const user = { providers: { 'my-gateway': userProvider } as Record<string, unknown> }
  const state = { revision: 1, user }
  const mutations: Array<{ ns: string; ops: Array<{ op: string; path: string[]; value?: unknown }>; expectedRevision?: number }> = []
  return {
    mutations,
    user,
    describe: () => missing ? [] : [{ ns: 'llm-pi-ai', revision: state.revision, user, value: user }],
    async mutate(ns: string, ops: Array<{ op: string; path: string[]; value?: unknown }>, expectedRevision?: number) {
      mutations.push({ ns, ops, expectedRevision })
      for (const op of ops) {
        const id = op.path[1]
        if (op.op === 'set') user.providers[id] = op.value
        if (op.op === 'unset') delete user.providers[id]
      }
      state.revision += 1
    },
  }
}
function memoryCredentials() {
  const records = new Map<string, unknown>()
  const refs = new Map<string, string>()
  const calls = { set: 0, unset: 0 }
  return {
    refs, calls,
    async readRecord(key: string) { return records.get(String(key)) as never },
    async modifyRecord(key: string, mutate: (current: unknown) => Promise<unknown>) { const next = await mutate(records.get(String(key))); if (next) records.set(String(key), next); return next as never },
    async deleteRecord(key: string) { records.delete(String(key)) },
    async listRecords() { return [...records.keys()].map(key => ({ key, kind: 'grant' })) as never },
    async resolve(ref: string) { const value = refs.get(String(ref)); return value ? { value, source: 'test' } : undefined },
    async set(ref: string, value: string) { calls.set += 1; refs.set(String(ref), value) },
    async unset(ref: string) { calls.unset += 1; refs.delete(String(ref)) },
  }
}
function catalog(): SiteCatalogContext {
  const model = {
    siteId: 'site-a', providerId: 'newapi-site-a', bareModel: 'mock-reasoner', displayName: 'mock-reasoner', supportedEndpointTypes: ['openai'],
    contextWindow: 128000, maxOutputTokens: 8192, inputModalities: ['text'], toolCall: true, reasoning: true, reasoningEfforts: ['low', 'high'], metadataSource: 'default',
    groups: [{ group: 'vip', description: 'VIP', groupRatio: 0.5, quotaType: 0, inputUsdPer1M: 2, outputUsdPer1M: 2, badgeLabel: '' }],
  } as MergedModelCatalogItem
  return { siteId: 'site-a', providerId: 'newapi-site-a', displayName: 'site-a', defaultGroup: 'default', usableGroups: [{ name: 'vip', ratio: 0.5, description: 'VIP' }], models: [model] }
}
function siteRow(): NewapiSite {
  return { id: 'site-a', providerId: 'newapi-site-a', baseUrl: 'http://newapi.test', userId: '1', alias: 'site-a', enabled: true, disabledModels: [], modelMeta: {}, groupProviders: {}, createdAt: 1, updatedAt: 1 }
}
function fakeNewApi() {
  const tokens: Array<{ id: number; name: string; key: string; status: number; group: string; expired_time: number }> = []
  const validKeys = new Set<string>()
  const state = { tokens, validKeys, createCount: 0 }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname === '/v1/models') {
      const key = String((init?.headers as Record<string, string> | undefined)?.authorization ?? '').replace(/^Bearer /, '')
      return validKeys.has(key) ? json(200, { data: [] }) : json(401, { message: 'bad key' })
    }
    if (url.pathname === '/api/token/' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { name: string; group: string }
      state.createCount += 1
      const row = { id: state.createCount, name: body.name, key: `sk-token-${String(state.createCount).padStart(16, '0')}`, status: 1, group: body.group, expired_time: -1 }
      tokens.unshift(row)
      validKeys.add(row.key)
      return json(200, { success: true, data: { key: row.key } })
    }
    if (url.pathname === '/api/token/') return json(200, { success: true, data: { items: tokens } })
    if (url.pathname === '/api/token/search') return json(200, { success: true, data: { items: tokens.filter(row => row.name === url.searchParams.get('keyword')) } })
    const reveal = /^\/api\/token\/(\d+)\/key$/.exec(url.pathname)
    if (reveal && init?.method === 'POST') {
      const row = tokens.find(item => item.id === Number(reveal[1]))
      return json(200, { success: true, data: { key: row?.key } })
    }
    return json(404, { message: 'not found' })
  }
  return { state, fetchImpl }
}
async function setup(settings: ReturnType<typeof memorySettings>) {
  const credentials = memoryCredentials()
  const ctx = { credentials, get(name: string) { return name === 'settings' ? settings : undefined }, logger: { warn() {} } }
  const runtime = new NewApiRuntime(ctx as never, options, await mkdtemp(join(tmpdir(), 'newapi-groups-')))
  const site = siteRow()
  runtime.state.sites.push(site)
  runtime.catalogs.set(site.id, catalog())
  await runtime.secrets.writePat(site.id, 'nap_test_secret')
  return { runtime, credentials, site }
}
afterEach(() => { vi.unstubAllGlobals() })

describe('runtime group provider flows', () => {
  it('tick creates a token, stores its credential, and writes one owned pi-ai provider without touching user providers', async () => {
    const settings = memorySettings()
    const { runtime, credentials } = await setup(settings)
    const remote = fakeNewApi()
    vi.stubGlobal('fetch', remote.fetchImpl)

    const record = await runtime.setGroupEnabled('site-a', 'vip', true)
    expect(record.tokenStatus).toBe('ready')
    expect(record.credentialRef).toBe('NEWAPI_SITE_A_VIP')
    expect(credentials.refs.get(record.credentialRef)).toBe('sk-token-0000000000000001')
    expect(credentials.calls.set).toBe(1)
    expect(settings.mutations).toHaveLength(1)
    expect(settings.mutations[0]).toMatchObject({ ns: 'llm-pi-ai', expectedRevision: 1 })
    expect(settings.mutations[0].ops).toHaveLength(1)
    expect(settings.mutations[0].ops[0]).toMatchObject({ op: 'set', path: ['providers', record.providerId] })
    expect(settings.user.providers[record.providerId]).toMatchObject({ displayName: 'site-a · vip', apiKeyEnv: record.credentialRef })
    expect(settings.user.providers['my-gateway']).toBe(userProvider)
    runtime.dispose()
  })

  it('untick unsets only the owned provider and credential reference', async () => {
    const settings = memorySettings()
    const { runtime, credentials } = await setup(settings)
    const remote = fakeNewApi()
    vi.stubGlobal('fetch', remote.fetchImpl)
    const record = await runtime.setGroupEnabled('site-a', 'vip', true)
    settings.mutations.length = 0

    await runtime.setGroupEnabled('site-a', 'vip', false)
    expect(credentials.refs.get(record.credentialRef)).toBeUndefined()
    expect(credentials.calls.unset).toBe(1)
    expect(settings.mutations).toHaveLength(1)
    expect(settings.mutations[0].ops).toEqual([{ op: 'unset', path: ['providers', record.providerId] }])
    expect(settings.user.providers[record.providerId]).toBeUndefined()
    expect(settings.user.providers['my-gateway']).toBe(userProvider)
    runtime.dispose()
  })

  it('sync provisioning recreates a token after /v1/models 401 while the generated profile remains unchanged', async () => {
    const settings = memorySettings()
    const { runtime, credentials, site } = await setup(settings)
    const remote = fakeNewApi()
    vi.stubGlobal('fetch', remote.fetchImpl)
    const record = await runtime.setGroupEnabled('site-a', 'vip', true)
    const before = JSON.stringify(settings.user.providers[record.providerId])
    remote.state.validKeys.delete('sk-token-0000000000000001')
    settings.mutations.length = 0

    await runtime.provisionEnabledGroups(site, await runtime.clientFor(site))
    expect(remote.state.createCount).toBe(2)
    expect(credentials.refs.get(record.credentialRef)).toBe('sk-token-0000000000000002')
    expect(record.tokenStatus).toBe('ready')
    const result = await runtime.reconcileSiteProfiles(site)
    expect(result).toMatchObject({ available: true, changed: false, ops: 0 })
    expect(settings.mutations).toHaveLength(0)
    expect(JSON.stringify(settings.user.providers[record.providerId])).toBe(before)
    expect(settings.user.providers['my-gateway']).toBe(userProvider)
    runtime.dispose()
  })

  it('keeps key management working but writes nothing when the pi-ai namespace is missing', async () => {
    const settings = memorySettings(true)
    const { runtime, credentials } = await setup(settings)
    const remote = fakeNewApi()
    vi.stubGlobal('fetch', remote.fetchImpl)

    const record = await runtime.setGroupEnabled('site-a', 'vip', true)
    expect(credentials.refs.get(record.credentialRef)).toBe('sk-token-0000000000000001')
    expect(settings.mutations).toHaveLength(0)
    expect(runtime.getStateSnapshot().piAiAvailable).toBe(false)
    expect(settings.user.providers['my-gateway']).toBe(userProvider)
    runtime.dispose()
  })
})
