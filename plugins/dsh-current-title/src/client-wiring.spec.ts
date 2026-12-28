import { expect, it, vi } from 'vitest'

const wiring = vi.hoisted(() => ({ calls: [] as string[] }))
vi.mock('@klarkxy/dsh-plugin-kit/model-settings-client', async (importOriginal) => {
  const original = await importOriginal<typeof import('@klarkxy/dsh-plugin-kit/model-settings-client')>()
  return {
    ...original,
    mountModelSettingsChanges: () => { wiring.calls.push('mount') },
    createModelSettingsSubscriber: () => { wiring.calls.push('subscribe'); return { subscribe: () => () => {} } },
  }
})

import { PLUGIN_PAGE_SETTINGS_SLOT } from '@klarkxy/dsh-plugin-kit/client-utils'
import { apply } from './client.tsx'
import { TITLE_CLIENT_SERVICE } from './contracts.ts'

it('mounts the changes service before subscribing, waits on the plugin-page seat and provides the marker', () => {
  wiring.calls.length = 0
  const provided: string[] = []
  const slotKeys: string[] = []
  const services = new Map<string, unknown>()
  const rootCtx = {
    provide: (key: string) => { provided.push(key) },
    effect: (fn: () => unknown) => { fn() },
    inject: (_deps: string[], callback: (scope: unknown) => void) => callback({ remote: { $mount: async () => async () => {} }, effect() {} }),
    slots: { inject: (key: string) => { slotKeys.push(key); return () => {} } },
    // The shared page service rendezvouses through root provide/get, and
    // Cordis's root returns itself from `.root` — the fake mirrors both.
    root: {
      slots: { inject: (key: string) => { slotKeys.push(`root:${key}`); return () => {} } },
      get: (name: string) => services.get(name),
      provide: (name: string, value: unknown) => {
        services.set(name, value)
        return () => { if (services.get(name) === value) services.delete(name) }
      },
      inject: () => ({ dispose() {} }),
      root: undefined as unknown,
    },
    connection: { rpc: { call: async () => ({ ok: true, value: {} }) } },
  }
  // Cordis's root context returns itself from `.root`; the fake mirrors that
  // so root-owned services can be handed the root context directly.
  rootCtx.root.root = rootCtx.root
  apply(rootCtx as never)
  // The subscriber must come after the mount it resolves through.
  expect(wiring.calls).toEqual(['mount', 'subscribe'])
  // The entry waits on the Plugins page seat only; nothing goes into the
  // host's Settings list, and no root-owned seat is touched.
  expect(slotKeys).toEqual([PLUGIN_PAGE_SETTINGS_SLOT])
  expect(slotKeys.filter(key => key.startsWith('root:'))).toEqual([])
  expect(provided).toContain(TITLE_CLIENT_SERVICE)
})
