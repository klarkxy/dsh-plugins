import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { act } from 'react'
import { JSDOM, VirtualConsole } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { INLINE_HTML_MAX_CHARS } from './contracts.ts'
import { uiEn } from './copy.ts'
import type { ComposerActions, InputSnapshot } from './draft.ts'
import {
  CANVAS_ERROR_EVENT,
  CANVAS_HTML_EVENT,
  CANVAS_HTML_PING_EVENT,
  CANVAS_HTML_READY_EVENT,
  CANVAS_RESIZE_EVENT,
  canvasErrorReportOf,
  canvasHtmlReadyReportOf,
  canvasResizeReportOf,
} from './canvas/capture.ts'
import { INLINE_HTML_RESTORE_GRACE_MS } from './canvas/InlineHtmlCard.tsx'
import {
  createStandaloneHtmlSnapshot,
  createStreamingHtmlDocument,
  INLINE_HTML_ROOT_ID,
  parseFenceHeightHint,
  parseMetaHeightHint,
} from './canvas/stream-bootstrap.ts'
import { MORPHDOM_SOURCE } from './canvas/vendor-morphdom.ts'

const NONCE = 'nonce-stream'

// --- sandbox side: the real shell document running its own scripts ---------

function openSandbox(nonce = NONCE, themeDeclarations?: string) {
  const page = new JSDOM(createStreamingHtmlDocument({ nonce, ...(themeDeclarations !== undefined ? { themeDeclarations } : {}) }), {
    url: 'https://canvas.test/stream',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
    beforeParse(window) {
      // JSDOM has no visual loop; keep the frame loop deterministic.
      window.requestAnimationFrame = (callback: (time: number) => void) => window.setTimeout(() => callback(0), 0)
      window.cancelAnimationFrame = (handle: number) => window.clearTimeout(handle)
    },
  })
  const posted: unknown[] = []
  page.window.addEventListener('message', event => posted.push(event.data))
  return { page, posted }
}

const pause = (page: JSDOM, ms = 40) => new Promise<void>(resolve => { page.window.setTimeout(resolve, ms) })

/** Poll until the sandbox reaches the expected state; fixed sleeps flake under load. */
async function waitFor(page: JSDOM, check: () => boolean, ms = 4000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check() && Date.now() < deadline) await pause(page, 5)
}

const feed = (page: JSDOM, html: string, final: boolean, nonce = NONCE) =>
  page.window.postMessage({ type: CANVAS_HTML_EVENT, nonce, html, final }, '*')
const rootOf = (page: JSDOM) => page.window.document.getElementById(INLINE_HTML_ROOT_ID)!
const counters = (page: JSDOM) => page.window as unknown as { __ran?: number; __clicked?: number; __nav?: number; __err?: number }

