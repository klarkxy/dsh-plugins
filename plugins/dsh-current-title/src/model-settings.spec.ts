import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { MODEL_SETTINGS_EVENT } from '@klarkxy/dsh-plugin-kit/model-settings'
vi.mock('@klarkxy/dsh-plugin-kit/host-rpc', () => ({ registerHostRpc: () => () => {} }))
import { apply } from './index.ts'

it('does not register per-feature model settings and opens only its own storage domain', async () => {
  const opened: string[] = []
  const row = { revision: 3, locale: 'en', prompt: 'Preserve this instruction', cadence: 'first-prompt', model: { provider: 'p', model: 'old' } }
  const ctx = new Context()
  const provide = ctx.provide.bind(ctx) as (name: string, value: unknown) => void
  provide('storageDomain', {
    open: async (spec?: { name?: string }) => {
      if (spec?.name) opened.push(spec.name)
      return { table: () => ({ get: () => row, put: async () => {} }), close: async () => {} }
    },
  })
  provide('webServer', {})
  provide('connection', {})
  await apply(ctx as any)
  expect(opened).toEqual(['dsh_editor_current_title'])
  const providers: unknown[] = []
  ctx.emit(MODEL_SETTINGS_EVENT, (value: unknown) => { providers.push(value) })
  expect(providers).toEqual([])
  await ctx.fiber.dispose()
})
