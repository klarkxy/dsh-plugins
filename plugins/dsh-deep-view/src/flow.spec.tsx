import { act } from 'react'
import type { ReactNode } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ViewNode } from './contracts.ts'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

type AnyProps = Record<string, unknown> & { children?: ReactNode }
// A light React Flow double: components render as tagged divs and ReactFlow
// records its latest props so the spec can drive the controlled callbacks.
// Pure exports (applyNodeChanges/applyEdgeChanges/Position/MarkerType) stay real.
const latest = vi.hoisted(() => ({ props: undefined as AnyProps | undefined }))
vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  const ReactFlow = (props: AnyProps) => { latest.props = props; return <div data-testid="rf">{props.children}</div> }
  return {
    ...actual,
    default: ReactFlow,
    ReactFlow,
    Background: (props: AnyProps) => <div data-testid="background" />,
    Controls: (props: AnyProps) => <div data-testid="controls" data-show-zoom={String(props.showZoom)} data-show-interactive={String(props.showInteractive)} data-position={String(props.position)} />,
    MiniMap: (props: AnyProps) => <div data-testid="minimap" />,
    Handle: (props: AnyProps) => <div data-testid="handle" data-type={String(props.type)} />,
  }
})

let createRoot: typeof import('react-dom/client').createRoot
let FlowView: typeof import('./flow.tsx').FlowView
let flowGraph: typeof import('./flow.tsx').flowGraph
let applyFlowNodeChanges: typeof import('./flow.tsx').applyFlowNodeChanges
let applyFlowEdgeChanges: typeof import('./flow.tsx').applyFlowEdgeChanges
let selectedFlowNodeId: typeof import('./flow.tsx').selectedFlowNodeId
let FlowAskContext: typeof import('./flow.tsx').FlowAskContext
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ FlowView, flowGraph, applyFlowNodeChanges, applyFlowEdgeChanges, selectedFlowNodeId, FlowAskContext } = await import('./flow.tsx'))
})
afterEach(() => { latest.props = undefined; document.body.innerHTML = '<div id="root"></div>' })

const t = (key: string) => key
const lookup = () => undefined
const view: ViewNode = { type: 'flow', id: 'pick', nodes: [
  { id: 'a', label: 'Alpha', detail: 'starts the run', x: 0, y: 0, tone: 'accent' },
  { id: 'b', label: 'Beta', x: 240, y: 60, tone: 'warn' },
  { id: 'c', label: 'Gamma', x: 480, y: 120 },
], edges: [
  { id: 'e1', source: 'a', target: 'b', label: 'next' },
  { id: 'e2', source: 'b', target: 'c' },
] }

