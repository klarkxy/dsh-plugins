import { act, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  activateOverlay,
  applyInert,
  getFocusableElements,
  handleRovingFocusKeyDown,
  useOverlayA11y,
} from './overlay-a11y.ts'

function setupDom(html: string) {
  const dom = new JSDOM(html, { url: 'https://local.test/' })
  vi.stubGlobal('window', dom.window)
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
  vi.stubGlobal('Node', dom.window.Node)
  vi.stubGlobal('KeyboardEvent', dom.window.KeyboardEvent)
  return dom
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('overlay-a11y', () => {
  it('discovers visible enabled focusable elements and skips hidden, disabled, or inert ones', () => {
    const dom = setupDom(`
      <div id="box">
        <button id="b1">One</button>
        <button id="b2" disabled>Disabled</button>
        <button id="b3" hidden>Hidden</button>
        <div inert><button id="b4">Inert</button></div>
        <a id="l1" href="#x">Link</a>
        <input id="i1" type="text" />
        <input id="i2" type="hidden" />
        <div id="d1" tabindex="0">Tabbable</div>
        <div id="d2" tabindex="-1">Programmatic</div>
      </div>
    `)
    const ids = getFocusableElements(dom.window.document.getElementById('box')!).map(el => el.id)
    expect(ids).toEqual(['b1', 'l1', 'i1', 'd1'])
  })

  it('applies and restores both inert property and attribute', () => {
    const dom = setupDom('<div id="bg"></div><div id="pre" inert></div>')
    const bg = dom.window.document.getElementById('bg') as HTMLElement & { inert?: boolean }
    const pre = dom.window.document.getElementById('pre') as HTMLElement & { inert?: boolean }
    pre.inert = true

    const restore = applyInert([bg, pre])
    expect(bg.inert).toBe(true)
    expect(bg.hasAttribute('inert')).toBe(true)
    expect(pre.inert).toBe(true)
    expect(pre.hasAttribute('inert')).toBe(true)

    restore()
    expect(bg.inert).toBe(false)
    expect(bg.hasAttribute('inert')).toBe(false)
    expect(pre.inert).toBe(true)
    expect(pre.hasAttribute('inert')).toBe(true)
  })

  it('moves initial focus, wraps Tab and Shift+Tab, and restores focus on Escape', () => {
    const dom = setupDom(`
      <button id="trigger">Open</button>
      <div id="bg"><button id="bg-btn">Background</button></div>
      <div id="dialog" role="dialog" tabindex="-1">
        <button id="first">First</button>
        <button id="last">Last</button>
      </div>
    `)
    const doc = dom.window.document
    const trigger = doc.getElementById('trigger') as HTMLButtonElement
    const bg = doc.getElementById('bg') as HTMLElement & { inert?: boolean }
    const dialog = doc.getElementById('dialog') as HTMLElement
    const first = doc.getElementById('first') as HTMLButtonElement
    const last = doc.getElementById('last') as HTMLButtonElement

    trigger.focus()
    expect(doc.activeElement).toBe(trigger)

    const onEscape = vi.fn()
    const cleanup = activateOverlay({
      container: dialog,
      returnFocusTo: trigger,
      inertElements: [bg],
      onEscape,
    })

    expect(bg.inert).toBe(true)
    expect(bg.hasAttribute('inert')).toBe(true)
    expect(doc.activeElement).toBe(first)

    // Shift+Tab from first wraps to last
    const shiftTab = new dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    first.dispatchEvent(shiftTab)
    expect(shiftTab.defaultPrevented).toBe(true)
    expect(doc.activeElement).toBe(last)

    // Tab from last wraps to first
    const tab = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    last.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(doc.activeElement).toBe(first)

    // Escape invokes onEscape and prevents default
    const esc = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    first.dispatchEvent(esc)
    expect(onEscape).toHaveBeenCalledTimes(1)
    expect(esc.defaultPrevented).toBe(true)

    cleanup()
    expect(bg.inert).toBe(false)
    expect(bg.hasAttribute('inert')).toBe(false)
    expect(doc.activeElement).toBe(trigger)
  })

  it('dismisses nested overlays in LIFO order and respects defaultPrevented', () => {
    const dom = setupDom(`
      <button id="t1">T1</button>
      <div id="outer" role="dialog"><button id="t2">T2</button></div>
      <div id="inner" role="dialog"><button id="in-btn">In</button></div>
    `)
    const doc = dom.window.document
    const t1 = doc.getElementById('t1') as HTMLButtonElement
    const outer = doc.getElementById('outer') as HTMLElement
    const t2 = doc.getElementById('t2') as HTMLButtonElement
    const inner = doc.getElementById('inner') as HTMLElement
    const inBtn = doc.getElementById('in-btn') as HTMLButtonElement

    t1.focus()
    let closeOuter!: () => void
    let closeInner!: () => void
    const outerEsc = vi.fn(() => { closeOuter() })
    const innerEsc = vi.fn(() => { closeInner() })

    closeOuter = activateOverlay({ container: outer, returnFocusTo: t1, onEscape: outerEsc })
    expect(doc.activeElement).toBe(t2)

    closeInner = activateOverlay({ container: inner, returnFocusTo: t2, onEscape: innerEsc })
    expect(doc.activeElement).toBe(inBtn)

    // Pre-handled Escape is ignored
    const prevented = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    prevented.preventDefault()
    inBtn.dispatchEvent(prevented)
    expect(innerEsc).not.toHaveBeenCalled()
    expect(outerEsc).not.toHaveBeenCalled()

    // First Escape closes only inner and restores focus to t2
    inBtn.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(innerEsc).toHaveBeenCalledTimes(1)
    expect(outerEsc).not.toHaveBeenCalled()
    expect(doc.activeElement).toBe(t2)

    // Second Escape closes outer and restores focus to t1
    t2.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(outerEsc).toHaveBeenCalledTimes(1)
    expect(doc.activeElement).toBe(t1)
  })

  it('supports React useOverlayA11y lifecycle', async () => {
    const dom = setupDom('<div id="app"></div>')
    const doc = dom.window.document
    const root = createRoot(doc.getElementById('app')!)

    function Demo() {
      const [open, setOpen] = useState(false)
      const triggerRef = useRef<HTMLButtonElement>(null)
      const dialogRef = useRef<HTMLDivElement>(null)
      useOverlayA11y({
        open,
        containerRef: dialogRef,
        returnFocusRef: triggerRef,
        onEscape: () => setOpen(false),
      })
      return (
        <div>
          <button ref={triggerRef} id="open" type="button" onClick={() => setOpen(true)}>Open</button>
          {open ? (
            <div ref={dialogRef} role="dialog" tabIndex={-1}>
              <button id="a" type="button">A</button>
              <button id="b" type="button">B</button>
            </div>
          ) : null}
        </div>
      )
    }

    try {
      await act(async () => { root.render(<Demo />) })
      const openBtn = doc.getElementById('open') as HTMLButtonElement
      await act(async () => { openBtn.click() })
      expect(doc.activeElement?.id).toBe('a')

      await act(async () => {
        doc.activeElement!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      expect(doc.querySelector('[role="dialog"]')).toBeNull()
      expect(doc.activeElement).toBe(openBtn)
    } finally {
      await act(async () => { root.unmount() })
    }
  })

  it('handles roving focus with ArrowUp, ArrowDown, Home, and End', () => {
    const dom = setupDom(`
      <div role="listbox">
        <button id="o1" role="option">One</button>
        <button id="o2" role="option" disabled>Two</button>
        <button id="o3" role="option">Three</button>
        <button id="o4" role="option">Four</button>
      </div>
    `)
    const doc = dom.window.document
    const items = [...doc.querySelectorAll<HTMLElement>('[role="option"]')]
    items[0]!.focus()

    const down = new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true })
    expect(handleRovingFocusKeyDown(down, items).element?.id).toBe('o3')
    expect(doc.activeElement?.id).toBe('o3')

    const end = new dom.window.KeyboardEvent('keydown', { key: 'End', cancelable: true })
    expect(handleRovingFocusKeyDown(end, items).element?.id).toBe('o4')
    expect(doc.activeElement?.id).toBe('o4')

    const wrapDown = new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true })
    expect(handleRovingFocusKeyDown(wrapDown, items).element?.id).toBe('o1')
    expect(doc.activeElement?.id).toBe('o1')

    const wrapUp = new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true })
    expect(handleRovingFocusKeyDown(wrapUp, items).element?.id).toBe('o4')
    expect(doc.activeElement?.id).toBe('o4')

    const home = new dom.window.KeyboardEvent('keydown', { key: 'Home', cancelable: true })
    expect(handleRovingFocusKeyDown(home, items).element?.id).toBe('o1')
    expect(doc.activeElement?.id).toBe('o1')
  })
})
