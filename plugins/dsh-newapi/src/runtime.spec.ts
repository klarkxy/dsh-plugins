import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NewApiRuntime, enabledBareModels } from './index.js'
import { SiteCatalogWatcher } from './host/watcher.js'

function memoryCredentials() {
  const records = new Map<string, unknown>()
  return {
    async readRecord(key: string) { return records.get(String(key)) as never },
    async modifyRecord(key: string, mutate: (current: unknown) => Promise<unknown>) { const next = await mutate(records.get(String(key))); if (next) records.set(String(key), next); return next as never },
    async deleteRecord(key: string) { records.delete(String(key)) },
    async listRecords() { return [...records.keys()].map(key => ({ key, kind: 'grant' })) as never },
    async resolve() { return undefined }, async set() {}, async unset() {},
  }
}
function fakeCtx(credentials: unknown) { return { credentials, get() { return undefined }, logger: { warn() {} } } }
const options = { syncIntervalMinutes: 60, defaultContextWindow: 128000, defaultMaxOutputTokens: 8192 }
const row = { id: 'default', providerId: 'newapi-default', baseUrl: 'http://offline.test', userId: '1', enabled: true, disabledModels: [], modelMeta: {}, groupProviders: {}, createdAt: 1, updatedAt: 1 }

describe('runtime persisted state', () => {
  it('uses disabledModels as a deny-list', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
    const runtime = new NewApiRuntime(fakeCtx(memoryCredentials()) as never, options, dir)
    runtime.state.sites.push({ ...row } as never)
    await runtime.setModelEnabled('default', 'mock-gpt', false)
    expect(runtime.state.sites[0].disabledModels).toEqual(['mock-gpt'])
    expect(enabledBareModels(runtime.state.sites[0].disabledModels, [{ bareModel: 'mock-gpt' }, { bareModel: 'other' }] as never)).toEqual(['other'])
    const persisted = JSON.parse(await readFile(join(dir, 'sites.json'), 'utf8'))
    expect(persisted.sites[0].groupProviders).toEqual({})
    runtime.dispose()
  })

  it('restores a cached catalog offline before any network fetch', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
    await writeFile(join(dir, 'sites.json'), JSON.stringify({ version: 1, sites: [row] }))
    await new SiteCatalogWatcher(dir, 'default').commitAndDiff({
      siteId: 'default', siteName: 'offline', quotaPerUnit: 500000,
      payload: { noticeContent: 'cached notice', groups: [{ name: 'default', ratio: 1, description: 'Default' }], models: [{ model_name: 'mock-gpt', quota_type: 0, model_ratio: 1, completion_ratio: 1, model_price: 0, enable_groups: ['default'], supported_endpoint_types: ['openai'] }] },
      enabledModels: ['mock-gpt'],
    })
    const credentials = memoryCredentials()
    const first = new NewApiRuntime(fakeCtx(credentials) as never, options, dir)
    await first.secrets.writePat('default', 'nap_test_secret')
    const runtime = new NewApiRuntime(fakeCtx(credentials) as never, options, dir)
    await runtime.load()
    expect(runtime.catalogs.get('default')?.models.map(model => model.bareModel)).toEqual(['mock-gpt'])
    expect(runtime.snapshots.get('default')).toMatchObject({ usingOfflineSnapshot: true, online: false, noticeText: 'cached notice' })
    expect(runtime.snapshots.get('default')?.patMasked).toBe('nap_****cret')
    runtime.dispose()
  })

  it('falls back to hostname for a non-ASCII alias', () => {
    const runtime = new NewApiRuntime(fakeCtx(memoryCredentials()) as never, options, '/tmp/x')
    expect(runtime.generateSiteId('https://example.com', '1', '测试站')).toBe('example-com')
    runtime.dispose()
  })
})
