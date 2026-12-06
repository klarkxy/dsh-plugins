import { describe, expect, it } from 'vitest'
import { DV_STATE_MAX_CHARS, dvContentKey, mergeDvState } from './canvas/dv-protocol.ts'
import { createDvStateStore, DV_STATE_MAX_CARDS } from './dv-state.ts'
import { createRpc, DV_STATE_RPC_MAX_BODY_BYTES, handoffPendingSession } from './index.ts'

const signal = () => new AbortController().signal

/** A host whose listed sessions are live roots; every other id is unknown to it. */
function liveHost(ids: readonly string[]) {
  const agents = new Map(ids.map(id => [id, { id, session: { id, header: {} as Record<string, unknown> } }]))
  return {
    agents: { get: (id: string) => agents.get(id), roots: () => [...agents.values()] },
  } as never
}

const rpcFor = (ids: readonly string[], redirects = new Map<string, string>(), store = createDvStateStore(), pending = new Map()) =>
  createRpc(liveHost(ids), pending, redirects, undefined, new Map(), new Map(), new Map(), store)

describe('sandbox card state', () => {
  it('merges patches shallowly and refuses a patch that is not a JSON object', () => {
    expect(mergeDvState({ a: 1 }, { b: 2 })).toEqual({ state: { a: 1, b: 2 } })
    expect(mergeDvState({ a: 1 }, { a: 2 })).toEqual({ state: { a: 2 } })
    expect(mergeDvState({}, 'nope')).toEqual({ error: 'invalid' })
    expect(mergeDvState({}, [1, 2])).toEqual({ error: 'invalid' })
    expect(mergeDvState({}, null)).toEqual({ error: 'invalid' })
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(mergeDvState({}, cyclic)).toEqual({ error: 'invalid' })
  })

  it('refuses a merge that would exceed the size cap and keeps the stored state', () => {
    const store = createDvStateStore()
    expect(store.set('s1', 'card', { note: 'kept' })).toEqual({ state: { note: 'kept' } })
    const huge = { blob: 'x'.repeat(DV_STATE_MAX_CHARS) }
    expect(store.set('s1', 'card', huge)).toEqual({ error: 'too-large' })
    expect(store.get('s1', 'card')).toEqual({ note: 'kept' })
  })

  it('scopes state to session and card and evicts the oldest write first', () => {
    const store = createDvStateStore(2)
    store.set('s1', 'a', { v: 1 })
    store.set('s1', 'b', { v: 2 })
    expect(store.get('s1', 'a')).toEqual({ v: 1 })
    expect(store.get('s2', 'a')).toEqual({})
    store.set('s1', 'c', { v: 3 })
    expect(store.size).toBe(2)
    // Writing 'a' again moves it to the end, so 'b' is the oldest entry now.
    store.set('s1', 'a', { v: 4 })
    store.set('s1', 'd', { v: 5 })
    expect(store.get('s1', 'b')).toEqual({})
    expect(store.get('s1', 'a')).toEqual({ v: 4 })
    expect(DV_STATE_MAX_CARDS).toBeGreaterThan(1)
  })

  it('hands the same content the same card key and different content another', () => {
    expect(dvContentKey('fence', '<p>a</p>')).toBe(dvContentKey('fence', '<p>a</p>'))
    expect(dvContentKey('fence', '<p>a</p>')).not.toBe(dvContentKey('fence', '<p>b</p>'))
    expect(dvContentKey('fence', '<p>a</p>')).toMatch(/^fence:/u)
  })

  it('keeps a canvas card key bounded when the resource address is long', () => {
    const address = `dsh-resource://file/session/s1/${encodeURIComponent('图'.repeat(300))}.html`
    expect(address.length).toBeGreaterThan(200)
    const key = dvContentKey('canvas', address)
    // show_canvas accepts paths of up to 1024 characters; the state key stays bounded.
    expect(key.length).toBeLessThanOrEqual(200)
    expect(key).toMatch(/^canvas:/u)
    expect(key).toBe(dvContentKey('canvas', address))
  })

  it('serves the SDK state endpoints over the plugin RPC channel', async () => {
    const rpc = rpcFor(['s1'])
    expect(await rpc('dv.state.get', { sessionId: 's1', cardKey: 'card' }, signal())).toEqual({ ok: true, value: { state: {} } })
    expect(await rpc('dv.state.set', { sessionId: 's1', cardKey: 'card', patch: { count: 1 } }, signal()))
      .toEqual({ ok: true, value: { state: { count: 1 } } })
    expect(await rpc('dv.state.get', { sessionId: 's1', cardKey: 'card' }, signal()))
      .toEqual({ ok: true, value: { state: { count: 1 } } })
    // An unbounded key is refused before any store access.
    expect(await rpc('dv.state.get', { sessionId: 's1', cardKey: 'x'.repeat(400) }, signal()))
      .toMatchObject({ ok: false, error: { code: 'bad-request' } })
    expect(await rpc('dv.state.set', { sessionId: 's1', cardKey: 'card', patch: { blob: 'x'.repeat(DV_STATE_MAX_CHARS) } }, signal()))
      .toMatchObject({ ok: false, error: { code: 'too-large' } })
    expect(await rpc('dv.state.set', { sessionId: 's1', cardKey: 'card', patch: 'nope' }, signal()))
      .toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(await rpc('dv.state.get', { sessionId: 's1' }, signal())).toMatchObject({ ok: false, error: { code: 'bad-request' } })
  })

  it('refuses card state for a session that is not a live root and stores nothing', async () => {
    const store = createDvStateStore()
    const rpc = rpcFor(['s1'], new Map(), store)
    expect(await rpc('dv.state.get', { sessionId: 'other', cardKey: 'canvas:dsh-resource://file/session/other/demo.html' }, signal()))
      .toMatchObject({ ok: false, error: { code: 'stale' } })
    expect(await rpc('dv.state.set', { sessionId: 'other', cardKey: 'card', patch: { count: 1 } }, signal()))
      .toMatchObject({ ok: false, error: { code: 'stale' } })
    // A refused caller can neither read another session nor evict its records.
    expect(store.size).toBe(0)
    expect(await rpc('dv.state.set', { sessionId: 's1', cardKey: 'card', patch: { count: 1 } }, signal()))
      .toEqual({ ok: true, value: { state: { count: 1 } } })
    expect(store.size).toBe(1)
  })

  it('migrates stored card state with the pending card across a session handoff', async () => {
    const store = createDvStateStore()
    const redirects = new Map<string, string>()
    const pending = new Map()
    const rpc = rpcFor(['seg-1', 'seg-2'], redirects, store, pending)
    expect(await rpc('dv.state.set', { sessionId: 'seg-1', cardKey: 'card', patch: { count: 1, tab: 'a' } }, signal()))
      .toEqual({ ok: true, value: { state: { count: 1, tab: 'a' } } })
    // The handoff moves the record even when no pending card exists.
    handoffPendingSession(pending, redirects, 'seg-1', 'seg-2', undefined, undefined, store)
    expect(await rpc('dv.state.get', { sessionId: 'seg-1', cardKey: 'card' }, signal()))
      .toEqual({ ok: true, value: { state: { count: 1, tab: 'a' } } })
    expect(await rpc('dv.state.get', { sessionId: 'seg-2', cardKey: 'card' }, signal()))
      .toEqual({ ok: true, value: { state: { count: 1, tab: 'a' } } })
    // A later partial patch merges into the migrated record, not an empty slot.
    expect(await rpc('dv.state.set', { sessionId: 'seg-2', cardKey: 'card', patch: { count: 2 } }, signal()))
      .toEqual({ ok: true, value: { state: { count: 2, tab: 'a' } } })
  })

  it('accepts a multi-byte state near the character limit and sizes the RPC body for it', async () => {
    const rpc = rpcFor(['s1'])
    const patch = { text: '测'.repeat(DV_STATE_MAX_CHARS - 40) }
    expect(JSON.stringify(patch).length).toBeLessThanOrEqual(DV_STATE_MAX_CHARS)
    expect(await rpc('dv.state.set', { sessionId: 's1', cardKey: 'card', patch }, signal())).toMatchObject({ ok: true })
    // Three UTF-8 bytes per character plus the client-request envelope must fit,
    // or the transport answers 413 before the handler can validate the patch.
    expect(DV_STATE_RPC_MAX_BODY_BYTES).toBeGreaterThanOrEqual(DV_STATE_MAX_CHARS * 3 + 1024)
  })
})
