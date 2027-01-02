import { act, createElement, useRef, type CSSProperties, type RefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  callPluginRpc,
  createPluginReadGate,
  RpcError,
  selectedSessionId,
  toPanelError,
  useAnchoredPosition,
  useHostLocale,
  usePortalContainsRef,
  type HostLocaleService,
} from './client-utils.ts'
const subscribe = () => () => {}
describe('selected feature session', () => {
  const native = { adapter: { current: { getSnapshot: () => ({ key: 'native-session' }), subscribe } } }
  it('uses the selected editor chat, including an explicitly cleared selection', () => {
    expect(selectedSessionId({ uiWorkspace: { current: { getSnapshot: () => ({ sessionId: 'editor-chat' }), subscribe } }, uiSession: native })).toBe('editor-chat')
    expect(selectedSessionId({ uiWorkspace: { current: { getSnapshot: () => undefined, subscribe } }, uiSession: native })).toBe('')
  })
  it('uses the native main-view binding outside the editor', () => {
    expect(selectedSessionId({ uiWorkspace: {}, uiSession: native })).toBe('native-session')
    expect(selectedSessionId({ uiWorkspace: {}, uiSession: { adapter: { current: { getSnapshot: () => ({}), subscribe } } } })).toBe('')
  })
})

describe('background plugin read recovery', () => {
  it('bounds failing native requests and permits one probe after the pause', async () => {
    let now = 0
    const gate = createPluginReadGate(() => now)
    const read = vi.fn().mockRejectedValue(new Error('transport failure for /fixture-plugin/status: HTTP 405'))
    const poll = () => gate.canRead() ? gate.run(read).catch(() => {}) : undefined
    await poll()
    for (let i = 0; i < 100; i++) { now += 150; await poll() }
    expect(read).toHaveBeenCalledTimes(1)
    now = 30_000
    await poll()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('manual recovery resets the pause without automatically replaying work', async () => {
    const gate = createPluginReadGate(() => 0)
    const failed = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(gate.run(failed)).rejects.toThrow('Failed to fetch')
    expect(gate.canRead()).toBe(false)
    gate.reset()
    expect(gate.canRead()).toBe(true)
    const recovered = vi.fn().mockResolvedValue({ ok: true, value: 'new state' })
    await expect(gate.run(recovered)).resolves.toEqual({ ok: true, value: 'new state' })
    expect(failed).toHaveBeenCalledTimes(1)
    expect(recovered).toHaveBeenCalledTimes(1)
  })

  it('an obsolete failure cannot pause a recovered connection', async () => {
    const gate = createPluginReadGate(() => 0)
    let reject!: (reason: unknown) => void
    const old = gate.run(() => new Promise((_, fail) => { reject = fail }))
    const observed = expect(old).rejects.toThrow('HTTP 503')
    gate.reset()
    await gate.run(async () => 'recovered')
    reject(new Error('transport failure for /plugin/status: HTTP 503'))
    await observed
    expect(gate.canRead()).toBe(true)
  })

  it.each(['HTTP 401', 'HTTP 403', 'HTTP 400', 'HTTP 500', 'provider failed', 'rpcId mismatch'])('does not throttle actionable failure %s', async suffix => {
    const gate = createPluginReadGate(() => 0)
    await expect(gate.run(async () => { throw new Error(`transport failure for /plugin/status: ${suffix}`) })).rejects.toThrow(suffix)
    expect(gate.canRead()).toBe(true)
  })

  it('keeps cancellation, business errors and independent readers separate', async () => {
    const one = createPluginReadGate(() => 0)
    const two = createPluginReadGate(() => 0)
    await expect(one.run(async () => { throw new DOMException('Aborted', 'AbortError') })).rejects.toThrow('Aborted')
    expect(one.canRead()).toBe(true)
    await expect(one.run(async () => ({ ok: false, error: { message: 'configuration required' } }))).resolves.toMatchObject({ ok: false })
    await expect(one.run(async () => { throw new Error('transport failure for /one/status: HTTP 404') })).rejects.toThrow('HTTP 404')
    expect(one.canRead()).toBe(false)
    expect(two.canRead()).toBe(true)
  })
})

function setupDom(html = '<div id="root"></div>', width = 800, height = 600) {
  const dom = new JSDOM(html, { url: 'https://local.test/' })
  Object.defineProperty(dom.window, 'innerWidth', { value: width, configurable: true, writable: true })
  Object.defineProperty(dom.window, 'innerHeight', { value: height, configurable: true, writable: true })
  vi.stubGlobal('window', dom.window)
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
  vi.stubGlobal('Node', dom.window.Node)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  return dom
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useAnchoredPosition', () => {
  it('returns null when closed, positions below when space permits, and flips/clamps near viewport edges', () => {
    const dom = setupDom('<div id="root"></div>', 400, 300)
    const container = dom.window.document.getElementById('root')!
    const root = createRoot(container)
    let latest: CSSProperties | null = null
    let anchorRect = { left: 20, right: 120, top: 40, bottom: 70 }
    let panelSize = { width: 150, height: 100 }

    function Probe(props: { open: boolean; side?: 'top' | 'bottom'; align?: 'start' | 'end' }) {
      const anchorRef = useRef<HTMLElement | null>(null)
      const panelRef = useRef<HTMLElement | null>(null)
      const position = useAnchoredPosition({
        open: props.open,
        anchorRef,
        panelRef,
        side: props.side,
        align: props.align,
        gap: 5,
        margin: 16,
      })
      latest = position
      return createElement('div', null,
        createElement('button', {
          ref: (el: HTMLButtonElement | null) => {
            if (el) el.getBoundingClientRect = () => anchorRect as DOMRect
            anchorRef.current = el
          },
        }),
        createElement('div', {
          ref: (el: HTMLDivElement | null) => {
            if (el) {
              Object.defineProperty(el, 'offsetWidth', { get: () => panelSize.width, configurable: true })
              Object.defineProperty(el, 'offsetHeight', { get: () => panelSize.height, configurable: true })
            }
            panelRef.current = el
          },
        }),
      )
    }

    act(() => { root.render(createElement(Probe, { open: false })) })
    expect(latest).toBeNull()

    // Fits below anchor with align="start"
    act(() => { root.render(createElement(Probe, { open: true })) })
    expect(latest).toEqual({ left: 20, top: 75 })

    // Flips above anchor when bottom overflows viewport and clamps left into right margin
    // (re-measured when scrolled while open, without requestAnimationFrame)
    vi.stubGlobal('requestAnimationFrame', undefined)
    anchorRect = { left: 320, right: 390, top: 240, bottom: 270 }
    act(() => { dom.window.dispatchEvent(new dom.window.Event('scroll')) })
    expect(latest).toEqual({ left: 234, top: 135 })

    // align="end" aligns panel right edge with anchor right edge, clamped to left margin
    anchorRect = { left: 10, right: 80, top: 40, bottom: 70 }
    act(() => { root.render(createElement(Probe, { open: true, align: 'end' })) })
    expect(latest).toEqual({ left: 16, top: 75 })

    // Re-measures on resize and scroll using requestAnimationFrame
    let scheduled: FrameRequestCallback | undefined
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { scheduled = cb; return 42 })
    const cancelRaf = vi.fn()
    vi.stubGlobal('cancelAnimationFrame', cancelRaf)

    anchorRect = { left: 100, right: 200, top: 80, bottom: 110 }
    panelSize = { width: 150, height: 100 }
    act(() => { dom.window.dispatchEvent(new dom.window.Event('resize')) })
    expect(scheduled).toBeTypeOf('function')
    act(() => { scheduled?.(0) })
    expect(latest).toEqual({ left: 50, top: 115 })

    // Closing resets to null and removes listeners
    act(() => { root.render(createElement(Probe, { open: false })) })
    expect(latest).toBeNull()
    act(() => { root.unmount() })
  })
})

