import { describe, expect, it } from 'vitest'
import { DV_STATE_MAX_CHARS, dvContentKey, mergeDvState } from './canvas/dv-protocol.ts'
import { createDvStateStore, DV_STATE_MAX_CARDS } from './dv-state.ts'
import { createRpc } from './index.ts'

const signal = () => new AbortController().signal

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

  it('serves the SDK state endpoints over the plugin RPC channel', async () => {
    const rpc = createRpc({} as never, new Map(), new Map(), undefined, new Map(), new Map(), new Map(), createDvStateStore())
    expect(await rpc('dv.state.get', { sessionId: 's1', cardKey: 'card' }, signal())).toEqual({ ok: true, value: { state: {} } })
    expect(await rpc('dv.state.set', { sessionId: 's1', cardKey: 'card', patch: { count: 1 } }, signal()))
      .toEqual({ ok: true, value: { state: { count: 1 } } })
    expect(await rpc('dv.state.get', { sessionId: 's1', cardKey: 'card' }, signal()))
      .toEqual({ ok: true, value: { state: { count: 1 } } })
    // Another session never sees it, and an unbounded key is refused.
    expect(await rpc('dv.state.get', { sessionId: 's2', cardKey: 'card' }, signal())).toEqual({ ok: true, value: { state: {} } })
    expect(await rpc('dv.state.get', { sessionId: 's1', cardKey: 'x'.repeat(400) }, signal()))
      .toMatchObject({ ok: false, error: { code: 'bad-request' } })
    expect(await rpc('dv.state.set', { sessionId: 's1', cardKey: 'card', patch: { blob: 'x'.repeat(DV_STATE_MAX_CHARS) } }, signal()))
      .toMatchObject({ ok: false, error: { code: 'too-large' } })
    expect(await rpc('dv.state.set', { sessionId: 's1', cardKey: 'card', patch: 'nope' }, signal()))
      .toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(await rpc('dv.state.get', { sessionId: 's1' }, signal())).toMatchObject({ ok: false, error: { code: 'bad-request' } })
  })

  it('follows a session handoff so a rolled-over session keeps its card state', async () => {
    const redirects = new Map([['seg-1', 'seg-2']])
    const rpc = createRpc({} as never, new Map(), redirects, undefined, new Map(), new Map(), new Map(), createDvStateStore())
    expect(await rpc('dv.state.set', { sessionId: 'seg-1', cardKey: 'card', patch: { kept: true } }, signal()))
      .toEqual({ ok: true, value: { state: { kept: true } } })
    expect(await rpc('dv.state.get', { sessionId: 'seg-2', cardKey: 'card' }, signal()))
      .toEqual({ ok: true, value: { state: { kept: true } } })
  })
})
