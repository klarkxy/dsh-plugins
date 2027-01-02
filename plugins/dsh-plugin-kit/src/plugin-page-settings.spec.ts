import { Context } from '@deepseek-ai/cordis'
import { SlotCore, type StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import { describe, expect, it } from 'vitest'
import {
  PLUGIN_PAGE_SETTINGS_SLOT, registerPluginPageSettings, type PluginPageSettingsProps,
} from './client-utils.ts'

/*
 * A plugin's settings live on its own Plugins page. The host renders the
 * `plugins.bundle.settings` list on every bundle page, so the helper's whole
 * job is the subject check: an entry that paints on another plugin's page
 * would show one plugin's settings — and fire its reads — somewhere else.
 * These tests run a real Cordis `Context` against a real `SlotCore` (seat
 * declarations, cell uniqueness, injection lifetimes) instead of stubs,
 * because those are the failure modes a stub cannot see.
 */

interface SlotsLike {
  inject(key: string, callback: () => (() => void) | void): () => void
  register(spec: Record<string, unknown>, render: unknown): () => void
}

const noop = () => null

/**
 * One application: a real root context plus a caller-bound `slots` service
 * built on `ctx.accessor`, so every context reads a slots face whose effects
 * register against the accessing fiber — the same ownership the runtime
 * service gives plugins, exercised against the real SlotCore ledger.
 */
function createApp(failures: { inject?: (key: string) => void } = {}) {
  const app = new Context()
  const core = new SlotCore()
  const slotsFor = (caller: Context): SlotsLike => ({
    inject(key, callback) {
      failures.inject?.(key)
      let cleanup: (() => void) | undefined
      const guarded = () => {
        cleanup?.()
        cleanup = undefined
        if (!core.specDynamic(key)) return
        const disposer = callback()
        cleanup = () => disposer?.()
      }
      const stopListening = core.subscribeDeclaration(key, guarded)
      let stopped = false
      const stop = () => {
        if (stopped) return
        stopped = true
        stopListening()
        cleanup?.()
      }
      try {
        guarded()
      } catch (error) {
        stop()
        throw error
      }
      caller.effect(() => stop)
      return stop
    },
    register(spec, render) {
      const unregister = core.register(spec, render)
      caller.effect(() => unregister)
      return unregister
    },
  })
  app.accessor('slots', {
    get() {
      return slotsFor(this as unknown as Context)
    },
  })
  return {
    app,
    core,
    /** The Plugins page declaring the settings seat (and reclaiming it). */
    declareSeat(spec: Record<string, unknown> = { kind: 'list', scope: 'root' }) {
      return core.register({ name: 'root', children: { [PLUGIN_PAGE_SETTINGS_SLOT]: spec } }, noop)
    },
    entries: () => core.entriesOfSlot(PLUGIN_PAGE_SETTINGS_SLOT),
    spec: () => core.specDynamic(PLUGIN_PAGE_SETTINGS_SLOT),
    async dispose() { await app.fiber.dispose() },
  }
}

type App = ReturnType<typeof createApp>

async function plugin(app: App, name: string, apply: (ctx: Context) => void) {
  const fiber = app.app.plugin({ name, apply })
  await fiber
  return fiber
}

const ids = (entries: readonly StoredEntry[]) => entries.map(entry => entry.options.id)

/** The registered entry's own component: the helper's wrapper around the plugin's. */
function rendererOf(entry: StoredEntry): (props: PluginPageSettingsProps) => unknown {
  return entry.component as (props: PluginPageSettingsProps) => unknown
}

const bundle = (name: string) => ({ kind: 'bundle', pkg: { name, enabled: true, rows: [] } })

describe('plugin page settings', () => {
  it('waits for the Plugins page seat and registers one entry under the bundle name', async () => {
    const app = createApp()
    try {
      const fiber = await plugin(app, 'font', ctx => {
        ctx.effect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-font' }, noop))
      })
      // The host page has not declared the seat yet: nothing is registered.
      expect(app.entries()).toEqual([])
      const host = app.declareSeat()
      expect(ids(app.entries())).toEqual(['@klarkxy/dsh-font'])
      // The ledger keys an entry by its seat and keeps only the id and order
      // the plugin asked for.
      expect(app.entries()[0]!.options).toEqual({ id: '@klarkxy/dsh-font' })
      await fiber.dispose()
      expect(app.entries()).toEqual([])
      host()
    } finally {
      await app.dispose()
    }
  })

  it('renders only on the page of its own bundle', async () => {
    const app = createApp()
    try {
      app.declareSeat()
      const seen: PluginPageSettingsProps[] = []
      const settings = (props: PluginPageSettingsProps) => { seen.push(props); return null }
      const fiber = await plugin(app, 'font', ctx => {
        ctx.effect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-font' }, settings))
      })
      const render = rendererOf(app.entries()[0]!)
      const own = { subject: bundle('@klarkxy/dsh-font') }
      const element = render(own) as { type: unknown; props: PluginPageSettingsProps }
      // The plugin's own component renders with the host's props untouched:
      // React copies the props object but keeps every value's identity.
      expect(element.type).toBe(settings)
      expect(element.props).toEqual(own)
      expect(element.props.subject).toBe(own.subject)
      expect(seen).toEqual([])
      // Another plugin's page, a row page, and an official item page show nothing.
      expect(render({ subject: bundle('@klarkxy/dsh-zhihu') })).toBeNull()
      expect(render({ subject: { kind: 'row', pkg: { name: '@klarkxy/dsh-font' }, row: { rowId: 'font' } } })).toBeNull()
      expect(render({ subject: { kind: 'item', id: 'font' } })).toBeNull()
      // A switched-off bundle has no server half to answer the settings' reads.
      expect(render({ subject: { kind: 'bundle', pkg: { name: '@klarkxy/dsh-font', enabled: false } } })).toBeNull()
      expect(seen).toEqual([])
      await fiber.dispose()
    } finally {
      await app.dispose()
    }
  })

  it('renders nothing for props it cannot read', async () => {
    const app = createApp()
    try {
      app.declareSeat()
      await plugin(app, 'font', ctx => {
        ctx.effect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-font' }, () => {
          throw new Error('must not render')
        }))
      })
      const render = rendererOf(app.entries()[0]!)
      // A Cordis context throws on any undeclared property read; an entry that
      // probed one would crash and abdicate its cell for good.
      const hostile = new Proxy({}, { get() { throw new Error('undeclared property') } })
      expect(render({})).toBeNull()
      expect(render({ subject: undefined })).toBeNull()
      expect(render({ subject: {} })).toBeNull()
      expect(render({ subject: hostile })).toBeNull()
      expect(render(hostile as PluginPageSettingsProps)).toBeNull()
      expect(render({ subject: { kind: 'bundle' } })).toBeNull()
      expect(render({ subject: { kind: 'bundle', pkg: { name: 7 } } })).toBeNull()
      // Only an explicit `false` reads as switched off; an absent flag does not.
      expect(render({ subject: { kind: 'bundle', pkg: { name: '@klarkxy/dsh-font' } } })).not.toBeNull()
    } finally {
      await app.dispose()
    }
  })

  it('keeps an explicit id and order and lets several plugins share the seat', async () => {
    const app = createApp()
    try {
      app.declareSeat()
      const first = await plugin(app, 'session-manager', ctx => {
        ctx.effect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-session-manager', id: 'session-manager', order: 20 }, noop))
      })
      const second = await plugin(app, 'current-title', ctx => {
        ctx.effect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-current-title', order: 30 }, noop))
      })
      expect(ids(app.entries())).toEqual(['session-manager', '@klarkxy/dsh-current-title'])
      expect(app.entries().map(entry => entry.options.order)).toEqual([20, 30])
      // One plugin leaving never takes the other one's entry with it.
      await first.dispose()
      expect(ids(app.entries())).toEqual(['@klarkxy/dsh-current-title'])
      await second.dispose()
      expect(app.entries()).toEqual([])
    } finally {
      await app.dispose()
    }
  })

  it('follows a seat that collapses and comes back, and unloads cleanly', async () => {
    const app = createApp()
    try {
      const fiber = await plugin(app, 'font', ctx => {
        ctx.effect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-font' }, noop))
      })
      const host = app.declareSeat()
      expect(ids(app.entries())).toEqual(['@klarkxy/dsh-font'])
      host()
      expect(app.entries()).toEqual([])
      expect(app.spec()).toBeUndefined()
      const again = app.declareSeat()
      expect(ids(app.entries())).toEqual(['@klarkxy/dsh-font'])
      await fiber.dispose()
      expect(app.entries()).toEqual([])
      // A later seat declaration must not resurrect an unloaded plugin's entry.
      again()
      const later = app.declareSeat()
      expect(app.entries()).toEqual([])
      later()
    } finally {
      await app.dispose()
    }
  })

  it('keeps the disposer idempotent and leaves nothing behind when the seat wait fails', async () => {
    const app = createApp()
    try {
      app.declareSeat()
      let dispose: (() => void) | undefined
      const fiber = await plugin(app, 'font', ctx => {
        ctx.effect(() => { dispose = registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-font' }, noop) })
      })
      dispose!()
      dispose!()
      expect(app.entries()).toEqual([])
      await fiber.dispose()
      expect(app.entries()).toEqual([])
    } finally {
      await app.dispose()
    }

    let injects = 0
    const failing = createApp({ inject: () => { if (++injects === 1) throw new Error('seat wait failed') } })
    try {
      failing.declareSeat()
      await plugin(failing, 'broken', ctx => {
        expect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-broken' }, noop)).toThrow('seat wait failed')
      })
      expect(failing.entries()).toEqual([])
    } finally {
      await failing.dispose()
    }
  })

  it('refuses a second entry for the same id and leaves the first one alone', async () => {
    const app = createApp()
    try {
      app.declareSeat()
      await plugin(app, 'font', ctx => {
        ctx.effect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-font' }, noop))
      })
      await plugin(app, 'font-copy', ctx => {
        expect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-font' }, noop)).toThrow()
      })
      expect(ids(app.entries())).toEqual(['@klarkxy/dsh-font'])
    } finally {
      await app.dispose()
    }
  })

  it('carries the entry\'s locale namespace and business face to the host', async () => {
    const app = createApp()
    try {
      app.declareSeat()
      const inject = () => ({ selectMode: () => {} })
      await plugin(app, 'sidebar-layout', ctx => {
        ctx.effect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-sidebar-layout', locale: 'dsh-sidebar-layout', inject }, noop))
      })
      const entry = app.entries()[0]!
      expect(entry.locale).toBe('dsh-sidebar-layout')
      expect(entry.inject).toBe(inject)
      // Omitted options stay off the registration instead of arriving as undefined.
      await plugin(app, 'font', ctx => {
        ctx.effect(() => registerPluginPageSettings(ctx, { bundle: '@klarkxy/dsh-font' }, noop))
      })
      const plain = app.entries().find(row => row.options.id === '@klarkxy/dsh-font')!
      expect(plain.locale).toBeUndefined()
      expect(plain.inject).toBeUndefined()
    } finally {
      await app.dispose()
    }
  })
})
