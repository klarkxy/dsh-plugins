import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Segmented } from './ui.tsx'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => { createRoot = (await import('react-dom/client')).createRoot })
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

// jsdom does no layout, so geometry is faked per button; the measurement must
// pick up the active button's offset box rather than assuming a full-height row.
const geometry = (button: HTMLElement, box: { left: number; top: number; width: number; height: number }) => {
  Object.defineProperty(button, 'offsetLeft', { configurable: true, value: box.left })
  Object.defineProperty(button, 'offsetTop', { configurable: true, value: box.top })
  Object.defineProperty(button, 'offsetWidth', { configurable: true, value: box.width })
  Object.defineProperty(button, 'offsetHeight', { configurable: true, value: box.height })
}

describe('Segmented indicator', () => {
  it('takes its position and height from the active button', async () => {
    const root = createRoot(document.getElementById('root')!)
    const render = (value: number) => <Segmented label="Pick" value={value}>
      <button type="button" aria-pressed={value === 0}>One</button>
      <button type="button" aria-pressed={value === 1}>Two</button>
    </Segmented>
    await act(async () => root.render(render(0)))
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.dvui-seg > button')]
    expect(buttons).toHaveLength(2)
    geometry(buttons[0]!, { left: 3, top: 3, width: 60, height: 30 })
    geometry(buttons[1]!, { left: 65, top: 5, width: 74, height: 26 })
    // Re-rendering with a new value re-measures; the indicator must adopt the
    // second button's offset top and height, not a hardcoded full-row inset.
    await act(async () => root.render(render(1)))
    const indicator = document.querySelector<HTMLElement>('.dvui-seg-indicator')!
    expect(indicator.style.width).toBe('74px')
    expect(indicator.style.height).toBe('26px')
    expect(indicator.style.transform).toBe('translate(65px, 5px)')
    await act(async () => root.unmount())
  })
})
