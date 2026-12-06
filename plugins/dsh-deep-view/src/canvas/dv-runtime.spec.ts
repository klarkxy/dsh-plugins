import { JSDOM, VirtualConsole } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { CANVAS_THEME_EVENT, createCaptureScript } from './capture.ts'
import { SANDBOX_DESIGN_SYSTEM_STYLE_ID } from './design-system.ts'
import { DV_REQUEST_EVENT, DV_RESPONSE_EVENT, DV_STATE_EVENT, dvRequestOf, dvStateMessage } from './dv-protocol.ts'

const NONCE = 'nonce-dv'

type DvApi = {
  ask(text: string): Promise<{ status: string }>
  answer(action: string, values: unknown, options?: { viewId?: string; revision?: number }): Promise<unknown>
  readonly state: Record<string, unknown>
  setState(patch: unknown): Promise<Record<string, unknown>>
  readonly theme: { scheme: string; tokens: Record<string, string> }
  onThemeChange(cb: (theme: { scheme: string; tokens: Record<string, string> }) => void): () => void
  openSidebar(): Promise<unknown>
  reportError(error: unknown): void
}

/** Run the real bootstrap of a sandboxed card and collect everything it posts. */
function openSandbox(state?: Record<string, unknown>) {
  const capture = createCaptureScript(NONCE, {
    sizing: 'content',
    themeDeclarations: 'color-scheme:dark;--dsw-alias-bg-base:#121418',
    ...(state !== undefined ? { state } : {}),
  })
  const page = new JSDOM(`<!doctype html><meta charset="utf-8">${capture}<body><p>card</p></body>`, {
    url: 'https://canvas.test/dv',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
  })
  const posted: unknown[] = []
  page.window.addEventListener('message', event => posted.push(event.data))
  const dv = (page.window as unknown as { dv: DvApi }).dv
  return { page, posted, dv }
}

const tick = (page: JSDOM) => new Promise<void>(resolve => { page.window.setTimeout(resolve, 0) })

/** Deliver one host message the way the parent window does: with itself as source. */
function hostPost(page: JSDOM, data: unknown): void {
  const event = new page.window.MessageEvent('message', { data })
  Object.defineProperty(event, 'source', { value: page.window })
  page.window.dispatchEvent(event)
}

/** A page script can read the nonce and dispatch an event of its own, without a source. */
function forge(page: JSDOM, data: unknown): void {
  page.window.dispatchEvent(new page.window.MessageEvent('message', { data }))
}
const requests = (posted: unknown[]) => posted.map(data => dvRequestOf(data, NONCE)).filter(request => request !== undefined)
const lastRequest = (posted: unknown[]) => requests(posted).at(-1)!

