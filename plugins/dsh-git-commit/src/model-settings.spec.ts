import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { MODEL_SETTINGS_EVENT, type ModelSettingsProvider } from '@klarkxy/dsh-plugin-kit/model-settings'
vi.mock('@klarkxy/dsh-plugin-kit/host-rpc', () => ({ registerHostRpc: () => () => {} }))
import { apply } from './index.ts'
import { PLUGIN_NAME } from './contracts.ts'
import { gitCommitDomain } from './storage.ts'

it('waits for owned Git settings without opening dsh_auxiliary, preserves fallback and guards stale paths and unload', async () => {
  let row: unknown = { revision: 8, model: { provider: 'p', model: 'saved' }, allowFallback: true }
  let open!: () => void
  const ready = new Promise<void>(resolve => { open = resolve })
  const openedDomains: Array<string | undefined> = []
  const ctx = new Context()
  const provide = ctx.provide.bind(ctx) as (name: string, value: unknown) => void
  provide('storageDomain', { open: async (spec?: { name?: string }) => {
    openedDomains.push(spec?.name)
    expect(spec?.name).not.toBe('dsh_auxiliary')
    await ready
    return { table: () => ({ get: () => row, put: async (_key: string, value: unknown) => { row = value } }), close: async () => {} }
  } })
  provide('webServer', {})
  provide('connection', {})
  await apply(ctx as any)
  expect(openedDomains).toEqual([gitCommitDomain.name])
  const owners: ModelSettingsProvider[] = []
  ctx.emit(MODEL_SETTINGS_EVENT, (value: ModelSettingsProvider) => { owners.push(value) })
  expect(owners).toHaveLength(1)
  const owner = owners[0]!
  expect(owner.ns).toBe(PLUGIN_NAME)
  expect(owner.title).toEqual({ zh: 'Git 提交', en: 'Git Commit' })
  const signal = new AbortController().signal
  const reading = owner.read(signal), settled = vi.fn()
  void Promise.resolve(reading).then(settled)
  await Promise.resolve(); expect(settled).not.toHaveBeenCalled()
  open()
  expect(await reading).toMatchObject({
    revision: 8,
    fields: [{
      label: { zh: '提交模型', en: 'Commit model' },
      followLabel: { zh: '跟随当前会话模型', en: 'Follow current conversation model' },
      current: { provider: 'p', model: 'saved' },
    }],
  })
  await owner.write(['model'], { provider: 'q', model: 'new' }, 8, signal)
  expect(row).toEqual({ revision: 9, model: { provider: 'q', model: 'new' }, allowFallback: true })
  await expect(owner.write(['model'], { provider: '', model: '' }, 8, signal)).rejects.toThrow(/changed/)
  await expect(owner.write(['allowFallback'], { provider: '', model: '' }, 9, signal)).rejects.toThrow(/Unknown/)
  await ctx.fiber.dispose()
  ctx.emit(MODEL_SETTINGS_EVENT, () => { throw new Error('owner remained registered') })
  await expect(owner.read(signal)).rejects.toThrow(/unloaded/)
})
