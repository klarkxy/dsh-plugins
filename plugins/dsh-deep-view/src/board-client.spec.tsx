import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { BoardCard } from './board.ts'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
// react-dom latches its DOM support while the module loads, so it is imported
// only after the globals above exist.
let createRoot: typeof import('react-dom/client').createRoot
let board: typeof import('./board-client.tsx')
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  board = await import('./board-client.tsx')
})
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const flush = async () => { await act(async () => { await new Promise<void>(resolve => { setTimeout(resolve, 0) }) }) }

type FakeHost = {
  call(endpoint: string, payload: unknown): Promise<unknown>
  calls: [string, Record<string, unknown>][]
  cards: BoardCard[]
  refuse?: string
}
/** A Host that keeps one board in memory and records every endpoint it is asked. */
function fakeHost(initial: BoardCard[] = []): FakeHost {
  const cards = [...initial]
  const calls: [string, Record<string, unknown>][] = []
  const host = {
    cards,
    calls,
    call: async (endpoint: string, payload: unknown) => {
      const body = payload as { sessionId: string; card?: Omit<BoardCard, 'pinnedAt'>; id?: string; index?: number }
      calls.push([endpoint, body as Record<string, unknown>])
      if (host.refuse !== undefined) return { ok: false, error: { code: 'limit', message: host.refuse } }
      if (endpoint === 'board.list') return { ok: true, value: { cards: [...cards] } }
      if (endpoint === 'board.pin' && body.card !== undefined) {
        cards.push({ ...body.card, pinnedAt: 1 })
        return { ok: true, value: { cards: [...cards] } }
      }
      if (endpoint === 'board.unpin') {
        const next = cards.filter(card => card.id !== body.id)
        cards.splice(0, cards.length, ...next)
        return { ok: true, value: { cards: [...cards] } }
      }
      if (endpoint === 'board.move') {
        const from = cards.findIndex(card => card.id === body.id)
        if (from === -1) return { ok: false, error: { code: 'not-found', message: 'That card is no longer pinned.' } }
        const [moved] = cards.splice(from, 1)
        cards.splice(Math.max(0, Math.min(cards.length, body.index ?? 0)), 0, moved!)
        return { ok: true, value: { cards: [...cards] } }
      }
      return { ok: false, error: { code: 'not-found', message: 'Unknown endpoint' } }
    },
  } as FakeHost
  return host
}

describe('board client store', () => {
  it('mirrors the host board and reports a refused pin without losing the mirror', async () => {
    const host = fakeHost([{ id: 'a', title: 'A', view: { type: 'text', text: 'a' }, interactive: false, pinnedAt: 1 }])
    const client = board.createBoardClient(host.call)
    expect(client.cards('s1')).toBeUndefined()
    await client.load('s1')
    expect(client.cards('s1')?.map(card => card.id)).toEqual(['a'])
    // A settled board is never re-fetched.
    await client.load('s1')
    expect(host.calls.filter(([endpoint]) => endpoint === 'board.list')).toHaveLength(1)

    const pinned = await client.pin('s1', { id: 'b', title: 'B', view: { type: 'text', text: 'b' }, interactive: false })
    expect(pinned.ok).toBe(true)
    expect(client.cards('s1')?.map(card => card.id)).toEqual(['a', 'b'])
    expect(host.calls.at(-1)).toEqual(['board.pin', { sessionId: 's1', card: { id: 'b', title: 'B', view: { type: 'text', text: 'b' }, interactive: false } }])

    host.refuse = 'The board already holds 12 cards; unpin one first.'
    const refused = await client.pin('s1', { id: 'c', title: 'C', view: { type: 'text', text: 'c' }, interactive: false })
    expect(refused).toEqual({ ok: false, code: 'limit', message: 'The board already holds 12 cards; unpin one first.' })
    expect(client.cards('s1')?.map(card => card.id)).toEqual(['a', 'b'])

    // A transport failure is a refusal, not a throw.
    const broken = board.createBoardClient(async () => { throw new Error('offline') })
    expect(await broken.unpin('s1', 'a')).toMatchObject({ ok: false })
    // An unusable envelope settles as an empty board instead of retrying forever.
    const empty = board.createBoardClient(async () => ({ ok: false, error: { code: 'not-found', message: 'no' } }))
    await empty.load('s2')
    expect(empty.cards('s2')).toEqual([])
  })

  it('keys a fence card by its body', () => {
    expect(board.fenceCardId('root = Text("hi")')).toBe(board.fenceCardId('root = Text("hi")'))
    expect(board.fenceCardId('root = Text("hi")')).not.toBe(board.fenceCardId('root = Text("ho")'))
    expect(board.fenceCardId('x')).toMatch(/^fence:[0-9a-f]+$/)
  })
})

