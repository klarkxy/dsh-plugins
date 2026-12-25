import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createCardStateStore } from '../client-state.ts'
import { uiEn } from '../copy.ts'
import type { ComposerActions, InputSnapshot } from '../draft.ts'
import { CANVAS_HTML_READY_EVENT } from './capture.ts'
import { DV_ASK_STATE_MAX_BYTES, DV_REQUEST_EVENT, DV_RESPONSE_EVENT, DV_STATE_MAX_BYTES } from './dv-protocol.ts'
import { InlineHtmlCard, type InlineHtmlCardProps } from './InlineHtmlCard.tsx'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let createRoot: typeof import('react-dom/client').createRoot
let lastShell = ''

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
      if (parts && typeof parts[0] === 'string') lastShell = parts[0]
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
  it('drops requests from another window, another nonce, unknown types, or removed methods like answer', async () => {
    const actions = composer()
    const { root, target, nonce, sent } = await mountCard({ inputActions: actions, useInput: useInput({ draft: '', phase: 'plain' }) })
    sent.length = 0
    post(request(nonce, 'a', 'ask', { text: 'fill me' }), dom.window as unknown as Window)
    post({ ...request(nonce, 'b', 'ask', { text: 'fill me' }), nonce: 'other-nonce' }, target)
    post({ type: 'dvui-dv-unknown', nonce, id: 'c', method: 'ask', params: { text: 'fill me' } }, target)
    post(request(nonce, 'd', 'answer', { action: 'pick', values: {} }), target)
    post(request(nonce, 'f', 'launchMissiles', {}), target)
    post({ type: DV_REQUEST_EVENT, nonce, id: '', method: 'ask', params: { text: 'fill me' } }, target)
    await settle()
    expect(sent.filter(message => message.type === DV_RESPONSE_EVENT)).toEqual([])
    expect(actions.setDraft).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('refuses a malformed ask request without touching the composer', async () => {
    const actions = composer()
    const { root, target, nonce, sent } = await mountCard({
      inputActions: actions,
      useInput: useInput({ draft: '', phase: 'plain' }),
    })
    await act(async () => { post(request(nonce, 'ask-blank', 'ask', { text: '   ' }), target) })
    expect(responseOf(sent, 'ask-blank')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(actions.setDraft).not.toHaveBeenCalled()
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

  it('persists shallow-merged plain-object state via dv.getState / dv.setState and rejects prototype-unsafe or oversized patches', async () => {
    const stateStore = createCardStateStore()
    const first = await mountCard({ stateKey: 'card-persist', stateStore })
    await act(async () => { post(request(first.nonce, 'g0', 'getState', {}), first.target) })
    expect(responseOf(first.sent, 'g0')).toMatchObject({ ok: true, value: {} })

    await act(async () => { post(request(first.nonce, 's1', 'setState', { patch: { tab: 'metrics', count: 3 } }), first.target) })
    expect(responseOf(first.sent, 's1')).toMatchObject({ ok: true, value: { tab: 'metrics', count: 3 } })

    await act(async () => { post(request(first.nonce, 's2', 'setState', { patch: { count: 4, filter: 'active' } }), first.target) })
    expect(responseOf(first.sent, 's2')).toMatchObject({ ok: true, value: { tab: 'metrics', count: 4, filter: 'active' } })

    // Prototype pollution attempts, non-plain objects, and oversized payloads are refused without mutating state.
    const protoPayload = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>
    await act(async () => { post(request(first.nonce, 'bad-proto', 'setState', { patch: protoPayload }), first.target) })
    expect(responseOf(first.sent, 'bad-proto')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    await act(async () => { post(request(first.nonce, 'bad-ctor', 'setState', { patch: { nested: { constructor: {} } } }), first.target) })
    expect(responseOf(first.sent, 'bad-ctor')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    await act(async () => { post(request(first.nonce, 'bad-arr', 'setState', { patch: [1, 2] }), first.target) })
    expect(responseOf(first.sent, 'bad-arr')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    await act(async () => { post(request(first.nonce, 'bad-big', 'setState', { patch: { blob: 'x'.repeat(DV_STATE_MAX_BYTES) } }), first.target) })
    expect(responseOf(first.sent, 'bad-big')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined()

    await act(async () => first.root.unmount())

    // Remounting with the same card identity restores persisted state.
    const second = await mountCard({ stateKey: 'card-persist', stateStore })
    await act(async () => { post(request(second.nonce, 'g1', 'getState', {}), second.target) })
    expect(responseOf(second.sent, 'g1')).toMatchObject({ ok: true, value: { tab: 'metrics', count: 4, filter: 'active' } })
    await act(async () => second.root.unmount())

    // Cards without an explicit stateKey delete their ephemeral fallback key on unmount so they do not pollute the LRU.
    const ephemeralStore = createCardStateStore()
    ephemeralStore.merge('persistent-canvas', { kept: true })
    const ephemeral = await mountCard({ stateStore: ephemeralStore })
    await act(async () => { post(request(ephemeral.nonce, 'e1', 'setState', { patch: { temp: 1 } }), ephemeral.target) })
    expect(responseOf(ephemeral.sent, 'e1')).toMatchObject({ ok: true, value: { temp: 1 } })
    expect(ephemeralStore.size()).toBe(2)
    await act(async () => ephemeral.root.unmount())
    expect(ephemeralStore.size()).toBe(1)
    expect(ephemeralStore.get('persistent-canvas')).toEqual({ kept: true })
  })

  it('appends compact human-readable state context for dv.ask(text, state?) and enforces conflict/validation rules', async () => {
    const actions = composer()
    const { root, target, nonce, sent } = await mountCard({
      inputActions: actions,
      useInput: useInput({ draft: '', phase: 'plain' }),
    })
    await act(async () => {
      post(request(nonce, 'ask-state', 'ask', { text: 'Compare scenarios', state: { rate: 4.5, term: 30, mode: 'fixed' } }), target)
    })
    expect(responseOf(sent, 'ask-state')).toMatchObject({ ok: true, value: { status: 'filled' } })
    expect(actions.setDraft).toHaveBeenCalledWith('Compare scenarios\n\n[Context]\n- rate: 4.5\n- term: 30\n- mode: fixed')

    // Newline-containing keys and string values are escaped onto a single line so extra context entries cannot be injected.
    await act(async () => {
      post(request(nonce, 'ask-nl-key', 'ask', {
        text: 'Compare',
        state: { 'rate\n- injected: true': 4.5, 'note\r\nline': 'a\nb' },
      }), target)
    })
    expect(responseOf(sent, 'ask-nl-key')).toMatchObject({ ok: true, value: { status: 'filled' } })
    expect(actions.setDraft).toHaveBeenLastCalledWith(
      'Compare\n\n[Context]\n- "rate\\n- injected: true": 4.5\n- "note\\r\\nline": "a\\nb"',
    )

    // Invalid or oversized state is rejected without touching the composer.
    const badProto = JSON.parse('{"__proto__":{"x":1}}') as Record<string, unknown>
    await act(async () => { post(request(nonce, 'ask-bad-proto', 'ask', { text: 'Check', state: badProto }), target) })
    expect(responseOf(sent, 'ask-bad-proto')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    await act(async () => {
      post(request(nonce, 'ask-bad-big', 'ask', { text: 'Check', state: { data: 'a'.repeat(DV_ASK_STATE_MAX_BYTES) } }), target)
    })
    expect(responseOf(sent, 'ask-bad-big')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(actions.setDraft).toHaveBeenCalledTimes(2)
    await act(async () => root.unmount())

    // Existing draft still triggers replace / append conflict flow and never auto-sends.
    const conflicting = composer()
    const second = await mountCard({
      inputActions: conflicting,
      useInput: useInput({ draft: 'existing draft', phase: 'plain' }),
    })
    await act(async () => {
      post(request(second.nonce, 'ask-conflict', 'ask', { text: 'Run sensitivity', state: { delta: 0.25 } }), second.target)
    })
    expect(responseOf(second.sent, 'ask-conflict')).toMatchObject({ ok: true, value: { status: 'conflict' } })
    expect(conflicting.setDraft).not.toHaveBeenCalled()
    const append = [...document.querySelectorAll('button')].find(button => button.textContent === 'Keep and append')!
    await act(async () => { append.click() })
    expect(conflicting.insertText).toHaveBeenCalledWith(expect.stringContaining('- delta: 0.25'), expect.anything())
    await act(async () => second.root.unmount())
  })
})
