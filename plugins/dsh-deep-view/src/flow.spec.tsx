import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ViewNode } from './contracts.ts'
import { flowGraph, routeDiagram, routeDragPreview } from './flow-diagram.ts'
import { checkShownView } from './core/index.js'

vi.mock('./flow-diagram.ts', { spy: true })

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let createRoot: typeof import('react-dom/client').createRoot
let FlowView: typeof import('./flow.tsx').FlowView
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  FlowView = (await import('./flow.tsx')).FlowView
})
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })
const t = (key: string) => key
const lookup = () => undefined
const diagram: ViewNode = { type: 'flow', id: 'pick', nodes: [
  { id: 'a', label: 'Alpha', detail: 'starts the run', x: 100, y: 0, tone: 'accent' },
  { id: 'b', label: 'Beta', x: 0, y: 120, tone: 'warn' },
  { id: 'c', label: 'Gamma', x: 200, y: 120 },
], edges: [
  { id: 'e1', source: 'a', target: 'b', label: 'next' },
  { id: 'e2', source: 'a', target: 'c' },
] }

describe('inline SVG flows', () => {
  const get = (id: string) => document.querySelector<SVGGElement>('.dvui-flow-node[data-id="' + id + '"]')!
  const click = (el: Element) => act(async () => { el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })

  it('draws real paths, arrowheads, text, and non-interactive group frames', async () => {
    const root = createRoot(document.getElementById('root')!)
    const node = { ...diagram, groups: [{ id: 'frame', label: 'Core', x: -15, y: -35, width: 420, height: 240 }] }
    await act(async () => root.render(<FlowView node={node} lookup={lookup} setInput={vi.fn()} t={t} />))
    const svg = document.querySelector('svg.dvui-flow-svg')!
    expect(svg.querySelectorAll('g[role=button]')).toHaveLength(3)
    expect(svg.querySelectorAll('path.dvui-flow-link[marker-end]')).toHaveLength(2)
    expect(svg.querySelector('.dvui-flow-link')!.getAttribute('d')).toContain('Q')
    expect(svg.querySelector('.dvui-flow-edge-label text')!.textContent).toBe('next')
    expect(svg.querySelector('.dvui-flow-group text')!.textContent).toBe('Core')
    expect(svg.querySelector('.dvui-flow-group')!.hasAttribute('tabindex')).toBe(false)
    expect(svg.querySelector('foreignObject')).toBeNull()
    expect(document.body.textContent).not.toContain('starts the run')
    await act(async () => root.unmount())
  })

  it('only publishes selection changes, supports keyboard and sends the correct follow-up', async () => {
    const root = createRoot(document.getElementById('root')!)
    const setInput = vi.fn()
    const ask = vi.fn()
    await act(async () => root.render(<FlowView node={diagram} lookup={lookup} setInput={setInput} ask={ask} t={t} />))
    await act(async () => { get('a').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(setInput).toHaveBeenCalledWith('pick', 'a')
    expect(get('a').getAttribute('aria-pressed')).toBe('true')
    await click(document.querySelector('.dvui-flow-selection .dvui-ask')!)
    expect(ask).toHaveBeenCalledWith({ label: 'Alpha', detail: 'starts the run' })
    expect(setInput).toHaveBeenCalledTimes(1)
    await click(get('a'))
    expect(setInput).toHaveBeenLastCalledWith('pick', '')
    await click(get('c'))
    expect(get('a').hasAttribute('data-dim')).toBe(false)
    expect(get('b').hasAttribute('data-dim')).toBe(true)
    await act(async () => root.render(<FlowView node={{ ...diagram, nodes: diagram.nodes!.slice(0, 2) }} lookup={lookup} setInput={setInput} t={t} />))
    expect(setInput).toHaveBeenLastCalledWith('pick', '')
    await act(async () => root.unmount())
  })

  it('ignores external choices from a newer snapshot and preserves explicit edge widths', async () => {
    const root = createRoot(document.getElementById('root')!)
    const setInput = vi.fn()
    const node = { ...diagram, nodes: diagram.nodes!.slice(0, 2).map(item => ({ ...item, x: 0 })),
      edges: [{ source: 'a', target: 'b', width: 2 }] }
    await act(async () => root.render(<FlowView node={node} lookup={() => 'c'} setInput={setInput} t={t} />))
    expect(setInput).not.toHaveBeenCalled()
    expect(document.querySelector('.dvui-flow-link')?.getAttribute('stroke-width')).toBe('2')
    await act(async () => root.unmount())
  })

  it('keeps nearby nodes separated with one outlier and routes short vertical links vertically', () => {
    const graph = flowGraph({ type: 'flow', nodes: [
      { id: 'a', label: 'A', x: 0, y: 0 }, { id: 'b', label: 'B', x: 0, y: 58 },
      { id: 'c', label: 'C', x: 220, y: 0 }, { id: 'd', label: 'D', x: 1e12, y: 1e12 },
    ], edges: [{ source: 'a', target: 'b' }] })
    const { nodes, edges } = routeDiagram(graph, new Map())
    expect(nodes[2]!.x - nodes[0]!.x).toBe(220)
    expect(nodes[1]!.y - nodes[0]!.y).toBe(58)
    expect(edges[0]!.points.map(p => p.x)).toEqual([nodes[0]!.x, nodes[1]!.x])
  })

  it('clears a removed controlled selection only when a graph loses that node', async () => {
    const root = createRoot(document.getElementById('root')!)
    const setInput = vi.fn()
    const render = (node: ViewNode) => act(async () => root.render(<FlowView node={node} lookup={() => 'c'} setInput={setInput} t={t} />))
    await render(diagram)
    await render({ ...diagram, nodes: diagram.nodes!.slice(0, 2) })
    expect(setInput).toHaveBeenCalledExactlyOnceWith('pick', '')
    await act(async () => root.unmount())
  })

  it('keeps labels and paths across a two-pixel gap', () => {
    for (const [label, y] of [['A', 52], ['A\nB', 64]] as const) {
      const graph = flowGraph({ type: 'flow', nodes: [{ id: 'a', label, y: 0 }, { id: 'b', label, y }],
        edges: [{ source: 'a', target: 'b', label: 'next' }] })
      const [link] = routeDiagram(graph, new Map()).edges
      expect(link!.path).toMatch(/^M.+L/)
      expect(link!.label?.lines).toEqual(['next'])
    }
  })

  it('keeps read-only inspection local and respects restored values', async () => {
    const root = createRoot(document.getElementById('root')!)
    const setInput = vi.fn()
    await act(async () => root.render(<FlowView node={diagram} lookup={() => 'b'} setInput={setInput} editable={false} t={t} />))
    expect(get('b').getAttribute('aria-pressed')).toBe('true')
    await click(get('a'))
    expect(document.querySelector('.dvui-flow-detail')!.textContent).toContain('starts the run')
    expect(setInput).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('preserves tone, emphasis, dashed edges and requested motion, with no global marker ids', async () => {
    const root = createRoot(document.getElementById('root')!)
    const node: ViewNode = { ...diagram, nodes: diagram.nodes!.map(n => ({ ...n, emphasis: true })),
      edges: [{ source: 'a', target: 'b', tone: 'warn', style: 'dotted', width: 4, flow: 'reverse' }] }
    await act(async () => root.render(<>{[1, 2].map(i => <FlowView key={i} node={node} lookup={lookup} setInput={vi.fn()} t={t} />)}</>))
    const paths = document.querySelectorAll('.dvui-flow-link')
    expect(paths[0]!.getAttribute('marker-end')).not.toBe(paths[1]!.getAttribute('marker-end'))
    expect(paths[0]!.getAttribute('stroke-dasharray')).toBe('2 5')
    expect(paths[0]!.getAttribute('stroke-width')).toBe('4')
    expect(paths[0]!.getAttribute('data-motion')).toBe('reverse')
    expect(get('b').getAttribute('data-tone')).toBe('warn')
    expect(get('b').hasAttribute('data-emphasis')).toBe(true)
    await act(async () => root.unmount())
  })

  it('bounds malformed coordinates and styles and drops duplicate nodes and dangling edges', () => {
    const graph = flowGraph({ type: 'flow', nodes: [
      { id: 'a', label: 'A', x: Number.NaN, tone: 'hotpink' as 'neutral' },
      { id: 'a', label: 'Dupe' }, { id: '', label: 'No id' }, { id: 'b', label: 'B', y: 1e300 },
    ], edges: [{ source: 'a', target: 'b', width: 99 }, { source: 'a', target: 'ghost' }] })
    expect(graph.nodes.map(item => item.id)).toEqual(['a', 'b'])
    expect(graph.nodes[0]!.tone).toBe('neutral')
    expect(graph.edges.map(e => e.width)).toEqual([6])
    expect(routeDiagram(graph, new Map()).edges[0]!.path).not.toMatch(/NaN|Infinity/)
  })

  it('routes long edges around intervening nodes and re-routes moved nodes without mutating the input', () => {
    const nodeIds = 'abcdefghijkl'.split('')
    const shown = checkShownView('', { type: 'flow', id: 'route', nodes: nodeIds.map(id => ({ id, label: 'Node ' + id })),
      edges: ['ac','bc','cd','df','de','eg','bg','gh','hi','hj','ik','jk','kl','fl'].map(pair => ({ source: pair[0], target: pair[1] })) })
    if ('error' in shown) throw Error(shown.error)
    const graph = flowGraph(shown.view)
    const original = routeDiagram(graph, new Map())
    expect(original.edges).toHaveLength(14)
    for (const { edge, points } of original.edges) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!
        expect(a.x === b.x || a.y === b.y).toBe(true)
        for (const n of graph.nodes) {
          if (n.id === edge.source || n.id === edge.target) continue
          expect(Math.max(a.x, b.x) <= n.x - n.width / 2 || Math.min(a.x, b.x) >= n.x + n.width / 2
            || Math.max(a.y, b.y) <= n.y - n.height / 2 || Math.min(a.y, b.y) >= n.y + n.height / 2).toBe(true)
        }
      }
    }
    const moved = routeDiagram(graph, new Map([['a', { x: 110, y: 33 }]]))
    expect(moved.edges[0]!.path).not.toEqual(original.edges[0]!.path)
    expect(routeDiagram(graph, new Map())).toEqual(original)
  })
})

describe('FlowView steps', () => {
  it('preserves relative coordinates and offsets distinct elbow turns', () => {
    const graph = flowGraph({ type: 'flow', nodes: [
      { id: 'a', label: 'A', x: 50000, y: -50000 },
      { id: 'b', label: 'B', x: 50200, y: -50000 },
      { id: 'c', label: 'C', x: 50500, y: -49850 },
      { id: 'd', label: 'D', x: 50700, y: -49850 },
    ], edges: [{ source: 'a', target: 'c' }, { source: 'b', target: 'd' }] })
    const { nodes, edges } = routeDiagram(graph, new Map())
    expect(nodes[1]!.x - nodes[0]!.x).toBe(200)
    expect(nodes[2]!.y - nodes[0]!.y).toBe(150)
    expect(edges[0]!.points[1]!.y).not.toBe(edges[1]!.points[1]!.y)
  })

  it('avoids a close obstacle and staggers parallel labels', () => {
    const graph = flowGraph({ type: 'flow', nodes: [
      { id: 'a', label: 'A', x: 0, y: 0 },
      { id: 'b', label: 'B', x: 0, y: 450 },
      { id: 'middle', label: 'middle', x: 0, y: 65 },
    ], edges: [1, 2, 3, 4].map(i => ({ source: 'a', target: 'b', label: 'transition ' + i })) })
    const { nodes, edges } = routeDiagram(graph, new Map())
    const middle = nodes[2]!
    const labels = edges.map(edge => edge.label!)
    for (const { points } of edges) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!
        expect(Math.max(a.x, b.x) <= middle.x - middle.width / 2 || Math.min(a.x, b.x) >= middle.x + middle.width / 2
          || Math.max(a.y, b.y) <= middle.y - middle.height / 2 || Math.min(a.y, b.y) >= middle.y + middle.height / 2).toBe(true)
      }
    }
    for (const left of labels) for (const right of labels) {
      if (left !== right) expect(Math.abs(left.x - right.x) >= (left.width + right.width) / 2
        || Math.abs(left.y - right.y) >= (left.height + right.height) / 2).toBe(true)
    }
  })
  const path: ViewNode = {
    type: 'flow', id: 'pick', caption: 'Build',
    nodes: [
      { id: 'c', label: 'End', x: 480, y: 0 },
      { id: 'a', label: 'Start', detail: 'First note', x: 0, y: 0, emphasis: true },
      { id: 'b', label: 'Middle', detail: 'Second note', x: 240, y: 0, tone: 'success' },
    ],
    edges: [{ source: 'b', target: 'c' }, { source: 'a', target: 'b', label: 'Write configuration' }],
  }
  const buttons = () => document.querySelectorAll<HTMLButtonElement>('button.dvui-flow-step')
  const mode = () => document.querySelector<HTMLButtonElement>('.dvui-flow-mode')!
  it('follows edge order, retains transition labels, and shares selection and ask with the graph', async () => {
    const root = createRoot(document.getElementById('root')!)
    const setInput = vi.fn()
    const ask = vi.fn()
    await act(async () => root.render(<FlowView node={path} lookup={lookup} setInput={setInput} ask={ask} t={t} />))
    expect(document.querySelector('.dvui-flow-canvas')).toBeNull()
    expect(Array.from(document.querySelectorAll('.dvui-flow-name'), item => item.textContent)).toEqual(['Start', 'Middle', 'End'])
    expect(document.querySelector('.dvui-flow-transition')?.textContent).toBe('Write configuration')
    expect(document.querySelector('.dvui-caption')?.textContent).toBe('Build')
    expect(setInput).not.toHaveBeenCalled()
    await act(async () => buttons()[1]!.click())
    expect(setInput).toHaveBeenCalledWith('pick', 'b')
    expect(buttons()[1]!.getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('.dvui-flow-note')?.textContent).toContain('Second note')
    await act(async () => document.querySelector<HTMLButtonElement>('.dvui-flow-note .dvui-ask')!.click())
    expect(ask).toHaveBeenCalledWith({ label: 'Middle', detail: 'Second note' })
    await act(async () => mode().click())
    expect(document.querySelector('.dvui-flow-node[aria-pressed=true]')?.getAttribute('data-id')).toBe('b')
    expect(document.querySelector('.dvui-flow-detail')?.textContent).toContain('Second note')
    await act(async () => mode().click())
    expect(setInput).toHaveBeenCalledTimes(1)
    await act(async () => buttons()[1]!.click())
    expect(setInput).toHaveBeenLastCalledWith('pick', '')
    expect(document.querySelector('.dvui-flow-note')).toBeNull()
    await act(async () => root.unmount())
  })

  it('shows unlabeled status connections and keeps a restored answer on unlock', async () => {
    const root = createRoot(document.getElementById('root')!)
    const setInput = vi.fn()
    const status: ViewNode = { ...path, edges: [{ source: 'a', target: 'b', tone: 'bad' }, { source: 'b', target: 'c' }] }
    await act(async () => root.render(<FlowView node={status} lookup={() => 'a'} setInput={setInput} editable={false} t={t} />))
    expect(document.querySelector('.dvui-flow-edge[data-tone=bad]')).not.toBeNull()
    const changed = { ...path, nodes: path.nodes!.filter(n => n.id !== 'a'), edges: [path.edges![0]!] }
    await act(async () => root.render(<FlowView node={changed} lookup={() => 'b'} setInput={setInput} t={t} />))
    expect(document.querySelector('.dvui-flow-note')?.textContent).toContain('Second note')
    expect(setInput).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('allows inspection without changing a settled answer', async () => {
    const root = createRoot(document.getElementById('root')!)
    const setInput = vi.fn()
    await act(async () => root.render(<FlowView node={path} lookup={() => 'a'} setInput={setInput} editable={false} t={t} />))
    expect(document.querySelector('.dvui-flow-note')?.textContent).toBe('First note')
    await act(async () => buttons()[1]!.click())
    expect(document.querySelector('.dvui-flow-note')?.textContent).toBe('Second note')
    expect(document.querySelector('[data-selected] .dvui-flow-name')?.textContent).toBe('Start')
    expect(setInput).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('reserves the compact row for short paths with no notes or edge labels', async () => {
    const root = createRoot(document.getElementById('root')!)
    const compact = { ...path, nodes: path.nodes!.map(node => ({ ...node, detail: '' })), edges: path.edges!.map(edge => ({ ...edge, label: '' })) }
    await act(async () => root.render(<FlowView node={compact} lookup={lookup} setInput={vi.fn()} t={t} />))
    expect(document.querySelector('.dvui-flow-steps[data-compact]')).not.toBeNull()
    await act(async () => root.render(<FlowView node={path} lookup={lookup} setInput={vi.fn()} t={t} />))
    expect(document.querySelector('.dvui-flow-steps[data-compact]')).toBeNull()
    await act(async () => root.unmount())
  })

  it('keeps forks, joins, cycles, disconnected nodes and groups on the canvas', async () => {
    const root = createRoot(document.getElementById('root')!)
    for (const edges of [['ab', 'ac'], ['ac', 'bc'], ['ab', 'bc', 'ca'], ['ab'], ['ab', 'ba']]) {
      const node = { ...path, edges: edges.map(edge => ({ source: edge[0]!, target: edge[1]! })) }
      await act(async () => root.render(<FlowView node={node} lookup={lookup} setInput={vi.fn()} t={t} />))
      expect(document.querySelector('.dvui-flow-canvas')).not.toBeNull()
      expect(document.querySelector('.dvui-flow-mode')).toBeNull()
    }
    const grouped = { ...path, groups: [{ id: 'all', x: -12, y: -12, width: 800, height: 200 }] }
    await act(async () => root.render(<FlowView node={grouped} lookup={lookup} setInput={vi.fn()} t={t} />))
    expect(document.querySelector('.dvui-flow-mode')).toBeNull()
    await act(async () => root.unmount())
  })
})

describe('FlowView drag throttling and preview routing', () => {
  const dragDiagram: ViewNode = {
    type: 'flow',
    id: 'drag-test',
    nodes: [
      { id: 'a', label: 'Alpha', x: 0, y: 0 },
      { id: 'b', label: 'Beta', x: 240, y: 0 },
      { id: 'c', label: 'Gamma', x: 0, y: 160 },
      { id: 'd', label: 'Delta', x: 240, y: 160 },
    ],
    edges: [
      { id: 'e-ab', source: 'a', target: 'b', label: 'ab' },
      { id: 'e-ac', source: 'a', target: 'c', label: 'ac' },
      { id: 'e-bd', source: 'b', target: 'd', label: 'bd' },
      { id: 'e-cd', source: 'c', target: 'd', label: 'cd' },
    ],
  }

  function installPointerGeometry(svg: SVGSVGElement, node: SVGGElement) {
    class MockDOMPoint {
      x: number
      y: number
      constructor(x = 0, y = 0) { this.x = x; this.y = y }
      matrixTransform() { return { x: this.x, y: this.y } }
    }
    vi.stubGlobal('DOMPoint', MockDOMPoint)
    Object.defineProperty(svg, 'getScreenCTM', {
      configurable: true,
      value: () => ({ inverse: () => ({}) }),
    })
    Object.defineProperty(node, 'ownerSVGElement', {
      configurable: true,
      value: svg,
    })
    Object.defineProperty(node, 'setPointerCapture', {
      configurable: true,
      value: vi.fn(),
    })
  }

  function pointerEvent(type: string, init: { clientX: number; clientY: number; pointerId?: number; button?: number; buttons?: number; pointerType?: string }) {
    const event = new dom.window.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: init.clientX,
      clientY: init.clientY,
      button: init.button ?? 0,
      buttons: init.buttons ?? 1,
    })
    Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 })
    Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'mouse' })
    return event
  }

  function createFrameQueue() {
    let nextId = 1
    const pending = new Map<number, FrameRequestCallback>()
    const request = vi.fn((callback: FrameRequestCallback) => {
      const id = nextId++
      pending.set(id, callback)
      return id
    })
    const cancel = vi.fn((id: number) => {
      pending.delete(id)
    })
    vi.stubGlobal('requestAnimationFrame', request)
    vi.stubGlobal('cancelAnimationFrame', cancel)
    return {
      request,
      cancel,
      pending,
      flush: async () => {
        const callbacks = [...pending.values()]
        pending.clear()
        await act(async () => {
          for (const cb of callbacks) cb(16.67)
        })
      },
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.stubGlobal('window', dom.window)
    vi.stubGlobal('document', dom.window.document)
    vi.stubGlobal('navigator', dom.window.navigator)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  })

  it('coalesces 30 rapid pointermove events into one preview update and settles once on pointerup with exact routeDiagram parity', async () => {
    const frames = createFrameQueue()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={dragDiagram} lookup={lookup} setInput={vi.fn()} t={t} />))

    const svg = document.querySelector<SVGSVGElement>('svg.dvui-flow-svg')!
    const nodeA = document.querySelector<SVGGElement>('.dvui-flow-node[data-id="a"]')!
    installPointerGeometry(svg, nodeA)

    const initialViewBox = svg.getAttribute('viewBox')
    const initialEdgePaths = () => Array.from(svg.querySelectorAll<SVGPathElement>('path.dvui-flow-link'), el => el.getAttribute('d'))
    const beforePaths = initialEdgePaths()

    vi.mocked(routeDiagram).mockClear()
    vi.mocked(routeDragPreview).mockClear()

    await act(async () => {
      nodeA.dispatchEvent(pointerEvent('pointerdown', { clientX: 100, clientY: 50, pointerId: 7, button: 0, buttons: 1 }))
      for (let i = 1; i <= 30; i++) {
        nodeA.dispatchEvent(pointerEvent('pointermove', { clientX: 100 + i * 3, clientY: 50 + i * 2, pointerId: 7, buttons: 1 }))
      }
    })

    // 30 rapid pointermoves within one frame schedule at most one rAF and zero full routeDiagram calls.
    expect(frames.request).toHaveBeenCalledTimes(1)
    expect(routeDiagram).not.toHaveBeenCalled()
    expect(routeDragPreview).not.toHaveBeenCalled()

    const graph = flowGraph(dragDiagram)
    const originA = graph.nodes.find(n => n.id === 'a')!
    const expectedPos = { x: originA.x + 90, y: originA.y + 60 }

    // Flushing the single animation frame applies one preview update for the latest coordinates.
    await frames.flush()
    expect(routeDiagram).not.toHaveBeenCalled()
    expect(routeDragPreview).toHaveBeenCalledTimes(1)
    expect(routeDragPreview).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'a', expectedPos)
    expect(nodeA.getAttribute('transform')).toBe('translate(' + expectedPos.x + ' ' + expectedPos.y + ')')

    // Viewport stays locked during active drag, incident edges update, non-incident edges stay unchanged.
    expect(svg.getAttribute('viewBox')).toBe(initialViewBox)
    const previewPaths = initialEdgePaths()
    expect(previewPaths[0]).not.toBe(beforePaths[0]) // e-ab (incident to a)
    expect(previewPaths[1]).not.toBe(beforePaths[1]) // e-ac (incident to a)
    expect(previewPaths[2]).toBe(beforePaths[2])     // e-bd (non-incident)
    expect(previewPaths[3]).toBe(beforePaths[3])     // e-cd (non-incident)

    // Releasing the pointer settles via routeDiagram exactly once for the final coordinates.
    await act(async () => {
      nodeA.dispatchEvent(pointerEvent('pointerup', { clientX: 190, clientY: 110, pointerId: 7, buttons: 0 }))
      nodeA.dispatchEvent(pointerEvent('lostpointercapture', { clientX: 190, clientY: 110, pointerId: 7, buttons: 0 }))
    })

    expect(routeDiagram).toHaveBeenCalledTimes(1)

    // Final SVG nodes, edges, labels, and bounds match routeDiagram(graph, finalMoved) identically.
    const expected = routeDiagram(graph, new Map([['a', expectedPos]]))

    expect(svg.getAttribute('viewBox')).toBe([expected.bounds.x, expected.bounds.y, expected.bounds.width, expected.bounds.height].join(' '))
    const actualTransforms = Array.from(svg.querySelectorAll<SVGGElement>('.dvui-flow-node'), el => el.getAttribute('transform'))
    expect(actualTransforms).toEqual(expected.nodes.map(n => 'translate(' + n.x + ' ' + n.y + ')'))
    expect(initialEdgePaths()).toEqual(expected.edges.map(e => e.path))
    const actualLabelRects = Array.from(svg.querySelectorAll<SVGRectElement>('.dvui-flow-edge-label rect'), el => ({
      x: Number(el.getAttribute('x')),
      y: Number(el.getAttribute('y')),
      width: Number(el.getAttribute('width')),
      height: Number(el.getAttribute('height')),
    }))
    expect(actualLabelRects).toEqual(expected.edges.flatMap(e => e.label ? [{
      x: e.label.x - e.label.width / 2,
      y: e.label.y - e.label.height / 2,
      width: e.label.width,
      height: e.label.height,
    }] : []))

    await act(async () => root.unmount())
  })

  it('does not reroute on simple clicks or movements under the 4px threshold', async () => {
    const frames = createFrameQueue()
    const setInput = vi.fn()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={dragDiagram} lookup={lookup} setInput={setInput} t={t} />))

    const svg = document.querySelector<SVGSVGElement>('svg.dvui-flow-svg')!
    const nodeA = document.querySelector<SVGGElement>('.dvui-flow-node[data-id="a"]')!
    installPointerGeometry(svg, nodeA)

    vi.mocked(routeDiagram).mockClear()
    vi.mocked(routeDragPreview).mockClear()

    await act(async () => {
      nodeA.dispatchEvent(pointerEvent('pointerdown', { clientX: 50, clientY: 50, pointerId: 3, button: 0, buttons: 1 }))
      nodeA.dispatchEvent(pointerEvent('pointermove', { clientX: 52, clientY: 51, pointerId: 3, buttons: 1 }))
      nodeA.dispatchEvent(pointerEvent('pointerup', { clientX: 52, clientY: 51, pointerId: 3, buttons: 0 }))
      nodeA.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })

    expect(frames.request).not.toHaveBeenCalled()
    expect(routeDiagram).not.toHaveBeenCalled()
    expect(routeDragPreview).not.toHaveBeenCalled()
    expect(setInput).toHaveBeenCalledWith('drag-test', 'a')

    await act(async () => root.unmount())
  })

  it('cancels pending animation frames cleanly on cancelDrag and unmount without stale updates', async () => {
    const frames = createFrameQueue()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={dragDiagram} lookup={lookup} setInput={vi.fn()} t={t} />))

    const svg = document.querySelector<SVGSVGElement>('svg.dvui-flow-svg')!
    const nodeA = document.querySelector<SVGGElement>('.dvui-flow-node[data-id="a"]')!
    installPointerGeometry(svg, nodeA)

    vi.mocked(routeDiagram).mockClear()
    vi.mocked(routeDragPreview).mockClear()

    // Start dragging, then lose primary mouse button (buttons === 0) before rAF fires.
    await act(async () => {
      nodeA.dispatchEvent(pointerEvent('pointerdown', { clientX: 10, clientY: 10, pointerId: 9, button: 0, buttons: 1 }))
      nodeA.dispatchEvent(pointerEvent('pointermove', { clientX: 40, clientY: 40, pointerId: 9, buttons: 1 }))
      nodeA.dispatchEvent(pointerEvent('pointermove', { clientX: 45, clientY: 45, pointerId: 9, buttons: 0 }))
    })

    expect(frames.cancel).toHaveBeenCalledTimes(1)
    expect(frames.pending.size).toBe(0)
    expect(routeDiagram).not.toHaveBeenCalled()
    expect(routeDragPreview).not.toHaveBeenCalled()

    // Start another drag and unmount while rAF is pending.
    await act(async () => {
      nodeA.dispatchEvent(pointerEvent('pointerdown', { clientX: 10, clientY: 10, pointerId: 10, button: 0, buttons: 1 }))
      nodeA.dispatchEvent(pointerEvent('pointermove', { clientX: 50, clientY: 50, pointerId: 10, buttons: 1 }))
    })
    expect(frames.pending.size).toBe(1)

    await act(async () => root.unmount())
    expect(frames.cancel).toHaveBeenCalledTimes(2)
    expect(frames.pending.size).toBe(0)
  })

  it('reverts a flushed drag preview back to its pre-drag transform when cancelled', async () => {
    const frames = createFrameQueue()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={dragDiagram} lookup={lookup} setInput={vi.fn()} t={t} />))

    const svg = document.querySelector<SVGSVGElement>('svg.dvui-flow-svg')!
    const nodeA = document.querySelector<SVGGElement>('.dvui-flow-node[data-id="a"]')!
    installPointerGeometry(svg, nodeA)

    const initialTransform = nodeA.getAttribute('transform')
    const edgePaths = () => Array.from(svg.querySelectorAll<SVGPathElement>('path.dvui-flow-link'), el => el.getAttribute('d'))
    const initialPaths = edgePaths()
    const originA = flowGraph(dragDiagram).nodes.find(n => n.id === 'a')!

    vi.mocked(routeDiagram).mockClear()
    vi.mocked(routeDragPreview).mockClear()

    await act(async () => {
      nodeA.dispatchEvent(pointerEvent('pointerdown', { clientX: 10, clientY: 10, pointerId: 11, button: 0, buttons: 1 }))
      nodeA.dispatchEvent(pointerEvent('pointermove', { clientX: 70, clientY: 50, pointerId: 11, buttons: 1 }))
    })
    await frames.flush()

    expect(routeDragPreview).toHaveBeenCalledTimes(1)
    expect(nodeA.getAttribute('transform')).toBe('translate(' + (originA.x + 60) + ' ' + (originA.y + 40) + ')')
    expect(edgePaths()[0]).not.toBe(initialPaths[0])

    // Losing the primary mouse button cancels the drag and clears preview state via setPreview(null).
    await act(async () => {
      nodeA.dispatchEvent(pointerEvent('pointermove', { clientX: 75, clientY: 55, pointerId: 11, buttons: 0 }))
    })

    expect(nodeA.getAttribute('transform')).toBe(initialTransform)
    expect(edgePaths()).toEqual(initialPaths)
    expect(routeDiagram).not.toHaveBeenCalled()

    await act(async () => root.unmount())
  })

  it('keeps routeDragPreview geometry finite on zero-gap and overlapping nodes', () => {
    const graph = flowGraph(dragDiagram)
    const base = routeDiagram(graph, new Map())
    const nodeB = base.nodes.find(n => n.id === 'b')!

    for (const pos of [
      { x: nodeB.x, y: nodeB.y },                                  // exact overlap
      { x: nodeB.x - (nodeB.width + base.nodes[0]!.width) / 2, y: nodeB.y }, // zero horizontal gap
      { x: nodeB.x, y: nodeB.y - (nodeB.height + base.nodes[0]!.height) / 2 }, // zero vertical gap
      { x: Number.NaN, y: Number.POSITIVE_INFINITY },             // non-finite guard
    ]) {
      const result = routeDragPreview(graph, base, 'a', pos)
      for (const n of result.nodes) {
        expect(Number.isFinite(n.x)).toBe(true)
        expect(Number.isFinite(n.y)).toBe(true)
      }
      for (const e of result.edges) {
        expect(e.path).not.toMatch(/NaN|Infinity/)
        for (const p of e.points) {
          expect(Number.isFinite(p.x)).toBe(true)
          expect(Number.isFinite(p.y)).toBe(true)
        }
        if (e.label) {
          expect(Number.isFinite(e.label.x)).toBe(true)
          expect(Number.isFinite(e.label.y)).toBe(true)
        }
      }
    }
  })
})
