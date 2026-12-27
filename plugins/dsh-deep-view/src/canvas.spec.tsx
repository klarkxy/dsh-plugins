import { act } from 'react'
import { JSDOM, VirtualConsole } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('MessageEvent', dom.window.MessageEvent)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
const objectUrls: string[] = []
vi.stubGlobal('Blob', dom.window.Blob)
let createRoot: typeof import('react-dom/client').createRoot
let CanvasToolCall: typeof import('./client.tsx').CanvasToolCall
let readCanvasCall: typeof import('./client.tsx').readCanvasCall
let recordCanvasError: typeof import('./canvas/capture.ts').recordCanvasError
let canvasReadyReportOf: typeof import('./canvas/capture.ts').canvasReadyReportOf
let canvasResizeReportOf: typeof import('./canvas/capture.ts').canvasResizeReportOf
let serializeHostThemeDeclarations: typeof import('./canvas/theme-bridge.ts').serializeHostThemeDeclarations
let applyDvuiColorScheme: typeof import('./canvas/theme-bridge.ts').applyDvuiColorScheme
let notifyInlineCanvasResource: typeof import('./canvas/index.ts').notifyInlineCanvasResource
let canvasErrorReportOf: typeof import('./canvas/capture.ts').canvasErrorReportOf
let createCaptureScript: typeof import('./canvas/capture.ts').createCaptureScript
let formatCanvasError: typeof import('./canvas/capture.ts').formatCanvasError
let CanvasBody: typeof import('./canvas/CanvasBody.tsx').CanvasBody
let CanvasErrorBar: typeof import('./canvas/CanvasBody.tsx').CanvasErrorBar
let packCanvasHtml: typeof import('./canvas/pack.ts').packCanvasHtml
let createHtmlDocument: typeof import('./canvas/bootstrap.ts').createHtmlDocument
let insertCaptureScript: typeof import('./canvas/bootstrap.ts').insertCaptureScript
let prepareCanvasSource: typeof import('./canvas/bootstrap.ts').prepareCanvasSource
let createReadCanvasRelative: typeof import('./canvas/read-relative.ts').createReadCanvasRelative
let mountCanvasPreview: typeof import('./client.tsx').mountCanvasPreview
let createCanvasRuntimeStore: typeof import('./client.tsx').createCanvasRuntimeStore
let CANVAS_RENDERER_ID: typeof import('./canvas/definition.ts').CANVAS_RENDERER_ID
let apply: typeof import('./client.tsx').apply
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ CanvasToolCall, readCanvasCall, apply, mountCanvasPreview, createCanvasRuntimeStore } = await import('./client.tsx'))
  ;({ recordCanvasError, canvasErrorReportOf, createCaptureScript, formatCanvasError, canvasReadyReportOf, canvasResizeReportOf } = await import('./canvas/capture.ts'))
  ;({ serializeHostThemeDeclarations, applyDvuiColorScheme } = await import('./canvas/theme-bridge.ts'))
  ;({ CanvasBody, CanvasErrorBar } = await import('./canvas/CanvasBody.tsx'))
  ;({ packCanvasHtml } = await import('./canvas/pack.ts'))
  ;({ createHtmlDocument, insertCaptureScript, prepareCanvasSource } = await import('./canvas/bootstrap.ts'))
  ;({ createReadCanvasRelative } = await import('./canvas/read-relative.ts'))
  ;({ CANVAS_RENDERER_ID, notifyInlineCanvasResource } = await import('./canvas/index.ts'))
  const w = dom.window as { URL: typeof URL }
  w.URL.createObjectURL = (blob: Blob) => {
    const url = `blob:canvas-${objectUrls.length}`
    objectUrls.push(url)
    return url
  }
  w.URL.revokeObjectURL = () => {}
  URL.createObjectURL = w.URL.createObjectURL
  URL.revokeObjectURL = w.URL.revokeObjectURL
})
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })
const t = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
const argsView = (fields: Record<string, unknown>) => ({
  has: (key: string) => key in fields,
  complete: (key: string) => key in fields,
  text: (key: string) => typeof fields[key] === 'string' ? fields[key] as string : undefined,
  value: (key: string) => fields[key],
})
const metaBlock = (callId: string, meta: unknown) => ({ callId, kind: 'tool-result' as const, meta })
const shownMeta = { owner: 'deep-view/canvas', path: 'demo.html', address: 'dsh-resource://file/session/s1/demo.html', title: 'Demo' }

describe('show_canvas tool card', () => {
  it('auto-opens once when a live call settles to a shown result', async () => {
    const opened: string[] = []
    const open = (address: string) => { opened.push(address) }
    const root = createRoot(document.getElementById('root')!)
    const base = { sessionId: 's1', callId: 'call-live-1', t, openCanvas: open }
    await act(async () => root.render(<CanvasToolCall {...base} phase="start" block={{ callId: 'call-live-1', args: argsView({ path: 'demo.html' }) }} />))
    expect(opened).toEqual([])
    await act(async () => root.render(<CanvasToolCall {...base} phase="result" block={metaBlock('call-live-1', shownMeta)} />))
    expect(opened).toEqual(['dsh-resource://file/session/s1/demo.html'])
    // A virtual-scroll remount after settlement must not open again.
    await act(async () => root.unmount())
    const second = createRoot(document.getElementById('root')!)
    await act(async () => second.render(<CanvasToolCall {...base} phase="result" block={metaBlock('call-live-1', shownMeta)} />))
    expect(opened).toEqual(['dsh-resource://file/session/s1/demo.html'])
    await act(async () => second.unmount())
  })
  it('never auto-opens a result seen on the first frame (history replay)', async () => {
    const opened: string[] = []
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<CanvasToolCall sessionId="s1" callId="call-replay" t={t} openCanvas={a => opened.push(a)} phase="result" block={metaBlock('call-replay', shownMeta)} />))
    expect(opened).toEqual([])
    expect(document.querySelector('.dvui-canvas-card-title')?.textContent).toBe('Demo')
    expect(document.querySelector('.dvui-canvas-card-path')?.textContent).toBe('demo.html')
    await act(async () => root.unmount())
  })
  it('hides the open button when the sidebar service is absent', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<CanvasToolCall sessionId="s1" callId="call-nobar" t={t} phase="result" block={metaBlock('call-nobar', shownMeta)} />))
    expect(document.querySelector('.dvui-canvas-card-title')?.textContent).toBe('Demo')
    expect(document.querySelector('button')).toBeNull()
    await act(async () => root.unmount())
  })
  it('renders a live arg card with a computed session address', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<CanvasToolCall sessionId="s1" callId="call-live-2" t={t} openCanvas={() => {}} phase="start" block={{ callId: 'call-live-2', args: argsView({ path: 'dir/my page.html' }) }} />))
    expect(document.querySelector('.dvui-canvas-card-title')?.textContent).toBe('my page.html')
    expect(readCanvasCall({ phase: 'start', block: { callId: 'c', args: argsView({ path: 'a.html' }) } })).toMatchObject({ shown: false, path: 'a.html' })
    expect(readCanvasCall({ phase: 'result', block: metaBlock('c', shownMeta) })).toMatchObject({ shown: true, address: shownMeta.address })
    await act(async () => root.unmount())
  })
  it('surfaces a notice and enable-and-open recovery when Show coding view is disabled', async () => {
    const opened: string[] = []
    let current = false
    const listeners = new Set<() => void>()
    const developerTools = {
      getSnapshot: () => current,
      subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) },
      setValue(next: boolean) { current = next; for (const fn of listeners) fn() },
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<CanvasToolCall sessionId="s1" callId="call-dev-off" t={t} openCanvas={a => opened.push(a)} developerTools={developerTools} phase="start" block={{ callId: 'call-dev-off', args: argsView({ path: 'demo.html' }) }} />))
    await act(async () => root.render(<CanvasToolCall sessionId="s1" callId="call-dev-off" t={t} openCanvas={a => opened.push(a)} developerTools={developerTools} phase="result" block={metaBlock('call-dev-off', shownMeta)} />))
    expect(opened).toEqual([])
    expect(document.querySelector('.dvui-canvas-card-notice')?.textContent).toBe('canvasCodingViewOff')
    const buttons = [...document.querySelectorAll('button')]
    expect(buttons.map(btn => btn.textContent)).toEqual(['canvasEnableCodingView', 'canvasOpenStatic'])
    await act(async () => buttons[0]!.click())
    expect(current).toBe(true)
    expect(opened).toEqual([shownMeta.address])
    expect(document.querySelector('.dvui-canvas-card-notice')).toBeNull()
    await act(async () => root.unmount())

    // Toggling coding view on later must not batch-open older settled cards, and async runtime waits for previewMounted.
    const batchOpened: string[] = []
    let asyncEnabled = false
    const runtime = createCanvasRuntimeStore({
      sidebarRight: { openResource: addr => { batchOpened.push(addr) } },
      hasWorkspaceFiles: true,
      previewMounted: false,
    })
    const asyncDevTools = {
      getSnapshot: () => asyncEnabled,
      subscribe: (fn: () => void) => runtime.subscribe(fn),
      setValue(next: boolean) {
        asyncEnabled = next
        setTimeout(() => { runtime.update({ previewMounted: next }) }, 10)
      },
    }
    runtime.update({ developerTools: asyncDevTools })
    const multiRoot = createRoot(document.getElementById('root')!)
    await act(async () => multiRoot.render(<div>
      <CanvasToolCall sessionId="s1" callId="call-old-a" t={t} runtime={runtime} phase="start" block={{ callId: 'call-old-a', args: argsView({ path: 'a.html' }) }} />
      <CanvasToolCall sessionId="s1" callId="call-old-b" t={t} runtime={runtime} phase="start" block={{ callId: 'call-old-b', args: argsView({ path: 'b.html' }) }} />
    </div>))
    await act(async () => multiRoot.render(<div>
      <CanvasToolCall sessionId="s1" callId="call-old-a" t={t} runtime={runtime} phase="result" block={metaBlock('call-old-a', { ...shownMeta, path: 'a.html', address: 'dsh-resource://file/session/s1/a.html' })} />
      <CanvasToolCall sessionId="s1" callId="call-old-b" t={t} runtime={runtime} phase="result" block={metaBlock('call-old-b', { ...shownMeta, path: 'b.html', address: 'dsh-resource://file/session/s1/b.html' })} />
    </div>))
    expect(batchOpened).toEqual([])
    const enableBtns = [...document.querySelectorAll('button')].filter(b => b.textContent === 'canvasEnableCodingView')
    await act(async () => enableBtns[1]!.click())
    // Before previewMounted turns true asynchronously, openResource has not fired prematurely.
    expect(batchOpened).toEqual([])
    await act(async () => { await new Promise<void>(r => setTimeout(r, 20)) })
    // Only card B (the clicked one) opens once previewMounted is true; card A never batch-pops.
    expect(batchOpened).toEqual(['dsh-resource://file/session/s1/b.html'])
    await act(async () => multiRoot.unmount())
  })
  it('shows the host failure without offering a broken preview address', async () => {
    const root = createRoot(document.getElementById('root')!)
    const summary = 'No readable file at "dmeo.html". Write the file first.'
    const block = { callId: 'call-missing', kind: 'tool-result' as const, args: argsView({ path: 'dmeo.html' }), content: [{ type: 'text', text: summary }] }
    const read = readCanvasCall({ phase: 'result', block })
    expect(read).toMatchObject({ shown: false, path: 'dmeo.html', failure: summary })
    expect(read.address).toBeUndefined()
    await act(async () => root.render(<CanvasToolCall sessionId="s1" callId="call-missing" t={t} openCanvas={() => {}} phase="result" block={block} />))
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(summary)
    expect(document.querySelector('button')).toBeNull()
    await act(async () => root.unmount())
  })
})