describe('inline HTML card sandbox shell', () => {
  it('builds one stable document with the strict CSP, the vendored diff and the stream runtime', () => {
    const html = createStreamingHtmlDocument({ nonce: 'n-shell', themeDeclarations: 'color-scheme:dark' })
    expect(html.startsWith('<!doctype html><meta charset="utf-8">')).toBe(true)
    // Opaque origin with no network, no framing, no base URL and no plugins.
    expect(html).toContain("default-src 'none'")
    expect(html).toContain("connect-src 'none'")
    expect(html).toContain("frame-src 'none'")
    expect(html).toContain("object-src 'none'")
    expect(html).toContain("base-uri 'none'")
    expect(html).toContain("script-src 'unsafe-inline' blob:")
    expect(html).toContain('morphdom')
    expect(html).toContain('dvui-canvas-html')
    expect(html).toContain('dvui-canvas-html-ready')
    expect(html).toContain(`id="${INLINE_HTML_ROOT_ID}"`)
    expect(html).not.toContain('allow-same-origin')
    // Held scripts are <script> data blocks, never an element whose text the browser renders.
    expect(html).not.toContain('dvui-script')
    // The CSP meta precedes every script, so it governs the whole document.
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script>'))
  })

  it('stamps content sizing, bridges theme tokens and announces stream readiness', async () => {
    const { page, posted } = openSandbox(NONCE, 'color-scheme:dark;--dsw-alias-bg-base:#121418')
    await waitFor(page, () => posted.some(data => canvasHtmlReadyReportOf(data, NONCE)))
    expect(page.window.document.documentElement.getAttribute('data-card-sizing')).toBe('content')
    expect(page.window.document.getElementById('dvui-theme-bridge')?.textContent).toContain('--dsw-alias-bg-base:#121418')
    expect(posted.some(data => canvasHtmlReadyReportOf(data, 'other-nonce'))).toBe(false)
    page.window.close()
  })

  it('grows in place while the body streams and runs every script once after it ends', async () => {
    const { page } = openSandbox()
    await waitFor(page, () => rootOf(page).querySelectorAll('p').length === 1 || true)
    feed(page, '<div id="card"><p>one</p></div>', false)
    await waitFor(page, () => rootOf(page).querySelectorAll('p').length === 1)
    const card = rootOf(page).querySelector('#card')

    const streaming = '<div id="card"><p>one</p><p>two</p><script>window.__ran=(window.__ran||0)+1</script></div>'
    feed(page, streaming, false)
    await waitFor(page, () => rootOf(page).querySelectorAll('p').length === 2)
    // Patched in place: the same element survives, so nothing flashes or scrolls back.
    expect(rootOf(page).querySelector('#card')).toBe(card)
    expect(counters(page).__ran).toBeUndefined()
    // The author's script is held as an inert data block: a <script> element is never rendered,
    // so its source cannot show up as text in the card while the body streams.
    const held = rootOf(page).querySelector('script[data-dvui-held]')
    expect(held).not.toBeNull()
    expect(held?.getAttribute('type')).toBe('text/plain')
    expect(page.window.getComputedStyle(held!).display).toBe('none')
    expect(rootOf(page).querySelectorAll('script:not([data-dvui-held])')).toHaveLength(0)

    feed(page, streaming, true)
    await waitFor(page, () => counters(page).__ran === 1)
    expect(rootOf(page).querySelectorAll('script[data-dvui-held]')).toHaveLength(0)
    expect(rootOf(page).querySelectorAll('script')).toHaveLength(1)
    expect(rootOf(page).querySelector('script')?.getAttribute('type')).toBeNull()
    expect(rootOf(page).querySelector('#card')).toBe(card)

    // A later host repaint of the same card must never run the scripts again.
    feed(page, streaming, true)
    await pause(page)
    expect(counters(page).__ran).toBe(1)
    page.window.close()
  })

  it('restores an author script type and drops the placeholder attributes when the body ends', async () => {
    const { page } = openSandbox()
    const body = '<div id="card"><p>one</p><script type="application/json" data-x="1">{"a":1}</script></div>'
    feed(page, body, false)
    await waitFor(page, () => rootOf(page).querySelector('script[data-dvui-held]') !== null)
    const held = rootOf(page).querySelector('script[data-dvui-held]')
    expect(held?.getAttribute('type')).toBe('text/plain')
    expect(held?.getAttribute('data-dvui-type')).toBe('application/json')
    expect(held?.getAttribute('data-x')).toBe('1')

    feed(page, body, true)
    await waitFor(page, () => rootOf(page).querySelector('script[data-dvui-held]') === null)
    const script = rootOf(page).querySelector('script')
    expect(script?.getAttribute('type')).toBe('application/json')
    expect(script?.getAttribute('data-x')).toBe('1')
    expect(script?.hasAttribute('data-dvui-held')).toBe(false)
    expect(script?.hasAttribute('data-dvui-type')).toBe(false)
    expect(rootOf(page).querySelector('#card')).not.toBeNull()
    page.window.close()
  })

  it('ignores a foreign nonce and never morphs for an unrelated message', async () => {
    const { page } = openSandbox()
    await pause(page)
    feed(page, '<p>injected</p>', true, 'other-nonce')
    page.window.postMessage({ type: 'something-else', nonce: NONCE, html: '<p>injected</p>', final: true }, '*')
    await pause(page)
    expect(rootOf(page).childNodes).toHaveLength(0)
    page.window.close()
  })

  it('keeps a control the user already edited while later prefixes arrive', async () => {
    const { page } = openSandbox()
    feed(page, '<label>Amount <input id="amount" value="1"></label>', false)
    await waitFor(page, () => page.window.document.getElementById('amount') !== null)
    const input = page.window.document.getElementById('amount') as HTMLInputElement
    input.value = '42'
    input.dispatchEvent(new page.window.Event('input', { bubbles: true }))
    feed(page, '<label>Amount <input id="amount" value="1"></label><p>more</p>', false)
    await waitFor(page, () => rootOf(page).querySelectorAll('p').length === 1)
    expect(page.window.document.getElementById('amount')).toBe(input)
    expect(input.value).toBe('42')
    page.window.close()
  })

  it('accepts a full document body and reports a script failure through the shared error channel', async () => {
    const { page, posted } = openSandbox()
    feed(page, '<!doctype html><html><head><style>p{color:red}</style></head><body><p>x</p><script>throw new Error("boom")</script></body></html>', true)
    await waitFor(page, () => posted.some(data => canvasErrorReportOf(data, NONCE)?.kind === 'error'))
    const root = rootOf(page)
    expect(root.querySelectorAll('style')).toHaveLength(1)
    expect(root.querySelectorAll('p')).toHaveLength(1)
    expect(root.querySelectorAll('html,body,head')).toHaveLength(0)
    const reports = posted.map(data => canvasErrorReportOf(data, NONCE)).filter(Boolean)
    expect(reports.some(report => report?.kind === 'error' && report.message.includes('boom'))).toBe(true)
    page.window.close()
  })

  it('strips inline handlers, javascript: URLs and refresh meta before anything reaches the document', async () => {
    const { page } = openSandbox()
    const body = '<div id="card" onclick="window.__clicked=1">'
      + '<a id="link" href="javascript:window.__nav=1">go</a>'
      + '<a id="spaced" href="java&#10;script:window.__nav=2">x</a>'
      + '<img id="pic" src="x" onerror="window.__err=1">'
      + '<form id="form" action="javascript:window.__nav=3"><button id="go" formaction="javascript:window.__nav=4">go</button></form>'
      + '<meta http-equiv="refresh" content="0;url=https://evil.example/">'
      + '</div>'
    feed(page, body, false)
    await waitFor(page, () => rootOf(page).querySelector('#card') !== null)
    const root = rootOf(page)
    expect(root.querySelector('#card')?.hasAttribute('onclick')).toBe(false)
    expect(root.querySelector('#link')?.hasAttribute('href')).toBe(false)
    expect(root.querySelector('#spaced')?.hasAttribute('href')).toBe(false)
    expect(root.querySelector('#pic')?.hasAttribute('onerror')).toBe(false)
    expect(root.querySelector('#form')?.hasAttribute('action')).toBe(false)
    expect(root.querySelector('#go')?.hasAttribute('formaction')).toBe(false)
    expect(root.querySelectorAll('meta')).toHaveLength(0)
    // Nothing survives to run: the handlers are gone, so a click navigates nowhere.
    root.querySelector('#link')?.dispatchEvent(new page.window.Event('click', { bubbles: true }))
    await pause(page)
    expect(counters(page).__nav).toBeUndefined()
    expect(counters(page).__clicked).toBeUndefined()

    // On finalization, navigation vectors stay stripped while inline event handlers activate after scripts run.
    const finalBody = body + '<script>window.onCardClick=function(){window.__clicked=(window.__clicked||0)+1}</script>'
      .replace('window.__clicked=1', 'window.__clicked=1')
    feed(page, finalBody.replace('onclick="window.__clicked=1"', 'onclick="window.onCardClick()"'), true)
    await waitFor(page, () => typeof (page.window as unknown as { onCardClick?: unknown }).onCardClick === 'function')
    expect(rootOf(page).querySelector('#link')?.hasAttribute('href')).toBe(false)
    expect(rootOf(page).querySelector('#form')?.hasAttribute('action')).toBe(false)
    expect(rootOf(page).querySelectorAll('meta')).toHaveLength(0)
    expect(rootOf(page).querySelector('#card')?.getAttribute('onclick')).toBe('window.onCardClick()')
    rootOf(page).querySelector('#card')?.dispatchEvent(new page.window.Event('click', { bubbles: true }))
    expect(counters(page).__clicked).toBe(1)
    page.window.close()
  })

  it('forwards <body> class and inline style onto the sandbox container when full HTML is passed', async () => {
    const { page } = openSandbox()
    feed(page, '<!doctype html><html><body class="dvui-root custom-shell" style="padding: 16px"><div class="dv-card">ok</div></body></html>', true)
    await waitFor(page, () => rootOf(page).querySelector('.dv-card') !== null)
    expect(rootOf(page).classList.contains('dvui-root')).toBe(true)
    expect(rootOf(page).classList.contains('custom-shell')).toBe(true)
    expect(rootOf(page).style.padding).toBe('16px')
    page.window.close()
  })

  it('strips iframe srcdoc, SVG SMIL javascript links, and forged data-dvui-type on JSON scripts', async () => {
    const { page } = openSandbox()
    const body = '<div id="wrap">'
      + '<iframe id="nested" srcdoc="<script>window.__smuggled=1</script>"></iframe>'
      + '<object data="https://evil.example/x"></object>'
      + '<base href="https://evil.example/">'
      + '<svg><a><set attributeName="href" to="javascript:window.__smil=1" begin="0s"/><text>x</text></a></svg>'
      + '<script type="application/json" data-dvui-type="text/javascript">window.__jsonRan=1</script>'
      + '</div>'
    feed(page, body, false)
    await waitFor(page, () => rootOf(page).querySelector('#wrap') !== null)
    expect(rootOf(page).querySelector('iframe,object,base,set')).toBeNull()
    feed(page, body, true)
    await pause(page)
    expect(rootOf(page).querySelector('iframe,object,base,set')).toBeNull()
    expect(counters(page).__jsonRan).toBeUndefined()
    expect(createStreamingHtmlDocument({ nonce: NONCE })).toContain("form-action 'none'")
    page.window.close()
  })

  it('holds an unfinished image or stylesheet source until the body is final', async () => {
    const { page } = openSandbox()
    const body = '<img id="pic" src="data:image/png;base64,iVBOR" alt="Chart">'
      + '<link id="css" rel="stylesheet" href="data:text/css,body{color:red}">'
    feed(page, body, false)
    await waitFor(page, () => rootOf(page).querySelector('#pic') !== null)
    const held = rootOf(page).querySelector('#pic')!
    expect(held.hasAttribute('src')).toBe(false)
    expect(held.getAttribute('data-dvui-src')).toContain('data:image/png;base64,iVBOR')
    const link = rootOf(page).querySelector('#css')!
    expect(link.hasAttribute('href')).toBe(false)
    expect(link.getAttribute('data-dvui-href')).toContain('data:text/css')

    feed(page, `${body}<p>done</p>`, true)
    await waitFor(page, () => rootOf(page).querySelector('#pic')?.hasAttribute('src') === true)
    expect(rootOf(page).querySelector('#pic')?.getAttribute('src')).toContain('data:image/png;base64,iVBOR')
    expect(rootOf(page).querySelector('#pic')?.hasAttribute('data-dvui-src')).toBe(false)
    expect(rootOf(page).querySelector('#css')?.getAttribute('href')).toContain('data:text/css')
    expect(rootOf(page).querySelector('#css')?.hasAttribute('data-dvui-href')).toBe(false)
    page.window.close()
  })

  it('answers the host ping so a frame that left its own document is detectable', async () => {
    const { page, posted } = openSandbox()
    await waitFor(page, () => posted.some(data => canvasHtmlReadyReportOf(data, NONCE)))
    const answers = () => posted.filter(data => canvasHtmlReadyReportOf(data, NONCE)).length
    const before = answers()
    page.window.postMessage({ type: CANVAS_HTML_PING_EVENT, nonce: NONCE }, '*')
    await waitFor(page, () => answers() === before + 1)
    page.window.postMessage({ type: CANVAS_HTML_PING_EVENT, nonce: 'other-nonce' }, '*')
    await pause(page)
    expect(answers()).toBe(before + 1)
    page.window.close()
  })
  it('keeps the vendored diff under its MIT notice and registers it in NOTICE', () => {
    expect(MORPHDOM_SOURCE).toContain('morphdom 2.7.8')
    expect(MORPHDOM_SOURCE).toContain('MIT License')
    expect(MORPHDOM_SOURCE).toContain('Copyright (c) Patrick Steele-Idem')
    const packageDir = fileURLToPath(new URL('../', import.meta.url))
    const notice = readFileSync(`${packageDir}NOTICE`, 'utf8')
    expect(notice).toContain('## morphdom (MIT License)')
    expect(notice).toContain('dist/morphdom-umd.js')
    expect(notice).toContain('Copyright (c) Patrick Steele-Idem')
    const vendored = readFileSync(`${packageDir}src/canvas/vendor-morphdom.ts`, 'utf8')
    expect(vendored).toContain('The MIT License (MIT)')
    expect(vendored).toContain('Copyright (c) Patrick Steele-Idem')
    expect(vendored).toContain('https://github.com/patrick-steele-idem/morphdom')
  })

  it('rejects a height report that carries another nonce', () => {
    expect(canvasResizeReportOf({ type: CANVAS_RESIZE_EVENT, nonce: NONCE, height: 240 }, NONCE)).toEqual({ height: 240 })
    expect(canvasResizeReportOf({ type: CANVAS_RESIZE_EVENT, nonce: 'other', height: 240 }, NONCE)).toBeUndefined()
  })

  it('holds the visual root hidden while a streaming <style> tag is unclosed, reveals when it closes, and always reveals on final', async () => {
    const { page } = openSandbox()
    // Plain HTML with no <style> streams immediately with zero delay.
    feed(page, '<div id="plain">hello</div>', false)
    await waitFor(page, () => rootOf(page).querySelector('#plain') !== null)
    expect(rootOf(page).style.visibility).not.toBe('hidden')
    expect(rootOf(page).hasAttribute('data-dvui-fouc-hold')).toBe(false)

    // Unclosed <style> while streaming holds the root hidden to prevent FOUC.
    feed(page, '<style>.box{color:red', false)
    await waitFor(page, () => rootOf(page).getAttribute('data-dvui-fouc-hold') === '1')
    expect(rootOf(page).style.visibility).toBe('hidden')

    // Once </style> closes (even while still streaming), root is revealed immediately.
    feed(page, '<style>.box{color:red}</style><div class="box">styled</div>', false)
    await waitFor(page, () => rootOf(page).querySelector('.box') !== null && !rootOf(page).hasAttribute('data-dvui-fouc-hold'))
    expect(rootOf(page).style.visibility).not.toBe('hidden')

    // A <style> string inside a <script>, <textarea>, or quoted attribute must not falsely trigger FOUC hold.
    feed(page, '<style>.box{color:red}</style><div class="box" data-x="<style>">styled</div><textarea><style>.z{</textarea><script>var s="<style>.x{', false)
    await waitFor(page, () => rootOf(page).querySelector('script[data-dvui-held]') !== null)
    expect(rootOf(page).style.visibility).not.toBe('hidden')
    expect(rootOf(page).hasAttribute('data-dvui-fouc-hold')).toBe(false)

    // Malformed/unclosed <style> is ALWAYS revealed when final === true.
    feed(page, '<div class="box">styled</div><style>.broken{color:blue', true)
    await waitFor(page, () => rootOf(page).querySelectorAll('style').length === 1 && !rootOf(page).hasAttribute('data-dvui-fouc-hold'))
    expect(rootOf(page).style.visibility).not.toBe('hidden')
    page.window.close()
  })

  it('suppresses premature resize events on a blank or fouc-held streaming shell (body.scrollHeight = 24) until visible content renders', async () => {
    const { page, posted } = openSandbox()
    let mockHeight = 24
    Object.defineProperty(page.window.document.body, 'scrollHeight', { configurable: true, get: () => mockHeight })
    // Simulate load / initial measurement on the blank shell (padded body = 24px): must NOT post 80px resize.
    ;(page.window as unknown as { __dvuiSyncSize?: () => void }).__dvuiSyncSize?.()
    await pause(page)
    expect(posted.map(data => canvasResizeReportOf(data, NONCE)).filter(Boolean)).toEqual([])

    // Unclosed <style> with dv-height meta: still fouc-held and not rendered, must NOT post 80px resize.
    feed(page, '<meta name="dv-height" content="380"><style>.x{color:red', false)
    await waitFor(page, () => rootOf(page).getAttribute('data-dvui-fouc-hold') === '1')
    ;(page.window as unknown as { __dvuiSyncSize?: () => void }).__dvuiSyncSize?.()
    await pause(page)
    expect(posted.map(data => canvasResizeReportOf(data, NONCE)).filter(Boolean)).toEqual([])

    // Closed <style> with only metadata or an empty script mount container (<div id="app"></div>): still must NOT clobber height hint.
    feed(page, '<meta name="dv-height" content="380"><style>.x{color:red}</style><div id="app"></div><script>document.getElementById("app").innerHTML="<p>mounted</p>";</script>', false)
    await waitFor(page, () => !rootOf(page).hasAttribute('data-dvui-fouc-hold') && rootOf(page).querySelector('#app') !== null)
    ;(page.window as unknown as { __dvuiSyncSize?: () => void }).__dvuiSyncSize?.()
    await pause(page)
    expect(rootOf(page).hasAttribute('data-dvui-rendered')).toBe(false)
    expect(posted.map(data => canvasResizeReportOf(data, NONCE)).filter(Boolean)).toEqual([])

    // On final === true, scripts run BEFORE stamping data-dvui-rendered and syncing size, so the first resize reflects script-mounted content.
    let syncedHeightDuringScript: number | undefined
    const scriptBody = '<meta name="dv-height" content="380"><style>.x{color:red}</style><div id="app"></div>'
      + '<script>document.getElementById("app").innerHTML="<p>mounted</p>";window.__mountedAtSync=true;</script>'
    Object.defineProperty(page.window.document.body, 'scrollHeight', {
      configurable: true,
      get: () => ((page.window as unknown as { __mountedAtSync?: boolean }).__mountedAtSync ? 420 : 24),
    })
    feed(page, scriptBody, true)
    await waitFor(page, () => posted.some(data => canvasResizeReportOf(data, NONCE) !== undefined))
    const resizeEvents = posted.map(data => canvasResizeReportOf(data, NONCE)).filter((r): r is NonNullable<typeof r> => r !== undefined)
    syncedHeightDuringScript = resizeEvents[0]?.height
    expect(syncedHeightDuringScript).toBe(420)
    expect(resizeEvents.some(r => r.height === 80)).toBe(false)
    expect(rootOf(page).getAttribute('data-dvui-rendered')).toBe('1')
    page.window.close()

    // Non-empty visual elements (e.g., <svg>) DO stream-render and emit real height before final.
    const svgSandbox = openSandbox()
    Object.defineProperty(svgSandbox.page.window.document.body, 'scrollHeight', { configurable: true, get: () => 310 })
    feed(svgSandbox.page, '<div class="dvui-root"><svg width="100" height="100"><rect width="100" height="100"/></svg></div>', false)
    await waitFor(svgSandbox.page, () => svgSandbox.posted.some(data => canvasResizeReportOf(data, NONCE)?.height === 310))
    expect(rootOf(svgSandbox.page).getAttribute('data-dvui-rendered')).toBe('1')
    svgSandbox.page.window.close()
  })

  it('parses and clamps dv-height meta and fence height hints', () => {
    expect(parseMetaHeightHint('<meta name="dv-height" content="360"><div>x</div>')).toBe(360)
    expect(parseMetaHeightHint('<meta content="480px" name="dv-height" />')).toBe(480)
    expect(parseMetaHeightHint('<meta name="dv-height" content="20">')).toBe(80)
    expect(parseMetaHeightHint('<meta name="dv-height" content="5000">')).toBe(1200)
    expect(parseMetaHeightHint('<!-- <meta name="dv-height" content="999"> --><p>hi</p>')).toBeUndefined()
    expect(parseMetaHeightHint('<script>var x="<meta name=\\"dv-height\\" content=\\"700\\">"</script>')).toBeUndefined()
    expect(parseFenceHeightHint('deepui-html height=420')).toBe(420)
    expect(parseFenceHeightHint('height=50')).toBe(80)
    expect(parseFenceHeightHint('height=2400px')).toBe(1200)
    expect(parseFenceHeightHint('deepui-html')).toBeUndefined()
  })
})

