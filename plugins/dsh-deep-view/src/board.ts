// Host-side pinned board: the ShownView snapshots a user pinned from a card's
// title bar, kept per session so a browser reload restores the board. The Host
// holds them in memory, like the sandbox card state, so a plugin or Host
// restart clears the board; a cross-session board is deliberately out of scope.
// Count and total size are bounded, and a pin that would exceed either is
// refused rather than silently dropping a card the user already pinned.
import type { ViewNode } from './contracts.ts'

/** Cards one session may pin. */
export const BOARD_MAX_CARDS = 12
/** Serialized bytes all pinned cards of one session may occupy. */
export const BOARD_MAX_BYTES = 96 * 1024
/**
 * Serialized bytes one pinned card may occupy. It sits below the RPC body
 * ceiling on purpose: a card larger than that never reaches the store, so the
 * transport would answer with a bare 413 instead of the board's own reason.
 */
export const BOARD_MAX_CARD_BYTES = 24 * 1024
/** Sessions kept resident before the least recently written one is dropped. */
export const BOARD_MAX_SESSIONS = 64
/** Upper bound for a pinned card's id. */
export const BOARD_CARD_ID_MAX_CHARS = 160

export type BoardCard = {
  id: string
  title: string
  view: ViewNode
  /** The card carries answer controls, so the board shows it read-only. */
  interactive: boolean
  revision?: number
  pinnedAt: number
}
export type BoardPinInput = Omit<BoardCard, 'pinnedAt'> & { pinnedAt?: number }
export type BoardErrorCode = 'invalid' | 'limit' | 'too-large' | 'not-found'
export type BoardResult =
  | { ok: true; cards: BoardCard[] }
  | { ok: false; code: BoardErrorCode; message: string }
export type BoardStore = {
  /** Pinned cards of one session, in board order. */
  list(sessionId: string): BoardCard[]
  /** Add a card, or replace the snapshot of one already pinned, in place. */
  pin(sessionId: string, card: BoardPinInput): BoardResult
  unpin(sessionId: string, cardId: string): BoardResult
  /** Move a pinned card to a zero-based position, clamped to the board. */
  move(sessionId: string, cardId: string, index: number): BoardResult
  /** Move pinned cards across a session segment handoff; target wins on id collision. */
  migrate(fromSessionId: string, toSessionId: string): number
  /** Sessions currently holding pinned cards. */
  readonly sessions: number
}