describe('canvas error bar state', () => {
  it('resets the fill, copy and conflict state when the error report changes', async () => {
    const root = createRoot(document.getElementById('root')!)
    const inputActions = { captureInsertion: () => ({ start: 0, end: 0 }), insertText: () => false, setDraft: vi.fn(), persistDraft: () => {} }
    const input = { draft: '', phase: 'plain' as const }
    const first = [{ message: 'first failure', count: 1 }]
    await act(async () => root.render(<CanvasErrorBar errors={first} path="a.html" t={t} input={input} inputActions={inputActions} />))
    const fill = [...document.querySelectorAll('button')].find(button => button.textContent === 'fillDraft')!
    await act(async () => { fill.click() })
    expect(document.body.textContent).toContain('filled')

    // A new error list for the same file must not keep the old receipt.
    await act(async () => root.render(<CanvasErrorBar errors={[{ message: 'second failure', count: 1 }]} path="a.html" t={t} input={input} inputActions={inputActions} />))
    expect(document.body.textContent).toContain('second failure')
    expect(document.body.textContent).not.toContain('filled')

    // A different file resets it as well.
    const second = [...document.querySelectorAll('button')].find(button => button.textContent === 'fillDraft')!
    await act(async () => { second.click() })
    expect(document.body.textContent).toContain('filled')
    await act(async () => root.render(<CanvasErrorBar errors={[{ message: 'second failure', count: 1 }]} path="b.html" t={t} input={input} inputActions={inputActions} />))
    expect(document.body.textContent).not.toContain('filled')

    // An open draft-conflict dialog closes when the report changes.
    const busy = { draft: 'keep me', phase: 'plain' as const }
    await act(async () => root.render(<CanvasErrorBar errors={[{ message: 'third failure', count: 1 }]} path="b.html" t={t} input={busy} inputActions={inputActions} />))
    const conflict = [...document.querySelectorAll('button')].find(button => button.textContent === 'fillDraft')!
    await act(async () => { conflict.click() })
    expect(document.body.textContent).toContain('draftConflict')
    await act(async () => root.render(<CanvasErrorBar errors={[{ message: 'fourth failure', count: 1 }]} path="b.html" t={t} input={busy} inputActions={inputActions} />))
    expect(document.body.textContent).not.toContain('draftConflict')
    await act(async () => root.unmount())
  })
})

describe('canvas error capture', () => {
  it('embeds the nonce and posts the agreed message shape', () => {
    const script = createCaptureScript('nonce-1')
    expect(script).toContain('"dvui-canvas-error"')
    expect(script).toContain('"nonce-1"')
    expect(script.startsWith('<script>')).toBe(true)
    expect(script.endsWith('</script>')).toBe(true)
    for (const hook of ['unhandledrejection', "'error'", 'console.error']) expect(script).toContain(hook)
  })
  it('accepts only payloads with the matching nonce and a known kind', () => {
    const good = { type: 'dvui-canvas-error', nonce: 'n', kind: 'error', message: 'boom', source: 'f.html', line: 3, column: 1 }
    expect(canvasErrorReportOf(good, 'n')).toMatchObject({ kind: 'error', message: 'boom', source: 'f.html', line: 3, column: 1 })
    expect(canvasErrorReportOf(good, 'other')).toBeUndefined()
    expect(canvasErrorReportOf({ ...good, type: 'elsewhere' }, 'n')).toBeUndefined()
    expect(canvasErrorReportOf({ ...good, kind: 'log' }, 'n')).toBeUndefined()
    expect(canvasErrorReportOf({ ...good, message: 42 }, 'n')).toBeUndefined()
    expect(canvasErrorReportOf('boom', 'n')).toBeUndefined()
    expect(canvasErrorReportOf({ ...good, message: 'x'.repeat(1500) }, 'n')?.message).toHaveLength(1000)
  })
  it('merges identical messages, caps at twenty rows and truncates', () => {
    let errors: import('./canvas/capture.ts').CanvasError[] = []
    errors = recordCanvasError(errors, { kind: 'error', message: 'same' })
    errors = recordCanvasError(errors, { kind: 'error', message: 'same' })
    expect(errors).toEqual([{ message: 'same', count: 2, source: undefined, line: undefined, column: undefined }])
    for (let index = 0; index < 25; index++) errors = recordCanvasError(errors, { kind: 'error', message: `m${index}` })
    expect(errors).toHaveLength(20)
    expect(errors.at(-1)?.message).toBe('m18')
  })
  it('backfills missing source/line/column when duplicate messages arrive and formats locations cleanly', () => {
    let errors: import('./canvas/capture.ts').CanvasError[] = []
    errors = recordCanvasError(errors, { kind: 'error', message: 'ReferenceError: x is not defined' })
    errors = recordCanvasError(errors, { kind: 'error', message: 'ReferenceError: x is not defined', source: 'sub/app.js', line: 12, column: 4 })
    expect(errors).toEqual([{ message: 'ReferenceError: x is not defined', count: 2, source: 'sub/app.js', line: 12, column: 4 }])
    expect(formatCanvasError(errors[0]!)).toBe('ReferenceError: x is not defined (sub/app.js:12:4)')
    expect(formatCanvasError({ message: 'Failed to load <img>: hero.png', count: 1, source: 'hero.png' })).toBe('Failed to load <img>: hero.png')
    expect(formatCanvasError({ message: 'Uncaught boom', count: 1, source: 'blob:null/1234', line: 9 })).toBe('Uncaught boom (line 9)')
  })
  it('captures non-bubbling <img>, <script> and <link> subresource load failures and truncates data URIs', async () => {
    const html = [
      '<!doctype html><html><head>',
      createCaptureScript('nonce-res'),
      '<link id="icon" rel="icon" href="favicon.ico">',
      '</head><body><img id="i" src="missing.png"><img id="empty" src=""><script id="s" src="https://cdn.test/404.js"></script><link id="l" rel="stylesheet" href="  data:text/css;base64,',
      'A'.repeat(120),
      '"></body></html>',
    ].join('')
    const page = new JSDOM(html, {
      url: 'https://canvas.test/res',
      runScripts: 'dangerously',
      virtualConsole: new VirtualConsole(),
    })
    const messages: unknown[] = []
    page.window.addEventListener('message', event => messages.push(event.data))
    for (const id of ['icon', 'i', 'empty', 's', 'l']) {
      const el = page.window.document.getElementById(id)!
      el.dispatchEvent(new page.window.Event('error', { bubbles: false }))
    }
    await new Promise<void>(resolve => { page.window.setTimeout(resolve, 0) })
    const reports = messages.map(data => canvasErrorReportOf(data, 'nonce-res')).filter(Boolean)
    expect(reports.some(r => r?.kind === 'resource' && r.message.includes('favicon.ico'))).toBe(false)
    expect(reports.some(r => r?.kind === 'resource' && r.message === 'Failed to load <img>: missing.png')).toBe(true)
    const emptyImg = reports.find(r => r?.kind === 'resource' && r.message === 'Failed to load <img>: (empty)')
    expect(emptyImg).toBeDefined()
    expect(emptyImg!.source).toBeUndefined()
    expect(reports.some(r => r?.kind === 'resource' && r.message === 'Failed to load <script>: https://cdn.test/404.js')).toBe(true)
    const linkReport = reports.find(r => r?.kind === 'resource' && r.message.startsWith('Failed to load <link>: data:text/css;base64,'))
    expect(linkReport).toBeDefined()
    expect(linkReport!.message.endsWith('…')).toBe(true)
    expect(linkReport!.message.length).toBeLessThan(90)
    page.window.close()
  })
  it('maps packed script blob URLs back to workspace relative paths via sourceURL and __dvuiAssets in CanvasBody', async () => {
    const bytes = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>
    const bundle = await packCanvasHtml(
      bytes('<!doctype html><html><head><script src="./sub/app.js?v=2"></script></head><body></body></html>'),
      async () => ({ data: bytes('throw new Error("boom")'), absolutePath: '/work/sub/app.js' }),
      new AbortController().signal,
    )
    const prepared = prepareCanvasSource(bundle, createCaptureScript('nonce-map'))
    expect(prepared.assets[0]!.reference).toBe('sub/app.js')
    expect(prepared.assets[0]!.text).toContain('//# sourceURL=sub/app.js')

    const mapHtml = [
      '<!doctype html><html><head>',
      createCaptureScript('nonce-map'),
      '</head><body></body></html>',
    ].join('')
    const page = new JSDOM(mapHtml, {
      url: 'https://canvas.test/map',
      runScripts: 'dangerously',
      virtualConsole: new VirtualConsole(),
    })
    ;(page.window as unknown as { __dvuiAssets: Record<string, string> }).__dvuiAssets = { 'blob:null/uuid-99': 'sub/app.js' }
    const posted: unknown[] = []
    page.window.addEventListener('message', event => posted.push(event.data))
    const err = new page.window.Error('boom')
    err.stack = 'Error: boom\n    at run (blob:null/uuid-99:8:3)'
    page.window.dispatchEvent(new page.window.ErrorEvent('error', {
      message: err.stack,
      filename: 'blob:null/uuid-99',
      lineno: 8,
      colno: 3,
      error: err,
    }))
    await new Promise<void>(resolve => { page.window.setTimeout(resolve, 0) })
    const report = posted.map(d => canvasErrorReportOf(d, 'nonce-map')).find(Boolean)!
    expect(report.source).toBe('sub/app.js')
    expect(report.line).toBe(8)
    expect(report.message).toContain('sub/app.js:8:3')
    expect(report.message).not.toContain('blob:null/uuid-99')
    page.window.close()

    const setDraft = vi.fn()
    let lastBootstrapHtml = ''
    const OrigBlob = globalThis.Blob
    globalThis.Blob = class extends OrigBlob {
      constructor(parts?: BlobPart[], opts?: BlobPropertyBag) {
        super(parts, opts)
        if (parts && typeof parts[0] === 'string') lastBootstrapHtml = parts[0]
      }
    } as typeof Blob
    const root = createRoot(document.getElementById('root')!)
    try {
      await act(async () => root.render(<CanvasBody
        resourceAddress="dsh-resource://file/session/s1/index.html"
        content={{ kind: 'bytes', data: bytes('<!doctype html><html><body>ok</body></html>') }}
        addResource={() => {}}
        setResources={() => {}}
        readRelated={async () => ({ ok: true, value: { data: new Uint8Array() } })}
        sessionId="s1"
        t={t}
        inputActions={{ captureInsertion: () => ({ start: 0, end: 0 }), insertText: () => false, setDraft, persistDraft: () => {} }}
        useInput={sel => sel({ draft: '', phase: 'plain' })}
      />))
      await act(async () => { await new Promise<void>(r => setTimeout(r, 20)) })
    } finally {
      globalThis.Blob = OrigBlob
    }
    const encodedBundle = await packCanvasHtml(
      bytes('<!doctype html><html><head><script src="./sub/my%20app.js"></script><script src="./sub/pre.js"></script></head><body></body></html>'),
      async ref => ({ data: bytes(ref.includes('pre.js') ? 'ok()\n//# sourceURL=custom.js' : 'ok()') }),
      new AbortController().signal,
    )
    const encodedPrepared = prepareCanvasSource(encodedBundle, '<script></script>')
    expect(encodedPrepared.assets[0]!.reference).toBe('sub/my app.js')
    expect(encodedPrepared.assets[0]!.text).toContain('//# sourceURL=sub/my%20app.js')
    expect(encodedPrepared.assets[1]!.text.match(/sourceURL=/g)).toHaveLength(1)

    const iframe = document.querySelector('iframe') as HTMLIFrameElement
    expect(iframe).toBeTruthy()
    const fillDoc = createHtmlDocument({ data: bytes('<!doctype html><html><body></body></html>'), assets: [] }, '<script></script>', { rootPath: 'index.html' })
    const fillPayload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(/JSON\.parse\(text\("([^"]+)"\)\)/.exec(fillDoc)![1]!), c => c.charCodeAt(0))))
    expect(fillPayload.rootPath).toBe('index.html')
    expect(formatCanvasError({ message: 'TypeError: bad', count: 1, source: 'sub/app.js', line: 8, column: 3 })).toBe('TypeError: bad (sub/app.js:8:3)')

    const mountedPayload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(/JSON\.parse\(text\("([^"]+)"\)\)/.exec(lastBootstrapHtml)![1]!), c => c.charCodeAt(0))))
    const mountedNonce = /\}\)\("([^"]+)"(?:,|\);<\/script>)/.exec(mountedPayload.html)![1]!
    await act(async () => {
      window.dispatchEvent(new window.MessageEvent('message', {
        data: { type: 'dvui-canvas-error', nonce: mountedNonce, kind: 'error', message: 'TypeError: bad', source: 'sub/app.js', line: 8, column: 3 },
        source: iframe.contentWindow,
      }))
    })
    const fillBtn = [...document.querySelectorAll('.dvui-canvas-actions button')].find(btn => btn.textContent === 'fillDraft') as HTMLButtonElement | undefined
    expect(fillBtn).toBeTruthy()
    await act(async () => { fillBtn!.click() })
    expect(setDraft).toHaveBeenCalledTimes(1)
    await act(async () => root.unmount())
  })
  it('emits one dvui-canvas-ready settlement report after load and skips collapse false alarms when hidden', async () => {
    const readyHtml = ['<!doctype html><html><head>', createCaptureScript('nonce-ready'), '</head><body><div>hi</div></body></html>'].join('')
    const page = new JSDOM(readyHtml, {
      url: 'https://canvas.test/ready',
      runScripts: 'dangerously',
      virtualConsole: new VirtualConsole(),
    })
    const posted: unknown[] = []
    page.window.addEventListener('message', event => posted.push(event.data))
    await new Promise<void>(resolve => { page.window.setTimeout(resolve, 120) })
    const readyReports = posted.map(data => canvasReadyReportOf(data, 'nonce-ready')).filter(Boolean)
    expect(readyReports).toHaveLength(1)
    expect(readyReports[0]).toEqual({ collapsed: true, height: 0 })
    expect(canvasReadyReportOf({ type: 'dvui-canvas-ready', nonce: 'wrong', collapsed: false, height: 120 }, 'nonce-ready')).toBeUndefined()
    page.window.close()

    const hiddenPage = new JSDOM(readyHtml, {
      url: 'https://canvas.test/hidden',
      runScripts: 'dangerously',
      virtualConsole: new VirtualConsole(),
      beforeParse(win) {
        Object.defineProperty(win, 'innerWidth', { value: 0, configurable: true })
        Object.defineProperty(win, 'innerHeight', { value: 0, configurable: true })
      },
    })
    const hiddenPosted: unknown[] = []
    hiddenPage.window.addEventListener('message', event => hiddenPosted.push(event.data))
    await new Promise<void>(resolve => { hiddenPage.window.setTimeout(resolve, 120) })
    const hiddenReady = hiddenPosted.map(data => canvasReadyReportOf(data, 'nonce-ready')).filter(Boolean)
    expect(hiddenReady).toEqual([{ collapsed: false, height: 0 }])
    hiddenPage.window.close()
  })
})