describe('board tab body', () => {
  const liveView = { type: 'stack' as const, children: [
    { type: 'number' as const, id: 'price', label: 'Price', value: 2 },
    { type: 'metric' as const, label: 'Total', value: { '=': 'price * 3' } },
  ] }

  it('keeps live formula linkage on a pinned card and draws an answer card read-only', async () => {
    const host = fakeHost([
      { id: 'live', title: 'Budget', view: liveView, interactive: false, pinnedAt: 1 },
      { id: 'ask', title: 'Pick', view: { type: 'options', id: 'pick', options: [{ label: 'One' }] }, interactive: true, pinnedAt: 2 },
    ])
    const client = board.createBoardClient(host.call)
    const root = createRoot(document.getElementById('root')!)
    await act(async () => { root.render(<board.BoardBody boardSessionId="s1" board={client} />) })
    await flush()
    expect(document.querySelector('.dvui-board-count')?.textContent).toBe('2 pinned cards')
    expect([...document.querySelectorAll('.dvui-metric-value')].map(node => node.textContent)).toEqual(['6'])
    const input = document.querySelector('input[type=number]') as HTMLInputElement
    expect(input.disabled).toBe(false)
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(input, '5'); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect([...document.querySelectorAll('.dvui-metric-value')].map(node => node.textContent)).toEqual(['15'])
    // The answer card answers nowhere: its options are receipts and the note says so.
    expect(document.querySelectorAll('.dvui-view.dvui-closed')).toHaveLength(1)
    expect(document.querySelector('button.dvui-option')).toBeNull()
    expect(document.body.textContent).toContain('This card is read-only on the board; answer it where it appeared.')
    await act(async () => root.unmount())
  })

  it('reorders and unpins from the board', async () => {
    const host = fakeHost([
      { id: 'a', title: 'First', view: { type: 'text', text: 'a' }, interactive: false, pinnedAt: 1 },
      { id: 'b', title: 'Second', view: { type: 'text', text: 'b' }, interactive: false, pinnedAt: 2 },
    ])
    const client = board.createBoardClient(host.call)
    const root = createRoot(document.getElementById('root')!)
    await act(async () => { root.render(<board.BoardBody boardSessionId="s1" board={client} />) })
    await flush()
    const titles = () => [...document.querySelectorAll('.dvui-board-item .dvui-title')].map(node => node.textContent)
    const moves = () => [...document.querySelectorAll<HTMLButtonElement>('.dvui-board-item-actions button')]
    expect(titles()).toEqual(['First', 'Second'])
    // The first card cannot move up and the last cannot move down.
    expect(moves().map(button => button.disabled)).toEqual([true, false, false, true])
    await act(async () => { moves()[1]!.click() })
    await flush()
    expect(titles()).toEqual(['Second', 'First'])
    expect(host.calls.at(-1)).toEqual(['board.move', { sessionId: 's1', id: 'a', index: 1 }])
    const unpins = [...document.querySelectorAll<HTMLButtonElement>('.dvui-icon-action')]
      .filter(button => button.getAttribute('aria-label') === 'Unpin from board')
    expect(unpins).toHaveLength(2)
    await act(async () => { unpins[0]!.click() })
    await flush()
    expect(titles()).toEqual(['First'])
    expect(host.calls.at(-1)).toEqual(['board.unpin', { sessionId: 's1', id: 'b' }])
    await act(async () => root.unmount())
  })

  it('shows the empty and unavailable states', async () => {
    const client = board.createBoardClient(fakeHost().call)
    const root = createRoot(document.getElementById('root')!)
    await act(async () => { root.render(<board.BoardBody boardSessionId="s1" board={client} />) })
    await flush()
    expect(document.body.textContent).toContain('No pinned cards yet.')
    await act(async () => { root.render(<board.BoardBody />) })
    expect(document.body.textContent).toContain('The board is unavailable in this session.')
    await act(async () => root.unmount())
  })
})