describe('usePortalContainsRef', () => {
  it('treats panel descendants and matching portal menus as inside, and other nodes as outside', () => {
    const dom = setupDom(`
      <div id="root"></div>
      <div id="outside">outside</div>
      <div class="test-menu-portal"><button id="portal-item">pick</button></div>
    `)
    const doc = dom.window.document
    const root = createRoot(doc.getElementById('root')!)
    let portalRef!: { current: HTMLElement | null }
    let panelRef!: RefObject<HTMLElement | null>

    function Probe() {
      panelRef = useRef<HTMLElement | null>(null)
      portalRef = usePortalContainsRef(panelRef, '.test-menu-portal')
      return createElement('div', { ref: panelRef }, createElement('span', { id: 'inside' }, 'in'))
    }

    act(() => { root.render(createElement(Probe)) })
    expect(portalRef.current).not.toBeNull()
    expect(portalRef.current!.contains(doc.getElementById('inside'))).toBe(true)
    expect(portalRef.current!.contains(doc.getElementById('portal-item'))).toBe(true)
    expect(portalRef.current!.contains(doc.getElementById('outside'))).toBe(false)

    panelRef.current = null
    expect(portalRef.current).toBeNull()
    act(() => { root.unmount() })
  })
})

describe('useHostLocale', () => {
  it('uses fallback when service is absent and follows live locale changes when present', () => {
    const dom = setupDom()
    const root = createRoot(dom.window.document.getElementById('root')!)
    let observed = ''

    function Probe(props: { service?: HostLocaleService; fallback?: string }) {
      observed = useHostLocale(props.service, props.fallback)
      return null
    }

    act(() => { root.render(createElement(Probe, {})) })
    expect(observed).toBe('en')

    act(() => { root.render(createElement(Probe, { fallback: 'zh' })) })
    expect(observed).toBe('zh')

    let active = 'zh-CN'
    const listeners = new Set<() => void>()
    const service: HostLocaleService = {
      getSnapshot: () => ({ active }),
      subscribe: listener => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }

    act(() => { root.render(createElement(Probe, { service, fallback: 'en' })) })
    expect(observed).toBe('zh-CN')

    act(() => {
      active = 'en-US'
      for (const listener of listeners) listener()
    })
    expect(observed).toBe('en-US')

    act(() => { root.unmount() })
    expect(listeners.size).toBe(0)
  })
})