describe('flowGraph mapping', () => {
  it('maps nodes to the closed dvui type with tone classes and no connect/delete', () => {
    const { nodes } = flowGraph(view)
    expect(nodes).toHaveLength(3)
    expect(nodes[0]).toMatchObject({ id: 'a', type: 'dvui-flow-node', position: { x: 0, y: 0 }, connectable: false, deletable: false })
    expect(nodes[0].data).toEqual({ label: 'Alpha', detail: 'starts the run', tone: 'accent', emphasis: false, entrance: 0 })
    expect(nodes[1].data.tone).toBe('warn')
    expect(nodes[2].data).toMatchObject({ label: 'Gamma', detail: '', tone: 'neutral' })
  })
  it('maps edges to smoothstep arrows that cannot be selected, deleted or reconnected', () => {
    const { edges } = flowGraph(view)
    expect(edges).toHaveLength(2)
    expect(edges[0]).toMatchObject({ id: 'e1', type: 'dvui-flow-edge', source: 'a', target: 'b', label: 'next', selectable: false, deletable: false, reconnectable: false })
    expect((edges[0].markerEnd as never as { type: string }).type).toBe('arrowclosed')
    expect(edges[0].data).toEqual({ tone: 'neutral', style: 'solid', flow: 'none', width: 2 })
  })

  it('passes edge tone/style/flow and node emphasis through with defaults', () => {
    const graph = flowGraph({ type: 'flow', nodes: [
      { id: 'a', label: 'A', x: 0, y: 0, emphasis: true },
      { id: 'b', label: 'B', x: 100, y: 0 },
    ], edges: [{ source: 'a', target: 'b', tone: 'warn', style: 'dashed', flow: 'forward' }] })
    expect(graph.nodes[0].className).toContain('dvui-flow-emphasis')
    expect(graph.edges[0].data).toEqual({ tone: 'warn', style: 'dashed', flow: 'forward', width: 2 })
  })
  it('clamps the edge width and maps group boxes to non-interactive frames', () => {
    const graph = flowGraph({ type: 'flow', id: 'pick', nodes: [{ id: 'a', label: 'A', x: 0, y: 0 }, { id: 'b', label: 'B', x: 240, y: 0 }],
      edges: [{ source: 'a', target: 'b', width: 9 }, { source: 'b', target: 'a', width: 0.2 }],
      groups: [{ id: 'core', label: 'Core', x: -20, y: -20, width: 400, height: 120 }, { id: 'loose', label: 'Loose' }] } as unknown as ViewNode)
    expect(graph.edges[0].data?.width).toBe(6)
    expect(graph.edges[1].data?.width).toBe(1)
    expect(graph.groups).toHaveLength(1)
    expect(graph.groups[0]).toMatchObject({ id: 'group:core', type: 'dvui-flow-group', className: 'dvui-flow-group', position: { x: -20, y: -20 }, selectable: false, draggable: false, zIndex: -1 })
    expect(graph.groups[0].data).toEqual({ label: 'Core' })
  })

  it('sanitizes malformed input: unknown tones, missing coords and dangling edges', () => {
    const graph = flowGraph({ type: 'flow', nodes: [
      { id: 'a', label: 'A', x: Number.NaN, y: 0, tone: 'hotpink' as 'neutral' },
      { id: 'a', label: 'Dupe', x: 10, y: 10 },
      { id: '', label: 'No id', x: 0, y: 0 },
      { id: 'b', label: 'B', x: 5, y: 5 },
    ], edges: [
      { id: 'ok', source: 'a', target: 'b' },
      { id: 'gone', source: 'a', target: 'missing' },
      { id: 'both', source: 'x', target: 'y' },
    ] })
    expect(graph.nodes.map(item => item.id)).toEqual(['a', 'b'])
    expect(graph.nodes[0].data.tone).toBe('neutral')
    expect(graph.nodes[0].position).toEqual({ x: 0, y: 0 })
    expect(graph.edges.map(item => item.id)).toEqual(['ok'])
  })
})

describe('controlled change helpers', () => {
  it('applies select and drag changes but refuses removals', () => {
    const { nodes } = flowGraph(view)
    const selected = applyFlowNodeChanges(nodes, [{ id: 'a', type: 'select', selected: true }])
    expect(selectedFlowNodeId(selected)).toBe('a')
    const moved = applyFlowNodeChanges(selected, [{ id: 'a', type: 'position', position: { x: 30, y: 40 }, positionAbsolute: { x: 30, y: 40 }, dragging: true }])
    expect(moved[0].position).toEqual({ x: 30, y: 40 })
    const refused = applyFlowNodeChanges(moved, [{ id: 'a', type: 'remove' }])
    expect(refused.map(item => item.id)).toEqual(['a', 'b', 'c'])
  })
  it('keeps edges identical when a delete change arrives', () => {
    const { edges } = flowGraph(view)
    const refused = applyFlowEdgeChanges(edges, [{ id: 'e1', type: 'remove' }])
    expect(refused.map(item => item.id)).toEqual(['e1', 'e2'])
  })
})

