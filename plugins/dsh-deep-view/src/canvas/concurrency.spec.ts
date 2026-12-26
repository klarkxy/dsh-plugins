import { describe, expect, it } from 'vitest'
import { DEFAULT_ASSET_CONCURRENCY, mapWithConcurrency } from './concurrency.ts'

describe('mapWithConcurrency', () => {
  it('runs async work with bounded concurrency and preserves input index order', async () => {
    const items = Array.from({ length: 16 }, (_, i) => i)
    let inFlight = 0
    let maxInFlight = 0

    const results = await mapWithConcurrency(items, async (item) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      // Reverse delays so later items finish earlier than earlier items.
      await new Promise<void>(resolve => setTimeout(resolve, (16 - item) * 2))
      inFlight -= 1
      return `item-${item}`
    })

    expect(maxInFlight).toBe(DEFAULT_ASSET_CONCURRENCY)
    expect(results).toEqual(items.map(i => `item-${i}`))
  })

  it('respects custom concurrency limits and handles empty lists', async () => {
    expect(await mapWithConcurrency([], async (x: number) => x)).toEqual([])

    let inFlight = 0
    let maxInFlight = 0
    const results = await mapWithConcurrency(
      [1, 2, 3, 4, 5, 6],
      async (item) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await new Promise<void>(resolve => setTimeout(resolve, 5))
        inFlight -= 1
        return item * 2
      },
      { concurrency: 3 },
    )
    expect(maxInFlight).toBe(3)
    expect(results).toEqual([2, 4, 6, 8, 10, 12])
  })

  it('stops launching new tasks when the AbortSignal aborts', async () => {
    const controller = new AbortController()
    const launched: number[] = []
    await expect(
      mapWithConcurrency(
        [0, 1, 2, 3, 4, 5],
        async (item) => {
          launched.push(item)
          if (item === 0) controller.abort(new Error('cancelled'))
          await new Promise<void>(resolve => setTimeout(resolve, 5))
          return item
        },
        { concurrency: 2, signal: controller.signal },
      ),
    ).rejects.toThrow('cancelled')

    // Only the initial batch of 2 should have launched before abort took effect.
    expect(launched.length).toBeLessThanOrEqual(2)
  })

  it('rejects immediately if signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort(new Error('pre-aborted'))
    let calls = 0
    await expect(
      mapWithConcurrency([1, 2], async (x) => { calls += 1; return x }, { signal: controller.signal }),
    ).rejects.toThrow('pre-aborted')
    expect(calls).toBe(0)
  })

  it('stops launching new tasks on worker error and rejects with the first error', async () => {
    const launched: number[] = []
    await expect(
      mapWithConcurrency(
        [0, 1, 2, 3, 4, 5],
        async (item) => {
          launched.push(item)
          await new Promise<void>(resolve => setTimeout(resolve, item === 1 ? 2 : 10))
          if (item === 1) throw new Error('boom-1')
          if (item === 0) throw new Error('boom-0')
          return item
        },
        { concurrency: 2 },
      ),
    ).rejects.toThrow('boom-1')

    expect(launched).toEqual([0, 1])
  })

  it('rejects immediately on worker error even when a sibling worker never settles', async () => {
    let releaseSibling!: (err: Error) => void
    const siblingSettled = new Promise<number>((_, reject) => {
      releaseSibling = reject
    })
    const startedAt = Date.now()

    await expect(
      mapWithConcurrency(
        [0, 1],
        async (item) => {
          if (item === 0) return siblingSettled
          await new Promise<void>(resolve => setTimeout(resolve, 2))
          throw new Error('fast-fail')
        },
        { concurrency: 2 },
      ),
    ).rejects.toThrow('fast-fail')

    expect(Date.now() - startedAt).toBeLessThan(200)
    // Later rejection from the lingering sibling must be absorbed without unhandled rejection.
    releaseSibling(new Error('late-sibling-error'))
    await new Promise<void>(resolve => setTimeout(resolve, 5))
  })

  it('rejects immediately on signal abort even when in-flight workers ignore the signal', async () => {
    const controller = new AbortController()
    const startedAt = Date.now()
    setTimeout(() => controller.abort(new Error('aborted-while-hung')), 5)

    await expect(
      mapWithConcurrency(
        [0, 1],
        () => new Promise<number>(() => { /* never settles */ }),
        { concurrency: 2, signal: controller.signal },
      ),
    ).rejects.toThrow('aborted-while-hung')

    expect(Date.now() - startedAt).toBeLessThan(200)
  })
})
