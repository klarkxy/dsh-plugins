import { describe, expect, it } from 'vitest'
import { createCardStateStore, createViewStateStore } from './client-state.ts'

const pending = (id: string) => ({ id, sessionId: 's', callId: id, title: id, view: { type: 'confirm' as const, id: 'confirm' }, interactive: true, revision: 1 })
const settled = (id: string, sessionId = 's', revision = 1) => ({
  id,
  sessionId,
  callId: `call-${id}`,
  originCallId: `call-${id}`,
  title: `View ${id}`,
  view: { type: 'metric' as const, label: 'L', value: revision },
  interactive: false,
  revision,
})

describe('pending card identity', () => {
  it('keeps only the latest host-valid pending card per session', () => {
    const store = createViewStateStore()
    store.setPending(pending('one'))
    store.setPending(pending('two'))
    expect(store.pending('s')).toEqual([pending('two')])
    store.clearPending('s', 'two')
    expect(store.pending('s')).toEqual([])
  })
  it('scopes pending to the owning session', () => {
    const store = createViewStateStore()
    store.setPending({ ...pending('one'), sessionId: 'other' })
    expect(store.pending('s')).toEqual([])
    expect(store.pending('other')).toHaveLength(1)
  })
  it('keeps values across surfaces and sessions without mutating snapshots', () => {
    const store = createViewStateStore()
    store.setSnapshot({ ...pending('v'), title: 'One', revision: 1, originCallId: 'one' })
    store.setValues('s', 'v', { amount: 3 })
    store.setSnapshot({ ...pending('v'), title: 'Two', revision: 2, originCallId: 'two' })
    expect(store.latest('s', 'v')).toMatchObject({ title: 'Two', revision: 2, originCallId: 'one' })
    expect(store.values('s', 'v')).toEqual({ amount: 3 })
    store.setValues('other', 'v', { amount: 9 })
    expect(store.values('s', 'v')).toEqual({ amount: 3 })
    expect(store.latest('other', 'v')).toBeUndefined()
  })
})