describe('canvas HTML packing and bootstrap', () => {
  const bytes = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>
  const read = (files: Record<string, string>) => async (reference: string) => {
    const hit = files[reference]
    if (hit === undefined) throw new Error(`missing ${reference}`)
    return { data: bytes(hit), absolutePath: `/work/${reference}` }
  }
  const signal = () => new AbortController().signal
  it('packs relative classic scripts and stylesheets, skipping modules and remote refs', async () => {
    const html = '<html><head><link rel="stylesheet" href="a.css"><link rel="stylesheet" href="https://cdn.test/x.css"><script type="module" src="m.js"></script></head><body><script src="b.js?v=1"></script><script src="/abs.js"></script></body></html>'
    const seen: string[] = []
    const bundle = await packCanvasHtml(bytes(html), async (reference) => { seen.push(reference); return read({ 'a.css': 'a{}', 'b.js?v=1': 'b()' })(reference) }, signal())
    expect(seen).toEqual(['a.css', 'b.js?v=1'])
    expect(bundle.assets.map(asset => asset.reference)).toEqual(['a.css', 'b.js?v=1'])
    const doc = createHtmlDocument(bundle, '<script>capture()</script>')
    expect(doc).toContain('document.write(html)')
    const inner = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(/JSON\.parse\(text\("([^"]+)"\)/.exec(doc)![1]!), c => c.charCodeAt(0))))
    expect(inner.capture).toBeUndefined()
    expect(inner.html.startsWith('<html><head><script>capture()</script>')).toBe(true)
    // Packed attributes carry markers, not the author reference; the iframe substitutes them verbatim.
    expect(inner.html).not.toContain('a.css')
    expect(inner.assets).toHaveLength(2)
    const written = inner.assets.reduce((html: string, asset: { marker: string }, index: number) => html.split(asset.marker).join(`blob:a-${index}`), inner.html)
    expect(written).toContain('href="blob:a-0"')
    expect(written).toContain('src="blob:a-1"')
  })
  it('inserts capture into source HTML without dropping a textarea leading newline', () => {
    const source = '<!doctype html><html><head data-author="yes"></head><body><textarea>\n\nhello</textarea><pre>\n\npre</pre></body></html>'
    const next = insertCaptureScript(source, '<script id="capture"></script>')
    expect(next).toContain('<head data-author="yes"><script id="capture"></script>')
    expect(next).toContain('<textarea>\n\nhello</textarea>')
    expect(next).toContain('<pre>\n\npre</pre>')
  })
  async function documentAfterBootstrap(bootstrap: string) {
    let blobs = 0
    const page = new JSDOM(bootstrap, {
      url: 'https://canvas.test/preview',
      runScripts: 'dangerously',
      resources: 'usable',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.URL.createObjectURL = () => `blob:canvas-asset-${blobs++}`
        window.URL.revokeObjectURL = () => {}
      },
    })
    await new Promise<void>(resolve => { page.window.setTimeout(resolve, 0) })
    return page.window.document
  }
  it('preserves standards mode, head attributes and leading preformatted newlines in the written document', async () => {
    const source = '<!doctype html><html><head data-author="yes"><script id="author"></script></head><body><textarea>\n\nhello</textarea><pre>\n\npre</pre></body></html>'
    const live = await documentAfterBootstrap(createHtmlDocument({ data: bytes(source), assets: [] }, '<script id="capture"></script>'))
    expect(live.compatMode).toBe('CSS1Compat')
    expect(live.head.getAttribute('data-author')).toBe('yes')
    expect(live.querySelector('textarea')?.value).toBe('\nhello')
    expect(live.querySelector('pre')?.textContent).toBe('\npre')
    expect(live.getElementById('capture')).not.toBeNull()
    expect(live.getElementById('author')).not.toBeNull()
    expect(live.documentElement.innerHTML.indexOf('id="capture"')).toBeLessThan(live.documentElement.innerHTML.indexOf('id="author"'))
  })
  it('rewrites packed assets in source HTML without dropping a textarea leading newline', async () => {
    const source = '<!doctype html><html><head><link rel="stylesheet" href="a.css"></head><body><textarea>\n\nhello</textarea></body></html>'
    const bundle = await packCanvasHtml(bytes(source), read({ 'a.css': 'body{}' }), signal())
    const live = await documentAfterBootstrap(createHtmlDocument(bundle, '<script id="capture"></script>'))
    expect(live.querySelector('textarea')?.value).toBe('\nhello')
    expect(live.querySelector('link')?.getAttribute('href')).toMatch(/^blob:/)
    expect(live.getElementById('capture')).not.toBeNull()
  })
  const substituted = (prepared: ReturnType<typeof prepareCanvasSource>, url: (index: number) => string = index => `blob:asset-${index}`) =>
    prepared.assets.reduce((html, asset, index) => html.split(asset.marker).join(url(index)), prepared.html)
  it('rewrites every packed attribute form by source range, entity-decoded and tag-scoped', async () => {
    const source = [
      '<!doctype html><html><head>',
      '<link rel="stylesheet" href="style.css">',
      '<script src="app.js?v=1&amp;lang=zh"></script>',
      '</head><body>',
      '<script src=a.js></script>',
      '<script src = "sp.js"></script>',
      "<script src='q.js'></script>",
      '<a href="style.css">page</a>',
      '<div id="app.js">app.js</div>',
      '<script src="data.js"></script>',
      '</body></html>',
    ].join('')
    const files = { 'style.css': 's{}', 'app.js?v=1&lang=zh': 'a()', 'a.js': 'b()', 'sp.js': 'c()', 'q.js': 'd()', 'data.js': 'e()' }
    const bundle = await packCanvasHtml(bytes(source), read(files), signal())
    // Reads follow the entity-decoded attribute values, in document order.
    expect(bundle.assets.map(asset => asset.reference)).toEqual(['style.css', 'app.js?v=1&lang=zh', 'a.js', 'sp.js', 'q.js', 'data.js'])
    const prepared = prepareCanvasSource(bundle, '<script>capture()</script>')
    const written = substituted(prepared)
    // Every qualifying attribute — encoded, unquoted, spaced or single-quoted —
    // is replaced in place; nothing else carrying the same text is touched.
    expect(written).toContain('href="blob:asset-0"')
    expect(written).toContain('src="blob:asset-1"')
    expect(written).toContain('src="blob:asset-2"')
    expect(written).toContain('src="blob:asset-3"')
    expect(written).toContain('src="blob:asset-4"')
    expect(written).toContain('src="blob:asset-5"')
    expect(written).toContain('<a href="style.css">page</a>')
    expect(written).toContain('<div id="app.js">app.js</div>')
    expect(written).not.toContain('src=ablob:')
  })
  it('marks every quote form of a repeated reference under one asset', async () => {
    const source = '<html><body><script src="s.js"></script><script src=\'s.js\'></script></body></html>'
    let reads = 0
    const bundle = await packCanvasHtml(bytes(source), async () => { reads += 1; return { data: bytes('x()') } }, signal())
    expect(reads).toBe(1)
    expect(bundle.assets).toHaveLength(1)
    expect(bundle.assets[0]!.ranges).toHaveLength(2)
    const written = substituted(prepareCanvasSource(bundle, '<script>capture()</script>'))
    expect(written.match(/src="blob:asset-0"/g)).toHaveLength(2)
  })
  it('inserts capture into the real head, never a comment or a quoted attribute', () => {
    const commented = '<!doctype html><!-- Template inserts <head> here --><html><head><script>a</script></head></html>'
    const next = insertCaptureScript(commented, '<script id="c"></script>')
    expect(next).toContain('--><html><head><script id="c"></script><script>a</script>')
    const quoted = '<html><head data-x="a>b"><script>a</script></head></html>'
    expect(insertCaptureScript(quoted, '<script id="c"></script>')).toContain('<head data-x="a>b"><script id="c"></script><script>a</script>')
  })
  it('falls back through the explicit html tag, the doctype and the document start', () => {
    expect(insertCaptureScript('<html><body>x</body></html>', '<script id="c"></script>'))
      .toBe('<html><head><script id="c"></script></head><body>x</body></html>')
    expect(insertCaptureScript('<!doctype html><p>x', '<script id="c"></script>'))
      .toBe('<!doctype html><script id="c"></script><p>x')
    expect(insertCaptureScript('<p>x', '<script id="c"></script>')).toBe('<script id="c"></script><p>x')
  })
  async function runPreparedDocument(html: string) {
    const page = new JSDOM(html, {
      url: 'https://canvas.test/doc',
      runScripts: 'dangerously',
      resources: 'usable',
      virtualConsole: new VirtualConsole(),
    })
    const messages: unknown[] = []
    page.window.addEventListener('message', event => messages.push(event.data))
    await new Promise<void>(resolve => {
      if (page.window.document.readyState === 'complete') { resolve(); return }
      page.window.addEventListener('load', () => resolve())
    })
    // postMessage delivery is a queued task after the last script.
    await new Promise<void>(resolve => { page.window.setTimeout(resolve, 0) })
    return { page, messages }
  }
  it('runs the capture script before author code and reports console errors and throws', async () => {
    const source = '<!doctype html><html><head></head><body><script>console.error("boom");throw new Error("bang")</script></body></html>'
    const prepared = prepareCanvasSource({ data: bytes(source), assets: [] }, createCaptureScript('nonce-live'))
    const { page, messages } = await runPreparedDocument(prepared.html)
    const reports = messages.map(data => canvasErrorReportOf(data, 'nonce-live'))
    expect(reports.some(report => report?.kind === 'console' && report.message === 'boom')).toBe(true)
    expect(reports.some(report => report?.kind === 'error' && report.message.includes('bang'))).toBe(true)
    page.window.close()
  })
  it('executes packed scripts under their marker URLs and still reports, head comment or not', async () => {
    for (const prefix of ['<!doctype html><html>', '<!doctype html><!-- Template inserts <head> here --><html>']) {
      const source = `${prefix}<head><script src="e.js"></script></head><body><script>console.error("boom")</script></body></html>`
      const bundle = await packCanvasHtml(bytes(source), read({ 'e.js': 'console.error("packed-boom")' }), signal())
      const prepared = prepareCanvasSource(bundle, createCaptureScript('nonce-marked'))
      const doc = substituted(prepared, index => `data:text/javascript;base64,${btoa(prepared.assets[index]!.text)}`)
      const { page, messages } = await runPreparedDocument(doc)
      const reports = messages.map(data => canvasErrorReportOf(data, 'nonce-marked'))
      expect(reports.some(report => report?.kind === 'console' && report.message === 'packed-boom')).toBe(true)
      expect(reports.some(report => report?.kind === 'console' && report.message === 'boom')).toBe(true)
      page.window.close()
    }
  })
  it('enforces the per-asset, total and count limits', async () => {
    const big = 'a'.repeat(5 * 1024 * 1024)
    await expect(packCanvasHtml(bytes('<script src="big.js"></script>'), read({ 'big.js': big }), signal())).rejects.toThrow(/byte limit/)
    const many = Array.from({ length: 65 }, (_, index) => `<script src="f${index}.js"></script>`).join('')
    let readsOnOverflow = 0
    await expect(packCanvasHtml(bytes(many), async r => { readsOnOverflow += 1; return { data: bytes('x'), absolutePath: `/${r}` } }, signal())).rejects.toThrow('HTML package exceeds its asset count limit')
    expect(readsOnOverflow).toBe(0)
    const huge = 'a'.repeat(33 * 1024 * 1024)
    await expect(packCanvasHtml(bytes(huge), read({}), signal())).rejects.toThrow(/total byte limit/)
  })
  it('fetches assets with bounded concurrency (cap 8) and preserves exact document order under varied latencies', async () => {
    const count = 16
    const html = Array.from({ length: count }, (_, i) =>
      i % 2 === 0 ? `<link rel="stylesheet" href="s${i}.css">` : `<script src="a${i}.js"></script>`,
    ).join('')
    let inFlight = 0
    let maxInFlight = 0
    const bundle = await packCanvasHtml(bytes(html), async (ref) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      const idx = Number(ref.replace(/\D+/g, ''))
      await new Promise<void>(resolve => setTimeout(resolve, (count - idx) * 2))
      inFlight -= 1
      return { data: bytes(`/* ${ref} */`), absolutePath: `/work/${ref}` }
    }, signal())
    expect(maxInFlight).toBe(8)
    expect(bundle.assets.map(a => a.reference)).toEqual(
      Array.from({ length: count }, (_, i) => i % 2 === 0 ? `s${i}.css` : `a${i}.js`),
    )
  })
  it('aborts sibling in-flight reads immediately on read error, byte limits, or UTF-8 decode error', async () => {
    const cases: {
      name: string
      html: string
      expectedError: RegExp | string | TypeErrorConstructor
      respond: (ref: string, s: AbortSignal) => Promise<{ data: Uint8Array<ArrayBuffer> }>
    }[] = [
      {
        name: 'read failure',
        html: '<script src="fail.js"></script><script src="slow.js"></script>',
        expectedError: 'disk read failed',
        respond: async (ref, s) => {
          if (ref === 'fail.js') throw new Error('disk read failed')
          await new Promise<void>(resolve => { s.addEventListener('abort', () => resolve(), { once: true }) })
          return { data: bytes('ok') }
        },
      },
      {
        name: 'per-asset byte limit',
        html: '<script src="big.js"></script><script src="slow.js"></script>',
        expectedError: 'HTML asset exceeds its byte limit',
        respond: async (ref, s) => {
          if (ref === 'big.js') return { data: new Uint8Array(4 * 1024 * 1024 + 1) }
          await new Promise<void>(resolve => { s.addEventListener('abort', () => resolve(), { once: true }) })
          return { data: bytes('ok') }
        },
      },
      {
        name: 'total byte limit',
        html: Array.from({ length: 10 }, (_, i) => `<script src="chunk${i}.js"></script>`).join(''),
        expectedError: 'HTML package exceeds its total byte limit',
        respond: async (ref, s) => {
          if (ref === 'chunk7.js') {
            await new Promise<void>(resolve => { s.addEventListener('abort', () => resolve(), { once: true }) })
            return { data: bytes('ok') }
          }
          // 9 * 4 MiB > 32 MiB total limit
          return { data: new Uint8Array(4 * 1024 * 1024) }
        },
      },
      {
        name: 'invalid UTF-8',
        html: '<script src="bad-utf8.js"></script><script src="slow.js"></script>',
        expectedError: TypeError,
        respond: async (ref, s) => {
          if (ref === 'bad-utf8.js') return { data: new Uint8Array([0xff, 0xfe, 0xfd]) }
          await new Promise<void>(resolve => { s.addEventListener('abort', () => resolve(), { once: true }) })
          return { data: bytes('ok') }
        },
      },
    ]

    for (const tc of cases) {
      const siblingSignals: AbortSignal[] = []
      const promise = packCanvasHtml(bytes(tc.html), async (ref, s) => {
        if (ref === 'slow.js' || ref === 'chunk7.js') siblingSignals.push(s)
        return tc.respond(ref, s)
      }, signal())
      await expect(promise, tc.name).rejects.toThrow(tc.expectedError)
      expect(siblingSignals.length, tc.name).toBeGreaterThan(0)
      expect(siblingSignals.every(s => s.aborted), tc.name).toBe(true)
    }
  })
  it('reports the earliest document-order asset failure deterministically when multiple assets fail out of order', async () => {
    // Index 0 resolves slower with a per-asset byte limit violation while index 1 fails immediately:
    await expect(
      packCanvasHtml(
        bytes('<script src="./huge.js"></script><script src="./gone.js"></script>'),
        async (ref) => {
          if (ref === './gone.js') throw new Error('ENOENT: gone.js')
          await new Promise<void>(resolve => setTimeout(resolve, 10))
          return { data: new Uint8Array(4 * 1024 * 1024 + 1) }
        },
        signal(),
      ),
    ).rejects.toThrow('HTML asset exceeds its byte limit')

    // Index 1 read fails before index 0 read fails: document-order index 0 error wins.
    await expect(
      packCanvasHtml(
        bytes('<script src="./first-missing.js"></script><script src="./second-missing.js"></script>'),
        async (ref) => {
          if (ref === './second-missing.js') throw new Error('missing second-missing.js')
          await new Promise<void>(resolve => setTimeout(resolve, 10))
          throw new Error('missing first-missing.js')
        },
        signal(),
      ),
    ).rejects.toThrow('missing first-missing.js')

    // When index 0 aborts solely due to index 1's sibling abort, index 1's genuine error is still reported.
    await expect(
      packCanvasHtml(
        bytes('<script src="./slow.js"></script><script src="./fail.js"></script>'),
        async (ref, s) => {
          if (ref === './fail.js') throw new Error('fail.js broken')
          await new Promise<void>((_, reject) => {
            s.addEventListener('abort', () => reject(s.reason), { once: true })
          })
          return { data: bytes('ok') }
        },
        signal(),
      ),
    ).rejects.toThrow('fail.js broken')
  })
  it('rejects promptly even when an in-flight sibling read ignores AbortSignal and never settles', async () => {
    // Index 0 fails immediately while index 1 ignores signal and never settles: no earlier task to wait for.
    const startedImmediate = Date.now()
    await expect(
      packCanvasHtml(
        bytes('<script src="./fail.js"></script><script src="./slow.js"></script>'),
        async (ref) => {
          if (ref === './fail.js') throw new Error('disk read failed')
          return new Promise(() => { /* ignores AbortSignal and never settles */ })
        },
        signal(),
      ),
    ).rejects.toThrow('disk read failed')
    expect(Date.now() - startedImmediate).toBeLessThan(200)

    // Index 1 fails while earlier index 0 ignores signal and never settles: bounded grace window prevents hanging.
    const startedBounded = Date.now()
    await expect(
      packCanvasHtml(
        bytes('<script src="./slow.js"></script><script src="./fail.js"></script>'),
        async (ref) => {
          if (ref === './fail.js') throw new Error('late index failed')
          return new Promise(() => { /* ignores AbortSignal and never settles */ })
        },
        signal(),
      ),
    ).rejects.toThrow('late index failed')
    expect(Date.now() - startedBounded).toBeLessThan(300)

    // createReadCanvasRelative also rejects immediately on abort even if readRelated ignores signal.
    const ac = new AbortController()
    const related = createReadCanvasRelative(
      () => new Promise(() => { /* ignores AbortSignal */ }),
      'dsh-resource://file/session/s1/a.html',
      new AbortController().signal,
      () => {},
    )
    const startedAbort = Date.now()
    setTimeout(() => ac.abort(new Error('tab-closed')), 5)
    await expect(related('./hung.js', ac.signal)).rejects.toThrow('tab-closed')
    expect(Date.now() - startedAbort).toBeLessThan(200)
  })
  it('preserves document-order errors through createReadCanvasRelative without hanging on slow earlier reads', async () => {
    const lifetime = new AbortController().signal
    const rootAddress = 'dsh-resource://file/session/s1/index.html'

    // Index 0 resolves 10ms later with byte-limit violation while index 1 fails immediately via createReadCanvasRelative.
    const hugeVsGone = createReadCanvasRelative(
      async (_address, path) => {
        if (path === './gone.js') return { ok: false as const, error: { message: 'ENOENT: gone.js' } }
        await new Promise<void>(resolve => setTimeout(resolve, 10))
        return { ok: true as const, value: { data: new Uint8Array(4 * 1024 * 1024 + 1), absolutePath: '/work/huge.js' } }
      },
      rootAddress,
      lifetime,
      () => {},
    )
    await expect(
      packCanvasHtml(
        bytes('<script src="./huge.js"></script><script src="./gone.js"></script>'),
        hugeVsGone,
        signal(),
      ),
    ).rejects.toThrow('HTML asset exceeds its byte limit')

    // Index 1 read fails before index 0 read fails via createReadCanvasRelative: index 0 error wins.
    const outOfOrderFailures = createReadCanvasRelative(
      async (_address, path) => {
        if (path === './second-missing.js') return { ok: false as const, error: { message: 'missing second-missing.js' } }
        await new Promise<void>(resolve => setTimeout(resolve, 10))
        return { ok: false as const, error: { message: 'missing first-missing.js' } }
      },
      rootAddress,
      lifetime,
      () => {},
    )
    await expect(
      packCanvasHtml(
        bytes('<script src="./first-missing.js"></script><script src="./second-missing.js"></script>'),
        outOfOrderFailures,
        signal(),
      ),
    ).rejects.toThrow('missing first-missing.js')

    // Earlier index 0 never settles while index 1 fails via createReadCanvasRelative: bounded grace window rejects and aborts index 0.
    let earlierSignal: AbortSignal | undefined
    const hungEarlier = createReadCanvasRelative(
      async (_address, path, s) => {
        if (path === './fail.js') return { ok: false as const, error: { message: 'fail.js broken' } }
        earlierSignal = s
        return new Promise(() => { /* never settles */ })
      },
      rootAddress,
      lifetime,
      () => {},
    )
    const startedBounded = Date.now()
    await expect(
      packCanvasHtml(
        bytes('<script src="./slow.js"></script><script src="./fail.js"></script>'),
        hungEarlier,
        signal(),
      ),
    ).rejects.toThrow('fail.js broken')
    expect(Date.now() - startedBounded).toBeLessThan(300)
    expect(earlierSignal?.aborted).toBe(true)

    // Later index 1 is aborted immediately when index 0 fails via createReadCanvasRelative.
    let laterSignal: AbortSignal | undefined
    const hungLater = createReadCanvasRelative(
      async (_address, path, s) => {
        if (path === './fail.js') return { ok: false as const, error: { message: 'first failed' } }
        laterSignal = s
        return new Promise(() => { /* never settles */ })
      },
      rootAddress,
      lifetime,
      () => {},
    )
    const startedImmediate = Date.now()
    await expect(
      packCanvasHtml(
        bytes('<script src="./fail.js"></script><script src="./later.js"></script>'),
        hungLater,
        signal(),
      ),
    ).rejects.toThrow('first failed')
    expect(Date.now() - startedImmediate).toBeLessThan(200)
    expect(laterSignal?.aborted).toBe(true)
  })
  it('rejects non-relative and backslash dependency paths', async () => {
    const related = createReadCanvasRelative(async () => ({ ok: true as const, value: { data: bytes('x'), absolutePath: '/work/x' } }), 'dsh-resource://file/session/s1/a.html', new AbortController().signal, () => {})
    // `..` is a relative reference: it reaches the Host, which resolves it against the base file's directory.
    await expect(related('../up.js', signal())).resolves.toMatchObject({ data: expect.anything() })
    await expect(related('C:/x.js', signal())).rejects.toThrow()
    await expect(related('dir\\x.js', signal())).rejects.toThrow()
    await expect(related('ok.js?v=2', signal())).resolves.toMatchObject({ data: expect.anything() })
  })
})

