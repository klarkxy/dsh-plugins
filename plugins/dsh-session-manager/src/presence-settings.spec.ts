import { describe, expect, it, vi } from 'vitest'
import { PresenceSettingsStore } from './presence-settings.ts'
import { parsePresenceSettings, type PresenceSettings } from './storage.ts'

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function fixture(initial?: unknown) {
  let durable = initial
  const gate = deferred()
  const close = vi.fn(async () => {})
  const put = vi.fn(async (_key: string, row: Record<string, unknown>) => {
    if (put.mock.calls.length === 1) await gate.promise
    durable = row
  })
  const store = new PresenceSettingsStore({ table: () => ({ entries: () => [][Symbol.iterator](), get: () => durable, put: put as never }), close })
  return { store, put, gate, close, durable: () => durable as PresenceSettings & { model?: unknown } }
}

describe('presence settings storage', () => {
  it('opens legacy rows carrying deprecated model route fields cleanly without schema errors', () => {
    const legacy = {
      revision: 7,
      model: { provider: 'p', model: 'old-recap', reasoningEffort: 'low' },
      ghostModel: { provider: 'p', model: 'old-ghost' },
      judgeModel: { provider: 'p', model: 'old-judge' },
      handoffModel: null,
      suggestions: { s1: { seq: 5, text: 'Continue testing', key: 'legacy-hash' } },
    }
    const parsed = parsePresenceSettings(legacy)
    expect(parsed).toEqual({
      revision: 7,
      suggestions: { s1: { seq: 5, text: 'Continue testing', key: 'legacy-hash' } },
      recaps: {},
    })
  })

  it('merges concurrent post-turn suggestions and recaps against the latest row with increasing revisions', async () => {
    const f = fixture()
    const first = f.store.rememberPostTurn('a', 5, {
      suggestion: 'first',
      recap: { summary: 'Topic A', progress: 'Halfway', nextStep: 'Finish' },
    })
    const second = f.store.rememberSuggestion('b', 7, null)
    const third = f.store.rememberRecap('b', 7, { summary: 'Topic B', progress: '', nextStep: '' })
    const fourth = f.store.rememberSuggestion('a', 9, 'latest')
    await Promise.resolve()
    expect(f.put).toHaveBeenCalledTimes(1)
    expect(f.store.read().revision).toBe(0)
    f.gate.resolve()
    await Promise.all([first, second, third, fourth])
    expect(f.put.mock.calls.map(([, row]) => row.revision)).toEqual([1, 2, 3, 4])
    expect(f.store.suggestion('a')).toEqual({ seq: 9, text: 'latest' })
    expect(f.store.suggestion('b')).toEqual({ seq: 7, text: null })
    expect(f.store.recap('a')).toEqual({ seq: 5, recap: { summary: 'Topic A', progress: 'Halfway', nextStep: 'Finish' } })
    expect(f.store.recap('b')).toEqual({ seq: 7, recap: { summary: 'Topic B', progress: '', nextStep: '' } })
    // Reparse durable row through strict schema.
    expect(parsePresenceSettings(f.durable())).toEqual(f.store.read())
  })

  it('checks cancellation at execution time and keeps the queue usable after failure', async () => {
    const f = fixture()
    const first = f.store.rememberSuggestion('a', 1, 'ok')
    const cancelled = new AbortController()
    const skipped = f.store.rememberSuggestion('cancelled', 1, null, cancelled.signal)
    const skipCheck = expect(skipped).rejects.toMatchObject({ name: 'AbortError' })
    cancelled.abort()
    f.gate.resolve()
    await first
    await skipCheck
    expect(f.put).toHaveBeenCalledTimes(1)
    expect(f.store.suggestion('cancelled')).toBeUndefined()

    const failed = fixture()
    const write = failed.store.rememberSuggestion('x', 1, 'lost')
    const check = expect(write).rejects.toThrow('disk failed')
    failed.gate.reject(new Error('disk failed'))
    await check
    expect(failed.store.read().revision).toBe(0)
    await failed.store.rememberSuggestion('x', 2, 'saved')
    expect(failed.store.suggestion('x')).toEqual({ seq: 2, text: 'saved' })
  })

  it('rejects queued/new work on close, drains an admitted put and closes exactly once', async () => {
    const f = fixture()
    const abort = new AbortController()
    const first = f.store.rememberSuggestion('a', 1, 'committed', abort.signal)
    const queued = f.store.rememberRecap('b', 1, null)
    const queuedCheck = expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    await Promise.resolve()
    const closing = f.store.close()
    expect(f.store.close()).toBe(closing)
    abort.abort()
    await expect(f.store.rememberSuggestion('c', 1, null)).rejects.toThrow(/unloaded/)
    expect(f.close).not.toHaveBeenCalled()
    f.gate.resolve()
    await first
    await queuedCheck
    await closing
    expect(f.close).toHaveBeenCalledTimes(1)
    expect(f.put).toHaveBeenCalledTimes(1)
    expect(f.store.suggestion('a')).toEqual({ seq: 1, text: 'committed' })
  })

  it('never overwrites a stored suggestion or recap with an older seq', async () => {
    const f = fixture()
    const newer = f.store.rememberPostTurn('a', 10, {
      suggestion: 'new line',
      recap: { summary: 'New recap', progress: '', nextStep: '' },
    })
    const stale = f.store.rememberPostTurn('a', 4, {
      suggestion: 'old line',
      recap: { summary: 'Old recap', progress: '', nextStep: '' },
    })
    f.gate.resolve()
    await Promise.all([newer, stale])
    expect(f.store.suggestion('a')).toEqual({ seq: 10, text: 'new line' })
    expect(f.store.recap('a')).toEqual({ seq: 10, recap: { summary: 'New recap', progress: '', nextStep: '' } })
  })

  it('bounds both suggestions and recaps maps to 200 entries with LRU eviction', async () => {
    const suggestions = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`s${i}`, { seq: i, text: null }]))
    const recaps = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`s${i}`, { seq: i, recap: null }]))
    const f = fixture({ revision: 8, model: null, suggestions, recaps })
    const first = f.store.rememberPostTurn('a', 201, { suggestion: 'a', recap: { summary: 'A', progress: '', nextStep: '' } })
    const second = f.store.rememberPostTurn('b', 202, { suggestion: 'b', recap: { summary: 'B', progress: '', nextStep: '' } })
    f.gate.resolve()
    await Promise.all([first, second])
    expect(Object.keys(f.store.read().suggestions)).toHaveLength(200)
    expect(Object.keys(f.store.read().recaps)).toHaveLength(200)
    expect(f.store.suggestion('s0')).toBeUndefined()
    expect(f.store.suggestion('s1')).toBeUndefined()
    expect(f.store.recap('s0')).toBeUndefined()
    expect(f.store.recap('s1')).toBeUndefined()
    expect(f.store.suggestion('a')?.text).toBe('a')
    expect(f.store.recap('b')?.recap?.summary).toBe('B')
  })
})
