import { it, expect, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { WebRuntime } from '@deepseek-ai/dsh-web'
import { apply } from './index.ts'
import { defaultSettings } from './contracts.ts'
import { DEEP_RESEARCH_SKILL } from './skill.ts'

function provideRunnableHost(ctx: Context): void {
  new WebRuntime(ctx, { searchProvider: { get: () => undefined }, fetchProvider: { get: () => undefined } } as never)
  ctx.provide('storageDomain', { open: async () => ({ table: () => ({ get: () => defaultSettings() }), close: async () => {} }) } as never)
  ctx.provide('credentials', { resolve: async () => undefined } as never)
  ctx.provide('webServer', { register: () => () => {} } as never)
  ctx.provide('connection', {} as never)
}

it('closes the opened storage domain if registry compatibility fails during apply', async () => {
  const ctx = new Context()
  const close = vi.fn(async () => {})
  ctx.provide('storageDomain', { open: async () => ({ table: () => ({ get: () => undefined }), close }) } as never)
  ctx.provide('web', { registerSearchProvider: () => () => {}, registerFetchProvider: () => () => {} } as never)
  await expect(apply(ctx)).rejects.toMatchObject({ code: 'WEB_REGISTRY_UNSUPPORTED' })
  await ctx.fiber.dispose()
  expect(close).toHaveBeenCalledOnce()
})

it('waits for real removed provider work before completing Cordis teardown', async () => {
  const ctx = new Context()
  new WebRuntime(ctx, { searchProvider: { get: () => undefined }, fetchProvider: { get: () => undefined } } as never)
  let release!: () => void
  let signal!: AbortSignal
  const search = vi.fn((_request, combined?: AbortSignal) => {
    signal = combined!
    return new Promise<{ sources: []; truncated: false }>(resolve => { release = () => resolve({ sources: [], truncated: false }) })
  })
  const off = ctx.web.registerSearchProvider({ id: 'slow-native', available: () => true, search })
  const close = vi.fn(async () => {})
  ctx.provide('storageDomain', { open: async () => ({ table: () => ({ get: () => ({ ...defaultSettings(), searchEnabled: true, searchOrder: ['slow-native'] }) }), close }) } as never)
  ctx.provide('credentials', { resolve: async () => undefined } as never)
  ctx.provide('webServer', { register: () => () => {} } as never)
  ctx.provide('connection', {} as never)
  await apply(ctx)
  const pending = ctx.web.search({ query: 'slow' }).catch(error => error)
  await vi.waitFor(() => expect(search).toHaveBeenCalledOnce())
  off()
  let disposed = false
  const unloading = ctx.fiber.dispose().then(() => { disposed = true })
  await Promise.resolve()
  expect(signal.aborted).toBe(true)
  expect(disposed).toBe(false)
  expect(close).not.toHaveBeenCalled()
  release()
  expect(await pending).toMatchObject({ code: 'WEB_ABORTED' })
  await unloading
  expect(close).toHaveBeenCalledOnce()
})

it('finishes a pending settings write before closing storage during actual Cordis teardown', async () => {
  const ctx = new Context()
  new WebRuntime(ctx, { searchProvider: { get: () => undefined }, fetchProvider: { get: () => undefined } } as never)
  const events: string[] = []
  let release = () => {}
  const gate = new Promise<void>(resolve => { release = resolve })
  const put = vi.fn(async () => { events.push('saving'); await gate; events.push('saved') })
  const close = vi.fn(async () => { events.push('closed') })
  ctx.provide('storageDomain', { open: async () => ({ table: () => ({ get: () => defaultSettings(), put }), close }) } as never)
  ctx.provide('credentials', { resolve: async () => undefined } as never)
  ctx.provide('webServer', { register: () => () => {} } as never)
  ctx.provide('connection', {} as never)
  await apply(ctx)
  const manager = ctx.webSearchManager
  const { revision, ...settings } = manager.status().settings
  const pending = manager.update({ ...settings, maxResults: 3 }, revision)
  await vi.waitFor(() => expect(put).toHaveBeenCalledOnce())
  const unloading = ctx.fiber.dispose()
  await Promise.resolve()
  expect(close).not.toHaveBeenCalled()
  release()
  await pending
  await unloading
  expect(events).toEqual(['saving', 'saved', 'closed'])
})

it('registers the deep-research skill when the host skills service is available', async () => {
  const ctx = new Context()
  provideRunnableHost(ctx)
  const unregister = vi.fn()
  const register = vi.fn(() => unregister)
  ctx.provide('skills', { register })
  await apply(ctx)
  await vi.waitFor(() => expect(register).toHaveBeenCalledOnce())
  expect(register.mock.calls[0]?.[0]).toMatchObject({
    name: 'deep-research',
    content: DEEP_RESEARCH_SKILL,
    source: 'runtime',
    invocation: { modelInvocable: true, userInvocable: true },
  })
  await ctx.fiber.dispose()
  expect(unregister).toHaveBeenCalledOnce()
})

it('starts web search orchestration without a host skills service', async () => {
  const ctx = new Context()
  provideRunnableHost(ctx)
  await apply(ctx)
  await Promise.resolve()
  expect(ctx.webSearchManager).toBeDefined()
  await ctx.fiber.dispose()
})

it('keeps the deep-research skill content focused on the web research workflow', () => {
  for (const expected of ['web_search', 'web_fetch', 'Orient first', '8–12 tool steps', 'Unresolved', "user's language", 'stalled']) {
    expect(DEEP_RESEARCH_SKILL).toContain(expected)
  }
  expect(DEEP_RESEARCH_SKILL).toContain('Check the tools')
  expect(DEEP_RESEARCH_SKILL).toContain('snippet-based rather than verified')
  expect(DEEP_RESEARCH_SKILL).toContain('when `interrupt_agent` is available')
  expect(DEEP_RESEARCH_SKILL).not.toContain('Simplified Technical English')
})