describe('FlowView selection', () => {
  it('renders the graph, disables mutations and shows an empty selection hint', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={view} lookup={lookup} setInput={vi.fn()} t={t} />))
    const props = latest.props!
    expect(props.nodes).toHaveLength(3)
    expect(props.edges).toHaveLength(2)
    expect(props.nodesConnectable).toBe(false)
    expect(props.edgesReconnectable).toBe(false)
    expect(props.deleteKeyCode).toBeNull()
    expect(props.elementsSelectable).toBe(true)
    expect(props.nodesDraggable).toBe(true)
    expect(props.proOptions?.hideAttribution).not.toBe(true)
    expect(document.body.textContent).toContain('Select a node')
    expect(document.body.textContent).not.toContain('starts the run')
    await act(async () => root.unmount())
  })
  it('passes group frames to the canvas without making them selectable', async () => {
    const grouped = { type: 'flow', id: 'pick', nodes: [{ id: 'a', label: 'Alpha', x: 0, y: 0 }], edges: [],
      groups: [{ id: 'core', label: 'Core', x: -20, y: -20, width: 300, height: 120 }] } as unknown as ViewNode
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={grouped} lookup={lookup} setInput={vi.fn()} t={t} />))
    const nodes = latest.props!.nodes as { id: string; type?: string; selectable?: boolean }[]
    expect(nodes.map(item => item.id)).toEqual(['group:core', 'a'])
    expect(nodes[0]).toMatchObject({ type: 'dvui-flow-group', selectable: false })
    await act(async () => root.unmount())
  })

  it('publishes the selected node id and shows its label and detail', async () => {
    const root = createRoot(document.getElementById('root')!)
    const setInput = vi.fn()
    await act(async () => root.render(<FlowView node={view} lookup={lookup} setInput={setInput} t={t} />))
    const graph = { nodes: flowGraph(view).nodes.map(item => ({ ...item, selected: true })), edges: [] }
    await act(async () => { latest.props!.onNodesChange?.([{ id: 'a', type: 'select', selected: true }]) })
    await act(async () => { latest.props!.onSelectionChange?.({ nodes: [graph.nodes[0]], edges: [] }) })
    expect(setInput).toHaveBeenCalledWith('pick', 'a')
    const detail = document.querySelector('.dvui-flow-selection')!
    expect(detail.textContent).toContain('Alpha')
    expect(detail.textContent).toContain('starts the run')
    expect(detail.querySelector('.dvui-flow-detail')?.getAttribute('data-tone')).toBe('accent')
    await act(async () => root.unmount())
  })
  it('clears the binding when the selection empties and re-binds when a node disappears', async () => {
    const root = createRoot(document.getElementById('root')!)
    const setInput = vi.fn()
    await act(async () => root.render(<FlowView node={view} lookup={lookup} setInput={setInput} t={t} />))
    const graph = { nodes: flowGraph(view).nodes.map(item => ({ ...item, selected: true })), edges: [] }
    await act(async () => { latest.props!.onSelectionChange?.({ nodes: [graph.nodes[0]], edges: [] }) })
    expect(setInput).toHaveBeenLastCalledWith('pick', 'a')
    await act(async () => { latest.props!.onSelectionChange?.({ nodes: [], edges: [] }) })
    expect(setInput).toHaveBeenLastCalledWith('pick', '')
    // Select again, then swap the model payload so the picked id vanishes.
    await act(async () => { latest.props!.onSelectionChange?.({ nodes: [graph.nodes[0]], edges: [] }) })
    const next: ViewNode = { type: 'flow', id: 'pick', nodes: [{ id: 'b', label: 'Beta', x: 0, y: 0 }], edges: [] }
    await act(async () => root.render(<FlowView node={next} lookup={lookup} setInput={setInput} t={t} />))
    expect(setInput).toHaveBeenLastCalledWith('pick', '')
    expect(document.body.textContent).toContain('Select a node')
    await act(async () => root.unmount())
  })

  it('always renders Controls for fit-view but hides zoom buttons under six nodes, and shows the automatic legend only for multiple tones', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={view} lookup={lookup} setInput={vi.fn()} t={t} />))
    const controls = document.querySelector('[data-testid="controls"]')
    expect(controls).not.toBeNull()
    expect(controls?.getAttribute('data-show-zoom')).toBe('false')
    expect(controls?.getAttribute('data-show-interactive')).toBe('false')
    expect(document.querySelector('.dvui-flow-legend')).not.toBeNull()
    const oneTone: ViewNode = { type: 'flow', nodes: [{ id: 'a', label: 'A', x: 0, y: 0 }, { id: 'b', label: 'B', x: 100, y: 0 }], edges: [] }
    await act(async () => root.render(<FlowView node={oneTone} lookup={lookup} setInput={vi.fn()} t={t} />))
    expect(document.querySelector('.dvui-flow-legend')).toBeNull()
    await act(async () => root.unmount())
  })
  it('shows the zoom buttons at six nodes', async () => {
    const many: ViewNode = { type: 'flow', nodes: Array.from({ length: 6 }, (_, index) => ({ id: `n${index}`, label: `N${index}`, x: index * 80, y: 0 })), edges: [] }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={many} lookup={lookup} setInput={vi.fn()} t={t} />))
    expect(document.querySelector('[data-testid="controls"]')?.getAttribute('data-show-zoom')).toBe('true')
    await act(async () => root.unmount())
  })

  it('focuses exactly the hovered node, its connected edges and neighbour nodes', async () => {
    const focusView: ViewNode = { type: 'flow', id: 'pick', nodes: [
      { id: 'a', label: 'A', x: 0, y: 0 }, { id: 'b', label: 'B', x: 100, y: 0 },
      { id: 'c', label: 'C', x: 200, y: 0 }, { id: 'd', label: 'D', x: 300, y: 0 },
    ], edges: [
      { id: 'ab', source: 'a', target: 'b' }, { id: 'bc', source: 'b', target: 'c' }, { id: 'cd', source: 'c', target: 'd' },
    ] }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={focusView} lookup={lookup} setInput={vi.fn()} t={t} />))
    expect(document.querySelector('.dvui-flow')?.getAttribute('data-focus')).toBeNull()
    await act(async () => { latest.props!.onNodeMouseEnter?.({}, { id: 'b' }) })
    expect(document.querySelector('.dvui-flow')?.getAttribute('data-focus')).toBe('b')
    const nodes = latest.props!.nodes as { id: string; className?: string }[]
    expect(nodes.filter(item => item.className?.includes('dvui-flow-related')).map(item => item.id)).toEqual(['a', 'b', 'c'])
    expect(nodes.find(item => item.id === 'd')?.className).toContain('dvui-flow-dim')
    const edges = latest.props!.edges as { id: string; className?: string; data?: { focus?: string } }[]
    expect(edges.filter(item => item.className?.includes('dvui-flow-related')).map(item => item.id)).toEqual(['ab', 'bc'])
    expect(edges.find(item => item.id === 'cd')?.className).toContain('dvui-flow-dim')
    expect(edges.find(item => item.id === 'ab')?.data?.focus).toBe('related')
    expect(edges.find(item => item.id === 'bc')?.data?.focus).toBe('related')
    expect(edges.find(item => item.id === 'cd')?.data?.focus).toBe('dim')
    await act(async () => { latest.props!.onNodeMouseLeave?.() })
    expect(document.querySelector('.dvui-flow')?.getAttribute('data-focus')).toBeNull()
    await act(async () => { latest.props!.onNodesChange?.([{ id: 'b', type: 'select', selected: true }]) })
    await act(async () => { latest.props!.onSelectionChange?.({ nodes: [{ ...nodes[1], selected: true }], edges: [] }) })
    expect(document.querySelector('.dvui-flow')?.getAttribute('data-focus')).toBe('b')
    expect((latest.props!.nodes as { id: string; className?: string }[]).filter(item => item.className?.includes('dvui-flow-related')).map(item => item.id)).toEqual(['a', 'b', 'c'])
    await act(async () => root.unmount())
  })

  it('clears hover dimming when the hovered node disappears from a new snapshot', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<FlowView node={view} lookup={lookup} setInput={vi.fn()} t={t} />))
    await act(async () => { latest.props!.onNodeMouseEnter?.({}, { id: 'b' }) })
    expect(document.querySelector('.dvui-flow')?.getAttribute('data-focus')).toBe('b')
    const next: ViewNode = { type: 'flow', id: 'pick', nodes: [
      { id: 'x', label: 'X', x: 0, y: 0 }, { id: 'y', label: 'Y', x: 100, y: 0 },
    ], edges: [{ id: 'xy', source: 'x', target: 'y' }] }
    await act(async () => root.render(<FlowView node={next} lookup={lookup} setInput={vi.fn()} t={t} />))
    expect(document.querySelector('.dvui-flow')?.getAttribute('data-focus')).toBeNull()
    const nodes = latest.props!.nodes as { id: string; className?: string }[]
    expect(nodes.every(item => !item.className?.includes('dvui-flow-dim'))).toBe(true)
    await act(async () => root.unmount())
  })

  it('draws marching dashes on flowing edges and omits SMIL motion under reduced motion', async () => {
    const { Position } = await import('@xyflow/react')
    const root = createRoot(document.getElementById('root')!)
    const flowing: ViewNode = { type: 'flow', nodes: [
      { id: 'a', label: 'A', x: 0, y: 0 }, { id: 'b', label: 'B', x: 100, y: 0 },
    ], edges: [{ id: 'ab', source: 'a', target: 'b', flow: 'forward', style: 'dashed' }] }
    await act(async () => root.render(<FlowView node={flowing} lookup={lookup} setInput={vi.fn()} t={t} />))
    const Edge = latest.props!.edgeTypes['dvui-flow-edge'] as (props: Record<string, unknown>) => ReactNode
    const mount = document.createElement('div')
    document.body.appendChild(mount)
    const edgeRoot = createRoot(mount)
    const edgeProps = {
      id: 'ab', sourceX: 0, sourceY: 0, targetX: 120, targetY: 0,
      sourcePosition: Position.Right, targetPosition: Position.Left,
      data: { tone: 'accent', style: 'dashed', flow: 'forward' },
    }
    await act(async () => edgeRoot.render(<svg><Edge {...edgeProps} /></svg>))
    expect(mount.querySelector('animateMotion')).not.toBeNull()
    expect(mount.querySelector('.dvui-flow-dash')).not.toBeNull()
    expect(mount.querySelector('.dvui-flow-beam')).not.toBeNull()
    await act(async () => edgeRoot.render(null))
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: String(query).includes('prefers-reduced-motion'),
      addEventListener() {},
      removeEventListener() {},
    }))
    await act(async () => edgeRoot.render(<svg><Edge {...edgeProps} /></svg>))
    expect(mount.querySelector('animateMotion')).toBeNull()
    expect(mount.querySelector('.dvui-flow-beam')).toBeNull()
    expect(mount.querySelector('.dvui-flow-dash')).toBeNull()
    vi.unstubAllGlobals()
    vi.stubGlobal('window', dom.window)
    vi.stubGlobal('document', dom.window.document)
    vi.stubGlobal('navigator', dom.window.navigator)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    await act(async () => { edgeRoot.unmount(); root.unmount() })
  })

  it('asks about a node from its own button and from the selected-node panel', async () => {
    const root = createRoot(document.getElementById('root')!)
    const ask = vi.fn()
    const tt = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    await act(async () => root.render(<FlowView node={view} lookup={lookup} setInput={vi.fn()} t={tt} ask={ask} />))
    // Nothing is selected yet: the panel carries no entry and keeps its hint.
    expect(document.querySelector('.dvui-flow-selection .dvui-ask')).toBeNull()
    expect(document.body.textContent).toContain('Select a node')
    // The closed node type reads the handler through context, so render it directly.
    const Node = latest.props!.nodeTypes['dvui-flow-node'] as (props: { data: Record<string, unknown> }) => ReactNode
    const mount = document.createElement('div')
    document.body.appendChild(mount)
    const nodeRoot = createRoot(mount)
    const data = { label: 'Alpha', detail: 'starts the run', tone: 'accent', emphasis: false, entrance: 0 }
    await act(async () => nodeRoot.render(<FlowAskContext.Provider value={{ ask, t: tt }}><Node data={data} /></FlowAskContext.Provider>))
    const button = mount.querySelector('.dvui-ask') as HTMLButtonElement
    expect(button.getAttribute('aria-label')).toBe('Ask about Alpha')
    // React Flow skips drag and selection for a target inside the nodrag class.
    expect(button.closest('.nodrag')).not.toBeNull()
    await act(async () => button.click())
    expect(ask).toHaveBeenCalledWith({ label: 'Alpha', detail: 'starts the run' })
    await act(async () => nodeRoot.render(<FlowAskContext.Provider value={{ ask: undefined, t: tt }}><Node data={data} /></FlowAskContext.Provider>))
    expect(mount.querySelector('.dvui-ask')).toBeNull()
    await act(async () => nodeRoot.unmount())
    // Selecting a node adds the same entry beside its detail.
    const graph = flowGraph(view).nodes
    await act(async () => { latest.props!.onNodesChange?.([{ id: 'a', type: 'select', selected: true }]) })
    await act(async () => { latest.props!.onSelectionChange?.({ nodes: [graph[0]], edges: [] }) })
    const panel = document.querySelector('.dvui-flow-selection .dvui-ask') as HTMLButtonElement
    expect(panel.getAttribute('aria-label')).toBe('Ask about Alpha')
    await act(async () => panel.click())
    expect(ask).toHaveBeenLastCalledWith({ label: 'Alpha', detail: 'starts the run' })
    await act(async () => root.unmount())
  })
})