const encoder = new TextEncoder()
/** Serialized size of one stored card; a card that cannot be serialized is unbounded. */
function cardBytes(card: BoardPinInput): number {
  try {
    return encoder.encode(JSON.stringify(card) ?? '').length
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

const bound = (value: number | undefined, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback

/**
 * Bounded per-session board store.
 * @param options - card count, per-card byte, total byte and session ceilings; each falls back to its default.
 */
export function createBoardStore(options: { maxCards?: number; maxBytes?: number; maxCardBytes?: number; maxSessions?: number } = {}): BoardStore {
  const maxCards = bound(options.maxCards, BOARD_MAX_CARDS)
  const maxBytes = bound(options.maxBytes, BOARD_MAX_BYTES)
  const maxCardBytes = bound(options.maxCardBytes, BOARD_MAX_CARD_BYTES)
  const maxSessions = bound(options.maxSessions, BOARD_MAX_SESSIONS)
  const sessions = new Map<string, { cards: BoardCard[]; bytes: number }>()
  const copy = (cards: BoardCard[]): BoardCard[] => cards.map(card => ({ ...card }))
  // Re-inserting moves the session to the end, so eviction follows writes.
  const write = (sessionId: string, entry: { cards: BoardCard[]; bytes: number }) => {
    sessions.delete(sessionId)
    sessions.set(sessionId, entry)
    while (sessions.size > maxSessions) {
      const oldest = sessions.keys().next().value
      if (oldest === undefined) break
      sessions.delete(oldest)
    }
  }
  return {
    list(sessionId) {
      const entry = sessions.get(sessionId)
      return entry === undefined ? [] : copy(entry.cards)
    },
    pin(sessionId, card) {
      if (typeof card?.id !== 'string' || card.id === '' || card.id.length > BOARD_CARD_ID_MAX_CHARS) {
        return { ok: false, code: 'invalid', message: `A pinned card needs an id of at most ${BOARD_CARD_ID_MAX_CHARS} characters.` }
      }
      const stored: BoardCard = {
        ...card,
        pinnedAt: typeof card.pinnedAt === 'number' && Number.isFinite(card.pinnedAt) ? card.pinnedAt : Date.now(),
      }
      const bytes = cardBytes(stored)
      if (!Number.isFinite(bytes) || bytes > maxCardBytes) {
        return { ok: false, code: 'too-large', message: `This card is too large for the board; one card may take at most ${maxCardBytes} bytes.` }
      }
      const entry = sessions.get(sessionId) ?? { cards: [], bytes: 0 }
      const at = entry.cards.findIndex(item => item.id === stored.id)
      if (at === -1 && entry.cards.length + 1 > maxCards) {
        return { ok: false, code: 'limit', message: `The board already holds ${maxCards} cards; unpin one first.` }
      }
      const next = copy(entry.cards)
      const nextBytes = entry.bytes - (at === -1 ? 0 : cardBytes(entry.cards[at]!)) + bytes
      if (nextBytes > maxBytes) {
        return { ok: false, code: 'too-large', message: `The board is full; it holds at most ${maxBytes} bytes of pinned cards.` }
      }
      if (at === -1) next.push(stored)
      else next[at] = stored
      write(sessionId, { cards: next, bytes: nextBytes })
      return { ok: true, cards: copy(next) }
    },
    unpin(sessionId, cardId) {
      const entry = sessions.get(sessionId)
      if (entry === undefined) return { ok: true, cards: [] }
      const next = entry.cards.filter(card => card.id !== cardId).map(card => ({ ...card }))
      if (next.length === 0) sessions.delete(sessionId)
      else write(sessionId, { cards: next, bytes: next.reduce((sum, card) => sum + cardBytes(card), 0) })
      return { ok: true, cards: copy(next) }
    },
    move(sessionId, cardId, index) {
      const entry = sessions.get(sessionId)
      const from = entry === undefined ? -1 : entry.cards.findIndex(card => card.id === cardId)
      if (entry === undefined || from === -1) {
        return { ok: false, code: 'not-found', message: 'That card is no longer pinned.' }
      }
      const next = copy(entry.cards)
      const [moved] = next.splice(from, 1)
      const to = Math.max(0, Math.min(next.length, Math.trunc(Number.isFinite(index) ? index : next.length)))
      next.splice(to, 0, moved!)
      write(sessionId, { cards: next, bytes: entry.bytes })
      return { ok: true, cards: copy(next) }
    },
    migrate(fromSessionId, toSessionId) {
      if (fromSessionId === toSessionId) return 0
      const source = sessions.get(fromSessionId)
      if (source === undefined) return 0
      sessions.delete(fromSessionId)
      if (source.cards.length === 0) return 0
      const target = sessions.get(toSessionId) ?? { cards: [], bytes: 0 }
      const merged = copy(target.cards)
      const seen = new Set(merged.map(card => card.id))
      let totalBytes = target.bytes
      let moved = 0
      for (const card of source.cards) {
        if (seen.has(card.id)) continue
        const bytes = cardBytes(card)
        if (merged.length + 1 > maxCards || totalBytes + bytes > maxBytes) continue
        merged.push({ ...card })
        seen.add(card.id)
        totalBytes += bytes
        moved += 1
      }
      if (merged.length > 0) write(toSessionId, { cards: merged, bytes: totalBytes })
      return moved
    },
    get sessions() { return sessions.size },
  }
}