describe('settled view LRU eviction', () => {
  it('evicts the least-recently-used settled snapshots and bindings once capacity is exceeded', () => {
    const store = createViewStateStore(undefined, { maxSettledViews: 3 })
    store.setSnapshot(settled('v1'))
    store.setValues('s', 'v1', { x: 1 })
    store.setSnapshot(settled('v2'))
    store.setValues('s', 'v2', { x: 2 })
    store.setSnapshot(settled('v3'))
    store.setValues('s', 'v3', { x: 3 })

    // Touch v1 so v2 becomes the oldest settled entry.
    expect(store.latest('s', 'v1')?.id).toBe('v1')

    store.setSnapshot(settled('v4'))
    store.setValues('s', 'v4', { x: 4 })

    expect(store.latest('s', 'v2')).toBeUndefined()
    expect(store.values('s', 'v2')).toBeUndefined()
    expect(store.latest('s', 'v1')?.id).toBe('v1')
    expect(store.values('s', 'v1')).toEqual({ x: 1 })
    expect(store.latest('s', 'v3')?.id).toBe('v3')
    expect(store.latest('s', 'v4')?.id).toBe('v4')
  })

  it('never evicts entries with active key subscribers or open pending state', () => {
    const store = createViewStateStore(undefined, { maxSettledViews: 2 })
    store.setSnapshot(settled('sub'))
    store.setValues('s', 'sub', { pinned: true })
    const unsubscribe = store.subscribeKey('s:sub', () => {})

    store.setPending(pending('pend'))
    store.setSnapshot({ ...pending('pend'), originCallId: 'pend' })
    store.setValues('s', 'pend', { waiting: true })

    store.setSnapshot(settled('s1'))
    store.setSnapshot(settled('s2'))
    store.setSnapshot(settled('s3'))

    // Both subscribed ('sub') and pending ('pend') survive, while 's1' is evicted.
    expect(store.latest('s', 'sub')?.id).toBe('sub')
    expect(store.values('s', 'sub')).toEqual({ pinned: true })
    expect(store.latest('s', 'pend')?.id).toBe('pend')
    expect(store.values('s', 'pend')).toEqual({ waiting: true })
    expect(store.latest('s', 's1')).toBeUndefined()
    expect(store.latest('s', 's2')?.id).toBe('s2')
    expect(store.latest('s', 's3')?.id).toBe('s3')

    // Releasing the subscriber and clearing pending makes those old entries eligible on later writes.
    unsubscribe()
    store.clearPending('s', 'pend')
    store.setSnapshot(settled('s4'))
    store.setSnapshot(settled('s5'))
    expect(store.latest('s', 'sub')).toBeUndefined()
    expect(store.latest('s', 'pend')).toBeUndefined()
    expect(store.latest('s', 's4')?.id).toBe('s4')
    expect(store.latest('s', 's5')?.id).toBe('s5')
  })
  it('makes subscribeKey unsubscribe idempotent across shared keys, evicts overflow on final unmount, and guards NaN capacity', () => {
    const store = createViewStateStore(undefined, { maxSettledViews: 1 })
    let calls = 0
    const sharedFn = () => { calls += 1 }
    store.setSnapshot(settled('a'))
    const unsubA1 = store.subscribeKey('s:a', sharedFn)
    const unsubA2 = store.subscribeKey('s:a', sharedFn)
    store.setSnapshot(settled('b'))
    const unsubB = store.subscribeKey('s:b', () => {})

    // Duplicate unsubA1 calls must not decrement unsubA2's active refcount or detach sharedFn from unsubA2.
    calls = 0
    unsubA1()
    unsubA1()
    store.setSnapshot(settled('c'))
    expect(calls).toBe(1)
    expect(store.latest('s', 'a')?.id).toBe('a')
    expect(store.latest('s', 'b')?.id).toBe('b')

    // Releasing both remaining mounted subscribers immediately reclaims overflow without needing another write.
    unsubA2()
    unsubB()
    const surviving = ['a', 'b', 'c'].filter(id => store.latest('s', id) !== undefined)
    expect(surviving).toHaveLength(1)

    // Non-finite maxSettledViews falls back to DEFAULT_MAX_SETTLED_VIEWS rather than disabling eviction.
    const nanStore = createViewStateStore(undefined, { maxSettledViews: Number.NaN })
    for (let i = 0; i < 205; i += 1) nanStore.setSnapshot(settled(`n${i}`))
    expect(nanStore.latest('s', 'n0')).toBeUndefined()
    expect(nanStore.latest('s', 'n204')?.id).toBe('n204')
  })
})

describe('sandbox card state store', () => {
  it('shallow-merges plain objects, clones snapshots, rejects prototype keys and enforces byte + LRU caps', () => {
    const store = createCardStateStore({ maxCards: 2, maxBytes: 128 })
    expect(store.get('card-1')).toEqual({})
    const first = store.merge('card-1', { tab: 'a', count: 1 })
    expect(first).toEqual({ ok: true, state: { tab: 'a', count: 1 } })
    // Mutating the returned snapshot must not mutate stored state.
    if (first.ok) first.state.tab = 'mutated'
    expect(store.get('card-1')).toEqual({ tab: 'a', count: 1 })

    const second = store.merge('card-1', { count: 2, extra: true })
    expect(second).toEqual({ ok: true, state: { tab: 'a', count: 2, extra: true } })

    // Prototype pollution keys and cumulative byte overflow are rejected cleanly.
    expect(store.merge('card-1', JSON.parse('{"__proto__":{"x":1}}'))).toMatchObject({ ok: false })
    expect(store.merge('card-1', { constructor: 'bad' })).toMatchObject({ ok: false })
    expect(store.merge('card-1', { nested: { prototype: {} } })).toMatchObject({ ok: false })
    expect(store.merge('card-1', { big: 'x'.repeat(120) })).toMatchObject({ ok: false })
    expect(store.get('card-1')).toEqual({ tab: 'a', count: 2, extra: true })

    // LRU eviction drops the oldest untouched card once capacity is exceeded.
    expect(store.merge('card-2', { id: 2 })).toMatchObject({ ok: true })
    expect(store.get('card-1')).toEqual({ tab: 'a', count: 2, extra: true })
    expect(store.merge('card-3', { id: 3 })).toMatchObject({ ok: true })
    expect(store.get('card-2')).toEqual({})
    expect(store.get('card-1')).toEqual({ tab: 'a', count: 2, extra: true })
    expect(store.get('card-3')).toEqual({ id: 3 })
  })
})