describe('sandbox runtime SDK', () => {
  it('installs window.dv next to the preset design system and needs no network', () => {
    const { page, dv } = openSandbox()
    expect(typeof dv.ask).toBe('function')
    expect(typeof dv.answer).toBe('function')
    expect(typeof dv.setState).toBe('function')
    expect(typeof dv.onThemeChange).toBe('function')
    expect(typeof dv.openSidebar).toBe('function')
    expect(typeof dv.reportError).toBe('function')
    expect(dv.state).toEqual({})
    const sheet = page.window.document.getElementById(SANDBOX_DESIGN_SYSTEM_STYLE_ID)?.textContent ?? ''
    expect(sheet).toContain('.dvui-root .dv-card')
    expect(sheet).toContain('var(--dsw-alias-bg-layer-1)')
    // Nothing in the bootstrap can reach a CDN: the card stays offline.
    expect(createCaptureScript(NONCE, { sizing: 'content' })).not.toMatch(/https?:\/\//u)
    page.window.close()
  })

  it('sends one nonce-tagged request per call and settles it from the host answer', async () => {
    const { page, posted, dv } = openSandbox()
    const pending = dv.ask('why?')
    await tick(page)
    const request = lastRequest(posted)
    expect(request.method).toBe('ask')
    expect(request.params).toEqual({ text: 'why?' })
    hostPost(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: request.id, ok: true, value: { status: 'filled' } })
    await expect(pending).resolves.toEqual({ status: 'filled' })
    page.window.close()
  })

  it('rejects with the host code and drops answers that carry another nonce', async () => {
    const { page, posted, dv } = openSandbox()
    const refused = dv.answer('pick', { selected: ['One'] })
    await tick(page)
    const request = lastRequest(posted)
    expect(request.method).toBe('answer')
    hostPost(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: request.id, ok: false, error: { code: 'stale', message: 'no longer open' } })
    await expect(refused).rejects.toMatchObject({ code: 'stale' })

    const waiting = dv.ask('still there?')
    await tick(page)
    const second = lastRequest(posted)
    hostPost(page, { type: DV_RESPONSE_EVENT, nonce: 'other-nonce', id: second.id, ok: true, value: { status: 'filled' } })
    hostPost(page, { type: 'something-else', nonce: NONCE, id: second.id, ok: true, value: {} })
    await tick(page)
    const settled = await Promise.race([waiting.then(() => 'settled'), tick(page).then(() => 'pending')])
    expect(settled).toBe('pending')
    page.window.close()
  })

  it('keeps card state on the host: a copy is exposed, patches and pushes update it', async () => {
    const { page, posted, dv } = openSandbox({ count: 1 })
    expect(dv.state).toEqual({ count: 1 })
    // The exposed value is a copy, so page code cannot rewrite stored state.
    dv.state.count = 99
    expect(dv.state).toEqual({ count: 1 })

    const patched = dv.setState({ count: 2, label: 'two' })
    await tick(page)
    const request = lastRequest(posted)
    expect(request.method).toBe('setState')
    expect(request.params).toEqual({ patch: { count: 2, label: 'two' } })
    hostPost(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: request.id, ok: true, value: { state: { count: 2, label: 'two' } } })
    await expect(patched).resolves.toEqual({ count: 2, label: 'two' })
    expect(dv.state).toEqual({ count: 2, label: 'two' })

    hostPost(page, dvStateMessage(NONCE, { count: 3 }))
    await tick(page)
    expect(dv.state).toEqual({ count: 3 })
    // A push for another frame never touches this card.
    hostPost(page, { type: DV_STATE_EVENT, nonce: 'other-nonce', state: { count: 4 } })
    await tick(page)
    expect(dv.state).toEqual({ count: 3 })
    page.window.close()
  })

  it('reads the bridged theme and notifies subscribers until they unsubscribe', async () => {
    const { page, dv } = openSandbox()
    expect(dv.theme).toEqual({ scheme: 'dark', tokens: { '--dsw-alias-bg-base': '#121418' } })
    const seen: string[] = []
    const stop = dv.onThemeChange(theme => seen.push(theme.scheme))
    hostPost(page, { type: CANVAS_THEME_EVENT, nonce: NONCE, declarations: 'color-scheme:light;--dsw-alias-bg-base:#ffffff' })
    await tick(page)
    expect(seen).toEqual(['light'])
    expect(dv.theme.scheme).toBe('light')
    stop()
    hostPost(page, { type: CANVAS_THEME_EVENT, nonce: NONCE, declarations: 'color-scheme:dark' })
    await tick(page)
    expect(seen).toEqual(['light'])
    page.window.close()
  })

  it('ignores a forged reply, state push or theme message that carries no source', async () => {
    const { page, posted, dv } = openSandbox({ count: 1 })
    const waiting = dv.ask('why?')
    await tick(page)
    const request = lastRequest(posted)
    // The nonce is readable in this document, so a page script can build its
    // own event; only the parent window as source proves a host message.
    forge(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: request.id, ok: true, value: { status: 'filled' } })
    forge(page, dvStateMessage(NONCE, { count: 999 }))
    const seen: string[] = []
    dv.onThemeChange(theme => seen.push(theme.scheme))
    forge(page, { type: CANVAS_THEME_EVENT, nonce: NONCE, declarations: 'color-scheme:light' })
    await tick(page)
    expect(dv.state).toEqual({ count: 1 })
    expect(seen).toEqual([])
    const settled = await Promise.race([waiting.then(() => 'settled'), tick(page).then(() => 'pending')])
    expect(settled).toBe('pending')
    page.window.close()
  })

  it('reports an error to the host without waiting for an answer', async () => {
    const { page, posted, dv } = openSandbox()
    dv.reportError(new Error('boom'))
    await tick(page)
    const request = lastRequest(posted)
    expect(request.method).toBe('reportError')
    expect(String(request.params.message)).toContain('boom')
    expect(posted.some(data => dvRequestOf(data, 'other-nonce') !== undefined)).toBe(false)
    page.window.close()
  })
})
