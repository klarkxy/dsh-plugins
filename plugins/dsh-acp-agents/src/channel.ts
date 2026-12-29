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
