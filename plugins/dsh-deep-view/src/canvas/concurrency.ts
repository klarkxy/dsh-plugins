// Shared bounded-concurrency async mapper for canvas asset reads.
// Caps in-flight host RPCs while preserving input index order and cancellation.

export const DEFAULT_ASSET_CONCURRENCY = 8

export interface MapWithConcurrencyOptions {
  readonly concurrency?: number
  readonly signal?: AbortSignal
}

/**
 * Run an async worker over `items` with at most `concurrency` in-flight promises,
 * returning results in exact input index order.
 * Stops launching new tasks immediately when `signal` aborts or any worker rejects.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<R>,
  options: MapWithConcurrencyOptions = {},
): Promise<R[]> {
  const { concurrency = DEFAULT_ASSET_CONCURRENCY, signal } = options
  signal?.throwIfAborted()
  if (items.length === 0) return []

  const rawLimit = Number.isFinite(concurrency) ? Math.floor(concurrency) : DEFAULT_ASSET_CONCURRENCY
  const limit = Math.max(1, rawLimit)
  const workerCount = Math.min(limit, items.length)
  const results = new Array<R>(items.length)

  let nextIndex = 0
  let failed = false
  let firstError: unknown

  const runWorker = async (): Promise<void> => {
    while (!failed && !signal?.aborted) {
      const index = nextIndex
      if (index >= items.length) break
      nextIndex = index + 1
      try {
        results[index] = await worker(items[index]!, index)
      } catch (error) {
        if (!failed) {
          failed = true
          firstError = error
        }
        break
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))

  if (failed) throw firstError
  signal?.throwIfAborted()
  return results
}
