// Client half of the pinned board: the store that mirrors the Host's per-session
// board over RPC, the right-Sidebar tab that draws it, and the registration that
// puts that tab type into the Sidebar's two-stage registry.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ComponentType } from 'react'
import type { BoardCard, BoardErrorCode, BoardResult } from './board.ts'
import type { RpcResult } from './contracts.ts'
import { uiEn } from './copy.ts'
import { WidgetCard, type MarkdownProps, type ViewLabels } from './widget.tsx'
import type { ViewT } from './ui.tsx'
import { createWorkspaceImageResolver, getWorkspaceImageReader } from './workspace-image.ts'

export type BoardCall = (endpoint: string, payload: unknown) => Promise<unknown>
export type BoardTranslate = (key: string, params?: Record<string, unknown>) => string

export type BoardClient = {
  subscribe(listener: () => void): () => void
  /** Pinned cards of a session, or undefined until the first load settles. */
  cards(sessionId: string): readonly BoardCard[] | undefined
  load(sessionId: string): Promise<void>
  pin(sessionId: string, card: Omit<BoardCard, 'pinnedAt'>): Promise<BoardResult>
  unpin(sessionId: string, cardId: string): Promise<BoardResult>
  move(sessionId: string, cardId: string, index: number): Promise<BoardResult>
  /** Drop cached session mirrors (e.g. after a Host reconnect resets memory). */
  reset(): void
}

/** The plugin's English copy, used until a caller supplies its own translator. */
const fallbackT: BoardTranslate = (key, params) =>
  ((uiEn as Record<string, string>)[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? '{' + name + '}'))

/**
 * Mirror one session's board from the Host. Every write returns the Host's
 * verdict, so a refused pin (count or size limit) reaches the caller instead of
 * being silently dropped.
 */
export function createBoardClient(call: BoardCall): BoardClient {
  const bySession = new Map<string, readonly BoardCard[]>()
  const loading = new Set<string>()
  const generation = new Map<string, number>()
  const listeners = new Set<() => void>()
  const publish = () => { for (const listener of [...listeners]) listener() }
  const nextGen = (sessionId: string): number => {
    const seq = (generation.get(sessionId) ?? 0) + 1
    generation.set(sessionId, seq)
    return seq
  }
  const store = (sessionId: string, cards: BoardCard[], seq: number) => {
    if ((generation.get(sessionId) ?? 0) !== seq) return
    bySession.set(sessionId, cards)
    publish()
  }
  const read = (envelope: unknown): BoardResult => {
    const rpc = envelope as RpcResult<{ cards?: BoardCard[] }> | undefined
    if (rpc?.ok && Array.isArray(rpc.value?.cards)) return { ok: true, cards: rpc.value.cards }
    const error = rpc !== undefined && !rpc.ok ? rpc.error : undefined
    return { ok: false, code: (error?.code as BoardErrorCode | undefined) ?? 'invalid', message: error?.message ?? 'The board is unavailable.' }
  }
  const send = async (endpoint: string, payload: Record<string, unknown>, sessionId: string): Promise<BoardResult> => {
    const seq = nextGen(sessionId)
    try {
      const result = read(await call(endpoint, { sessionId, ...payload }))
      if (result.ok) store(sessionId, result.cards, seq)
      return result
    } catch (error) {
      return { ok: false, code: 'invalid', message: error instanceof Error ? error.message : 'The board is unavailable.' }
    }
  }
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    cards: sessionId => bySession.get(sessionId),
    async load(sessionId) {
      if (bySession.has(sessionId) || loading.has(sessionId)) return
      loading.add(sessionId)
      const seq = nextGen(sessionId)
      try {
        const result = read(await call('board.list', { sessionId }))
        store(sessionId, result.ok ? result.cards : [], seq)
      } catch {
        // Leave the session uncached on transient transport errors so a later render can retry.
      } finally {
        loading.delete(sessionId)
      }
    },
    pin: (sessionId, card) => send('board.pin', { card }, sessionId),
    unpin: (sessionId, cardId) => send('board.unpin', { id: cardId }, sessionId),
    move: (sessionId, cardId, index) => send('board.move', { id: cardId, index }, sessionId),
    reset() {
      bySession.clear()
      loading.clear()
      for (const sessionId of [...generation.keys()]) nextGen(sessionId)
      publish()
    },
  }
}

/** Subscribe to one session's board and load it once. */
export function useBoard(client: BoardClient | undefined, sessionId: string | undefined): readonly BoardCard[] | undefined {
  const subscribe = useCallback((listener: () => void) => client ? client.subscribe(listener) : () => {}, [client])
  const read = useCallback(() => (client !== undefined && sessionId !== undefined ? client.cards(sessionId) : undefined), [client, sessionId])
  const cards = useSyncExternalStore(subscribe, read, read)
  useEffect(() => {
    if (client !== undefined && sessionId !== undefined) void client.load(sessionId)
  }, [client, sessionId])
  return cards
}

/**
 * A stable board id for a fence card: the same fence body pins to the same board
 * entry after a reload, and a changed body is a different card.
 */
export function fenceCardId(code: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < code.length; index += 1) {
    hash ^= code.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return 'fence:' + hash.toString(16)
}

/** This implementation's identity in the Sidebar's tab system; its body registers under it. */
export const BOARD_TAB_ID = '@klarkxy/dsh-deep-view'
/** The page kind `openTab` names. */
export const BOARD_TAB_KIND = 'deep-view-board'

/** Stage one of the registration, shaped like the Sidebar's own tab definition. */
export type BoardTabDefinition = {
  id: string
  kind: string
  title: (address: string) => string
  guide?: readonly { id: string; order: number; title: () => string; description?: () => string }[]
}

