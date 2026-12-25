import { JSDOM, VirtualConsole } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { CANVAS_THEME_EVENT, createCaptureScript } from './capture.ts'
import { SANDBOX_DESIGN_SYSTEM_STYLE_ID } from './design-system.ts'
import { DV_RESPONSE_EVENT, dvRequestOf } from './dv-protocol.ts'

const NONCE = 'nonce-dv'

type DvApi = {
  ask(text: string, state?: Record<string, unknown>): Promise<{ status: string }>
  getState(): Promise<Record<string, unknown>>
  setState(patch: Record<string, unknown>): Promise<Record<string, unknown>>
  readonly theme: { scheme: string; tokens: Record<string, string> }
  onThemeChange(cb: (theme: { scheme: string; tokens: Record<string, string> }) => void): () => void
  openSidebar(): Promise<unknown>
  reportError(error: unknown): void
}

/** Run the real bootstrap of a sandboxed card and collect everything it posts. */
function openSandbox() {
  const capture = createCaptureScript(NONCE, {
    sizing: 'content',
    themeDeclarations: 'color-scheme:dark;--dsw-alias-bg-base:#121418',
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
  it('installs the window.dv SDK next to the preset design system and SVG color ramps without network access or hex literals', () => {
    const { page, dv } = openSandbox()
    expect(typeof dv.ask).toBe('function')
    expect(typeof dv.getState).toBe('function')
    expect(typeof dv.setState).toBe('function')
    expect(typeof dv.onThemeChange).toBe('function')
    expect(typeof dv.openSidebar).toBe('function')
    expect(typeof dv.reportError).toBe('function')
    expect('answer' in dv).toBe(false)
    expect('state' in dv).toBe(false)
    const sheet = page.window.document.getElementById(SANDBOX_DESIGN_SYSTEM_STYLE_ID)?.textContent ?? ''
    expect(sheet).toContain('.dvui-root .dv-card')
    expect(sheet).toContain('var(--dsw-alias-bg-layer-1)')
    for (const cls of ['.dv-c-blue', '.dv-c-green', '.dv-c-amber', '.dv-c-red', '.dv-c-purple', '.dv-c-teal', '.dv-c-gray', '.dv-svg-label', '.dv-svg-edge']) {
      expect(sheet).toContain(cls)
    }
    expect(sheet).not.toMatch(/#[0-9a-f]{3,8}\b/iu)
    // Nothing in the bootstrap can reach a CDN: the card stays offline.
    expect(createCaptureScript(NONCE, { sizing: 'content' })).not.toMatch(/https?:\/\//u)
    page.window.close()
  })

  it('sends one nonce-tagged request per call for ask (with optional state), getState, and setState', async () => {
    const { page, posted, dv } = openSandbox()
    const pending = dv.ask('why?')
    await tick(page)
    const request = lastRequest(posted)
    expect(request.method).toBe('ask')
    expect(request.params).toEqual({ text: 'why?' })
    hostPost(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: request.id, ok: true, value: { status: 'filled' } })
    await expect(pending).resolves.toEqual({ status: 'filled' })

    const askWithState = dv.ask('compare', { rate: 4.5, term: 30 })
    await tick(page)
    const askStateReq = lastRequest(posted)
    expect(askStateReq.method).toBe('ask')
    expect(askStateReq.params).toEqual({ text: 'compare', state: { rate: 4.5, term: 30 } })
    hostPost(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: askStateReq.id, ok: true, value: { status: 'filled' } })
    await expect(askWithState).resolves.toEqual({ status: 'filled' })

    const got = dv.getState()
    await tick(page)
    const getReq = lastRequest(posted)
    expect(getReq.method).toBe('getState')
    expect(getReq.params).toEqual({})
    hostPost(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: getReq.id, ok: true, value: { tab: 'a' } })
    await expect(got).resolves.toEqual({ tab: 'a' })

    const updated = dv.setState({ tab: 'b', count: 2 })
    await tick(page)
    const setReq = lastRequest(posted)
    expect(setReq.method).toBe('setState')
    expect(setReq.params).toEqual({ patch: { tab: 'b', count: 2 } })
    hostPost(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: setReq.id, ok: true, value: { tab: 'b', count: 2 } })
    await expect(updated).resolves.toEqual({ tab: 'b', count: 2 })
    page.window.close()
  })

  it('rejects with the host code and drops answers that carry another nonce', async () => {
    const { page, posted, dv } = openSandbox()
    const refused = dv.openSidebar()
    await tick(page)
    const request = lastRequest(posted)
    expect(request.method).toBe('openSidebar')
    hostPost(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: request.id, ok: false, error: { code: 'unavailable', message: 'no sidebar' } })
    await expect(refused).rejects.toMatchObject({ code: 'unavailable' })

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

  it('ignores a forged reply or theme message that carries no source', async () => {
    const { page, posted, dv } = openSandbox()
    const waiting = dv.ask('why?')
    await tick(page)
    const request = lastRequest(posted)
    forge(page, { type: DV_RESPONSE_EVENT, nonce: NONCE, id: request.id, ok: true, value: { status: 'filled' } })
    const seen: string[] = []
    dv.onThemeChange(theme => seen.push(theme.scheme))
    forge(page, { type: CANVAS_THEME_EVENT, nonce: NONCE, declarations: 'color-scheme:light' })
    await tick(page)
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