// --- host side: the fence slot and the show_widget card -------------------

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let createRoot: typeof import('react-dom/client').createRoot
let DeepViewHtmlFenceSlot: typeof import('./client.tsx').DeepViewHtmlFenceSlot
let WidgetToolCall: typeof import('./client.tsx').WidgetToolCall
let readWidgetCall: typeof import('./client.tsx').readWidgetCall
let lastShell = ''

beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ DeepViewHtmlFenceSlot, WidgetToolCall, readWidgetCall } = await import('./client.tsx'))
  const w = dom.window as { URL: typeof URL }
  let count = 0
  w.URL.createObjectURL = () => `blob:inline-${count++}`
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

// The real plugin dictionary, so the report template and its placeholders are exercised.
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
const argsView = (fields: Record<string, unknown>) => ({
  has: (key: string) => key in fields,
  complete: (key: string) => key in fields,
  text: (key: string) => typeof fields[key] === 'string' ? fields[key] as string : undefined,
  value: (key: string) => fields[key],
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

/** Let the sandbox announce readiness, then record everything the card feeds it. */
async function handshake(): Promise<{ nonce: string; fed: { html: string; final: boolean }[] }> {
  const frame = frameOf()
  const fed: { html: string; final: boolean }[] = []
  const target = frame.contentWindow!
  target.postMessage = ((message: unknown) => {
    const data = message as { type?: string; html: string; final: boolean }
    if (data.type === CANVAS_HTML_EVENT) fed.push(data)
  }) as typeof target.postMessage
  const nonce = shellNonce()
  await act(async () => { post({ type: CANVAS_HTML_READY_EVENT, nonce }, target) })
  return { nonce, fed }
}

describe('inline HTML card in the reply stream', () => {
  it('feeds growing prefixes into one stable frame and finalizes once the fence closes', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>a</p>" streaming t={t} />))
    const frame = frameOf()
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame.getAttribute('data-card-sizing')).toBe('content')
    expect(frame.getAttribute('src')).toMatch(/^blob:/)
    const { nonce, fed } = await handshake()
    // Host→iframe feeds carry a distinct hostNonce and never transmit the iframe→host auth nonce.
    expect(fed).toHaveLength(1)
    expect(fed[0]).toMatchObject({ type: CANVAS_HTML_EVENT, html: '<p>a</p>', final: false })
    expect((fed[0] as { nonce?: string }).nonce).toBeTruthy()
    expect((fed[0] as { nonce?: string }).nonce).not.toBe(nonce)

    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>a</p><p>b</p>" streaming t={t} />))
    expect(fed.at(-1)).toMatchObject({ html: '<p>a</p><p>b</p>', final: false })
    // The same frame stays mounted, so the card never flashes or loses its scroll position.
    expect(frameOf()).toBe(frame)

    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>a</p><p>b</p>" streaming={false} t={t} />))
    expect(fed.at(-1)).toMatchObject({ html: '<p>a</p><p>b</p>', final: true })
    expect(frameOf()).toBe(frame)
    await act(async () => root.unmount())
  })

  it('keeps a quiet placeholder until the fence has content', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="" streaming t={t} />))
    expect(document.querySelector('.dvui-fence-pending')).toBeTruthy()
    expect(frameOf()).toBeNull()
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>a</p>" streaming t={t} />))
    expect(document.querySelector('.dvui-fence-pending')).toBeNull()
    expect(frameOf()).toBeTruthy()
    await act(async () => root.unmount())
  })

  it('auto-sizes to the reported height and offers the fill-composer repair chain', async () => {
    const actions = composer()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>x</p>" streaming={false} t={t}
      inputActions={actions} useInput={useInput({ draft: '', phase: 'plain' })} />))
    const { nonce } = await handshake()
    const target = frameOf().contentWindow!
    await act(async () => { post({ type: CANVAS_RESIZE_EVENT, nonce, height: 340 }, target) })
    expect(frameOf().style.height).toBe('340px')

    await act(async () => { post({ type: CANVAS_ERROR_EVENT, nonce, kind: 'error', message: 'TypeError: boom' }, target) })
    expect(document.querySelector('.dvui-canvas-errors-list')?.textContent).toContain('TypeError: boom')
    const fill = [...document.querySelectorAll('button')].find(button => button.textContent === 'Fill composer')!
    await act(async () => { fill.click() })
    expect(actions.setDraft).toHaveBeenCalledOnce()
    expect(String(vi.mocked(actions.setDraft).mock.calls[0]![0])).toContain('The inline HTML card failed at runtime')
    expect(String(vi.mocked(actions.setDraft).mock.calls[0]![0])).toContain('1. TypeError: boom')
    expect(document.body.textContent).toContain('Added to the composer')
    await act(async () => root.unmount())

    // A non-empty draft asks first; appending keeps the user's text.
    const appending = composer()
    const second = createRoot(document.getElementById('root')!)
    await act(async () => second.render(<DeepViewHtmlFenceSlot code="<p>x</p>" streaming={false} t={t}
      inputActions={appending} useInput={useInput({ draft: 'keep me', phase: 'plain' })} />))
    const again = await handshake()
    await act(async () => { post({ type: CANVAS_ERROR_EVENT, nonce: again.nonce, kind: 'error', message: 'TypeError: boom' }, frameOf().contentWindow!) })
    const conflict = [...document.querySelectorAll('button')].find(button => button.textContent === 'Fill composer')!
    await act(async () => { conflict.click() })
    expect(appending.setDraft).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('already has a draft')
    const append = [...document.querySelectorAll('button')].find(button => button.textContent === 'Keep and append')!
    await act(async () => { append.click() })
    expect(appending.insertText).toHaveBeenCalledWith(expect.stringContaining('TypeError: boom'), expect.anything())
    await act(async () => second.unmount())
  })

  it('truncates an oversized body, keeps its scripts inert and says why', async () => {
    const root = createRoot(document.getElementById('root')!)
    const huge = '<p>' + 'x'.repeat(INLINE_HTML_MAX_CHARS) + '</p>'
    await act(async () => root.render(<DeepViewHtmlFenceSlot code={huge} streaming={false} t={t} />))
    const { fed } = await handshake()
    expect(fed.at(-1)?.final).toBe(false)
    expect(fed.at(-1)?.html).toHaveLength(INLINE_HTML_MAX_CHARS)
    expect(document.querySelector('.dvui-canvas-errors-list')?.textContent).toContain(`exceeds its ${INLINE_HTML_MAX_CHARS}-character limit`)
    await act(async () => root.unmount())
  })

  it('puts the original document back when the frame stops answering', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>a</p>" streaming t={t} />))
    const frame = frameOf()
    await handshake()
    const src = frame.getAttribute('src')
    // A navigation fires load on the frame; nothing answers the ping afterwards.
    await act(async () => { frame.dispatchEvent(new dom.window.Event('load')) })
    await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, INLINE_HTML_RESTORE_GRACE_MS + 150)) })
    expect(frameOf()).not.toBe(frame)
    expect(frameOf().getAttribute('src')).toBe(src)
    await act(async () => root.unmount())
  })

  it('never leaks the iframe auth nonce on load ping and caps frame restore retries', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>a</p>" streaming t={t} />))
    const frame = frameOf()
    const sent: Record<string, unknown>[] = []
    frame.contentWindow!.postMessage = ((msg: unknown) => { sent.push(msg as Record<string, unknown>) }) as typeof frame.contentWindow.postMessage
    const nonce = shellNonce()
    await act(async () => { post({ type: CANVAS_HTML_READY_EVENT, nonce }, frame.contentWindow!) })
    sent.length = 0
    await act(async () => { frame.dispatchEvent(new dom.window.Event('load')) })
    const ping = sent.find(m => m.type === CANVAS_HTML_PING_EVENT)
    expect(ping).toBeDefined()
    expect(ping?.nonce).not.toBe(nonce)
    // An attacker that echoes the ping's hostNonce cannot satisfy the auth nonce check.
    await act(async () => { post({ type: CANVAS_HTML_READY_EVENT, nonce: ping?.nonce, pingId: ping?.pingId }, frame.contentWindow!) })
    await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, INLINE_HTML_RESTORE_GRACE_MS + 120)) })
    expect(frameOf()).not.toBe(frame)
    await act(async () => root.unmount())
  })

  it('keeps the frame when the new document answers the ping', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>a</p>" streaming t={t} />))
    const frame = frameOf()
    const { nonce } = await handshake()
    await act(async () => { frame.dispatchEvent(new dom.window.Event('load')) })
    await act(async () => { post({ type: CANVAS_HTML_READY_EVENT, nonce }, frame.contentWindow!) })
    await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, INLINE_HTML_RESTORE_GRACE_MS + 150)) })
    expect(frameOf()).toBe(frame)
    await act(async () => root.unmount())
  })

  it('drops a resource error raised while the fence streamed once it closes', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>a</p>" streaming t={t} />))
    const { nonce } = await handshake()
    const target = frameOf().contentWindow!
    await act(async () => { post({ type: CANVAS_ERROR_EVENT, nonce, kind: 'resource', message: 'Failed to load <img>: data:image/png;base64,iVBOR' }, target) })
    expect(document.querySelector('.dvui-canvas-errors-list')?.textContent).toContain('Failed to load <img>')
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="<p>a</p>" streaming={false} t={t} />))
    expect(document.querySelector('.dvui-canvas-errors-list')).toBeNull()
    await act(async () => root.unmount())
  })

  it('renders nothing for a closed empty fence and keeps the placeholder while it streams', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="   " streaming t={t} />))
    expect(document.querySelector('.dvui-fence-pending')).toBeTruthy()
    await act(async () => root.render(<DeepViewHtmlFenceSlot code="   " streaming={false} t={t} />))
    expect(document.querySelector('.dvui-fence-pending')).toBeNull()
    expect(frameOf()).toBeNull()
    expect(document.body.textContent).not.toContain('Composing interface')
    await act(async () => root.unmount())
  })

  it('shows a failure instead of composing when a settled show_widget result is an error without text', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetToolCall sessionId="s1" callId="c3" phase="result" t={t}
      block={{ callId: 'c3', kind: 'tool-result', isError: true, error: { name: 'Error', code: 'boom' } }} />))
    expect(frameOf()).toBeNull()
    expect(document.querySelector('[role=alert]')?.textContent).toBe('The interface could not be shown')
    expect(document.body.textContent).not.toContain('Composing interface')
    await act(async () => root.unmount())
  })
  it('mounts without the coding-view switch, the workspace reader or the canvas runtime', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<div>
      <DeepViewHtmlFenceSlot code="<p>fence</p>" streaming={false} t={t} />
      <WidgetToolCall sessionId="s1" callId="c1" phase="result" t={t}
        block={{ callId: 'c1', kind: 'tool-result', meta: { owner: 'deep-view/widget', title: 'Demo', html: '<p>widget</p>' } }} />
    </div>))
    expect(document.querySelectorAll('[data-deep-view-inline-html-frame]')).toHaveLength(2)
    expect(document.querySelector('.dvui-canvas-card-notice')).toBeNull()
    expect(document.querySelector('.dvui-canvas-card-title')?.textContent).toBe('Demo')
    await act(async () => root.unmount())
  })

  it('draws a show_widget card only from its settled result', async () => {
    expect(readWidgetCall({ phase: 'result', block: { callId: 'c', kind: 'tool-result', meta: { owner: 'deep-view/widget', html: '<p>x</p>' } } }))
      .toMatchObject({ shown: true, html: '<p>x</p>' })
    // A streaming tool argument cannot be drawn before the result arrives.
    expect(readWidgetCall({ phase: 'start', block: { callId: 'c', args: argsView({ html: '<p>x</p>' }) } })).toMatchObject({ shown: false })
    expect(readWidgetCall({ phase: 'result', block: { callId: 'c', kind: 'tool-result', content: [{ type: 'text', text: 'html: expected a non-empty HTML fragment' }] } }))
      .toMatchObject({ shown: false, failure: 'html: expected a non-empty HTML fragment' })
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetToolCall sessionId="s1" callId="c2" phase="start" t={t}
      block={{ callId: 'c2', args: argsView({ html: '<p>x</p>' }) }} />))
    expect(frameOf()).toBeNull()
    expect(document.querySelector('[role=status]')?.textContent).toBe('Composing interface…')
    await act(async () => root.unmount())
  })

  it('uses dv-height meta or fence height= hint as initial iframe height before first resize', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(
      <DeepViewHtmlFenceSlot code='<meta name="dv-height" content="410"><p>chart</p>' streaming={false} t={t} />,
    ))
    expect(frameOf().style.height).toBe('410px')
    const { nonce } = await handshake()
    await act(async () => { post({ type: CANVAS_RESIZE_EVENT, nonce, height: 290 }, frameOf().contentWindow!) })
    expect(frameOf().style.height).toBe('290px')
    await act(async () => root.unmount())

    const second = createRoot(document.getElementById('root')!)
    await act(async () => second.render(
      <DeepViewHtmlFenceSlot language="deepui-html height=520" code="<p>diagram</p>" streaming t={t} />,
    ))
    expect(frameOf().style.height).toBe('520px')
    await act(async () => second.unmount())
  })

  it('offers a standalone offline HTML download when settled and never leaks nonces or host scripts', async () => {
    const root = createRoot(document.getElementById('root')!)
    const authorHtml = '<title>Budget Model</title><div class="dvui-root"><div class="dv-card dv-c-blue">hello</div><iframe srcdoc="x"></iframe><a href="javascript:alert(1)">bad</a></div>'
    // Hidden while streaming.
    await act(async () => root.render(<DeepViewHtmlFenceSlot code={authorHtml} streaming t={t} />))
    expect(document.querySelector('[data-deep-view-download-html]')).toBeNull()

    // Shown once settled.
    await act(async () => root.render(<DeepViewHtmlFenceSlot code={authorHtml} streaming={false} t={t} />))
    const { nonce } = await handshake()
    const button = document.querySelector('[data-deep-view-download-html]') as HTMLButtonElement | null
    expect(button).not.toBeNull()
    expect(button?.textContent).toBe('Download HTML')

    document.documentElement.style.setProperty('--dsw-alias-bg-base', '#121418')
    const clicks: { download: string; href: string }[] = []
    const origClick = dom.window.HTMLAnchorElement.prototype.click
    dom.window.HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      clicks.push({ download: this.download, href: this.href })
    }
    try {
      await act(async () => { button!.click() })
    } finally {
      dom.window.HTMLAnchorElement.prototype.click = origClick
    }
    expect(clicks).toHaveLength(1)
    expect(clicks[0]!.download).toBe('Budget-Model.html')
    // lastShell captured the downloaded Blob text (most recent Blob created): outer shell wraps scrubbed inner HTML in sandbox="allow-scripts" iframe srcdoc.
    expect(lastShell).toContain('<!doctype html>')
    expect(lastShell).not.toContain(nonce)
    expect(lastShell).not.toContain('dvui-dv-request')
    expect(lastShell).not.toContain('dvui-canvas-html')
    expect(lastShell).not.toContain('morphdom')
    const outerDoc = new dom.window.DOMParser().parseFromString(lastShell, 'text/html')
    expect(outerDoc.querySelectorAll('script')).toHaveLength(0)
    const exportedFrame = outerDoc.querySelector('iframe')
    expect(exportedFrame).not.toBeNull()
    expect(exportedFrame?.getAttribute('sandbox')).toBe('allow-scripts')
    const innerSrcdoc = exportedFrame?.getAttribute('srcdoc') ?? ''
    expect(innerSrcdoc).toContain('Content-Security-Policy')
    expect(innerSrcdoc).toContain('--dsw-alias-bg-base:#121418')
    expect(innerSrcdoc).toContain('.dvui-root .dv-card')
    expect(innerSrcdoc).toContain('.dv-c-blue')
    expect(innerSrcdoc).toContain('hello')
    expect(innerSrcdoc).not.toContain('<iframe')
    expect(innerSrcdoc).not.toContain('javascript:')
    expect(innerSrcdoc).not.toContain(nonce)
    expect(innerSrcdoc).not.toContain('dvui-dv-request')

    // Hidden when oversized.
    const huge = '<p>' + 'x'.repeat(INLINE_HTML_MAX_CHARS) + '</p>'
    await act(async () => root.render(<DeepViewHtmlFenceSlot code={huge} streaming={false} t={t} />))
    expect(document.querySelector('[data-deep-view-download-html]')).toBeNull()

    // Direct helper check without host scripts (both DOMParser and fallback paths).
    const direct = createStandaloneHtmlSnapshot('<div class="dvui-root"><meta http-equiv="refresh" content="0;url=https://evil.test"><p>clean</p></div>', 'color-scheme:dark')
    const directFrame = new dom.window.DOMParser().parseFromString(direct, 'text/html').querySelector('iframe')
    expect(directFrame?.getAttribute('sandbox')).toBe('allow-scripts')
    const directInner = directFrame?.getAttribute('srcdoc') ?? ''
    expect(directInner).toContain('color-scheme:dark')
    expect(directInner).not.toContain('http-equiv="refresh"')
    expect(directInner).toContain('<p>clean</p>')

    const origParser = dom.window.DOMParser
    ;(dom.window as unknown as { DOMParser?: unknown }).DOMParser = undefined
    try {
      const fallback = createStandaloneHtmlSnapshot('<p>safe</p><iframe src="https://evil.test">secret-inner</iframe>', 'color-scheme:light')
      const fallbackFrame = new origParser().parseFromString(fallback, 'text/html').querySelector('iframe')
      expect(fallbackFrame?.getAttribute('sandbox')).toBe('allow-scripts')
      const fallbackInner = fallbackFrame?.getAttribute('srcdoc') ?? ''
      expect(fallbackInner).not.toContain('<iframe')
      expect(fallbackInner).not.toContain('secret-inner')
      expect(fallbackInner).not.toContain('</iframe>')
      expect(fallbackInner).toContain('<p>safe</p>')
    } finally {
      ;(dom.window as unknown as { DOMParser?: unknown }).DOMParser = origParser
    }
    await act(async () => root.unmount())
  })
})
