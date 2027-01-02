import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NewApiRuntime } from '../index.ts'
import { SiteCatalogWatcher } from './watcher.ts'
import { MediaOperations } from './media-operations.ts'

function memoryCredentials() {
  const values = new Map<string, { value: string }>()
  return {
    async resolve(ref: string) { return values.get(String(ref)) },
    async set(ref: string, value: string) { values.set(String(ref), { value }) },
    async unset(ref: string) { values.delete(String(ref)) },
    async readRecord() { return undefined as never },
    async modifyRecord() { return undefined as never },
    async deleteRecord() {},
    async listRecords() { return [] as never },
  }
}

const options = { syncIntervalMinutes: 60, defaultContextWindow: 128000, defaultMaxOutputTokens: 8192 }
const siteRow = { id: 'default', providerId: 'newapi-default', baseUrl: 'http://offline.test', userId: '1', enabled: true, disabledModels: [], modelMeta: {}, groupProviders: {}, createdAt: 1, updatedAt: 1 }

async function cachedDir() {
  const dir = await mkdtemp(join(tmpdir(), 'newapi-nonchat-runtime-'))
  await writeFile(join(dir, 'sites.json'), JSON.stringify({ version: 1, sites: [siteRow] }))
  await new SiteCatalogWatcher(dir, 'default').commitAndDiff({
    siteId: 'default', siteName: '离线站点', quotaPerUnit: 500000,
    payload: {
      noticeContent: '', groups: [{ name: 'default', ratio: 1, description: 'Default' }],
      models: [
        { model_name: 'mock-gpt', quota_type: 0, model_ratio: 1, completion_ratio: 1, enable_groups: ['default'], supported_endpoint_types: ['openai'] },
        { model_name: 'gpt-image-1', quota_type: 1, model_price: 0.04, enable_groups: ['default'], supported_endpoint_types: ['image-generation'] },
        { model_name: 'my-draw-model', quota_type: 1, model_price: 0.02, enable_groups: ['default'], supported_endpoint_types: ['openai'] },
      ],
    },
    enabledModels: ['mock-gpt', 'my-draw-model'],
  })
  return dir
}

describe('NewApiRuntime non-chat integration', () => {
  it('restores nonChatModels alongside chat catalog without polluting pi-ai chat models', async () => {
    const dir = await cachedDir()
    try {
      const runtime = new NewApiRuntime({ credentials: memoryCredentials(), get() { return undefined }, logger: { warn() {} } } as never, options, dir)
      await runtime.load()
      expect(runtime.catalogs.get('default')?.models.map(m => m.bareModel)).toEqual(['mock-gpt', 'my-draw-model'])
      expect(runtime.snapshots.get('default')?.catalog.models.map(m => m.bareModel)).not.toContain('gpt-image-1')
      expect(runtime.snapshots.get('default')?.catalog.nonChatModels?.map(m => m.bareModel).sort()).toEqual(['gpt-image-1'])
      runtime.dispose()
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('persists manual nonChatCapabilities, preserves them on chat meta updates, and exposes defaults on snapshot', async () => {
    const dir = await cachedDir()
    try {
      const runtime = new NewApiRuntime({ credentials: memoryCredentials(), get() { return undefined }, logger: { warn() {} } } as never, options, dir)
      await runtime.load()
      const media = new MediaOperations(runtime.ctx, runtime as never)
      runtime.media = media
      await media.load()

      await runtime.setModelMeta('default', 'my-draw-model', { nonChatCapabilities: ['image', 'bogus' as never] })
      expect(runtime.state.sites[0]!.modelMeta['my-draw-model']?.nonChatCapabilities).toEqual(['image'])
      expect(runtime.snapshots.get('default')?.catalog.nonChatModels?.find(m => m.bareModel === 'my-draw-model')?.capabilities).toEqual(['image'])

      // Updating chat-only capability fields keeps manual nonChatCapabilities intact.
      await runtime.setModelMeta('default', 'my-draw-model', { contextWindow: 64000 })
      expect(runtime.state.sites[0]!.modelMeta['my-draw-model']).toMatchObject({ contextWindow: 64000, nonChatCapabilities: ['image'] })

      await media.saveDefaults({ ...media.defaults, image: { model: 'my-draw-model', group: 'default' } })
      expect(runtime.getStateSnapshot().nonChatDefaults?.image.model).toBe('my-draw-model')
      media.dispose()
      runtime.dispose()
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('ensureMediaGroupKey returns stored sk- token without enabling chat provider or calling network', async () => {
    const dir = await cachedDir()
    try {
      const creds = memoryCredentials()
      await creds.set('NEWAPI_DEFAULT_KEY', 'sk-existing-group-key')
      const siteWithGroup = { ...siteRow, groupProviders: { default: { group: 'default', providerId: 'newapi-default', credentialRef: 'NEWAPI_DEFAULT_KEY', enabled: false, tokenStatus: 'unknown', createdAt: 1, updatedAt: 1 } } }
      await writeFile(join(dir, 'sites.json'), JSON.stringify({ version: 1, sites: [siteWithGroup] }))
      const runtime = new NewApiRuntime({ credentials: creds, get() { return undefined }, logger: { warn() {} } } as never, options, dir)
      await runtime.load()
      const key = await runtime.ensureMediaGroupKey('default', 'default')
      expect(key).toBe('sk-existing-group-key')
      expect(runtime.state.sites[0]!.groupProviders['default']!.enabled).toBe(false)
      expect(runtime.bridge.registeredProfiles()).toEqual({})
      runtime.dispose()
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('ensureMediaGroupKey creates brand-new group records with enabled=false so chat providers stay disabled', async () => {
    const dir = await cachedDir()
    try {
      const creds = memoryCredentials()
      const runtime = new NewApiRuntime({ credentials: creds, get() { return undefined }, logger: { warn() {} } } as never, options, dir)
      await runtime.load()
      // Pre-populate no groupProviders record for 'default' and stub tokens.getOrCreateGroupKey + clientFor.
      runtime.state.sites[0]!.groupProviders = {}
      runtime.clientFor = async () => ({} as never)
      runtime.tokens.getOrCreateGroupKey = async () => 'sk-new-media-key'
      const key = await runtime.ensureMediaGroupKey('default', 'default')
      expect(key).toBe('sk-new-media-key')
      expect(runtime.state.sites[0]!.groupProviders['default']?.enabled).toBe(false)
      const persisted = JSON.parse(await (await import('node:fs/promises')).readFile(join(dir, 'sites.json'), 'utf8'))
      expect(persisted.sites[0].groupProviders.default.enabled).toBe(false)
      await runtime.reconcileSiteProfiles(runtime.state.sites[0]!)
      expect(runtime.bridge.registeredProfiles()).toEqual({})
      runtime.dispose()
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
