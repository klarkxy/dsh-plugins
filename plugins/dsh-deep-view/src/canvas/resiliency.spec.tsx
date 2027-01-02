import { act } from 'react'
import { JSDOM, VirtualConsole } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CANVAS_HTML_EVENT, createCaptureScript } from './capture.ts'
import { imageMimeOf } from './html-source.ts'
import { precheckCanvasHtml } from './precheck.ts'
import { createStreamingHtmlDocument, INLINE_HTML_ROOT_ID } from './stream-bootstrap.ts'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('MessageEvent', dom.window.MessageEvent)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('Blob', dom.window.Blob)

let createRoot: typeof import('react-dom/client').createRoot
let InlineCanvasPreview: typeof import('./CanvasBody.tsx').InlineCanvasPreview
const objectUrls: string[] = []

beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ InlineCanvasPreview } = await import('./CanvasBody.tsx'))
  const w = dom.window as { URL: typeof URL }
  w.URL.createObjectURL = () => {
    const url = `blob:resiliency-${objectUrls.length}`
    objectUrls.push(url)
    return url
  }
  w.URL.revokeObjectURL = () => {}
  URL.createObjectURL = w.URL.createObjectURL
  URL.revokeObjectURL = w.URL.revokeObjectURL
})

afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const t = (key: string, params?: Record<string, unknown>) =>
  key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
const bytes = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>

const NONCE = 'resiliency-stream-nonce'
function openStreamSandbox() {
  const html = createStreamingHtmlDocument({ nonce: NONCE })
  const page = new JSDOM(html, {
    url: 'https://sandbox.test/stream',
    runScripts: 'dangerously',
    virtualConsole: new VirtualConsole(),
  })
  return { page }
}
const rootOf = (page: JSDOM) => page.window.document.getElementById(INLINE_HTML_ROOT_ID)!
function feed(page: JSDOM, html: string, final: boolean) {
  page.window.postMessage({ type: CANVAS_HTML_EVENT, nonce: NONCE, html, final }, '*')
}
async function waitFor(page: JSDOM, predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out')
    await new Promise<void>(resolve => page.window.setTimeout(resolve, 10))
  }
}

