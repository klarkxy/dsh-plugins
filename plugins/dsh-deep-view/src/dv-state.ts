// Host-side card state for the sandbox runtime SDK. State belongs to the
// Session, not to one browser tab: the Host keeps it in memory keyed by session
// and card, so a client reload restores what a card stored. Entries are bounded
// and the oldest write is evicted first; one card's state is capped by
// `DV_STATE_MAX_CHARS` in the shared protocol module.
import { mergeDvState, type DvStateMerge } from './canvas/dv-protocol.ts'

/** Upper bound on stored cards across all sessions. */
export const DV_STATE_MAX_CARDS = 256

export type DvStateStore = {
  /** The card's stored state, or an empty object when nothing was stored. */
  get(sessionId: string, cardKey: string): Record<string, unknown>
  /** Shallow-merge one patch; a refused patch leaves the stored state untouched. */
  set(sessionId: string, cardKey: string, patch: unknown): DvStateMerge
  /**
   * Move every card record of one session to another, so a segment handoff
   * keeps what the card stored. A record already present in the target
   * session wins a collision, because the target is the newer segment.
   * @returns how many records moved.
   */
  migrate(fromSessionId: string, toSessionId: string): number
  readonly size: number
}

/**
 * Bounded per-session card-state store.
 * @param maxCards - how many cards stay resident before the oldest write is evicted.
 */
export function createDvStateStore(maxCards: number = DV_STATE_MAX_CARDS): DvStateStore {
  const cards = new Map<string, Record<string, unknown>>()
  const keyOf = (sessionId: string, cardKey: string): string => `${sessionId}\u0000${cardKey}`
  const limit = Math.max(1, Math.trunc(maxCards))
  return {
    get(sessionId, cardKey) {
      const stored = cards.get(keyOf(sessionId, cardKey))
      return stored === undefined ? {} : { ...stored }
    },
    set(sessionId, cardKey, patch) {
      const key = keyOf(sessionId, cardKey)
      const merged = mergeDvState(cards.get(key) ?? {}, patch)
      if ('error' in merged) return merged
      // Re-inserting moves the entry to the end, so eviction follows writes.
      cards.delete(key)
      cards.set(key, merged.state)
      while (cards.size > limit) {
        const oldest = cards.keys().next().value
        if (oldest === undefined) break
        cards.delete(oldest)
      }
      return merged
    },
    migrate(fromSessionId, toSessionId) {
      if (fromSessionId === toSessionId) return 0
      const moved: [string, Record<string, unknown>][] = []
      for (const [key, state] of cards) {
        if (key.startsWith(`${fromSessionId}\u0000`)) moved.push([key, state])
      }
      for (const [key, state] of moved) {
        cards.delete(key)
        const targetKey = `${toSessionId}${key.slice(fromSessionId.length)}`
        const existing = cards.get(targetKey)
        cards.delete(targetKey)
        if (existing === undefined) {
          cards.set(targetKey, state)
        } else {
          const merged = mergeDvState(state, existing)
          cards.set(targetKey, 'error' in merged ? existing : merged.state)
        }
      }
      return moved.length
    },
    get size() { return cards.size },
  }
}
