import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

// The real runtime is never loaded here: the point is that the node asks for it
// dynamically and copes with whatever it answers.
const mocks = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn() }))
vi.mock('mermaid', () => ({ default: { initialize: mocks.initialize, render: mocks.render } }))

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let createRoot: typeof import('react-dom/client').createRoot
let MermaidView: typeof import('./mermaid.tsx').MermaidView
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  MermaidView = (await import('./mermaid.tsx')).MermaidView
})
afterEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  mocks.initialize.mockReset()
  mocks.render.mockReset()
})

// The runtime answers after the render, so flush inside act until it lands.
const settle = async (assertion: () => void) => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await act(async () => {})
    try { assertion(); return } catch { /* the runtime has not answered yet */ }
  }
  assertion()
}

const mount = async (node: { code: string; caption?: string }, scheme?: 'light' | 'dark') => {
  const host = document.getElementById('root')!
  let target: Element = host
  if (scheme !== undefined) {
    const card = document.createElement('div')
    card.className = 'dvui-root'
    card.setAttribute('data-dvui-scheme', scheme)
    host.appendChild(card)
    target = card
  }
  const root = createRoot(target)
  await act(async () => root.render(<MermaidView node={node} />))
  return root
}

describe('mermaid diagram node', () => {
  it('shows a placeholder while the runtime loads and then the drawn diagram', async () => {
    let release: (value: { svg: string }) => void = () => {}
    mocks.render.mockReturnValue(new Promise(resolve => { release = resolve }))
    const root = await mount({ code: 'graph TD; A-->B', caption: '调用链' })
    await settle(() => { expect(mocks.render).toHaveBeenCalled() })
    expect(document.querySelector('.dvui-mermaid-loading')).not.toBeNull()
    expect(document.querySelector('.dvui-mermaid-svg')).toBeNull()
    await act(async () => { release({ svg: '<svg id="drawn"></svg>' }) })
    expect(document.querySelector('.dvui-mermaid-loading')).toBeNull()
    expect(document.querySelector('.dvui-mermaid-svg svg')!.id).toBe('drawn')
    // The runtime is asked to sanitise what the model wrote.
    expect(mocks.initialize).toHaveBeenCalledWith(expect.objectContaining({ startOnLoad: false, securityLevel: 'strict' }))
    await act(async () => root.unmount())
  })
  it('keeps a diagram Mermaid cannot parse inside the node', async () => {
    mocks.render.mockRejectedValue(new Error('Parse error on line 2'))
    const root = await mount({ code: 'graph TD; A--' })
    await settle(() => { expect(document.querySelector('.dvui-mermaid-error')).not.toBeNull() })
    const error = document.querySelector('.dvui-mermaid-error')!
    expect(error.textContent).toContain('Parse error on line 2')
    expect(error.getAttribute('role')).toBe('alert')
    expect(document.querySelector('.dvui-mermaid-svg')).toBeNull()
    await act(async () => root.unmount())
  })
  it('follows the card scheme so a dark card gets a dark diagram', async () => {
    mocks.render.mockResolvedValue({ svg: '<svg></svg>' })
    const root = await mount({ code: 'graph TD; A-->B' }, 'dark')
    await settle(() => { expect(mocks.initialize).toHaveBeenCalled() })
    expect(mocks.initialize).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' }))
    await act(async () => root.unmount())
  })
})
