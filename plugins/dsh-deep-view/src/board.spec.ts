import { describe, expect, it } from 'vitest'
import { BOARD_MAX_BYTES, BOARD_MAX_CARD_BYTES, BOARD_MAX_CARDS, createBoardStore } from './board.ts'
import type { ViewNode } from './contracts.ts'
import { DV_STATE_RPC_MAX_BODY_BYTES } from './index.ts'

const view = (text: string): ViewNode => ({ type: 'text', text })
const card = (id: string, text = id) => ({ id, title: id, view: view(text), interactive: false })

describe('pinned board store', () => {
  it('pins, replaces in place, unpins and reorders cards of one session', () => {
    const board = createBoardStore()
    expect(board.list('s1')).toEqual([])
    expect(board.pin('s1', card('a')).ok).toBe(true)
    expect(board.pin('s1', card('b')).ok).toBe(true)
    expect(board.pin('s1', card('c')).ok).toBe(true)
    expect(board.list('s1').map(item => item.id)).toEqual(['a', 'b', 'c'])

    // Re-pinning an id replaces its snapshot without moving it.
    const replaced = board.pin('s1', { ...card('b', 'updated'), revision: 2 })
    expect(replaced.ok).toBe(true)
    expect(board.list('s1').map(item => item.id)).toEqual(['a', 'b', 'c'])
    expect(board.list('s1')[1]).toMatchObject({ title: 'b', view: { text: 'updated' }, revision: 2 })

    expect(board.move('s1', 'c', 0).ok).toBe(true)
    expect(board.list('s1').map(item => item.id)).toEqual(['c', 'a', 'b'])
    // Out-of-range positions clamp instead of dropping the card.
    expect(board.move('s1', 'c', 99).ok).toBe(true)
    expect(board.list('s1').map(item => item.id)).toEqual(['a', 'b', 'c'])
    expect(board.move('s1', 'missing', 0)).toMatchObject({ ok: false, code: 'not-found' })

    expect(board.unpin('s1', 'b').ok).toBe(true)
    expect(board.list('s1').map(item => item.id)).toEqual(['a', 'c'])
    // Unpinning twice and unpinning an unknown session stay harmless.
    expect(board.unpin('s1', 'b')).toEqual({ ok: true, cards: board.list('s1') })
    expect(board.unpin('unknown', 'a')).toEqual({ ok: true, cards: [] })
  })

  it('keeps sessions apart and stamps a pin time', () => {
    const board = createBoardStore()
    board.pin('s1', { ...card('a'), pinnedAt: 42 })
    board.pin('s2', card('b'))
    expect(board.list('s1').map(item => item.id)).toEqual(['a'])
    expect(board.list('s1')[0]!.pinnedAt).toBe(42)
    expect(board.list('s2').map(item => item.id)).toEqual(['b'])
    expect(board.sessions).toBe(2)
    expect(typeof board.pin('s3', card('c')).ok).toBe('boolean')
    expect(board.list('s3')[0]!.pinnedAt).toBeGreaterThan(0)
  })

  it('refuses a pin beyond the card count without losing pinned cards', () => {
    const board = createBoardStore({ maxCards: 2 })
    expect(board.pin('s1', card('a')).ok).toBe(true)
    expect(board.pin('s1', card('b')).ok).toBe(true)
    const refused = board.pin('s1', card('c'))
    expect(refused).toMatchObject({ ok: false, code: 'limit' })
    expect(board.list('s1').map(item => item.id)).toEqual(['a', 'b'])
    // A re-pin of an existing card still fits at the count limit.
    expect(board.pin('s1', card('a', 'again')).ok).toBe(true)
    expect(board.list('s1')[0]!.view).toEqual(view('again'))
  })

  it('refuses a pin beyond the total size and one card that alone exceeds it', () => {
    const board = createBoardStore({ maxBytes: 400 })
    const big = card('big', 'x'.repeat(200))
    expect(board.pin('s1', big).ok).toBe(true)
    const overflow = board.pin('s1', card('next', 'y'.repeat(200)))
    expect(overflow).toMatchObject({ ok: false, code: 'too-large' })
    expect(board.list('s1').map(item => item.id)).toEqual(['big'])
    const single = createBoardStore({ maxBytes: 64 })
    expect(single.pin('s1', big)).toMatchObject({ ok: false, code: 'too-large' })
    expect(single.list('s1')).toEqual([])
  })

  it('rejects an unusable card id and bounds resident sessions', () => {
    const board = createBoardStore({ maxSessions: 2 })
    expect(board.pin('s1', { ...card(''), id: '' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(board.pin('s1', { ...card('a'), id: 'x'.repeat(400) })).toMatchObject({ ok: false, code: 'invalid' })
    board.pin('s1', card('a'))
    board.pin('s2', card('b'))
    board.pin('s3', card('c'))
    expect(board.sessions).toBe(2)
    // The least recently written session is the one dropped.
    expect(board.list('s1')).toEqual([])
    expect(board.list('s3').map(item => item.id)).toEqual(['c'])
  })

  it('refuses one card above the per-card ceiling and keeps the board as it was', () => {
    const board = createBoardStore({ maxCardBytes: 300 })
    expect(board.pin('s1', card('small', 'x')).ok).toBe(true)
    const refused = board.pin('s1', card('big', 'x'.repeat(400)))
    expect(refused).toMatchObject({ ok: false, code: 'too-large' })
    expect(board.list('s1').map(item => item.id)).toEqual(['small'])
  })

  it('ships defaults that bound a session', () => {
    expect(BOARD_MAX_CARDS).toBeGreaterThan(0)
    expect(BOARD_MAX_BYTES).toBeGreaterThan(BOARD_MAX_CARDS)
    expect(BOARD_MAX_CARD_BYTES).toBeGreaterThan(0)
    expect(BOARD_MAX_CARD_BYTES).toBeLessThanOrEqual(BOARD_MAX_BYTES)
    // A card the RPC body cannot carry would be refused by the transport with a
    // bare 413, so the board's own ceiling has to stay below it.
    expect(BOARD_MAX_CARD_BYTES).toBeLessThan(DV_STATE_RPC_MAX_BODY_BYTES)
  })

  it('migrates pinned cards across session handoff and drops empty session slots on unpin', () => {
    const board = createBoardStore({ maxSessions: 2 })
    board.pin('pending-1', card('a', 'Alpha'))
    board.migrate('pending-1', 'real-1')
    expect(board.list('pending-1')).toEqual([])
    expect(board.list('real-1').map(item => item.id)).toEqual(['a'])
    board.unpin('real-1', 'a')
    expect(board.sessions).toBe(0)
  })
})