describe('canvas preview registration', () => {
  const enabledStore = (initial: boolean) => {
    const listeners = new Set<() => void>()
    let current = initial
    return {
      getSnapshot: () => current,
      subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      set(value: boolean) { current = value; for (const listener of listeners) listener() },
    }
  }
  const scopeFixture = (enabled: ReturnType<typeof enabledStore>) => {
    const previews: Record<string, unknown>[] = []
    const bodies: Record<string, unknown>[] = []
    const scope = {
      locale: { bind: () => t },
      documentPreviews: { register(def: Record<string, unknown>) { previews.push(def); return () => { previews.splice(previews.indexOf(def), 1) } } },
      slots: {
        inject(_key: string, fn: () => unknown) { const inner = fn() as () => void; return () => inner() },
        register(spec: Record<string, unknown>) { bodies.push(spec); return () => { bodies.splice(bodies.indexOf(spec), 1) } },
      },
      remote: { workspaceFiles: { readBytes: async () => ({ ok: true, value: { data: new Uint8Array() } }) } },
    }
    return { scope: { ...scope, configForms: { developerTools: { enabled } } }, previews, bodies }
  }
  it('registers while developer tools are enabled and withdraws on off', () => {
    const enabled = enabledStore(true)
    const { scope, previews, bodies } = scopeFixture(enabled)
    const dispose = mountCanvasPreview(scope as never, 'deep-view')
    expect(previews).toHaveLength(1)
    expect(previews[0]).toMatchObject({ id: CANVAS_RENDERER_ID, extensions: ['html', 'htm'], priority: 'extension', loading: 'bytes-complete', wrap: false })
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ name: 'sidebar.right.tab.document', key: CANVAS_RENDERER_ID, locale: 'deep-view' })
    enabled.set(false)
    expect(previews).toHaveLength(0)
    expect(bodies).toHaveLength(0)
    enabled.set(true)
    expect(previews).toHaveLength(1)
    dispose()
    expect(previews).toHaveLength(0)
  })
  it('stays unregistered while disabled or when the remote face is missing', () => {
    const enabled = enabledStore(false)
    const { scope, previews } = scopeFixture(enabled)
    const dispose = mountCanvasPreview(scope as never, 'deep-view')
    expect(previews).toHaveLength(0)
    enabled.set(true)
    expect(previews).toHaveLength(1)
    dispose()
    const bare = scopeFixture(enabledStore(true))
    const noRemote = { ...bare.scope, remote: {} }
    const second = mountCanvasPreview(noRemote as never, 'deep-view')
    expect(bare.previews).toHaveLength(0)
    second()
  })
  it('provides the relative reader through the slot inject face using WorkspaceLocation', async () => {
    const enabled = enabledStore(true)
    const { scope, bodies } = scopeFixture(enabled)
    mountCanvasPreview(scope as never, 'deep-view')
    const inject = bodies[0]!.inject as () => { readRelated: (address: string, path: string, signal: AbortSignal) => Promise<unknown> }
    const calls: [string, { path: string; hostId?: string }, { baseFile?: string } | undefined][] = []
    scope.remote.workspaceFiles = {
      readBytes: async (s: string, loc: { path: string; hostId?: string }, o: { baseFile?: string } | undefined) => {
        calls.push([s, loc, o])
        return { ok: true, value: { data: new Uint8Array([65]), absolutePath: '/w/dep.js' } }
      },
    } as never
    const { readRelated } = inject()
    await readRelated('dsh-resource://file/session/s1//w/dir/page.html', 'dep.js', new AbortController().signal)
    await readRelated('dsh-resource://file/session/s1//srv/dir/page.html?host=ssh-1', 'dep.js', new AbortController().signal)
    expect(calls).toEqual([
      ['s1', { path: 'dep.js' }, { baseFile: '/w/dir/page.html' }],
      ['s1', { hostId: 'ssh-1', path: 'dep.js' }, { baseFile: '/srv/dir/page.html' }],
    ])
  })
  it('returns the same readRelated function on every inject call', () => {
    const enabled = enabledStore(true)
    const { scope, bodies } = scopeFixture(enabled)
    mountCanvasPreview(scope as never, 'deep-view')
    const inject = bodies[0]!.inject as () => { readRelated: unknown }
    expect(inject().readRelated).toBe(inject().readRelated)
  })
  it('wires the canvas tool card and canvas preview through optional inject scopes', async () => {
    const injected: string[][] = []
    const registrations: Record<string, unknown>[] = []
    const ctx = {
      effect(run: () => unknown) { run() },
      provide() {},
      slots: { inject(_key: string, fn: () => unknown) { fn(); return () => {} }, register(spec: Record<string, unknown>) { registrations.push(spec); return () => {} } },
      locale: { register: () => () => {}, bind: () => t },
      connection: { rpc: { call: async () => ({ ok: true, value: null }) } },
      inject(deps: string[], callback: (scope: unknown) => void) { injected.push(deps); return { dispose() {} } },
    }
    apply(ctx as never)
    expect(injected).toEqual([['sidebarRight'], ['remote', 'remote.workspaceFiles'], ['documentPreviews', 'configForms', 'remote', 'remote.workspaceFiles'], ['resources'], ['uiConversation']])
    expect(registrations.some(spec => spec.name === 'tool.call.toolview' && spec.key === 'show_canvas')).toBe(true)
  })
})