describe('canvas PR review regressions', () => {
  it('supports Object.keys/entries/spread/JSON.stringify on opaque-origin memStorage shim without TypeError', () => {
    const script = createCaptureScript('nonce-storage-enum', { sizing: 'content' })
    const page = new JSDOM(`<!doctype html><html><head>${script}</head><body>ok</body></html>`, {
      runScripts: 'dangerously',
      virtualConsole: new VirtualConsole(),
      beforeParse(win) {
        const deny = () => { throw new win.DOMException('opaque origin', 'SecurityError') }
        Object.defineProperty(win, 'localStorage', { configurable: true, get: deny })
        Object.defineProperty(win, 'sessionStorage', { configurable: true, get: deny })
      },
    })
    try {
      const ls = page.window.localStorage
      ls.setItem('alpha', '1')
      ;(ls as unknown as Record<string, string>).beta = '2'
      expect(ls.length).toBe(2)
      expect(Object.keys(ls)).toEqual(['alpha', 'beta'])
      expect(Object.entries(ls)).toEqual([['alpha', '1'], ['beta', '2']])
      expect({ ...ls }).toEqual({ alpha: '1', beta: '2' })
      expect(JSON.stringify(ls)).toBe('{"alpha":"1","beta":"2"}')
      expect(Object.getOwnPropertyDescriptor(ls, 'length')?.enumerable).toBe(false)
    } finally {
      page.window.close()
    }
  })

  it('does not swallow dependency hot-reload when an in-flight multi-dep revalidation is aborted', async () => {
    const htmlBytes = bytes('<!doctype html><html><head><script src="./a.js"></script><script src="./b.js"></script></head><body>ok</body></html>')
    let aContent = 'window.__a = 1;'
    const bContent = 'window.__b = 1;'
    let pauseBRead = false
    let onBReadEntered: (() => void) | undefined
    const bReadEntered = new Promise<void>(resolve => { onBReadEntered = resolve })
    let releaseBRead: (() => void) | undefined
    const listeners = new Map<string, Set<() => void>>()
    const readBytes = vi.fn(async (_sessionId: string, loc: { path: string }, _opts?: { baseFile?: string }, signal?: AbortSignal) => {
      const reqPath = loc.path
      if (reqPath === 'app.html') return { ok: true as const, value: { data: htmlBytes, absolutePath: '/ws/app.html' } }
      if (reqPath === './a.js' || reqPath === 'a.js') return { ok: true as const, value: { data: bytes(aContent), absolutePath: '/ws/a.js' } }
      if (reqPath === './b.js' || reqPath === 'b.js') {
        if (pauseBRead) {
          pauseBRead = false
          onBReadEntered?.()
          await new Promise<void>(resolve => {
            releaseBRead = resolve
            signal?.addEventListener('abort', () => resolve(), { once: true })
          })
          if (signal?.aborted) return { ok: false as const, error: { message: 'aborted' } }
        }
        return { ok: true as const, value: { data: bytes(bContent), absolutePath: '/ws/b.js' } }
      }
      return { ok: false as const, error: { message: 'missing' } }
    })
    const subscribeResource = (addr: string, cb: () => void) => {
      let set = listeners.get(addr)
      if (!set) { set = new Set(); listeners.set(addr, set) }
      set.add(cb)
      return () => { set?.delete(cb) }
    }
    const root = createRoot(document.getElementById('root')!)
    try {
      await act(async () => root.render(<InlineCanvasPreview
        sessionId="s1"
        address="dsh-resource://file/session/s1/app.html"
        path="app.html"
        readBytes={readBytes}
        subscribeResource={subscribeResource}
        t={t}
      />))
      await act(async () => { await new Promise<void>(r => setTimeout(r, 30)) })
      const initialSrc = document.querySelector('iframe')?.getAttribute('src')
      expect(initialSrc).toBeTruthy()

      aContent = 'window.__a = 2;'
      pauseBRead = true
      expect(listeners.has('dsh-resource://file/session/s1/a.js')).toBe(false)
      expect(listeners.has('dsh-resource://file/session/s1//ws/a.js')).toBe(true)
      await act(async () => {
        for (const cb of listeners.get('dsh-resource://file/session/s1//ws/a.js') ?? []) cb()
      })
      await bReadEntered
      await act(async () => {
        for (const cb of listeners.get('dsh-resource://file/session/s1//ws/a.js') ?? []) cb()
        releaseBRead?.()
        await new Promise<void>(r => setTimeout(r, 40))
      })
      expect(document.querySelector('iframe')?.getAttribute('src')).not.toBe(initialSrc)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('self-heals inline canvas when an initially missing relative dependency is created later without editing root HTML', async () => {
    const htmlBytes = bytes('<!doctype html><html><head><script src="./later.js"></script></head><body>ok</body></html>')
    let laterExists = false
    const listeners = new Map<string, Set<() => void>>()
    const readBytes = vi.fn(async (_sessionId: string, loc: { path: string }) => {
      const reqPath = loc.path
      if (reqPath === 'app.html') return { ok: true as const, value: { data: htmlBytes, absolutePath: '/ws/app.html' } }
      if (reqPath === './later.js' || reqPath === 'later.js') {
        if (!laterExists) return { ok: false as const, error: { message: 'ENOENT' } }
        return { ok: true as const, value: { data: bytes('window.__later = true;'), absolutePath: '/ws/later.js' } }
      }
      return { ok: false as const, error: { message: 'ENOENT' } }
    })
    const subscribeResource = (addr: string, cb: () => void) => {
      let set = listeners.get(addr)
      if (!set) { set = new Set(); listeners.set(addr, set) }
      set.add(cb)
      return () => { set?.delete(cb) }
    }
    const root = createRoot(document.getElementById('root')!)
    try {
      await act(async () => root.render(<InlineCanvasPreview
        sessionId="s1"
        address="dsh-resource://file/session/s1/app.html"
        path="app.html"
        readBytes={readBytes}
        subscribeResource={subscribeResource}
        t={t}
      />))
      await act(async () => { await new Promise<void>(r => setTimeout(r, 40)) })
      const firstSrc = document.querySelector('iframe')?.getAttribute('src')
      expect(listeners.has('dsh-resource://file/session/s1/later.js')).toBe(false)
      expect(listeners.has('dsh-resource://file/session/s1//ws/later.js')).toBe(true)

      laterExists = true
      await act(async () => {
        for (const cb of listeners.get('dsh-resource://file/session/s1//ws/later.js') ?? []) cb()
        await new Promise<void>(r => setTimeout(r, 40))
      })
      expect(document.querySelector('iframe')?.getAttribute('src')).not.toBe(firstSrc)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('restores inline event handlers on a touched control upon finalization without losing its value', async () => {
    const { page } = openStreamSandbox()
    try {
      const body = '<input id="slider" type="range" min="0" max="10" value="2" oninput="window.__val=this.value">'
      feed(page, body, false)
      await waitFor(page, () => rootOf(page).querySelector('#slider') !== null)
      const slider = rootOf(page).querySelector('#slider') as HTMLInputElement
      expect(slider.hasAttribute('oninput')).toBe(false)
      slider.value = '7'
      slider.dispatchEvent(new page.window.Event('input', { bubbles: true }))

      feed(page, body, true)
      await waitFor(page, () => (rootOf(page).querySelector('#slider') as HTMLInputElement | null)?.getAttribute('oninput') === 'window.__val=this.value')
      expect((rootOf(page).querySelector('#slider') as HTMLInputElement).value).toBe('7')
      slider.value = '9'
      slider.dispatchEvent(new page.window.Event('input', { bubbles: true }))
      expect((page.window as unknown as { __val?: string }).__val).toBe('9')
    } finally {
      page.window.close()
    }
  })

  it('parses <body> shell via DOMParser without matching script literals and clears stale attributes on later frames', async () => {
    const { page } = openStreamSandbox()
    try {
      feed(page, '<script>var tpl = \'<body class="fake" style="color: red">\';</script><div id="a">1</div>', false)
      await waitFor(page, () => rootOf(page).querySelector('#a') !== null)
      expect(rootOf(page).getAttribute('class')).toBeNull()
      expect(rootOf(page).getAttribute('style')).toBeNull()

      feed(page, '<!doctype html><html><body data-cmp="a > b" class="shell-a" style="padding: 8px"><div id="b">2</div></body></html>', false)
      await waitFor(page, () => rootOf(page).querySelector('#b') !== null)
      expect(rootOf(page).getAttribute('class')).toBe('shell-a')
      expect(rootOf(page).style.padding).toBe('8px')

      feed(page, '<!doctype html><html><body><div id="c">3</div></body></html>', true)
      await waitFor(page, () => rootOf(page).querySelector('#c') !== null)
      expect(rootOf(page).getAttribute('class')).toBeNull()
      expect(rootOf(page).getAttribute('style')).toBeNull()
    } finally {
      page.window.close()
    }
  })

  it('avoids cross-statement local-module-script false positives and prototype keys in imageMimeOf', async () => {
    const clean = await precheckCanvasHtml(
      '<!doctype html><html><body><script type="module">export const n = 1; console.log("copied from \'./demo.js\'");</script></body></html>',
      'app.html',
      undefined,
      { surface: 'inline' },
    )
    expect(clean.some(i => i.code === 'local-module-script')).toBe(false)
    const relativeImport = await precheckCanvasHtml(
      '<!doctype html><html><body><script type="module">import {\n  foo\n} from "./demo.js";</script></body></html>',
      'app.html',
      undefined,
      { surface: 'inline' },
    )
    expect(relativeImport.some(i => i.code === 'local-module-script')).toBe(true)
    expect(imageMimeOf('photo.constructor')).toBeUndefined()
    expect(imageMimeOf('photo.__proto__')).toBeUndefined()
    expect(imageMimeOf('photo.toString')).toBeUndefined()
    expect(imageMimeOf('chart.PNG?v=2')).toBe('image/png')
  })

  it('revalidates tracked dependencies concurrently with bounded parallelism (cap 8) on watch events', async () => {
    const depCount = 12
    const htmlBytes = bytes(
      '<!doctype html><html><head>'
      + Array.from({ length: depCount }, (_, i) => `<script src="./d${i}.js"></script>`).join('')
      + '</head><body>ok</body></html>',
    )
    let version = 1
    let trackRevalidation = false
    let revalReadsStarted = 0
    let revalInFlight = 0
    let revalMaxInFlight = 0
    const listeners = new Map<string, Set<() => void>>()
    const readBytes = vi.fn(async (_sessionId: string, loc: { path: string }) => {
      const reqPath = loc.path
      if (reqPath === 'app.html') return { ok: true as const, value: { data: htmlBytes, absolutePath: '/ws/app.html' } }
      const match = /d(\d+)\.js$/u.exec(reqPath)
      if (match) {
        const idx = Number(match[1])
        const inRevalidationBatch = trackRevalidation && revalReadsStarted < depCount
        if (inRevalidationBatch) {
          revalReadsStarted += 1
          revalInFlight += 1
          revalMaxInFlight = Math.max(revalMaxInFlight, revalInFlight)
          await new Promise<void>(resolve => setTimeout(resolve, (depCount - idx) * 2))
          revalInFlight -= 1
        }
        return {
          ok: true as const,
          value: { data: bytes(`window.__d${idx} = ${version};`), absolutePath: `/ws/d${idx}.js` },
        }
      }
      return { ok: false as const, error: { message: 'missing' } }
    })
    const subscribeResource = (addr: string, cb: () => void) => {
      let set = listeners.get(addr)
      if (!set) { set = new Set(); listeners.set(addr, set) }
      set.add(cb)
      return () => { set?.delete(cb) }
    }
    const root = createRoot(document.getElementById('root')!)
    try {
      await act(async () => root.render(<InlineCanvasPreview
        sessionId="s1"
        address="dsh-resource://file/session/s1/app.html"
        path="app.html"
        readBytes={readBytes}
        subscribeResource={subscribeResource}
        t={t}
      />))
      await act(async () => { await new Promise<void>(r => setTimeout(r, 40)) })
      const initialSrc = document.querySelector('iframe')?.getAttribute('src')
      expect(initialSrc).toBeTruthy()

      version = 2
      trackRevalidation = true
      await act(async () => {
        for (const cb of listeners.get('dsh-resource://file/session/s1//ws/d0.js') ?? []) cb()
      })
      const deadline = Date.now() + 1000
      while (document.querySelector('iframe')?.getAttribute('src') === initialSrc) {
        if (Date.now() > deadline) break
        await act(async () => { await new Promise<void>(r => setTimeout(r, 15)) })
      }

      expect(revalMaxInFlight).toBe(8)
      expect(document.querySelector('iframe')?.getAttribute('src')).not.toBe(initialSrc)
    } finally {
      await act(async () => root.unmount())
    }
  })

  it('subscribes persisted 0.3 relative inline canvas root HTML via returned absolutePath without subscribing relative addresses', async () => {
    let htmlText = '<!doctype html><html><body>v1</body></html>'
    const listeners = new Map<string, Set<() => void>>()
    const readBytes = vi.fn(async (_sessionId: string, loc: { path: string }) => {
      if (loc.path === 'sub/demo.html') {
        return { ok: true as const, value: { data: bytes(htmlText), absolutePath: '/ws/sub/demo.html' } }
      }
      return { ok: false as const, error: { message: 'missing' } }
    })
    const subscribeResource = (addr: string, cb: () => void) => {
      let set = listeners.get(addr)
      if (!set) { set = new Set(); listeners.set(addr, set) }
      set.add(cb)
      return () => { set?.delete(cb) }
    }
    const root = createRoot(document.getElementById('root')!)
    try {
      await act(async () => root.render(<InlineCanvasPreview
        sessionId="s1"
        address="dsh-resource://file/session/s1/sub/demo.html"
        path="sub/demo.html"
        readBytes={readBytes}
        subscribeResource={subscribeResource}
        t={t}
      />))
      await act(async () => { await new Promise<void>(r => setTimeout(r, 40)) })
      const firstSrc = document.querySelector('iframe')?.getAttribute('src')
      expect(firstSrc).toBeTruthy()
      expect(listeners.has('dsh-resource://file/session/s1/sub/demo.html')).toBe(false)
      expect(listeners.has('dsh-resource://file/session/s1//ws/sub/demo.html')).toBe(true)

      htmlText = '<!doctype html><html><body>v2</body></html>'
      await act(async () => {
        for (const cb of listeners.get('dsh-resource://file/session/s1//ws/sub/demo.html') ?? []) cb()
        await new Promise<void>(r => setTimeout(r, 40))
      })
      expect(document.querySelector('iframe')?.getAttribute('src')).not.toBe(firstSrc)
    } finally {
      await act(async () => root.unmount())
    }
  })
})
