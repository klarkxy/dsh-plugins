import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ViewNode } from './contracts.ts'
import { flowGraph, routeDiagram } from './flow-diagram.ts'
import { checkShownView } from './core/index.js'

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