describe('inline sandboxed HTML/SVG card, dual sizing and theme bridge', () => {
  const bytes = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>

  it('stamps data-card-sizing, bridges #hex & rgb() theme tokens + live updates, injects inline CSP/doctype, and replaces broken <img> with alt placeholder', async () => {
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.style.setProperty('--dsw-alias-bg-base', '#121418')
    document.documentElement.style.setProperty('--dsw-alias-label-primary', 'rgb(240 242 245)')
    const declarations = serializeHostThemeDeclarations(document)
    expect(declarations).toContain('color-scheme:dark')
    const tagged = document.createElement('div')
    tagged.className = 'dvui-root'
    document.body.appendChild(tagged)
    expect(applyDvuiColorScheme(tagged, document)).toBe('dark')
    expect(tagged.getAttribute('data-dvui-scheme')).toBe('dark')
    expect((tagged as HTMLElement).style.colorScheme).toBe('dark')
    expect(declarations).toContain('--dsw-alias-bg-base:#121418')
    expect(declarations).toMatch(/--dsw-alias-label-primary:rgb\(240[,\s]+242[,\s]+245\)/)

    const inlineDoc = createHtmlDocument(
      { data: bytes('<div>quirks-free</div>'), assets: [] },
      createCaptureScript('nonce-csp', { sizing: 'content' }),
      { ensureDoctype: true, inlineCsp: true, rootPath: '.dsh/deep-view/card.html' },
    )
    const innerPayload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(/JSON\.parse\(text\("([^"]+)"\)\)/.exec(inlineDoc)![1]!), c => c.charCodeAt(0))))
    expect(innerPayload.html.startsWith('<!doctype html>')).toBe(true)
    expect(innerPayload.html).toContain('Content-Security-Policy')
    expect(innerPayload.html).toContain("connect-src 'none'")

    const script = createCaptureScript('nonce-inline', { sizing: 'content', themeDeclarations: declarations })
    const inlineHtml = ['<!doctype html><html><head>', script, '</head><body><img id="broken" src="404.png" alt="Optical ray diagram"></body></html>'].join('')
    const page = new JSDOM(inlineHtml, {
      url: 'https://canvas.test/inline',
      runScripts: 'dangerously',
      virtualConsole: new VirtualConsole(),
    })
    expect(page.window.document.documentElement.getAttribute('data-card-sizing')).toBe('content')
    expect(page.window.document.getElementById('dvui-sizing-bridge')?.textContent).toContain('data-card-sizing="content"')
    expect(page.window.document.getElementById('dvui-theme-bridge')?.textContent).toContain('--dsw-alias-bg-base:#121418')

    page.window.dispatchEvent(new page.window.MessageEvent('message', {
      data: { type: 'dvui-canvas-theme', nonce: 'nonce-inline', declarations: 'color-scheme:light;--dsw-alias-bg-base:rgb(255, 255, 255)' },
    }))
    expect(page.window.document.getElementById('dvui-theme-bridge')?.textContent).toContain('color-scheme:light')

    const img = page.window.document.getElementById('broken')!
    img.dispatchEvent(new page.window.Event('error', { bubbles: false }))
    const placeholder = page.window.document.querySelector('[data-dvui-img-placeholder="1"]')
    expect(placeholder).not.toBeNull()
    expect(placeholder?.getAttribute('role')).toBe('img')
    expect(placeholder?.textContent).toBe('Optical ray diagram')
    expect(page.window.document.getElementById('broken')).toBeNull()

    expect(canvasResizeReportOf({ type: 'dvui-canvas-resize', nonce: 'nonce-inline', height: 32 }, 'nonce-inline')).toEqual({ height: 80 })
    expect(canvasResizeReportOf({ type: 'dvui-canvas-resize', nonce: 'nonce-inline', height: 340 }, 'nonce-inline')).toEqual({ height: 340 })
    expect(canvasResizeReportOf({ type: 'dvui-canvas-resize', nonce: 'nonce-inline', height: 1600, overflow: true }, 'nonce-inline')).toEqual({ height: 1600, overflow: true })
    expect(canvasResizeReportOf({ type: 'dvui-canvas-resize', nonce: 'other', height: 340 }, 'nonce-inline')).toBeUndefined()
    page.window.close()
    document.documentElement.style.removeProperty('--dsw-alias-bg-base')
    document.documentElement.style.removeProperty('--dsw-alias-label-primary')
  })

  it('mounts an inline card without start->result iframe flicker, refreshes on resource updates, and exposes enable action without sidebar', async () => {
    const openedSidebar: string[] = []
    const inlineMeta = {
      owner: 'deep-view/canvas',
      path: '.dsh/deep-view/fsm.html',
      address: 'dsh-resource://file/session/s1/.dsh/deep-view/fsm.html',
      title: 'FSM Stepper',
      surface: 'inline',
      preferredWidth: 560,
    }
    let currentHtml = '<!doctype html><html><body><svg width="200" height="120"></svg></body></html>'
    const readCanvasBytes = async () => ({
      ok: true as const,
      value: { data: bytes(currentHtml) },
    })
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<CanvasToolCall
      sessionId="s1"
      callId="call-inline-1"
      t={t}
      call={async () => ({ ok: true, value: { probeId: 'p-in', path: inlineMeta.path, address: inlineMeta.address, surface: 'inline' } })}
      openCanvas={addr => openedSidebar.push(addr)}
      readCanvasBytes={readCanvasBytes}
      phase="start"
      block={{ callId: 'call-inline-1', args: argsView({ path: '.dsh/deep-view/fsm.html', surface: 'inline', preferred_width: 560 }) }}
    />))
    await act(async () => { await new Promise<void>(r => setTimeout(r, 25)) })
    const firstSrc = document.querySelector('iframe')?.getAttribute('src')
    expect(firstSrc).toMatch(/^blob:/)

    // Settling start -> result with identical bytes preserves the exact live iframe without flickering.
    await act(async () => root.render(<CanvasToolCall
      sessionId="s1"
      callId="call-inline-1"
      t={t}
      openCanvas={addr => openedSidebar.push(addr)}
      readCanvasBytes={readCanvasBytes}
      phase="result"
      block={metaBlock('call-inline-1', inlineMeta)}
    />))
    await act(async () => { await new Promise<void>(r => setTimeout(r, 25)) })
    expect(openedSidebar).toEqual([])
    const shell = document.querySelector('[data-deep-view-inline-canvas]') as HTMLElement | null
    expect(shell?.style.maxWidth).toBe('560px')
    const iframe = shell?.querySelector('iframe')
    expect(iframe?.getAttribute('src')).toBe(firstSrc)
    expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe?.getAttribute('data-card-sizing')).toBe('content')

    // Settling a subsequent `edit` tool call in `useChat` automatically revalidates and swaps in a fresh Blob URL.
    currentHtml = '<!doctype html><html><body><svg width="300" height="180"></svg></body></html>'
    const settledEditChat: NonNullable<Parameters<typeof CanvasToolCall>[0]['useChat']> = selector => selector({
      order: ['n-edit'],
      locations: { getTurn: () => [] },
      nodes: {
        get: key => key === 'n-edit'
          ? { kind: 'tool-call', data: { root: { callId: 'call-edit-1', kind: 'tool-result' as const } } }
          : undefined,
      },
    })
    await act(async () => root.render(<CanvasToolCall
      sessionId="s1"
      callId="call-inline-1"
      t={t}
      openCanvas={addr => openedSidebar.push(addr)}
      readCanvasBytes={readCanvasBytes}
      useChat={settledEditChat}
      phase="result"
      block={metaBlock('call-inline-1', inlineMeta)}
    />))
    await act(async () => { await new Promise<void>(r => setTimeout(r, 25)) })
    const secondSrc = shell?.querySelector('iframe')?.getAttribute('src')
    expect(secondSrc).not.toBe(firstSrc)

    // Direct resource notification also triggers revalidation when HTML changes again.
    currentHtml = '<!doctype html><html><body><svg width="320" height="200"></svg></body></html>'
    await act(async () => {
      notifyInlineCanvasResource(inlineMeta.address)
      await new Promise<void>(r => setTimeout(r, 25))
    })
    expect(shell?.querySelector('iframe')?.getAttribute('src')).not.toBe(secondSrc)

    const openBtn = [...document.querySelectorAll('button')].find(btn => btn.textContent === 'canvasOpenSidebar')
    expect(openBtn).toBeTruthy()
    await act(async () => openBtn!.click())
    expect(openedSidebar).toEqual([inlineMeta.address])
    await act(async () => root.unmount())

    // Default `surface: "sidebar"` cards with `readCanvasBytes` injected must never render inline toggle buttons or inline iframes.
    const sidebarRoot = createRoot(document.getElementById('root')!)
    await act(async () => sidebarRoot.render(<CanvasToolCall
      sessionId="s1"
      callId="call-sidebar-only"
      t={t}
      openCanvas={() => {}}
      readCanvasBytes={readCanvasBytes}
      phase="result"
      block={metaBlock('call-sidebar-only', shownMeta)}
    />))
    expect(document.querySelector('[data-deep-view-inline-canvas]')).toBeNull()
    expect([...document.querySelectorAll('button')].map(btn => btn.textContent)).toEqual(['canvasOpen'])
    await act(async () => sidebarRoot.unmount())

    // Without sidebarRight (`openCanvas === undefined`), a disabled inline card still renders canvasEnableCodingView.
    let devEnabled = false
    const devTools = {
      getSnapshot: () => devEnabled,
      subscribe: () => () => {},
      setValue(v: boolean) { devEnabled = v },
    }
    const noBarRoot = createRoot(document.getElementById('root')!)
    await act(async () => noBarRoot.render(<CanvasToolCall
      sessionId="s1"
      callId="call-inline-nobar"
      t={t}
      developerTools={devTools}
      readCanvasBytes={readCanvasBytes}
      phase="result"
      block={metaBlock('call-inline-nobar', inlineMeta)}
    />))
    const enableInlineBtn = [...document.querySelectorAll('button')].find(btn => btn.textContent === 'canvasEnableCodingView')
    expect(enableInlineBtn).toBeTruthy()
    await act(async () => noBarRoot.unmount())
  })
})

