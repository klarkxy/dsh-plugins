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
vi.stubGlobal('MutationObserver', dom.window.MutationObserver)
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

// The runtime answers after the render, so flush inside act until it lands. The
// dynamic import needs turns of the event loop, not only microtasks, and a
// suite running every spec at once is slower to answer.
const settle = async (assertion: () => void) => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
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
  it('draws the diagram again when the host switches the card scheme', async () => {
    mocks.render.mockResolvedValue({ svg: '<svg></svg>' })
    const root = await mount({ code: 'graph TD; A-->B' }, 'dark')
    await settle(() => { expect(mocks.initialize).toHaveBeenCalled() })
    mocks.initialize.mockClear()
    mocks.render.mockClear()
    // Switching the theme inside the app never moves the system preference, so
    // the card's own attribute is what has to redraw the diagram.
    const card = document.querySelector('.dvui-root')!
    await act(async () => { card.setAttribute('data-dvui-scheme', 'light') })
    await settle(() => { expect(mocks.render).toHaveBeenCalled() })
    expect(mocks.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'default' }))
    await act(async () => root.unmount())
  })
  it('does not redraw while the host rewrites the same scheme', async () => {
    mocks.render.mockResolvedValue({ svg: '<svg></svg>' })
    const root = await mount({ code: 'graph TD; A-->B' }, 'light')
    await settle(() => { expect(mocks.render).toHaveBeenCalled() })
    mocks.initialize.mockClear()
    mocks.render.mockClear()
    // The host rewrites the attribute on every card render; only a value that
    // really moved may redraw, or the draw in flight is cancelled forever.
    const card = document.querySelector('.dvui-root')!
    for (let index = 0; index < 5; index += 1) {
      await act(async () => { card.setAttribute('data-dvui-scheme', 'light') })
    }
    await act(async () => {})
    expect(mocks.render).not.toHaveBeenCalled()
    expect(mocks.initialize).not.toHaveBeenCalled()
    expect(document.querySelector('.dvui-mermaid-svg')).not.toBeNull()
    await act(async () => root.unmount())
  })
  it('lands a draw that is in flight while the host rewrites the same scheme', async () => {
    let release: (value: { svg: string }) => void = () => {}
    mocks.render.mockReturnValue(new Promise(resolve => { release = resolve }))
    const root = await mount({ code: 'graph TD; A-->B' }, 'light')
    await settle(() => { expect(mocks.render).toHaveBeenCalled() })
    const card = document.querySelector('.dvui-root')!
    for (let index = 0; index < 5; index += 1) {
      await act(async () => { card.setAttribute('data-dvui-scheme', 'light') })
    }
    expect(document.querySelector('.dvui-mermaid-loading')).not.toBeNull()
    await act(async () => { release({ svg: '<svg id="drawn"></svg>' }) })
    expect(document.querySelector('.dvui-mermaid-svg svg')!.id).toBe('drawn')
    await act(async () => root.unmount())
  })
  it('lays diagrams out with dagre and keeps the Mermaid error diagram out of the page', async () => {
    mocks.render.mockResolvedValue({ svg: '<svg></svg>' })
    const root = await mount({ code: 'graph TD; A-->B' })
    await settle(() => { expect(mocks.initialize).toHaveBeenCalled() })
    // Mermaid's default layout is ELK, and elkjs is a licence this package
    // does not ship, so a diagram that does not ask for ELK itself gets dagre.
    expect(mocks.initialize).toHaveBeenCalledWith(expect.objectContaining({ layout: 'dagre', suppressErrorRendering: true }))
    await act(async () => root.unmount())
  })
  it('removes the element Mermaid leaves behind when a render throws', async () => {
    const drawn: string[] = []
    mocks.render.mockImplementation(async (renderId: string) => {
      const holder = document.createElement('div')
      holder.id = `d${renderId}`
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.id = renderId
      holder.appendChild(svg)
      document.body.appendChild(holder)
      drawn.push(renderId)
      throw new Error('Parse error on line 2')
    })
    const root = await mount({ code: 'graph TD; A--' })
    await settle(() => { expect(document.querySelector('.dvui-mermaid-error')).not.toBeNull() })
    expect(drawn.length).toBeGreaterThan(0)
    for (const renderId of drawn) {
      expect(document.getElementById(renderId)).toBeNull()
      expect(document.getElementById(`d${renderId}`)).toBeNull()
    }
    await act(async () => root.unmount())
  })
  it('translates the loading, failure and diagram labels', async () => {
    const zh = (key: string, params?: Record<string, unknown>) => (
      key === 'Drawing the diagram…' ? '正在绘制图表…'
        : key === 'The diagram could not be drawn: {reason}' ? `图表无法绘制：${params?.reason}`
          : key === 'Diagram' ? '图表' : key
    )
    let release: (value: { svg: string }) => void = () => {}
    mocks.render.mockReturnValue(new Promise(resolve => { release = resolve }))
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<MermaidView node={{ code: 'graph TD; A-->B' }} t={zh} />))
    expect(document.querySelector('.dvui-mermaid-loading')!.textContent).toBe('正在绘制图表…')
    await settle(() => { expect(mocks.render).toHaveBeenCalled() })
    await act(async () => { release({ svg: '<svg></svg>' }) })
    expect(document.querySelector('.dvui-mermaid-svg')!.getAttribute('aria-label')).toBe('图表')
    await act(async () => root.unmount())

    mocks.render.mockRejectedValue(new Error('Parse error on line 2'))
    const failed = createRoot(document.getElementById('root')!)
    await act(async () => failed.render(<MermaidView node={{ code: 'graph TD; A--' }} t={zh} />))
    await settle(() => { expect(document.querySelector('.dvui-mermaid-error')).not.toBeNull() })
    expect(document.querySelector('.dvui-mermaid-error')!.textContent).toBe('图表无法绘制：Parse error on line 2')
    await act(async () => failed.unmount())
  })
})
