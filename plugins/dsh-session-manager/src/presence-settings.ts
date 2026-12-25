import type { RecapPayload } from './contracts.ts'
import {
  SETTINGS_KEY,
  parsePresenceSettings,
  type GhostSuggestion,
  type PresenceSettings,
  type StoredRecap,
} from './storage.ts'

export interface PresenceDomainHandle {
  table(name: 'settings' | 'auto_continue' | 'auto_continue_recent'): {
    entries(): IterableIterator<[unknown, unknown]>
    get(key: string): unknown
    put(key: string, value: unknown): Promise<void>
  }
  close(): Promise<void>
}

export interface PresenceWriteOptions {
  readonly signal?: AbortSignal
  readonly expectedRevision?: number
}

const MAX_STORED_SESSIONS = 200

function putBounded<T>(
  map: Readonly<Record<string, T>>,
  sessionId: string,
  value: T,
  maxEntries = MAX_STORED_SESSIONS,
): Record<string, T> {
  const next: Record<string, T> = { ...map }
  // Delete before re-inserting so updating an existing session refreshes its LRU position.
  delete next[sessionId]
  next[sessionId] = value
  const ids = Object.keys(next)
  while (ids.length > maxEntries) {
    const oldest = ids.shift()!
    delete next[oldest]
  }
  return next
}

/** Serialize transforms, rather than snapshots, over the durable whole-row put. */
export class PresenceSettingsStore {
  private row: PresenceSettings
  private tail: Promise<unknown> = Promise.resolve()
  private closing: Promise<void> | undefined
  private readonly lifetime = new AbortController()
  readonly signal = this.lifetime.signal

  constructor(private readonly domain: PresenceDomainHandle) {
    this.row = parsePresenceSettings(domain.table('settings').get(SETTINGS_KEY))
      ?? { revision: 0, suggestions: {}, recaps: {} }
  }

  read(): PresenceSettings { return this.row }

  suggestion(sessionId: string): GhostSuggestion | undefined { return this.row.suggestions[sessionId] }

  recap(sessionId: string): StoredRecap | undefined { return this.row.recaps[sessionId] }

  async rememberSuggestion(sessionId: string, seq: number, text: string | null, signal?: AbortSignal): Promise<void> {
    await this.rememberPostTurn(sessionId, seq, { suggestion: text }, signal)
  }

  async rememberRecap(sessionId: string, seq: number, recap: RecapPayload | null, signal?: AbortSignal): Promise<void> {
    await this.rememberPostTurn(sessionId, seq, { recap }, signal)
  }

  /** Persist any combination of suggestion and recap produced for one ended turn in a single write. */
  async rememberPostTurn(
    sessionId: string,
    seq: number,
    payload: {
      readonly suggestion?: string | null
      readonly recap?: RecapPayload | null
    },
    signal?: AbortSignal,
  ): Promise<void> {
    if (payload.suggestion === undefined && payload.recap === undefined) return
    await this.commit(row => {
      const prevSuggestion = row.suggestions[sessionId]
      const prevRecap = row.recaps[sessionId]
      const writeSuggestion = payload.suggestion !== undefined && (prevSuggestion === undefined || seq >= prevSuggestion.seq)
      const writeRecap = payload.recap !== undefined && (prevRecap === undefined || seq >= prevRecap.seq)
      return {
        ...row,
        ...(writeSuggestion ? {
          suggestions: putBounded(row.suggestions, sessionId, { seq, text: payload.suggestion! }),
        } : {}),
        ...(writeRecap ? {
          recaps: putBounded(row.recaps, sessionId, { seq, recap: payload.recap! }),
        } : {}),
      }
    }, { signal })
  }

  private commit(transform: (row: PresenceSettings) => PresenceSettings, options?: PresenceWriteOptions): Promise<number> {
    if (this.signal.aborted) return Promise.reject(new Error('Session Manager settings owner unloaded'))
    const operation = this.tail.then(async () => {
      this.signal.throwIfAborted()
      options?.signal?.throwIfAborted()
      if (options?.expectedRevision !== undefined && options.expectedRevision !== this.row.revision) {
        throw new Error('Session Manager settings changed; refresh and retry')
      }
      const next = { ...transform(this.row), revision: this.row.revision + 1 }
      // Keep `model: null` on durable writes so older readers validating the
      // v1 schema remain compatible alongside the optional `recaps` map.
      const durable = {
        revision: next.revision,
        model: null,
        suggestions: next.suggestions,
        recaps: next.recaps,
      }
      // No await between the live-row transform/CAS and put admission. Once
      // admitted, cancellation cannot roll back the durable write.
      await this.domain.table('settings').put(SETTINGS_KEY, durable)
      this.row = next
      return next.revision
    })
    this.tail = operation.catch(() => {})
    return operation
  }

  close(): Promise<void> {
    if (this.closing !== undefined) return this.closing
    this.lifetime.abort()
    this.closing = this.tail.then(() => this.domain.close())
    return this.closing
  }
}