describe('RPC helpers (RpcError, callPluginRpc, toPanelError)', () => {
  it('unwraps successful responses and throws RpcError with detail metadata on failure', async () => {
    const okCall = vi.fn().mockResolvedValue({ ok: true, value: { revision: 3 } })
    await expect(callPluginRpc<{ revision: number }>(okCall, 'settings', { id: 1 })).resolves.toEqual({ revision: 3 })
    expect(okCall).toHaveBeenCalledWith('settings', { id: 1 })

    const partial = { branch: 'main', commits: [{ hash: 'abc', message: 'feat', files: ['a.ts'] }], failure: 'cancelled' }
    const partialFailCall = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: 'cancelled', message: 'stopped', partial },
    })
    const err = await callPluginRpc(partialFailCall, 'commit').catch(reason => reason)
    expect(err).toBeInstanceOf(RpcError)
    expect((err as RpcError).code).toBe('cancelled')
    expect((err as RpcError).message).toBe('stopped')
    expect((err as RpcError).detail).toEqual({ code: 'cancelled', message: 'stopped', partial })
    expect(toPanelError(err)).toEqual({ code: 'cancelled', message: 'stopped' })
  })

  it('applies fallback messages for empty/missing errors and normalizes non-RpcError failures', async () => {
    const emptyMsgCall = vi.fn().mockResolvedValue({ ok: false, error: { code: 'stale', message: '' } })
    await expect(callPluginRpc(emptyMsgCall, 'update', {}, 'fallback text')).rejects.toMatchObject({
      name: 'RpcError',
      code: 'stale',
      message: 'fallback text',
    })

    const undefinedCall = vi.fn().mockResolvedValue(undefined)
    await expect(callPluginRpc(undefinedCall, 'status', {}, 'no reply')).rejects.toMatchObject({
      name: 'RpcError',
      code: 'unknown',
      message: 'no reply',
    })

    expect(toPanelError(new Error('boom'))).toEqual({ code: 'unknown', message: 'boom' })
    expect(toPanelError('raw failure')).toEqual({ code: 'unknown', message: 'raw failure' })
  })
})