describe('canvas card state key and sidebar opener', () => {
  const bytes = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>
  const scopeFixture = () => {
    const bodies: Record<string, unknown>[] = []
    return {
      bodies,
      scope: {
        locale: { bind: () => t },
        documentPreviews: { register: () => () => {} },
        slots: {
          inject: (_key: string, fn: () => unknown) => { const inner = fn() as () => void; return () => inner() },
          register: (spec: Record<string, unknown>) => { bodies.push(spec); return () => {} },
        },
        remote: { workspaceFiles: { readBytes: async () => ({ ok: true, value: { data: new Uint8Array() } }) } },
        configForms: { developerTools: { enabled: { getSnapshot: () => true, subscribe: () => () => {} } } },
      },
    }
  }

  it('gives the sidebar slot an opener so dv.openSidebar() is never refused there', () => {
    const { scope, bodies } = scopeFixture()
    const opened: string[] = []
    mountCanvasPreview({ ...scope, openResource: (address: string) => { opened.push(address) } } as never, 'deep-view')
    const inject = bodies[0]!.inject as () => { openResource: (address: string) => void }
    expect(typeof inject().openResource).toBe('function')
    inject().openResource('dsh-resource://file/session/s1/demo.html')
    expect(opened).toEqual(['dsh-resource://file/session/s1/demo.html'])
    // The slot itself renders inside the right sidebar, so the opener exists even
    // when the sidebar service is not injected.
    const bare = scopeFixture()
    mountCanvasPreview(bare.scope as never, 'deep-view')
    const bareInject = bare.bodies[0]!.inject as () => { openResource: (address: string) => void }
    expect(() => bareInject().openResource('dsh-resource://file/session/s1/demo.html')).not.toThrow()
  })

  it('resolves dv.openSidebar() in a sidebar preview through the injected opener', async () => {
    const opened: string[] = []
    let bootstrap = ''
    const OrigBlob = globalThis.Blob
    globalThis.Blob = class extends OrigBlob {
      constructor(parts?: BlobPart[], opts?: BlobPropertyBag) {
        super(parts, opts)
        if (parts && typeof parts[0] === 'string') bootstrap = parts[0]
      }
    } as typeof Blob
    const root = createRoot(document.getElementById('root')!)
    try {
      await act(async () => root.render(<CanvasBody
        resourceAddress="dsh-resource://file/session/s1/demo.html"
        content={{ kind: 'bytes', data: bytes('<!doctype html><html><body>ok</body></html>') }}
        addResource={() => {}}
        setResources={() => {}}
        readRelated={async () => ({ ok: true, value: { data: new Uint8Array() } })}
        sessionId="s1"
        t={t}
        openResource={(target: string) => { opened.push(target) }}
        useInput={sel => sel({ draft: '', phase: 'plain' })}
      />))
      await act(async () => { await new Promise<void>(r => setTimeout(r, 20)) })
    } finally {
      globalThis.Blob = OrigBlob
    }
    const iframe = document.querySelector('iframe') as HTMLIFrameElement
    expect(iframe).toBeTruthy()
    const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(/JSON\.parse\(text\("([^"]+)"\)\)/.exec(bootstrap)![1]!), c => c.charCodeAt(0))))
    const nonce = /\}\)\("([^"]+)"(?:,|\);<\/script>)/.exec(payload.html)![1]!
    const sent: Record<string, unknown>[] = []
    const target = iframe.contentWindow!
    target.postMessage = ((message: unknown) => { sent.push(message as Record<string, unknown>) }) as typeof target.postMessage
    await act(async () => {
      window.dispatchEvent(new window.MessageEvent('message', {
        data: { type: 'dvui-dv-request', nonce, id: 'side-1', method: 'openSidebar', params: {} },
        source: iframe.contentWindow,
      }))
      await new Promise<void>(r => setTimeout(r, 10))
    })
    expect(opened).toEqual(['dsh-resource://file/session/s1/demo.html'])
    expect(sent).toContainEqual(expect.objectContaining({ type: 'dvui-dv-response', id: 'side-1', ok: true, value: { opened: true } }))
    await act(async () => root.unmount())
  })
})

