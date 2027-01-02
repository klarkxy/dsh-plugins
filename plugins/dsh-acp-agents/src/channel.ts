import type { StreamChunk } from '@deepseek-ai/dsh-llm'

/** Release the caller promptly, then reclaim any result that arrived late. */
export async function untilAbort<T>(pending: Promise<T>, signal?: AbortSignal, late?: (value: T) => void): Promise<T> {
  if (!signal) return pending
  let rejectAbort!: (error: unknown) => void
  const stopped = new Promise<never>((_, reject) => { rejectAbort = reject })
  const abort = () => rejectAbort(signal.reason)
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
  try { return await Promise.race([stopped, pending]) }
  catch (error) {
    if (late && signal.aborted) void pending.then(late).catch(() => {})
    throw error
  } finally { signal.removeEventListener('abort', abort) }
}

export function streamWithCleanup(channel: Channel<StreamChunk>, controller: AbortController, producer: Promise<void>): AsyncIterable<StreamChunk> {
  return {
    [Symbol.asyncIterator]() {
      const iterator = channel[Symbol.asyncIterator]()
      let completed = false
      return {
        async next() {
          const item = await iterator.next()
          if (item.done || item.value.type === 'finish') completed = true
          return item
        },
        async return() {
          if (!completed) controller.abort()
          await producer
          await iterator.return?.()
          return { done: true, value: undefined }
        },
      }
    },
  }
}

export class Channel<T> implements AsyncIterable<T> {
  private readonly values: T[] = []
  private readonly waiters: Array<() => void> = []
  private failure: unknown
  private closed = false

  push(value: T): void {
    if (this.closed) return
    this.values.push(value)
    this.wake()
  }

  end(): void {
    if (this.closed) return
    this.closed = true
    this.wake()
  }

  error(error: unknown): void {
    if (this.closed) return
    this.failure = error
    this.closed = true
    this.wake()
  }

  private wake(): void {
    for (const waiter of this.waiters.splice(0)) waiter()
  }

  private nextValue(): Promise<void> {
    if (this.values.length || this.closed) return Promise.resolve()
    return new Promise(resolve => this.waiters.push(resolve))
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    for (;;) {
      await this.nextValue()
      while (this.values.length) yield this.values.shift()!
      if (this.failure !== undefined) throw this.failure
      if (this.closed) return
    }
  }
}
