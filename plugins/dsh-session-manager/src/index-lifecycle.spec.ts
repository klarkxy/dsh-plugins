import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PresenceDomainHandle } from './presence-settings.ts'
import type { PresenceModelHost } from './welcome-back.ts'

const rpc = vi.hoisted(() => ({ capture: vi.fn() }))
vi.mock('./tools.ts', () => ({ registerSessionTools: () => () => {} }))
vi.mock('./rpc.ts', () => ({ registerSessionManagerRpc: (...args: unknown[]) => { rpc.capture(...args); return () => {} } }))
import { apply, Config } from './index.ts'

const roots: Array<{ ctx: Context; disposers: Array<() => unknown> }> = []
afterEach(async () => {
  for (const fixture of roots.splice(0)) {
    for (const dispose of fixture.disposers.splice(0).reverse()) await dispose()
    await fixture.ctx.fiber.dispose()
  }
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(yes => { resolve = yes })
  return { promise, resolve }
}

function domain() {
  const get = vi.fn(() => ({ revision: 0, model: null, suggestions: { s: { seq: 5, text: 'saved' } } }))
  const put = vi.fn(async () => {})
  const close = vi.fn(async () => {})
  return { table: () => ({ get, put, entries: () => [['current', get()]][Symbol.iterator]() }), close, put, get }
}

function fixture(config?: Parameters<typeof apply>[1]) {
  let mount!: (scope: unknown) => void
  const disposers: Array<() => unknown> = []
  const listeners = new Map<string, Array<(...args: any[]) => unknown>>()
  const ctx = Object.assign(new Context(), {
    effect: (fn: () => unknown) => { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
    on: (name: string, callback: (...args: any[]) => unknown) => {
      const callbacks = listeners.get(name) ?? []
      callbacks.push(callback)
      listeners.set(name, callbacks)
      return () => { callbacks.splice(callbacks.indexOf(callback), 1) }
    },
    inject(services: string[], callback: (scope: unknown) => void) {
      if (services.includes('storageDomain')) mount = callback
      else callback({ effect: (fn: () => unknown) => fn() })
    },
  })
  roots.push({ ctx, disposers })
  apply(ctx as never, config)
  const args = rpc.capture.mock.calls.at(-1)!
  const models = args[3] as () => PresenceModelHost | undefined
  const logger = args[5] as { recentEntries?: () => Array<{ level?: string; event?: string; message?: string }> } | undefined
  return {
    models,
    logger,
    async created(id: string) {
      await Promise.all((listeners.get('agent/created') ?? []).map(callback =>
        callback({ agent: { id, session: { id, header: {} } }, source: 'startup' })))
    },
    mount(open: Promise<PresenceDomainHandle>) {
      let dispose!: () => Promise<void>
      mount({
        storageDomain: { open: () => open },
        effect(fn: () => () => Promise<void>) { dispose = fn() },
      })
      return () => dispose()
    },
  }
}

const tick = async () => { for (let i = 0; i < 15; ++i) await Promise.resolve() }

describe('presence domain mount lifecycle', () => {
  it('waits for persisted choices before seeding the first draft after restart', async () => {
    const f = fixture()
    const open = deferred<PresenceDomainHandle>()
    const dispose = f.mount(open.promise)
    let seeded = false
    const creating = f.created('first-draft').then(() => { seeded = true })
    await tick()
    expect(seeded).toBe(false)
    const base = domain()
    const write = vi.fn(async () => {})
    open.resolve({
      close: base.close,
      table: (name: string) => name === 'auto_continue'
        ? { get: () => undefined, put: write }
        : name === 'auto_continue_recent'
          ? { get: () => ({ mode: 'bold' }), put: vi.fn() }
          : base.table(),
    } as unknown as PresenceDomainHandle)
    await creating
    expect(write).toHaveBeenCalledWith('first-draft', { mode: 'bold', max: 3, revision: 1 })
    await dispose()
  })

  it('awaits a pending open on unload, closes its late handle and never publishes it', async () => {
    const f = fixture()
    const open = deferred<PresenceDomainHandle>()
    const dispose = f.mount(open.promise)
    let cleaned = false
    const cleanup = dispose().then(() => { cleaned = true })
    await tick()
    expect(cleaned).toBe(false)
    const late = domain()
    open.resolve(late)
    await cleanup
    expect(late.close).toHaveBeenCalledTimes(1)
    expect(f.models()?.suggestion?.('s')).toBeUndefined()
  })

  it('prevents an old open or old cleanup from overwriting a newer mount', async () => {
    const f = fixture()
    const slow = deferred<PresenceDomainHandle>()
    const disposeOld = f.mount(slow.promise)
    const newer = domain()
    const disposeNew = f.mount(Promise.resolve(newer))
    await tick()
    expect(f.models()?.suggestion?.('s')).toEqual({ seq: 5, text: 'saved' })
    const late = domain()
    slow.resolve(late)
    await tick()
    expect(late.close).toHaveBeenCalledTimes(1)
    await disposeOld()
    expect(f.models()?.suggestion?.('s')).toEqual({ seq: 5, text: 'saved' })
    await disposeNew()
    expect(f.models()?.suggestion?.('s')).toBeUndefined()
    expect(newer.close).toHaveBeenCalledTimes(1)
  })

  it('closes the handle after constructor failure', async () => {
    const f = fixture()
    const opened = domain()
    opened.table = () => ({
      get: () => { throw new Error('bad handle') },
      put: opened.put,
      entries: () => [['current', {}]][Symbol.iterator](),
    })
    const dispose = f.mount(Promise.resolve(opened))
    await tick()
    expect(f.models()?.suggestion?.('s')).toBeUndefined()
    expect(opened.close).toHaveBeenCalledTimes(1)
    await dispose()
    expect(opened.close).toHaveBeenCalledTimes(1)
  })

  it('aborts captured signal when the owning store closes', async () => {
    const f = fixture()
    const old = domain()
    const disposeOld = f.mount(Promise.resolve(old))
    await tick()
    const captured = f.models()!
    const next = domain()
    const disposeNew = f.mount(Promise.resolve(next))
    await tick()
    await disposeOld()
    expect(captured.signal.aborted).toBe(true)
    expect(f.models()?.suggestion?.('s')).toEqual({ seq: 5, text: 'saved' })
    await disposeNew()
  })

  it('logs a one-time startup warning when legacy compactionInheritEffort:false is present without compactionReasoningEffort', () => {
    const legacyWarnCount = (logger: ReturnType<typeof fixture>['logger']) =>
      (logger?.recentEntries?.() ?? []).filter(entry => entry.level === 'warn' && entry.event === 'config.legacy-compaction-inherit-effort').length

    const validated = (raw: Record<string, unknown>) => {
      const result = Config['~standard'].validate(raw)
      if ('then' in result || result.issues) throw new Error('unexpected validation failure')
      return result.value
    }

    const baseline = fixture(validated({ compactionInheritEffort: true }))
    expect(legacyWarnCount(baseline.logger)).toBe(0)

    const warned = fixture(validated({ compactionInheritEffort: false }))
    expect(legacyWarnCount(warned.logger)).toBe(1)

    const overridden = fixture(validated({ compactionInheritEffort: false, compactionReasoningEffort: 'low' }))
    expect(legacyWarnCount(overridden.logger)).toBe(0)
  })
})
