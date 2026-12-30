import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DvuiRoot, Segmented } from './ui.tsx'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => { createRoot = (await import('react-dom/client')).createRoot })
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

describe('Segmented', () => {
  it('marks the active option directly without a measured overlay', async () => {
    const root = createRoot(document.getElementById('root')!)
    const render = (value: number) => <Segmented label="Pick">
      <button type="button" aria-pressed={value === 0}>One</button>
      <button type="button" aria-pressed={value === 1}>Two</button>
    </Segmented>
    await act(async () => root.render(render(0)))
    const group = document.querySelector('[role=group][aria-label=Pick]')!
    expect(group.children).toHaveLength(2)
    expect(group.querySelector('[aria-pressed=true]')?.textContent).toBe('One')
    await act(async () => root.render(render(1)))
    expect(group.querySelector('[aria-pressed=true]')?.textContent).toBe('Two')
    await act(async () => root.unmount())
  })
})

describe('DvuiRoot color scheme subscription', () => {
  it('keeps one MutationObserver across re-renders and updates on host theme change', async () => {
    let created = 0
    const OrigMO = dom.window.MutationObserver
    class CountingMO extends OrigMO {
      constructor(cb: MutationCallback) { created += 1; super(cb) }
    }
    dom.window.MutationObserver = CountingMO
    document.documentElement.setAttribute('data-theme', 'dark')
    try {
      const root = createRoot(document.getElementById('root')!)
      await act(async () => root.render(<DvuiRoot data-tick={0}>A</DvuiRoot>))
      await act(async () => root.render(<DvuiRoot data-tick={1}>B</DvuiRoot>))
      await act(async () => root.render(<DvuiRoot data-tick={2}>C</DvuiRoot>))
      expect(created).toBe(1)
      expect(document.querySelector('.dvui-root')?.getAttribute('data-dvui-scheme')).toBe('dark')
      await act(async () => {
        document.documentElement.setAttribute('data-theme', 'light')
        await Promise.resolve()
      })
      expect(document.querySelector('.dvui-root')?.getAttribute('data-dvui-scheme')).toBe('light')
      await act(async () => root.unmount())
    } finally {
      dom.window.MutationObserver = OrigMO
      document.documentElement.removeAttribute('data-theme')
    }
  })
})
