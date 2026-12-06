import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { uiEn } from '../copy.ts'
import type { ComposerActions, InputSnapshot } from '../draft.ts'
import { CANVAS_HTML_EVENT, CANVAS_HTML_READY_EVENT } from './capture.ts'
import { DV_REQUEST_EVENT, DV_RESPONSE_EVENT, DV_STATE_EVENT } from './dv-protocol.ts'
import { DV_STATE_TIMEOUT_MS } from './dv-bridge.tsx'
import { InlineHtmlCard, type InlineHtmlCardProps } from './InlineHtmlCard.tsx'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let createRoot: typeof import('react-dom/client').createRoot
let lastShell = ''
const shells: string[] = []

beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  const w = dom.window as { URL: typeof URL }
  let count = 0
  w.URL.createObjectURL = () => `blob:dv-${count++}`
  w.URL.revokeObjectURL = () => {}
  URL.createObjectURL = w.URL.createObjectURL
  URL.revokeObjectURL = w.URL.revokeObjectURL
  const OrigBlob = globalThis.Blob
  globalThis.Blob = class extends OrigBlob {
    constructor(parts?: BlobPart[], opts?: BlobPropertyBag) {
      super(parts, opts)
      if (parts && typeof parts[0] === 'string') {
        lastShell = parts[0]
        shells.push(parts[0])
      }
    }
  } as typeof Blob
})
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const t = (key: string, params?: Record<string, unknown>) =>
  (uiEn[key as keyof typeof uiEn] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
const useInput = (snapshot: InputSnapshot) => <T,>(selector: (value: InputSnapshot) => T): T => selector(snapshot)
const composer = (overrides: Partial<ComposerActions> = {}): ComposerActions => ({
  captureInsertion: () => ({ start: 0, end: 0 }),
  insertText: vi.fn(() => true),
  setDraft: vi.fn(),
  persistDraft: vi.fn(),
  ...overrides,
})
const frameOf = () => document.querySelector('[data-deep-view-inline-html-frame]') as HTMLIFrameElement

/** Deliver one sandbox message to the card, exactly as the frame would. */
function post(data: unknown, source: Window): void {
  const event = new dom.window.Event('message') as MessageEvent
  Object.defineProperty(event, 'data', { value: data })
  Object.defineProperty(event, 'source', { value: source })
  window.dispatchEvent(event)
}

/** The nonce the card minted for its frame, read back from the shell document. */
function shellNonce(): string {
  const match = /\}\)\("([^"]+)","content"/.exec(lastShell)
  if (!match) throw new Error('The shell document was not built')
  return match[1]!
}

type Sent = {
  type?: string
  id?: string
  ok?: boolean
  value?: unknown
  error?: { code?: string }
  state?: unknown
  final?: boolean
}

const settle = async () => { await act(async () => { await new Promise(resolve => { setTimeout(resolve, 0) }) }) }
const request = (nonce: string, id: string, method: string, params: unknown = {}) =>
  ({ type: DV_REQUEST_EVENT, nonce, id, method, params })
const responseOf = (sent: Sent[], id: string) => sent.find(message => message.type === DV_RESPONSE_EVENT && message.id === id)

/** Mount one card, announce sandbox readiness and record everything the host posts back. */
async function mountCard(props: Partial<InlineHtmlCardProps> = {}) {
  const root = createRoot(document.getElementById('root')!)
  const { html = '<p>card</p>', ...rest } = props
  await act(async () => { root.render(<InlineHtmlCard html={html} streaming={false} t={t} {...rest} />) })
  const frame = frameOf()
  const sent: Sent[] = []
  const target = frame.contentWindow!
  target.postMessage = ((message: unknown) => { sent.push(message as Sent) }) as typeof target.postMessage
  const nonce = shellNonce()
  await act(async () => { post({ type: CANVAS_HTML_READY_EVENT, nonce }, target) })
  await settle()
  return { root, frame, target, nonce, sent }
}