describe('board tab registration', () => {
  it('registers the tab type and its body, and stays out of a host without them', () => {
    const definitions: Record<string, unknown>[] = []
    const specs: Record<string, unknown>[] = []
    const injected: string[] = []
    const scope = {
      sidebarRightTabs: {
        register(definition: Record<string, unknown>) { definitions.push(definition); return () => { definitions.length = 0 } },
      },
      slots: {
        inject(key: string, callback: () => unknown) { injected.push(key); callback(); return () => { injected.length = 0 } },
        register(spec: Record<string, unknown>) { specs.push(spec); return () => { specs.length = 0 } },
      },
      locale: 'deep-view',
      board: board.createBoardClient(async () => ({ ok: true, value: { cards: [] } })),
      t: (key: string) => key,
    }
    const dispose = board.registerBoardTab(scope)
    expect(definitions).toHaveLength(1)
    expect(definitions[0]).toMatchObject({ id: board.BOARD_TAB_ID, kind: board.BOARD_TAB_KIND })
    expect((definitions[0]!.title as (address: string) => string)('sidebar://deep-view-board')).toBe('boardTitle')
    const guide = definitions[0]!.guide as { id: string; order: number; title: () => string; description?: () => string }[]
    expect(guide[0]!.title()).toBe('boardTitle')
    expect(guide[0]!.description?.()).toBe('boardGuide')
    expect(injected).toEqual(['sidebar.right.pane.tab'])
    expect(specs[0]).toMatchObject({ name: 'sidebar.right.pane.tab', key: board.BOARD_TAB_ID, locale: 'deep-view' })
    const props = (specs[0]!.inject as (sessionId: string) => Record<string, unknown>)('session-9')
    expect(props.boardSessionId).toBe('session-9')
    expect(props.board).toBe(scope.board)
    dispose()
    expect(definitions).toHaveLength(0)
    expect(injected).toHaveLength(0)
    expect(() => board.registerBoardTab({} as never)()).not.toThrow()
  })

  it('guards against out-of-order board.list overwrites and supports reset()', async () => {
    let resolveFirst!: (value: unknown) => void
    let callCount = 0
    const client = board.createBoardClient(async (method) => {
      callCount += 1
      if (method === 'board.list' && callCount === 1) {
        return new Promise(resolve => { resolveFirst = resolve }) as never
      }
      if (method === 'board.pin') {
        return { ok: true, value: { cards: [{ id: 'new', title: 'Pinned', view: { type: 'text', text: 'hi' }, interactive: false, pinnedAt: 2 }] } }
      }
      return { ok: true, value: { cards: [] } }
    })
    const staleLoad = client.load('s1')
    await client.pin('s1', { id: 'new', title: 'Pinned', view: { type: 'text', text: 'hi' }, interactive: false })
    resolveFirst({ ok: true, value: { cards: [] } })
    await staleLoad
    expect(client.cards('s1').map(item => item.id)).toEqual(['new'])
    client.reset()
    expect(client.cards('s1')).toBeUndefined()
  })
})