describe('canvas resiliency regressions', () => {
  const bytes = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>

  it('installs an in-memory Storage and History fallback in opaque sandboxes and sets an explicit sans-serif font stack', async () => {
    const html = [
      '<!doctype html><html><head>',
      createCaptureScript('nonce-storage', { sizing: 'content' }),
      '</head><body><div class="dvui-root"><script>',
      'localStorage.setItem("k","v1");sessionStorage.setItem("s","v2");history.replaceState(null,"","/virtual");window.__ok=localStorage.getItem("k")+":"+sessionStorage.getItem("s")+":"+localStorage.length;',
      '</script></div></body></html>',
    ].join('')
    const page = new JSDOM(html, {
      url: 'https://canvas.test/opaque',
      runScripts: 'dangerously',
      virtualConsole: new VirtualConsole(),
      beforeParse(win) {
        const deny = () => { throw new win.DOMException('Storage disabled in opaque origin', 'SecurityError') }
        Object.defineProperty(win, 'localStorage', { configurable: true, get: deny })
        Object.defineProperty(win, 'sessionStorage', { configurable: true, get: deny })
        win.history.replaceState = () => { throw new win.DOMException('History disabled in blob origin', 'SecurityError') }
      },
    })
    expect((page.window as unknown as { __ok?: string }).__ok).toBe('v1:v2:1')
    const sizingText = page.window.document.getElementById('dvui-sizing-bridge')?.textContent ?? ''
    const designText = page.window.document.getElementById('dvui-design-system')?.textContent ?? ''
    expect(sizingText).toContain('system-ui')
    expect(designText).toContain('system-ui')
    expect(designText).not.toContain('font-family: inherit;')
    page.window.close()
  })

  it('packs relative local <img> binary files into typed Blob URLs and revokes on pagehide instead of load', async () => {
    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) as Uint8Array<ArrayBuffer>
    const bundle = await packCanvasHtml(
      bytes('<!doctype html><html><body><img id="hero" src="./assets/plot.png?v=1" alt="Plot"></body></html>'),
      async ref => ({ data: pngHeader, absolutePath: `/work/${ref.split('?')[0]}` }),
      new AbortController().signal,
    )
    expect(bundle.assets).toHaveLength(1)
    expect(bundle.assets[0]!.kind).toBe('image')
    const doc = createHtmlDocument(bundle, '<script></script>')
    expect(doc).toContain('pagehide')
    let createdMime = ''
    const page = new JSDOM(doc, {
      url: 'https://canvas.test/img',
      runScripts: 'dangerously',
      beforeParse(win) {
        win.URL.createObjectURL = (b: Blob) => { createdMime = b.type; return 'blob:packed-png' }
        win.URL.revokeObjectURL = () => {}
      },
    })
    await new Promise<void>(r => page.window.setTimeout(r, 10))
    expect(createdMime).toBe('image/png')
    expect(page.window.document.getElementById('hero')?.getAttribute('src')).toBe('blob:packed-png')
    page.window.close()
  })

  it('reloads an inline card when a packed .js dependency changes while root HTML bytes remain unchanged, and supports dismissing CanvasErrorBar', async () => {
    const inlineMeta = {
      owner: 'deep-view/canvas',
      path: 'app.html',
      address: 'dsh-resource://file/session/s1//work/app.html',
      title: 'App',
      surface: 'inline',
    }
    const rootHtml = '<!doctype html><html><head><script src="./dep.js"></script></head><body>ok</body></html>'
    let depJs = 'window.__v = 1;'
    const readCanvasBytes = async (_sid: string, loc: { path: string }) => {
      if (loc.path === '/work/app.html') return { ok: true as const, value: { data: bytes(rootHtml), absolutePath: '/work/app.html' } }
      return { ok: true as const, value: { data: bytes(depJs), absolutePath: '/work/dep.js' } }
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<CanvasToolCall
      sessionId="s1"
      callId="call-dep-hot"
      t={t}
      readCanvasBytes={readCanvasBytes}
      phase="result"
      block={metaBlock('call-dep-hot', inlineMeta)}
    />))
    await act(async () => { await new Promise<void>(r => setTimeout(r, 30)) })
    const firstSrc = document.querySelector('iframe')?.getAttribute('src')
    expect(firstSrc).toMatch(/^blob:/)

    depJs = 'window.__v = 2;'
    await act(async () => {
      notifyInlineCanvasResource('dsh-resource://file/session/s1//work/dep.js')
      await new Promise<void>(r => setTimeout(r, 35))
    })
    const secondSrc = document.querySelector('iframe')?.getAttribute('src')
    expect(secondSrc).not.toBe(firstSrc)
    await act(async () => root.unmount())

    // Dismissing CanvasErrorBar hides the current error list and re-opens when a new error arrives.
    const errRoot = createRoot(document.getElementById('root')!)
    const input = { draft: '', phase: 'plain' as const }
    await act(async () => errRoot.render(<CanvasErrorBar errors={[{ message: 'warn 1', count: 1 }]} path="app.html" t={t} input={input} />))
    const dismissBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'dismissView')
    expect(dismissBtn).toBeTruthy()
    await act(async () => { dismissBtn!.click() })
    expect(document.querySelector('.dvui-canvas-errors')).toBeNull()
    await act(async () => errRoot.render(<CanvasErrorBar errors={[{ message: 'warn 2', count: 1 }]} path="app.html" t={t} input={input} />))
    expect(document.querySelector('.dvui-canvas-errors-list')?.textContent).toContain('warn 2')
    await act(async () => errRoot.unmount())
  })

  it('waits for delayed previewMounted hydration without dropping sidebar auto-open when coding view is already enabled', async () => {
    const opened: string[] = []
    const runtime = createCanvasRuntimeStore({
      sidebarRight: { openResource: addr => { opened.push(addr) } },
      developerTools: { getSnapshot: () => true, subscribe: () => () => {} },
      hasWorkspaceFiles: true,
      previewMounted: false,
    })
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<CanvasToolCall sessionId="s1" callId="call-hydrate-1" t={t} runtime={runtime} phase="start" block={{ callId: 'call-hydrate-1', args: argsView({ path: 'hydrate.html' }) }} />))
    await act(async () => root.render(<CanvasToolCall sessionId="s1" callId="call-hydrate-1" t={t} runtime={runtime} phase="result" block={metaBlock('call-hydrate-1', { ...shownMeta, path: 'hydrate.html', address: 'dsh-resource://file/session/s1/hydrate.html' })} />))
    expect(opened).toEqual([])
    await act(async () => { runtime.update({ previewMounted: true }) })
    expect(opened).toEqual(['dsh-resource://file/session/s1/hydrate.html'])
    await act(async () => root.unmount())
  })

  it('breaks runaway 100vh ResizeObserver feedback loops until a real DOM mutation arrives, and recovers from navigatedAway via Reload', async () => {
    let roCallback: (() => void) | undefined
    let mockHeight = 220
    const script = createCaptureScript('nonce-runaway', { sizing: 'content' })
    const page = new JSDOM(`<!doctype html><html><head>${script}</head><body><div id="box">hi</div></body></html>`, {
      url: 'https://canvas.test/runaway',
      runScripts: 'dangerously',
      virtualConsole: new VirtualConsole(),
      beforeParse(win) {
        ;(win as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
          constructor(cb: () => void) { roCallback = cb }
          observe() {}
          unobserve() {}
          disconnect() {}
        }
      },
    })
    const heights: number[] = []
    page.window.addEventListener('message', ev => {
      const r = canvasResizeReportOf(ev.data, 'nonce-runaway')
      if (r) heights.push(r.height)
    })
    Object.defineProperty(page.window.document.body, 'scrollHeight', { configurable: true, get: () => mockHeight })
    expect(roCallback).toBeTypeOf('function')
    await new Promise<void>(r => page.window.setTimeout(r, 65))
    // Simulate a 100vh child growing monotonically across async resize frames without any DOM mutation:
    for (let step = 0; step < 8; step++) {
      mockHeight += 48
      roCallback!()
      await Promise.resolve()
    }
    await new Promise<void>(r => page.window.setTimeout(r, 10))
    // Growth freezes after the 3rd monotonic DOM-unchanged feedback step instead of climbing to 1600px:
    expect(heights.length).toBeLessThanOrEqual(4)
    expect(heights.at(-1)).toBeLessThan(600)

    // A genuine DOM mutation resets the epoch so legitimate height growth resumes immediately:
    const countBefore = heights.length
    page.window.document.getElementById('box')!.appendChild(page.window.document.createElement('p'))
    await new Promise<void>(r => page.window.setTimeout(r, 10))
    mockHeight = 640
    roCallback!()
    await new Promise<void>(r => page.window.setTimeout(r, 10))
    expect(heights.length).toBeGreaterThan(countBefore)
    expect(heights.at(-1)).toBe(640)
    page.window.close()

    // Navigated-away recovery on CanvasBody:
    let lastBootstrap = ''
    const OrigBlob = globalThis.Blob
    globalThis.Blob = class extends OrigBlob {
      constructor(parts?: BlobPart[], opts?: BlobPropertyBag) {
        super(parts, opts)
        if (parts && typeof parts[0] === 'string') lastBootstrap = parts[0]
      }
    } as typeof Blob
    const root = createRoot(document.getElementById('root')!)
    try {
      await act(async () => root.render(<CanvasBody
        resourceAddress="dsh-resource://file/session/s1/nav.html"
        content={{ kind: 'bytes', data: bytes('<!doctype html><html><body>ok</body></html>') }}
        addResource={() => {}}
        setResources={() => {}}
        readRelated={async () => ({ ok: true, value: { data: new Uint8Array() } })}
        sessionId="s1"
        t={t}
      />))
      await act(async () => { await new Promise<void>(r => setTimeout(r, 20)) })
      const firstFrame = document.querySelector('iframe') as HTMLIFrameElement
      const firstUrl = firstFrame.getAttribute('src')
      const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(/JSON\.parse\(text\("([^"]+)"\)\)/.exec(lastBootstrap)![1]!), c => c.charCodeAt(0))))
      const nonce = /\}\)\("([^"]+)"(?:,|\);<\/script>)/.exec(payload.html)![1]!
      await act(async () => {
        window.dispatchEvent(new window.MessageEvent('message', {
          data: { type: 'dvui-canvas-ready', nonce, collapsed: false, height: 180 },
          source: firstFrame.contentWindow,
        }))
      })
      await act(async () => { firstFrame.dispatchEvent(new dom.window.Event('load')) })
      expect(document.body.textContent).toContain('canvasNavigatedAway')
      const reloadBtn = [...document.querySelectorAll('button')].find(b => b.textContent === 'canvasReload')!
      expect(reloadBtn).toBeTruthy()
      await act(async () => {
        reloadBtn.click()
        await new Promise<void>(r => setTimeout(r, 20))
      })
      expect(document.body.textContent).not.toContain('canvasNavigatedAway')
      expect(document.querySelector('iframe')?.getAttribute('src')).not.toBe(firstUrl)
    } finally {
      globalThis.Blob = OrigBlob
      await act(async () => root.unmount())
    }
  })

  it('preserves dv.getState / dv.setState across CanvasBody hot-reloads after file edits', async () => {
    const { createCardStateStore } = await import('./client-state.ts')
    const stateStore = createCardStateStore()
    let lastBootstrap = ''
    const OrigBlob = globalThis.Blob
    globalThis.Blob = class extends OrigBlob {
      constructor(parts?: BlobPart[], opts?: BlobPropertyBag) {
        super(parts, opts)
        if (parts && typeof parts[0] === 'string') lastBootstrap = parts[0]
      }
    } as typeof Blob
    const readMountedNonce = () => {
      const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(/JSON\.parse\(text\("([^"]+)"\)\)/.exec(lastBootstrap)![1]!), c => c.charCodeAt(0))))
      return /\}\)\("([^"]+)"(?:,|\);<\/script>)/.exec(payload.html)![1]!
    }
    const root = createRoot(document.getElementById('root')!)
    const address = 'dsh-resource://file/session/s1/interactive.html'
    try {
      await act(async () => root.render(<CanvasBody
        resourceAddress={address}
        content={{ kind: 'bytes', data: bytes('<!doctype html><html><body>v1</body></html>') }}
        addResource={() => {}}
        setResources={() => {}}
        readRelated={async () => ({ ok: true, value: { data: new Uint8Array() } })}
        sessionId="s1"
        stateStore={stateStore}
        t={t}
      />))
      await act(async () => { await new Promise<void>(r => setTimeout(r, 25)) })
      const firstFrame = document.querySelector('iframe') as HTMLIFrameElement
      const firstSent: Record<string, unknown>[] = []
      firstFrame.contentWindow!.postMessage = ((msg: unknown) => { firstSent.push(msg as Record<string, unknown>) }) as typeof firstFrame.contentWindow.postMessage
      const firstNonce = readMountedNonce()
      await act(async () => {
        window.dispatchEvent(new window.MessageEvent('message', {
          data: { type: 'dvui-dv-request', nonce: firstNonce, id: 's1', method: 'setState', params: { patch: { selectedTab: 'costs', zoom: 2 } } },
          source: firstFrame.contentWindow,
        }))
        await new Promise<void>(r => setTimeout(r, 10))
      })
      expect(firstSent).toContainEqual(expect.objectContaining({ type: 'dvui-dv-response', id: 's1', ok: true, value: { selectedTab: 'costs', zoom: 2 } }))

      // Simulate an edit hot-reload with fresh HTML bytes (new iframe & new nonce).
      await act(async () => root.render(<CanvasBody
        resourceAddress={address}
        content={{ kind: 'bytes', data: bytes('<!doctype html><html><body>v2 edited</body></html>') }}
        addResource={() => {}}
        setResources={() => {}}
        readRelated={async () => ({ ok: true, value: { data: new Uint8Array() } })}
        sessionId="s1"
        stateStore={stateStore}
        t={t}
      />))
      await act(async () => { await new Promise<void>(r => setTimeout(r, 25)) })
      const secondFrame = document.querySelector('iframe') as HTMLIFrameElement
      expect(secondFrame).not.toBe(firstFrame)
      const secondSent: Record<string, unknown>[] = []
      secondFrame.contentWindow!.postMessage = ((msg: unknown) => { secondSent.push(msg as Record<string, unknown>) }) as typeof secondFrame.contentWindow.postMessage
      const secondNonce = readMountedNonce()
      expect(secondNonce).not.toBe(firstNonce)
      await act(async () => {
        window.dispatchEvent(new window.MessageEvent('message', {
          data: { type: 'dvui-dv-request', nonce: secondNonce, id: 'g1', method: 'getState', params: {} },
          source: secondFrame.contentWindow,
        }))
        await new Promise<void>(r => setTimeout(r, 10))
      })
      expect(secondSent).toContainEqual(expect.objectContaining({ type: 'dvui-dv-response', id: 'g1', ok: true, value: { selectedTab: 'costs', zoom: 2 } }))
    } finally {
      globalThis.Blob = OrigBlob
      await act(async () => root.unmount())
    }
  })
})
