import { describe, expect, it } from 'vitest'
import { createRpc } from './index.ts'
import { createBoardStore } from './board.ts'

const rpcOf = (board?: ReturnType<typeof createBoardStore>) =>
  createRpc({} as never, new Map(), new Map(), undefined, new Map(), new Map(), new Map(), undefined, board)
const call = (rpc: ReturnType<typeof createRpc>, endpoint: string, payload: unknown) =>
  rpc(endpoint, payload, new AbortController().signal)
const metric = { type: 'metric', label: 'Total', value: 42 }
const answerView = { type: 'options', id: 'pick', options: [{ label: 'One' }] }

describe('board RPC', () => {
  it('pins, lists, reorders and unpins a session board', async () => {
    const rpc = rpcOf()
    expect(await call(rpc, 'board.list', { sessionId: 's1' })).toEqual({ ok: true, value: { cards: [] } })
    const pinned = await call(rpc, 'board.pin', { sessionId: 's1', card: { id: 'a', title: 'Budget', view: metric, interactive: false, revision: 2 } })
    expect(pinned).toMatchObject({ ok: true, value: { cards: [{ id: 'a', title: 'Budget', interactive: false, revision: 2 }] } })
    // The host revalidates the card, so an answer card stays answerable on the board.
    await call(rpc, 'board.pin', { sessionId: 's1', card: { id: 'b', title: 'Second', view: answerView, interactive: true } })
    const listed = await call(rpc, 'board.list', { sessionId: 's1' })
    expect(listed).toMatchObject({ ok: true, value: { cards: [{ id: 'a' }, { id: 'b', interactive: true }] } })
    // Sessions never see each other's board.
    expect(await call(rpc, 'board.list', { sessionId: 's2' })).toEqual({ ok: true, value: { cards: [] } })

    const moved = await call(rpc, 'board.move', { sessionId: 's1', id: 'b', index: 0 })
    expect(moved).toMatchObject({ ok: true, value: { cards: [{ id: 'b' }, { id: 'a' }] } })
    expect(await call(rpc, 'board.move', { sessionId: 's1', id: 'missing', index: 0 })).toMatchObject({ ok: false, error: { code: 'not-found' } })

    const unpinned = await call(rpc, 'board.unpin', { sessionId: 's1', id: 'b' })
    expect(unpinned).toMatchObject({ ok: true, value: { cards: [{ id: 'a' }] } })
    // Unpinning something that is not pinned stays harmless.
    expect(await call(rpc, 'board.unpin', { sessionId: 's1', id: 'b' })).toMatchObject({ ok: true, value: { cards: [{ id: 'a' }] } })
  })

  it('refuses malformed requests and cards the host cannot validate', async () => {
    const rpc = rpcOf()
    expect(await call(rpc, 'board.list', {})).toMatchObject({ ok: false, error: { code: 'bad-request' } })
    expect(await call(rpc, 'board.pin', { sessionId: 's1', card: { title: 'No id', view: metric } })).toMatchObject({ ok: false, error: { code: 'bad-request' } })
    expect(await call(rpc, 'board.pin', { sessionId: 's1', card: { id: 'a', title: 'Broken', view: { type: 'nope' } } })).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(await call(rpc, 'board.unpin', { sessionId: 's1' })).toMatchObject({ ok: false, error: { code: 'bad-request' } })
    expect(await call(rpc, 'board.move', { sessionId: 's1', id: 'a' })).toMatchObject({ ok: false, error: { code: 'bad-request' } })
    expect(await call(rpc, 'board.move', { sessionId: 's1', id: 'a', index: 1.5 })).toMatchObject({ ok: false, error: { code: 'bad-request' } })
    expect(await call(rpc, 'board.nope', { sessionId: 's1' })).toMatchObject({ ok: false, error: { code: 'not-found' } })
  })

  it('enforces the count limit and keeps the pinned cards', async () => {
    const rpc = rpcOf(createBoardStore({ maxCards: 1 }))
    expect(await call(rpc, 'board.pin', { sessionId: 's1', card: { id: 'a', title: 'A', view: metric, interactive: false } })).toMatchObject({ ok: true })
    const refused = await call(rpc, 'board.pin', { sessionId: 's1', card: { id: 'b', title: 'B', view: metric, interactive: false } })
    expect(refused).toMatchObject({ ok: false, error: { code: 'limit' } })
    expect(await call(rpc, 'board.list', { sessionId: 's1' })).toMatchObject({ ok: true, value: { cards: [{ id: 'a' }] } })
  })
})