describe('sandbox SDK host bridge', () => {
  it('drops a request from another window, another nonce, an unknown type or an unknown method', async () => {
    const actions = composer()
    const { root, target, nonce, sent } = await mountCard({ inputActions: actions, useInput: useInput({ draft: '', phase: 'plain' }) })
    sent.length = 0
    post(request(nonce, 'a', 'ask', { text: 'fill me' }), dom.window as unknown as Window)
    post({ ...request(nonce, 'b', 'ask', { text: 'fill me' }), nonce: 'other-nonce' }, target)
    post({ type: 'dvui-dv-unknown', nonce, id: 'c', method: 'ask', params: { text: 'fill me' } }, target)
    post(request(nonce, 'd', 'launchMissiles', {}), target)
    post({ type: DV_REQUEST_EVENT, nonce, id: '', method: 'ask', params: { text: 'fill me' } }, target)
    await settle()
    expect(sent.filter(message => message.type === DV_RESPONSE_EVENT)).toEqual([])
    expect(actions.setDraft).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('refuses a malformed request without touching the composer or the host', async () => {
    const actions = composer()
    const endpoints: string[] = []
    const call = async (endpoint: string) => {
      endpoints.push(endpoint)
      return { ok: true, value: { state: {} } }
    }
    const { root, target, nonce, sent } = await mountCard({
      sessionId: 's1',
      cardKey: 'card-1',
      call,
      inputActions: actions,
      useInput: useInput({ draft: '', phase: 'plain' }),
    })
    await act(async () => { post(request(nonce, 'ask-blank', 'ask', { text: '   ' }), target) })
    expect(responseOf(sent, 'ask-blank')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(actions.setDraft).not.toHaveBeenCalled()
    await act(async () => { post(request(nonce, 'ans-bad', 'answer', { action: 'pick' }), target) })
    expect(responseOf(sent, 'ans-bad')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    // A malformed request never reaches the pending or reply endpoint.
    expect(endpoints).toEqual(['dv.state.get'])
    await act(async () => root.unmount())
  })

  it('fills the composer draft for dv.ask and asks before touching an existing draft', async () => {
    const actions = composer()
    const { root, target, nonce, sent } = await mountCard({ inputActions: actions, useInput: useInput({ draft: '', phase: 'plain' }) })
    await act(async () => { post(request(nonce, 'ask-1', 'ask', { text: 'Explain the failing step' }), target) })
    expect(responseOf(sent, 'ask-1')).toMatchObject({ ok: true, value: { status: 'filled' } })
    expect(actions.setDraft).toHaveBeenCalledWith('Explain the failing step')
    expect(actions.persistDraft).toHaveBeenCalled()
    expect(actions.insertText).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Added to the composer')
    await act(async () => root.unmount())

    const appending = composer()
    const second = await mountCard({ inputActions: appending, useInput: useInput({ draft: 'keep me', phase: 'plain' }) })
    await act(async () => { post(request(second.nonce, 'ask-2', 'ask', { text: 'and this' }), second.target) })
    expect(responseOf(second.sent, 'ask-2')).toMatchObject({ ok: true, value: { status: 'conflict' } })
    expect(appending.setDraft).not.toHaveBeenCalled()
    expect(appending.insertText).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('already has a draft')
    const append = [...document.querySelectorAll('button')].find(button => button.textContent === 'Keep and append')!
    await act(async () => { append.click() })
    expect(appending.insertText).toHaveBeenCalledWith(expect.stringContaining('and this'), expect.anything())
    await act(async () => second.root.unmount())

    const replacing = composer()
    const third = await mountCard({ inputActions: replacing, useInput: useInput({ draft: 'keep me', phase: 'plain' }) })
    await act(async () => { post(request(third.nonce, 'ask-3', 'ask', { text: 'replace with this' }), third.target) })
    const replace = [...document.querySelectorAll('button')].find(button => button.textContent === 'Replace draft')!
    await act(async () => { replace.click() })
    expect(replacing.setDraft).toHaveBeenCalledWith('replace with this')
    expect(replacing.insertText).not.toHaveBeenCalled()
    await act(async () => third.root.unmount())
  })

  it('answers through the session\'s open card and the existing reply validation', async () => {
    const calls: { endpoint: string; payload: unknown }[] = []
    const call = async (endpoint: string, payload: unknown) => {
      calls.push({ endpoint, payload })
      if (endpoint === 'pending') return { ok: true, value: { id: 'v1', revision: 3, title: 'Pick', view: { type: 'options', id: 'pick' } } }
      if (endpoint === 'reply') return { ok: true, value: { answered: true } }
      return { ok: true, value: { state: {} } }
    }
    const { root, target, nonce, sent } = await mountCard({ sessionId: 's1', cardKey: 'card-1', call })
    await act(async () => { post(request(nonce, 'ans-1', 'answer', { action: 'pick', values: { selected: ['One'] } }), target) })
    expect(calls.map(entry => entry.endpoint)).toEqual(['dv.state.get', 'pending', 'reply'])
    expect(calls.at(-1)?.payload).toEqual({ sessionId: 's1', viewId: 'v1', revision: 3, action: 'pick', values: { selected: ['One'] } })
    expect(responseOf(sent, 'ans-1')).toMatchObject({ ok: true, value: { answered: true, viewId: 'v1', revision: 3 } })
    expect(document.body.textContent).toContain('The answer was submitted.')
    await act(async () => root.unmount())
  })

  it('refuses dv.answer for a card that cannot be answered or whose revision is stale', async () => {
    const calls: string[] = []
    const call = async (endpoint: string) => {
      calls.push(endpoint)
      if (endpoint === 'pending') return { ok: true, value: null }
      if (endpoint === 'reply') return { ok: true, value: { answered: true } }
      return { ok: true, value: { state: {} } }
    }
    const { root, target, nonce, sent } = await mountCard({ sessionId: 's1', cardKey: 'card-1', call })
    await act(async () => { post(request(nonce, 'ans-2', 'answer', { action: 'pick', values: { selected: ['One'] } }), target) })
    expect(responseOf(sent, 'ans-2')).toMatchObject({ ok: false, error: { code: 'not-answerable' } })
    expect(calls).not.toContain('reply')
    expect(document.body.textContent).toContain('The host refused this action.')
    await act(async () => root.unmount())

    const stale = await mountCard({
      sessionId: 's1',
      cardKey: 'card-1',
      call: async (endpoint: string, payload: unknown) => {
        if (endpoint === 'pending') return { ok: true, value: { id: 'v1', revision: 3, title: 'Pick', view: { type: 'options', id: 'pick' } } }
        if (endpoint === 'reply') {
          // The Host owns the revision check: an old revision never lands.
          expect((payload as { revision: number }).revision).toBe(1)
          return { ok: false, error: { code: 'stale', message: 'This view is no longer open' } }
        }
        return { ok: true, value: { state: {} } }
      },
    })
    await act(async () => { post(request(stale.nonce, 'ans-3', 'answer', { action: 'pick', values: { selected: ['One'] }, revision: 1 }), stale.target) })
    expect(responseOf(stale.sent, 'ans-3')).toMatchObject({ ok: false, error: { code: 'stale' } })
    expect(document.body.textContent).toContain('This card has expired')
    await act(async () => stale.root.unmount())
  })

  it('restores card state before the final body and merges dv.setState through the host', async () => {
    const stored: Record<string, unknown> = { count: 1 }
    const call = async (endpoint: string, payload: unknown) => {
      if (endpoint === 'dv.state.get') return { ok: true, value: { state: { ...stored } } }
      if (endpoint === 'dv.state.set') {
        Object.assign(stored, (payload as { patch: Record<string, unknown> }).patch)
        return { ok: true, value: { state: { ...stored } } }
      }
      return { ok: false, error: { code: 'not-found', message: endpoint } }
    }
    const { root, target, nonce, sent } = await mountCard({ sessionId: 's1', cardKey: 'card-1', call })
    const stateAt = sent.findIndex(message => message.type === DV_STATE_EVENT)
    const finalAt = sent.findIndex(message => message.type === CANVAS_HTML_EVENT && message.final === true)
    expect(stateAt).toBeGreaterThanOrEqual(0)
    // The card's scripts read dv.state the moment the final body lands.
    expect(finalAt).toBeGreaterThan(stateAt)
    expect(sent[stateAt]?.state).toEqual({ count: 1 })

    await act(async () => { post(request(nonce, 'set-1', 'setState', { patch: { count: 2 } }), target) })
    expect(responseOf(sent, 'set-1')).toMatchObject({ ok: true, value: { state: { count: 2 } } })
    expect(sent.filter(message => message.type === DV_STATE_EVENT).at(-1)?.state).toEqual({ count: 2 })
    await act(async () => root.unmount())

    // A remount of the same card in the same session reads the stored state.
    const again = await mountCard({ sessionId: 's1', cardKey: 'card-1', call })
    expect(again.sent.find(message => message.type === DV_STATE_EVENT)?.state).toEqual({ count: 2 })
    await act(async () => again.root.unmount())
  })

  it('surfaces a state patch the host refuses and keeps state read-only without a bridge', async () => {
    const call = async (endpoint: string) => endpoint === 'dv.state.set'
      ? { ok: false, error: { code: 'too-large', message: 'The card state exceeds its limit' } }
      : { ok: true, value: { state: {} } }
    const { root, target, nonce, sent } = await mountCard({ sessionId: 's1', cardKey: 'card-1', call })
    await act(async () => { post(request(nonce, 'set-2', 'setState', { patch: { blob: 'x'.repeat(64) } }), target) })
    expect(responseOf(sent, 'set-2')).toMatchObject({ ok: false, error: { code: 'too-large' } })
    expect(document.body.textContent).toContain('exceeded its limit')
    await act(async () => root.unmount())

    const plain = await mountCard()
    await act(async () => { post(request(plain.nonce, 'set-3', 'setState', { patch: { a: 1 } }), plain.target) })
    expect(responseOf(plain.sent, 'set-3')).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    await act(async () => plain.root.unmount())
  })

  it('opens the sidebar only with a target and routes dv.reportError into the error bar', async () => {
    const opened: string[] = []
    const { root, target, nonce, sent } = await mountCard({ openSidebar: () => { opened.push('opened') } })
    await act(async () => { post(request(nonce, 'side-1', 'openSidebar', {}), target) })
    expect(opened).toEqual(['opened'])
    expect(responseOf(sent, 'side-1')).toMatchObject({ ok: true, value: { opened: true } })
    await act(async () => { post(request(nonce, 'err-1', 'reportError', { message: 'TypeError: boom' }), target) })
    expect(document.querySelector('.dvui-canvas-errors-list')?.textContent).toContain('TypeError: boom')
    await act(async () => root.unmount())

    const plain = await mountCard()
    await act(async () => { post(request(plain.nonce, 'side-2', 'openSidebar', {}), plain.target) })
    expect(responseOf(plain.sent, 'side-2')).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect(document.body.textContent).toContain('cannot open in the sidebar')
    await act(async () => plain.root.unmount())
  })

  it('asks the host again before feeding a new document and shares a save with every frame of the card', async () => {
    const gets: string[] = []
    const stored: Record<string, unknown> = { count: 1 }
    const call = async (endpoint: string, payload: unknown) => {
      if (endpoint === 'dv.state.get') {
        gets.push(String((payload as { cardKey: string }).cardKey))
        return { ok: true, value: { state: { ...stored } } }
      }
      if (endpoint === 'dv.state.set') {
        Object.assign(stored, (payload as { patch: Record<string, unknown> }).patch)
        return { ok: true, value: { state: { ...stored } } }
      }
      return { ok: false, error: { code: 'not-found', message: endpoint } }
    }
    const card = (html: string) => <InlineHtmlCard html={html} streaming={false} t={t} sessionId="s1" cardKey="card-1" call={call} />
    const root = createRoot(document.getElementById('root')!)
    await act(async () => { root.render(<>{card('<p>same</p>')}{card('<p>same</p>')}</>) })
    const frames = [...document.querySelectorAll('[data-deep-view-inline-html-frame]')] as HTMLIFrameElement[]
    expect(frames).toHaveLength(2)
    const sent = frames.map(frame => {
      const messages: Sent[] = []
      const target = frame.contentWindow!
      target.postMessage = ((message: unknown) => { messages.push(message as Sent) }) as typeof target.postMessage
      return { target, messages }
    })
    const nonces = shells.slice(-2).map(shell => /\}\)\("([^"]+)","content"/.exec(shell)![1]!)
    await act(async () => {
      sent.forEach((entry, index) => { post({ type: CANVAS_HTML_READY_EVENT, nonce: nonces[index] }, entry.target) })
    })
    await settle()
    // Each frame asked the host for itself; nothing is served from a local cache.
    expect(gets).toHaveLength(2)
    await act(async () => { post(request(nonces[0], 'set-1', 'setState', { patch: { count: 2 } }), sent[0].target) })
    expect(responseOf(sent[0].messages, 'set-1')).toMatchObject({ ok: true, value: { state: { count: 2 } } })
    // The other frame of the same card follows the saved revision.
    expect(sent[1].messages.some(message => message.type === DV_STATE_EVENT && JSON.stringify(message.state) === JSON.stringify({ count: 2 }))).toBe(true)
    const before = gets.length
    await act(async () => { root.render(<>{card('<p>same</p><p>more</p>')}{card('<p>same</p>')}</>) })
    await settle()
    // A re-fed document asks the host again instead of replaying its first snapshot.
    expect(gets.length).toBeGreaterThan(before)
    await act(async () => root.unmount())
  })

  it('submits one answer at a time and never downgrades a submitted answer to expired', async () => {
    const replies: unknown[] = []
    let release: (() => void) | undefined
    const call = async (endpoint: string, payload: unknown) => {
      if (endpoint === 'pending') return { ok: true, value: { id: 'v1', revision: 3, title: 'Pick', view: { type: 'options', id: 'pick' } } }
      if (endpoint === 'reply') {
        replies.push(payload)
        if (replies.length === 1) {
          await new Promise<void>(resolve => { release = resolve })
          return { ok: true, value: { answered: true } }
        }
        return { ok: false, error: { code: 'stale', message: 'This view is no longer open' } }
      }
      return { ok: true, value: { state: {} } }
    }
    const { root, target, nonce, sent } = await mountCard({ sessionId: 's1', cardKey: 'card-1', call })
    await act(async () => { post(request(nonce, 'ans-a', 'answer', { action: 'pick', values: { selected: ['One'] } }), target) })
    // A second click while the first answer is in flight is refused, not raced.
    await act(async () => { post(request(nonce, 'ans-b', 'answer', { action: 'pick', values: { selected: ['One'] } }), target) })
    expect(responseOf(sent, 'ans-b')).toMatchObject({ ok: false, error: { code: 'busy' } })
    expect(replies).toHaveLength(1)
    await act(async () => { release?.() })
    await settle()
    expect(responseOf(sent, 'ans-a')).toMatchObject({ ok: true, value: { answered: true } })
    expect(document.body.textContent).toContain('The answer was submitted.')
    // A later stale answer must not turn the submitted card into an expired one.
    await act(async () => { post(request(nonce, 'ans-c', 'answer', { action: 'pick', values: { selected: ['One'] } }), target) })
    expect(responseOf(sent, 'ans-c')).toMatchObject({ ok: false, error: { code: 'stale' } })
    expect(document.body.textContent).toContain('The answer was submitted.')
    expect(document.body.textContent).not.toContain('This card has expired')
    await act(async () => root.unmount())
  })

  it('feeds the final body and says so when the state request never settles', async () => {
    vi.useFakeTimers()
    try {
      const call = () => new Promise<never>(() => {})
      const root = createRoot(document.getElementById('root')!)
      await act(async () => { root.render(<InlineHtmlCard html="<p>card</p>" streaming={false} t={t} sessionId="s1" cardKey="card-1" call={call} />) })
      const frame = frameOf()
      const sent: Sent[] = []
      const target = frame.contentWindow!
      target.postMessage = ((message: unknown) => { sent.push(message as Sent) }) as typeof target.postMessage
      const nonce = shellNonce()
      await act(async () => { post({ type: CANVAS_HTML_READY_EVENT, nonce }, target) })
      // While the read hangs, the card keeps its last static prefix.
      expect(sent.some(message => message.type === CANVAS_HTML_EVENT && message.final === true)).toBe(false)
      await act(async () => { await vi.advanceTimersByTimeAsync(DV_STATE_TIMEOUT_MS + 10) })
      // The scripts still have to run, and the card says its state is unavailable.
      expect(sent.some(message => message.type === CANVAS_HTML_EVENT && message.final === true)).toBe(true)
      expect(document.body.textContent).toContain('could not be read or written')
      await act(async () => root.unmount())
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses a second dv.ask while a confirmation waits and keeps the confirmed text', async () => {
    const actions = composer()
    const { root, target, nonce, sent } = await mountCard({ inputActions: actions, useInput: useInput({ draft: 'keep me', phase: 'plain' }) })
    await act(async () => { post(request(nonce, 'ask-1', 'ask', { text: '检查发布清单' }), target) })
    expect(responseOf(sent, 'ask-1')).toMatchObject({ ok: true, value: { status: 'conflict' } })
    await act(async () => { post(request(nonce, 'ask-2', 'ask', { text: '检查回滚' }), target) })
    expect(responseOf(sent, 'ask-2')).toMatchObject({ ok: false, error: { code: 'busy' } })
    const append = [...document.querySelectorAll('button')].find(button => button.textContent === 'Keep and append')!
    await act(async () => { append.click() })
    expect(actions.insertText).toHaveBeenCalledWith(expect.stringContaining('检查发布清单'), expect.anything())
    expect(actions.insertText).not.toHaveBeenCalledWith(expect.stringContaining('检查回滚'), expect.anything())
    await act(async () => root.unmount())
  })

  it('keys a fence card by its body when the host supplies no card id', async () => {
    const keys: string[] = []
    const call = async (endpoint: string, payload: unknown) => {
      if (endpoint === 'dv.state.get') keys.push(String((payload as { cardKey: string }).cardKey))
      return { ok: true, value: { state: {} } }
    }
    const first = await mountCard({ sessionId: 's1', html: '<p>same</p>', call })
    await act(async () => first.root.unmount())
    const second = await mountCard({ sessionId: 's1', html: '<p>same</p>', call })
    await act(async () => second.root.unmount())
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
    expect(keys[0]).toMatch(/^fence:/u)
  })
})
