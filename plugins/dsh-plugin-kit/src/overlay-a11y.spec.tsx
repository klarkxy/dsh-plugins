import { act, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  activateOverlay,
  applyInert,
  focusElement,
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

  it('verifies actual focus in focusElement and wraps Tab across additionalContainers', () => {
    const dom = setupDom(`
      <button id="outside">Outside</button>
      <div id="non-focusable">Plain</div>
      <div id="dialog" role="dialog" tabindex="-1">
        <button id="d1">D1</button>
        <button id="d2">D2</button>
      </div>
      <div id="between"><button id="b-outside">Between</button></div>
      <div id="portal">
        <button id="p1">P1</button>
        <button id="p2">P2</button>
      </div>
    `)
    const doc = dom.window.document
    const dialog = doc.getElementById('dialog') as HTMLElement
    const portal = doc.getElementById('portal') as HTMLElement
    const d1 = doc.getElementById('d1') as HTMLButtonElement
    const d2 = doc.getElementById('d2') as HTMLButtonElement
    const p1 = doc.getElementById('p1') as HTMLButtonElement
    const p2 = doc.getElementById('p2') as HTMLButtonElement

    expect(focusElement(doc.getElementById('non-focusable'))).toBe(false)
    expect(focusElement(d1)).toBe(true)

    const cleanup = activateOverlay({
      container: dialog,
      additionalContainers: () => [portal],
    })

    // Forward Tab from last dialog button steps into portal without escaping to #b-outside.
    d2.focus()
    const tabToPortal = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    d2.dispatchEvent(tabToPortal)
    expect(tabToPortal.defaultPrevented).toBe(true)
    expect(doc.activeElement).toBe(p1)

    // Forward Tab from last portal button wraps back to first dialog button.
    p2.focus()
    const tabWrap = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    p2.dispatchEvent(tabWrap)
    expect(tabWrap.defaultPrevented).toBe(true)
    expect(doc.activeElement).toBe(d1)

    // Shift+Tab from first portal button steps back to last dialog button.
    p1.focus()
    const shiftToDialog = new dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    p1.dispatchEvent(shiftToDialog)
    expect(shiftToDialog.defaultPrevented).toBe(true)
    expect(doc.activeElement).toBe(d2)

    cleanup()
  })

  it('allows Tab outside overlay in contain mode and does not steal focus after a rejected Escape', async () => {
    const dom = setupDom(`
      <button id="trigger">Trigger</button>
      <button id="sidebar">Sidebar</button>
      <button id="send">Send</button>
      <div id="drawer">
        <button id="first">First</button>
        <button id="last">Last</button>
      </div>
    `)
    const doc = dom.window.document
    const trigger = doc.getElementById('trigger') as HTMLButtonElement
    const sidebar = doc.getElementById('sidebar') as HTMLButtonElement
    const send = doc.getElementById('send') as HTMLButtonElement
    const drawer = doc.getElementById('drawer') as HTMLElement
    const first = doc.getElementById('first') as HTMLButtonElement

    trigger.focus()
    const cleanup = activateOverlay({
      container: drawer,
      returnFocusTo: trigger,
      trapFocus: 'contain',
      // Simulates an Escape that was consumed (e.g. pendingWrites > 0) without closing the overlay.
      onEscape: () => {},
    })
    expect(doc.activeElement).toBe(first)

    // Press Escape while overlay refuses to close.
    first.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))

    // Focus moves to an external sidebar control: Tab in contain mode is NOT intercepted.
    sidebar.focus()
    const externalTab = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    sidebar.dispatchEvent(externalTab)
    expect(externalTab.defaultPrevented).toBe(false)
    expect(doc.activeElement).toBe(sidebar)

    // User clicks external Send button and overlay closes: focus must remain on Send, not jump to trigger.
    send.focus()
    cleanup()
    expect(doc.activeElement).toBe(send)
  })

  it('hot-updates onEscape in useOverlayA11y when transitioning from undefined to a handler', async () => {
    const dom = setupDom('<div id="app"></div>')
    const doc = dom.window.document
    const root = createRoot(doc.getElementById('app')!)
    const onEsc = vi.fn()

    function Demo({ withEsc }: { withEsc: boolean }) {
      const dialogRef = useRef<HTMLDivElement>(null)
      useOverlayA11y({
        open: true,
        containerRef: dialogRef,
        onEscape: withEsc ? onEsc : undefined,
      })
      return <div ref={dialogRef} role="dialog" tabIndex={-1}><button id="ok" type="button">OK</button></div>
    }

    try {
      await act(async () => { root.render(<Demo withEsc={false} />) })
      const firstEsc = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      doc.activeElement!.dispatchEvent(firstEsc)
      expect(onEsc).not.toHaveBeenCalled()
      expect(firstEsc.defaultPrevented).toBe(false)

      await act(async () => { root.render(<Demo withEsc={true} />) })
      const secondEsc = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      doc.activeElement!.dispatchEvent(secondEsc)
      expect(onEsc).toHaveBeenCalledTimes(1)
      expect(secondEsc.defaultPrevented).toBe(true)
    } finally {
      await act(async () => { root.unmount() })
    }
  })

  it('excludes elements inside display:none ancestors and closed details from focusables', () => {
    const dom = setupDom(`
      <div id="box">
        <div style="display: none"><button id="hidden-ancestor">Hidden</button></div>
        <details id="closed-details">
          <summary id="closed-summary">Toggle</summary>
          <button id="inside-closed">Inside Closed</button>
        </details>
        <details id="open-details" open>
          <summary id="open-summary">Open</summary>
          <button id="inside-open">Inside Open</button>
        </details>
        <button id="v1">V1</button>
        <button id="v2">V2</button>
      </div>
    `)
    const doc = dom.window.document
    const box = doc.getElementById('box')!
    const ids = getFocusableElements(box).map(el => el.id)
    expect(ids).toEqual(['inside-open', 'v1', 'v2'])

    const cleanup = activateOverlay({ container: box })
    expect(doc.activeElement?.id).toBe('inside-open')
    cleanup()
  })

  it('reference-counts overlapping applyInert calls closed out of order', () => {
    const dom = setupDom('<div id="bg"></div><div id="pre" inert></div>')
    const bg = dom.window.document.getElementById('bg') as HTMLElement & { inert?: boolean }
    const pre = dom.window.document.getElementById('pre') as HTMLElement & { inert?: boolean }
    pre.inert = true

    const cleanupA = applyInert([bg, pre])
    const cleanupB = applyInert([bg, pre])

    // Closing A while B is still active must keep bg inert.
    cleanupA()
    expect(bg.inert).toBe(true)
    expect(bg.hasAttribute('inert')).toBe(true)

    // Calling cleanupA again must be a no-op (not decrement B's hold).
    cleanupA()
    expect(bg.inert).toBe(true)
    expect(bg.hasAttribute('inert')).toBe(true)

    // Closing B releases the last hold and restores baseline states.
    cleanupB()
    expect(bg.inert).toBe(false)
    expect(bg.hasAttribute('inert')).toBe(false)
    expect(pre.inert).toBe(true)
    expect(pre.hasAttribute('inert')).toBe(true)
  })

  it('respects event.defaultPrevented on Tab keydown', () => {
    const dom = setupDom(`
      <div id="dialog" role="dialog">
        <button id="d1">D1</button>
        <button id="d2">D2</button>
      </div>
    `)
    const doc = dom.window.document
    const dialog = doc.getElementById('dialog')!
    const d1 = doc.getElementById('d1') as HTMLButtonElement
    const d2 = doc.getElementById('d2') as HTMLButtonElement

    const cleanup = activateOverlay({ container: dialog })
    d2.focus()
    const tab = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    tab.preventDefault()
    d2.dispatchEvent(tab)
    // Because Tab was already prevented by an inner handler, overlay-a11y must not override focus.
    expect(doc.activeElement).toBe(d2)
    expect(doc.activeElement).not.toBe(d1)
    cleanup()
  })

  it('adds temporary tabindex="-1" for initialFocus="container" and custom fallback on plain divs and restores it on cleanup', () => {
    const dom = setupDom(`
      <button id="trigger">Open</button>
      <div id="plain-dialog" role="dialog"><button id="btn">Btn</button></div>
    `)
    const doc = dom.window.document
    const trigger = doc.getElementById('trigger') as HTMLButtonElement
    const dialog = doc.getElementById('plain-dialog') as HTMLElement

    trigger.focus()
    const cleanup1 = activateOverlay({ container: dialog, initialFocus: 'container' })
    expect(dialog.getAttribute('tabindex')).toBe('-1')
    expect(doc.activeElement).toBe(dialog)
    cleanup1()
    expect(dialog.hasAttribute('tabindex')).toBe(false)
    expect(doc.activeElement).toBe(trigger)

    // Custom target that cannot be focused falls back to container with temporary tabindex="-1".
    const cleanup2 = activateOverlay({ container: dialog, initialFocus: () => null })
    expect(dialog.getAttribute('tabindex')).toBe('-1')
    expect(doc.activeElement).toBe(dialog)
    cleanup2()
    expect(dialog.hasAttribute('tabindex')).toBe(false)
  })

  it('keeps LIFO stack order and current focus stable when trapFocus, restoreFocus, or ready change while open', async () => {
    const dom = setupDom('<div id="app"></div>')
    const doc = dom.window.document
    const root = createRoot(doc.getElementById('app')!)
    const onEscA = vi.fn()
    const onEscB = vi.fn()

    function Demo({ trapA, readyA, openB }: { trapA: boolean; readyA: boolean; openB: boolean }) {
      const refA = useRef<HTMLDivElement>(null)
      const refB = useRef<HTMLDivElement>(null)
      useOverlayA11y({ open: true, ready: readyA, containerRef: refA, trapFocus: trapA, onEscape: onEscA })
      useOverlayA11y({ open: openB, containerRef: refB, onEscape: onEscB })
      return (
        <div>
          <div ref={refA} role="dialog" tabIndex={-1}><button id="a1" type="button">A1</button></div>
          {openB ? <div ref={refB} role="dialog" tabIndex={-1}><button id="b1" type="button">B1</button></div> : null}
        </div>
      )
    }

    try {
      await act(async () => { root.render(<Demo trapA={true} readyA={true} openB={false} />) })
      await act(async () => { root.render(<Demo trapA={true} readyA={true} openB={true} />) })
      expect(doc.activeElement?.id).toBe('b1')

      // Changing trapFocus and toggling ready on A while open must NOT push A above B or steal focus.
      await act(async () => { root.render(<Demo trapA={false} readyA={false} openB={true} />) })
      await act(async () => { root.render(<Demo trapA={false} readyA={true} openB={true} />) })
      expect(doc.activeElement?.id).toBe('b1')

      doc.activeElement!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(onEscB).toHaveBeenCalledTimes(1)
      expect(onEscA).not.toHaveBeenCalled()
    } finally {
      await act(async () => { root.unmount() })
    }
  })

  it('excludes controls disabled by an ancestor <fieldset disabled> except inside its first <legend>', () => {
    const dom = setupDom(`
      <div id="dlg" role="dialog">
        <button id="first">First</button>
        <fieldset disabled>
          <legend><button id="legend-btn">Legend action</button></legend>
          <button id="fs-btn">Inside disabled fieldset</button>
          <input id="fs-input" type="text" />
        </fieldset>
        <fieldset disabled>
          <button id="fs-tail">Disabled tail button</button>
        </fieldset>
      </div>
    `)
    const doc = dom.window.document
    const dlg = doc.getElementById('dlg') as HTMLElement
    const first = doc.getElementById('first') as HTMLButtonElement
    const legendBtn = doc.getElementById('legend-btn') as HTMLButtonElement
    const fsBtn = doc.getElementById('fs-btn') as HTMLButtonElement
    const fsTail = doc.getElementById('fs-tail') as HTMLButtonElement

    const focusables = getFocusableElements(dlg)
    expect(focusables.map(el => el.id)).toEqual(['first', 'legend-btn'])
    expect(focusElement(fsBtn)).toBe(false)
    expect(focusElement(fsTail)).toBe(false)

    const cleanup = activateOverlay({ container: dlg })
    expect(doc.activeElement).toBe(first)
    // Tab from legendBtn (true last focusable) wraps to first rather than leaking onto disabled fsTail.
    legendBtn.focus()
    const tab = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    legendBtn.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(doc.activeElement).toBe(first)
    cleanup()
  })

  it('synchronizes useOverlayA11y when container mounts late, unmounts, or is replaced while open', async () => {
    const dom = setupDom('<div id="app"></div>')
    const doc = dom.window.document
    const root = createRoot(doc.getElementById('app')!)
    const onEscape = vi.fn()

    function Demo({ stage }: { stage: 'none' | 'first' | 'second' | 'unmounted' }) {
      const containerRef = useRef<HTMLDivElement>(null)
      useOverlayA11y({ open: true, containerRef, onEscape })
      return (
        <div>
          <button id="outside" type="button">Outside</button>
          {stage === 'first' ? (
            <div key="first" ref={containerRef} role="dialog" tabIndex={-1}>
              <button id="c1-btn" type="button">C1</button>
            </div>
          ) : null}
          {stage === 'second' ? (
            <div key="second" ref={containerRef} role="dialog" tabIndex={-1}>
              <button id="c2-btn" type="button">C2</button>
            </div>
          ) : null}
        </div>
      )
    }

    try {
      // 1. Open with no container mounted yet -> nothing activated.
      await act(async () => { root.render(<Demo stage="none" />) })
      const outside = doc.getElementById('outside') as HTMLButtonElement
      outside.focus()
      doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(onEscape).not.toHaveBeenCalled()

      // 2. Late container mount while open remains true -> activates and focuses c1-btn.
      await act(async () => { root.render(<Demo stage="first" />) })
      expect(doc.activeElement?.id).toBe('c1-btn')
      doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(onEscape).toHaveBeenCalledTimes(1)

      // 3. Container replaced with a new DOM node while open -> re-activates on new node.
      await act(async () => { root.render(<Demo stage="second" />) })
      expect(doc.activeElement?.id).toBe('c2-btn')

      // 4. Container unmounts while open -> cleans up stack entry so Escape is no longer intercepted.
      await act(async () => { root.render(<Demo stage="unmounted" />) })
      outside.focus()
      const escAfterUnmount = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      doc.dispatchEvent(escAfterUnmount)
      expect(onEscape).toHaveBeenCalledTimes(1)
      expect(escAfterUnmount.defaultPrevented).toBe(false)
    } finally {
      await act(async () => { root.unmount() })
    }
  })
})
