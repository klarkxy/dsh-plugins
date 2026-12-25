// Shared bounded-concurrency async mapper for canvas asset reads.
// Caps in-flight host RPCs while preserving input index order and cancellation.

export const DEFAULT_ASSET_CONCURRENCY = 8

export interface MapWithConcurrencyOptions {
  readonly concurrency?: number
  readonly signal?: AbortSignal
}

function abortReasonOf(signal: AbortSignal): unknown {
  try {
    signal.throwIfAborted()
  } catch (reason) {
    return reason
  }
  return signal.reason
}

/**
 * Run an async worker over `items` with at most `concurrency` in-flight promises,
 * returning results in exact input index order.
 * Stops launching new tasks and rejects immediately when `signal` aborts or any worker rejects,
 * without waiting for unresponsive in-flight workers to settle.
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

  return new Promise<R[]>((resolve, reject) => {
    let nextIndex = 0
    let activeWorkers = workerCount
    let settled = false

    const cleanup = () => {
      if (signal !== undefined) {
        signal.removeEventListener('abort', onAbort)
      }
    }

    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }

    const succeed = () => {
      if (settled) return
      settled = true
      cleanup()
      if (signal?.aborted) {
        reject(abortReasonOf(signal))
        return
      }
      resolve(results)
    }

    const onAbort = () => {
      if (signal !== undefined) {
        fail(abortReasonOf(signal))
      }
    }

    if (signal !== undefined) {
      signal.addEventListener('abort', onAbort, { once: true })
    }

    const runWorker = async (): Promise<void> => {
      try {
        while (!settled && !signal?.aborted) {
          const index = nextIndex
          if (index >= items.length) break
          nextIndex = index + 1
          try {
            const value = await worker(items[index]!, index)
            if (!settled) {
              results[index] = value
            }
          } catch (error) {
            fail(error)
            return
          }
        }
      } finally {
        activeWorkers -= 1
        if (activeWorkers === 0) {
          succeed()
        }
      }
    }

    for (let i = 0; i < workerCount; i += 1) {
      void runWorker()
    }
  })
}