export type BoardTabScope = {
  sidebarRightTabs?: { register(definition: BoardTabDefinition): () => void }
  slots?: {
    inject(key: string, callback: () => unknown): () => void
    register(spec: Record<string, unknown>, render: unknown): () => void
  }
  /** Locale namespace of the registration. */
  locale: string
  board: BoardClient
  /** Registration-time translator, for the tab chip and the guide entry. */
  t?: BoardTranslate
  /** Reactive translator for the body, built by the caller from its locale store. */
  useT?: (fallback?: BoardTranslate) => BoardTranslate
  /** Widget key mapper and label hook the card needs, supplied by the client half. */
  viewT?: (t: BoardTranslate) => ViewT
  useLabels?: (t: BoardTranslate) => ViewLabels
  Markdown?: ComponentType<MarkdownProps>
}

/** The board as one page per pane, with an entry on the Sidebar's guide page. */
export function boardTabDefinition(t: BoardTranslate): BoardTabDefinition {
  return {
    id: BOARD_TAB_ID,
    kind: BOARD_TAB_KIND,
    title: () => t('boardTitle'),
    guide: [{ id: 'board', order: 100, title: () => t('boardTitle'), description: () => t('boardGuide') }],
  }
}

export type BoardBodyProps = {
  boardSessionId?: string
  board?: BoardClient
  /** Slot-supplied translator from the host, used as fallback for locales outside en/zh. */
  t?: BoardTranslate
  useT?: (fallback?: BoardTranslate) => BoardTranslate
  viewT?: (t: BoardTranslate) => ViewT
  useLabels?: (t: BoardTranslate) => ViewLabels
  Markdown?: ComponentType<MarkdownProps>
}

/**
 * The board: pinned cards in order, each keeping its live local inputs, with an
 * answer card drawn read-only, plus unpin and reorder.
 */
export function BoardBody(props: BoardBodyProps) {
  const t = props.useT?.(props.t ?? fallbackT) ?? props.t ?? fallbackT
  const viewT = props.viewT ?? ((translate: BoardTranslate) => translate as ViewT)
  const labels = props.useLabels?.(t) ?? { code: { copyLabel: t('copy'), copiedLabel: t('copied') }, footnotes: t('footnotes') }
  const board = props.board
  const sessionId = props.boardSessionId
  const cards = useBoard(board, sessionId)
  const resolveImage = useMemo(
    () => (sessionId === undefined ? undefined : createWorkspaceImageResolver(getWorkspaceImageReader, sessionId)),
    [sessionId],
  )
  useEffect(() => () => resolveImage?.dispose(), [resolveImage])
  const [status, setStatus] = useState<string | undefined>()
  const run = (action: Promise<BoardResult>) => {
    void action.then(result => { setStatus(result.ok ? undefined : result.message) })
  }
  if (board === undefined || sessionId === undefined) {
    return <div className="dvui-root dvui-board"><p className="dvui-local-note">{t('boardUnavailable')}</p></div>
  }
  if (cards === undefined) {
    return <div className="dvui-root dvui-board"><p className="dvui-local-note" role="status">{t('boardLoading')}</p></div>
  }
  if (cards.length === 0) {
    return <div className="dvui-root dvui-board"><p className="dvui-board-empty">{t('boardEmpty')}</p></div>
  }
  return <div className="dvui-root dvui-board">
    <p className="dvui-board-count">{t('boardCount', { n: cards.length })}</p>
    <ol className="dvui-board-list">
      {cards.map((card, index) => <li key={card.id} className="dvui-board-item">
        <WidgetCard title={card.title} view={card.view} t={viewT(t)} labels={labels} Markdown={props.Markdown}
          resolveImage={resolveImage}
          closed={card.interactive} localNote={card.interactive ? t('boardReadOnly') : undefined}
          actions={{ pin: { pinned: true, onToggle: () => { run(board.unpin(sessionId, card.id)) } }, exportPng: true, copyMarkdown: true }} />
        <div className="dvui-board-item-actions">
          <button type="button" disabled={index === 0} onClick={() => { run(board.move(sessionId, card.id, index - 1)) }}>{t('boardMoveUp')}</button>
          <button type="button" disabled={index === cards.length - 1} onClick={() => { run(board.move(sessionId, card.id, index + 1)) }}>{t('boardMoveDown')}</button>
        </div>
      </li>)}
    </ol>
    {status ? <p className="dvui-tool-error" role="alert">{status}</p> : null}
  </div>
}

/**
 * Register the board tab type and its body. A host without the Sidebar's tab
 * registry or slot registry gets nothing, and the disposer is a no-op.
 */
export function registerBoardTab(scope: BoardTabScope): () => void {
  const tabs = scope.sidebarRightTabs
  const slots = scope.slots
  if (typeof tabs?.register !== 'function' || typeof slots?.inject !== 'function' || typeof slots.register !== 'function') return () => {}
  const disposeType = tabs.register(boardTabDefinition(scope.t ?? fallbackT))
  const disposeBody = slots.inject('sidebar.right.pane.tab', () => slots.register({
    name: 'sidebar.right.pane.tab', key: BOARD_TAB_ID, locale: scope.locale,
    inject: (sessionId: string) => ({
      boardSessionId: sessionId,
      board: scope.board,
      ...(scope.useT !== undefined ? { useT: scope.useT } : {}),
      ...(scope.viewT !== undefined ? { viewT: scope.viewT } : {}),
      ...(scope.useLabels !== undefined ? { useLabels: scope.useLabels } : {}),
      ...(scope.Markdown !== undefined ? { Markdown: scope.Markdown } : {}),
    }),
  }, BoardBody))
  return () => { disposeBody(); disposeType() }
}
