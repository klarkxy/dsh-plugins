// Node graph view on @xyflow/react (MIT). Read-only canvas: users pan, zoom,
// drag nodes into a layout and select one node; models cannot connect, delete
// or bring their own node components, so every control that could mutate the
// model-supplied topology stays disabled or filtered out below.
import { createContext, memo, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ReactFlow, Background, Controls, MiniMap, Handle, Position, MarkerType,
  BaseEdge, EdgeLabelRenderer, getSmoothStepPath,
  applyEdgeChanges, applyNodeChanges,
} from '@xyflow/react'
import type {
  Edge, EdgeChange, EdgeProps, Node, NodeChange, NodeProps, OnSelectionChangeFunc, ReactFlowInstance,
} from '@xyflow/react'
import { asText } from './core/index.js'
import type { FlowGroup, ViewNode } from './contracts.ts'
import type { RichNodeProps } from './rich-types.ts'
import { AskButton } from './ask.tsx'
import type { AskHandler } from './followup.ts'
import { english, type ViewT } from './ui.tsx'
import { ViewportControls } from './viz-a11y.tsx'

export type FlowTone = 'neutral' | 'accent' | 'success' | 'warn' | 'bad'
export type FlowNodeData = { label: string; detail: string; tone: FlowTone; emphasis: boolean; entrance: number }
export type FlowEdgeData = { tone: FlowTone; style: 'solid' | 'dashed' | 'dotted'; flow: 'forward' | 'reverse' | 'none'; width: number; focus?: 'related' | 'dim' }
/** A group box: a non-interactive frame drawn behind its member nodes. */
export type FlowGroupNode = Node<{ label: string }>
export type FlowGraphNode = Node<FlowNodeData>
export type FlowGraphEdge = Edge<FlowEdgeData>

const FLOW_NODE_TYPE = 'dvui-flow-node'
const FLOW_GROUP_TYPE = 'dvui-flow-group'
/** An edge is 2px unless the model asks for 1 to 6. */
export const flowEdgeWidth = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? Math.min(6, Math.max(1, value)) : 2
const TONE_SET = new Set<FlowTone>(['neutral', 'accent', 'success', 'warn', 'bad'])
const NODE_CHANGES: readonly NodeChange['type'][] = ['dimensions', 'position', 'select']
const EDGE_CHANGES: readonly EdgeChange['type'][] = ['select']
const FIT_VIEW_OPTIONS = { padding: 0.22 }
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : 0
export const flowToneOf = (tone: unknown): FlowTone => TONE_SET.has(tone as FlowTone) ? tone as FlowTone : 'neutral'
/** First selected node id; the canvas never produces a multi-node selection. */
export const selectedFlowNodeId = (nodes: readonly FlowGraphNode[]) => nodes.find(item => item.selected === true)?.id ?? ''
/** Node-level ask channel: the node type is registered once, so the handler reaches it through context. */
export type FlowAsk = { ask: AskHandler | undefined; t: ViewT }
export const FlowAskContext = createContext<FlowAsk | undefined>(undefined)

function edgeHandles(sourcePos: { x: number; y: number } | undefined, targetPos: { x: number; y: number } | undefined): { sourceHandle: string; targetHandle: string } {
  if (!sourcePos || !targetPos) return { sourceHandle: 's-right', targetHandle: 't-left' }
  const dx = targetPos.x - sourcePos.x
  const dy = targetPos.y - sourcePos.y
  if (Math.abs(dy) > Math.abs(dx) * 1.15) {
    return dy >= 0
      ? { sourceHandle: 's-bottom', targetHandle: 't-top' }
      : { sourceHandle: 's-top', targetHandle: 't-bottom' }
  }
  return dx >= 0
    ? { sourceHandle: 's-right', targetHandle: 't-left' }
    : { sourceHandle: 's-left', targetHandle: 't-right' }
}

export function flowGraph(node: ViewNode, selectedId?: unknown): { nodes: FlowGraphNode[]; edges: FlowGraphEdge[]; groups: FlowGroupNode[] } {
  const positionById = new Map<string, { x: number; y: number }>()
  const rawNodes = Array.isArray(node.nodes) ? node.nodes : []
  const selected = typeof selectedId === 'string' && selectedId !== '' ? selectedId : ''
  const nodes: FlowGraphNode[] = []
  for (let i = 0; i < rawNodes.length; i++) {
    const item = rawNodes[i]
    if (item === null || typeof item !== 'object') continue
    const id = asText(item.id)
    if (id === '' || positionById.has(id)) continue
    const tone = flowToneOf(item.tone)
    const emphasis = item.emphasis === true
    const position = { x: finite(item.x), y: finite(item.y) }
    positionById.set(id, position)
    nodes.push({
      id,
      type: FLOW_NODE_TYPE,
      position,
      data: { label: asText(item.label), detail: item.detail === undefined ? '' : asText(item.detail), tone, emphasis, entrance: i },
      className: emphasis ? `dvui-flow-tone-${tone} dvui-flow-emphasis` : `dvui-flow-tone-${tone}`,
      connectable: false,
      deletable: false,
      selected: selected !== '' && id === selected,
    })
  }
  const rawEdges = Array.isArray(node.edges) ? node.edges : []
  const edges: FlowGraphEdge[] = []
  let validEdgeIndex = 0
  for (let i = 0; i < rawEdges.length; i++) {
    const item = rawEdges[i]
    if (item === null || typeof item !== 'object') continue
    const index = validEdgeIndex++
    const source = asText(item.source)
    if (source === '') continue
    const sourcePos = positionById.get(source)
    if (sourcePos === undefined) continue
    const target = asText(item.target)
    if (target === '') continue
    const targetPos = positionById.get(target)
    if (targetPos === undefined) continue
    const handles = edgeHandles(sourcePos, targetPos)
    const tone = flowToneOf(item.tone)
    const cssTone = tone === 'success' ? 'good' : tone
    edges.push({
      id: asText(item.id) || `${source}→${target}#${index}`,
      type: 'dvui-flow-edge' as const,
      source,
      target,
      sourceHandle: handles.sourceHandle,
      targetHandle: handles.targetHandle,
      label: item.label === undefined ? undefined : asText(item.label),
      data: {
        tone,
        style: item.style === 'dashed' || item.style === 'dotted' ? item.style : 'solid',
        flow: item.flow === 'forward' || item.flow === 'reverse' ? item.flow : 'none',
        width: flowEdgeWidth(item.width),
      },
      className: `dvui-flow-edge dvui-flow-edge-${tone}`,
      selectable: false,
      deletable: false,
      reconnectable: false,
      focusable: false,
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: `var(--dvui-${cssTone}-fg)` },
    })
  }
  const rawGroups = Array.isArray(node.groups) ? node.groups : []
  const groups: FlowGroupNode[] = []
  for (let i = 0; i < rawGroups.length; i++) {
    const group = rawGroups[i]
    if (group === null || typeof group !== 'object'
      || typeof group.id !== 'string'
      || typeof group.x !== 'number' || !Number.isFinite(group.x)
      || typeof group.y !== 'number' || !Number.isFinite(group.y)
      || typeof group.width !== 'number' || typeof group.height !== 'number') continue
    const box = group as FlowGroup & { x: number; y: number; width: number; height: number }
    groups.push({
      id: `group:${box.id}`,
      type: FLOW_GROUP_TYPE,
      className: 'dvui-flow-group',
      position: { x: box.x, y: box.y },
      style: { width: box.width, height: box.height },
      data: { label: asText(box.label) },
      connectable: false,
      deletable: false,
      selectable: false,
      draggable: false,
      focusable: false,
      zIndex: -1,
    })
  }
  return { nodes, edges, groups }
}
/** Drag/select/dimension changes only: remove/add/replace never reach the state. */
export function applyFlowNodeChanges(nodes: readonly FlowGraphNode[], changes: readonly NodeChange<FlowGraphNode>[]) {
  return applyNodeChanges(changes.filter(change => NODE_CHANGES.includes(change.type)), [...nodes])
}
export function applyFlowEdgeChanges(edges: readonly FlowGraphEdge[], changes: readonly EdgeChange<FlowGraphEdge>[]) {
  return applyEdgeChanges(changes.filter(change => EDGE_CHANGES.includes(change.type)), [...edges])
}

// One closed node type, registered once so React Flow never unmounts nodes when
// FlowView re-renders.
const DvuiFlowNode = memo(function DvuiFlowNode({ data }: NodeProps<FlowGraphNode>) {
  const followup = useContext(FlowAskContext)
  return <div className="dvui-flow-node-body" style={{ animationDelay: `${Math.min(data.entrance, 8) * 45}ms` }}>
    <span className="dvui-flow-node-label">{data.label}</span>
    {data.detail !== '' ? <span className="dvui-flow-node-detail">{data.detail}</span> : null}
    {followup?.ask ? <span className="dvui-flow-ask nodrag" onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      <AskButton ask={followup.ask} element={{ label: data.label, detail: data.detail }} t={followup.t} />
    </span> : null}
    <Handle id="t-left" type="target" position={Position.Left} isConnectable={false} />
    <Handle id="t-top" type="target" position={Position.Top} isConnectable={false} />
    <Handle id="t-right" type="target" position={Position.Right} isConnectable={false} />
    <Handle id="t-bottom" type="target" position={Position.Bottom} isConnectable={false} />
    <Handle id="s-right" type="source" position={Position.Right} isConnectable={false} />
    <Handle id="s-bottom" type="source" position={Position.Bottom} isConnectable={false} />
    <Handle id="s-left" type="source" position={Position.Left} isConnectable={false} />
    <Handle id="s-top" type="source" position={Position.Top} isConnectable={false} />
  </div>
})
const DvuiFlowGroup = memo(function DvuiFlowGroup({ data }: NodeProps<FlowGroupNode>) {
  return <div className="dvui-flow-group-box"><span className="dvui-flow-group-label">{data.label}</span></div>
})
const NODE_TYPES = { [FLOW_NODE_TYPE]: DvuiFlowNode, [FLOW_GROUP_TYPE]: DvuiFlowGroup }

type ReducedMotionStore = {
  query: MediaQueryList
  listeners: Set<() => void>
  attached: boolean
  onChange: () => void
}
const reducedMotionStores = new WeakMap<typeof matchMedia, ReducedMotionStore>()

function getReducedMotionStore(): ReducedMotionStore | undefined {
  if (typeof matchMedia !== 'function') return undefined
  let store = reducedMotionStores.get(matchMedia)
  if (store === undefined) {
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    if (!query) return undefined
    const listeners = new Set<() => void>()
    store = {
      query,
      listeners,
      attached: false,
      onChange: () => { for (const listener of listeners) listener() },
    }
    reducedMotionStores.set(matchMedia, store)
  }
  return store
}

// SMIL animateMotion ignores the CSS reduced-motion rules, so the beam and the
// travelling dot are left out of the tree entirely when the user asks for less.
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => getReducedMotionStore()?.query.matches === true)
  useEffect(() => {
    const store = getReducedMotionStore()
    if (store === undefined) return undefined
    const update = () => setReduced(store.query.matches === true)
    update()
    store.listeners.add(update)
    if (!store.attached) {
      store.query.addEventListener?.('change', store.onChange)
      store.attached = true
    }
    return () => {
      store.listeners.delete(update)
      if (store.listeners.size === 0 && store.attached) {
        store.query.removeEventListener?.('change', store.onChange)
        store.attached = false
      }
    }
  }, [])
  return reduced
}

const DvuiFlowEdge = memo(function DvuiFlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, markerEnd, data }: EdgeProps<FlowGraphEdge>) {
  const [path, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 10 })
  const tone = data?.tone ?? 'neutral'
  const cssTone = tone === 'success' ? 'good' : tone
  const color = `var(--dvui-${cssTone}-fg)`
  const glow = `var(--dvui-${cssTone}-glow)`
  const reduced = usePrefersReducedMotion()
  const moving = !reduced && (data?.flow === 'forward' || data?.flow === 'reverse')
  const dash = data?.style === 'dotted' ? '2 6' : (data?.style === 'dashed' || moving) ? '7 7' : undefined
  const width = data?.width ?? 2
  const dashClass = moving ? `dvui-flow-dash${data?.flow === 'reverse' ? ' dvui-flow-reverse' : ''}` : undefined
  return <>
    {tone !== 'neutral' ? <path d={path} fill="none" stroke={color} strokeWidth={width + 5} strokeLinecap="round" opacity={0.28} style={{ filter: 'blur(3px)' }} /> : null}
    <BaseEdge id={id} path={path} markerEnd={markerEnd} className={dashClass} style={{ stroke: color, strokeWidth: width, strokeDasharray: dash, ...(moving ? { ['--dvui-dash' as string]: data?.style === 'dotted' ? 8 : 14 } : {}) }} />
    {moving ? <path className={`dvui-flow-beam${data?.flow === 'reverse' ? ' dvui-flow-reverse' : ''}`} d={path} fill="none" stroke={color} strokeWidth={width + 1.2} strokeLinecap="round" strokeDasharray="18 170" style={{ filter: `drop-shadow(0 0 5px ${glow})` }} /> : null}
    {moving ? <circle r={2} fill={color} style={{ filter: `drop-shadow(0 0 4px ${glow})` }}><animateMotion dur="2.4s" repeatCount="indefinite" path={path} keyPoints={data?.flow === 'reverse' ? '1;0' : '0;1'} keyTimes="0;1" calcMode="linear" /></circle> : null}
    {label ? <EdgeLabelRenderer><div className={`dvui-flow-edge-label${data?.focus === 'related' ? ' dvui-flow-related' : data?.focus === 'dim' ? ' dvui-flow-dim' : ''}`} style={{ transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)` }}>{label}</div></EdgeLabelRenderer> : null}
  </>
})
const EDGE_TYPES = { 'dvui-flow-edge': DvuiFlowEdge }


function flowCanvasHeight(nodes: readonly FlowGraphNode[]): number {
  if (nodes.length === 0) return 240
  const ys = nodes.map(item => item.position.y)
  const span = Math.max(...ys) - Math.min(...ys)
  return Math.min(420, Math.max(236, Math.round(span + 150)))
}

const FLOW_SUMMARY_MAX_NODES = 8
const FLOW_SUMMARY_MAX_EDGES = 12
const FLOW_SUMMARY_MAX_GROUPS = 6
const FLOW_PAN_STEP = 80
const FLOW_NUDGE_STEP = 24

/** Concise structured text summary of a flow graph for screen readers (WCAG 1.1.1 ARIA15). */
export function flowSummaryText(
  nodes: readonly FlowGraphNode[],
  edges: readonly FlowGraphEdge[],
  groups: readonly FlowGroupNode[],
  t: ViewT = english,
): string {
  const labelById = new Map(nodes.map(item => [item.id, item.data.label || item.id]))
  const parts: string[] = []
  const nodeNames = nodes.slice(0, FLOW_SUMMARY_MAX_NODES).map(item => item.data.label || item.id)
  const nodeMore = nodes.length > FLOW_SUMMARY_MAX_NODES ? `, ${t('+{n} more', { n: nodes.length - FLOW_SUMMARY_MAX_NODES })}` : ''
  parts.push(`${t('{n} nodes', { n: nodes.length })}${nodeNames.length > 0 ? ` (${nodeNames.join(', ')}${nodeMore})` : ''}`)
  if (groups.length > 0) {
    const groupNames = groups.slice(0, FLOW_SUMMARY_MAX_GROUPS).map(item => item.data.label || item.id)
    const groupMore = groups.length > FLOW_SUMMARY_MAX_GROUPS ? `, ${t('+{n} more', { n: groups.length - FLOW_SUMMARY_MAX_GROUPS })}` : ''
    parts.push(`${t('{n} groups', { n: groups.length })} (${groupNames.join(', ')}${groupMore})`)
  }
  if (edges.length > 0) {
    const edgeNames = edges.slice(0, FLOW_SUMMARY_MAX_EDGES).map(edge => {
      const from = labelById.get(edge.source) ?? edge.source
      const to = labelById.get(edge.target) ?? edge.target
      const tag = typeof edge.label === 'string' && edge.label !== '' ? ` (${edge.label})` : ''
      return `${t('{from} to {to}', { from, to })}${tag}`
    })
    const edgeMore = edges.length > FLOW_SUMMARY_MAX_EDGES ? `, ${t('+{n} more', { n: edges.length - FLOW_SUMMARY_MAX_EDGES })}` : ''
    parts.push(t('{n} connections: {items}', { n: edges.length, items: `${edgeNames.join('; ')}${edgeMore}` }))
  }
  return `${t('Node graph')}: ${parts.join('. ')}.`
}

export function FlowView({ node, lookup, setInput, t = english, editable = true, ask }: RichNodeProps & { editable?: boolean }) {
  const summaryId = useId()
  const rfInstanceRef = useRef<ReactFlowInstance<FlowGraphNode, FlowGraphEdge> | null>(null)
  const rawSelected = (() => { try { return node.id ? lookup(node.id) : '' } catch { return '' } })()
  const selectedId = typeof rawSelected === 'string' ? rawSelected : ''
  const selectedIdRef = useRef(selectedId)
  selectedIdRef.current = selectedId
  const graph = useMemo(() => flowGraph(node, selectedIdRef.current), [node.nodes, node.edges, node.groups])
  const [rfNodes, setRfNodes] = useState<FlowGraphNode[]>(graph.nodes)
  const [rfEdges, setRfEdges] = useState<FlowGraphEdge[]>(graph.edges)
  const bind = typeof node.id === 'string' && node.id !== '' ? node.id : undefined
  // Handlers stay referentially stable; the latest binder lives in a ref so a
  // re-rendered card never leaves a stale setInput captured in the canvas.
  const emit = useRef<(id: string) => void>(() => {})
  emit.current = (id: string) => { if (editable && bind !== undefined) setInput(bind, id) }
  const lastSelected = useRef(selectedId)
  const onNodesChange = useCallback((changes: NodeChange<FlowGraphNode>[]) => setRfNodes(before => applyFlowNodeChanges(before, changes)), [])
  const onEdgesChange = useCallback((changes: EdgeChange<FlowGraphEdge>[]) => setRfEdges(before => applyFlowEdgeChanges(before, changes)), [])
  const onSelectionChange = useCallback<OnSelectionChangeFunc<FlowGraphNode, FlowGraphEdge>>(selection => {
    const id = selectedFlowNodeId(selection.nodes)
    lastSelected.current = id
    emit.current(id)
  }, [])
  // The graph is model data: a new payload replaces local drag positions and
  // clears a selection that no longer points at a real node.
  useEffect(() => {
    setRfNodes(graph.nodes)
    setRfEdges(graph.edges)
    if (lastSelected.current !== '' && !graph.nodes.some(item => item.id === lastSelected.current)) {
      lastSelected.current = ''
      emit.current('')
    }
  }, [graph])
  // Keep external selection changes (restored answers, parent resets) in sync
  // without discarding the user's dragged node positions.
  useEffect(() => {
    if (selectedId === lastSelected.current) return
    lastSelected.current = selectedId
    setRfNodes(before => before.map(item => {
      const next = selectedId !== '' && item.id === selectedId
      return item.selected === next ? item : { ...item, selected: next }
    }))
  }, [selectedId])
  const [hovered, setHovered] = useState<{ graph: typeof graph; id: string }>({ graph, id: '' })
  const onNodeMouseEnter = useCallback((_event: unknown, flowNode: FlowGraphNode) => setHovered({ graph, id: flowNode.id }), [graph])
  const onNodeMouseLeave = useCallback(() => setHovered(prev => (prev.id === '' ? prev : { graph: prev.graph, id: '' })), [])
  const selected = useMemo(() => rfNodes.find(item => item.selected === true), [rfNodes])
  const hoveredId = hovered.graph === graph ? hovered.id : ''
  const focusId = hoveredId !== '' ? hoveredId : (selected?.id ?? '')
  const focusGraph = useMemo(() => {
    if (focusId === '') return null
    const connectedEdgeIds = new Set<string>()
    const relatedNodeIds = new Set<string>([focusId])
    for (let i = 0; i < rfEdges.length; i++) {
      const edge = rfEdges[i]!
      if (edge.source === focusId || edge.target === focusId) {
        connectedEdgeIds.add(edge.id)
        relatedNodeIds.add(edge.source)
        relatedNodeIds.add(edge.target)
      }
    }
    return { connectedEdgeIds, relatedNodeIds, nodeCache: new WeakMap<FlowGraphNode, FlowGraphNode>() }
  }, [focusId, rfEdges])
  const shownNodes = useMemo(() => {
    if (focusGraph === null) return rfNodes
    const { relatedNodeIds, nodeCache } = focusGraph
    return rfNodes.map(item => {
      let cached = nodeCache.get(item)
      if (cached === undefined) {
        cached = {
          ...item,
          className: `${item.className ?? ''} ${relatedNodeIds.has(item.id) ? 'dvui-flow-related' : 'dvui-flow-dim'}`,
        }
        nodeCache.set(item, cached)
      }
      return cached
    })
  }, [rfNodes, focusGraph])
  const shownEdges = useMemo(() => {
    if (focusGraph === null) return rfEdges
    const { connectedEdgeIds } = focusGraph
    return rfEdges.map(item => {
      const related = connectedEdgeIds.has(item.id)
      return {
        ...item,
        data: { tone: item.data?.tone ?? 'neutral', style: item.data?.style ?? 'solid', flow: item.data?.flow ?? 'none', width: item.data?.width ?? 2, focus: related ? 'related' as const : 'dim' as const },
        className: `${item.className ?? ''} ${related ? 'dvui-flow-related' : 'dvui-flow-dim'}`,
      }
    })
  }, [rfEdges, focusGraph])
  const allNodes = useMemo(() => (graph.groups.length === 0 ? shownNodes : [...graph.groups, ...shownNodes] as unknown as FlowGraphNode[]), [graph.groups, shownNodes])
  const height = useMemo(() => flowCanvasHeight(graph.nodes), [graph.nodes])
  const followup = useMemo<FlowAsk>(() => ({ ask, t }), [ask, t])
  const caption = typeof node.caption === 'string' && node.caption !== '' ? node.caption : ''
  const legendTones = useMemo(() => {
    const tones = new Set<FlowTone>()
    for (let i = 0; i < graph.nodes.length; i++) tones.add(graph.nodes[i]!.data.tone)
    for (let i = 0; i < graph.edges.length; i++) tones.add(graph.edges[i]!.data?.tone ?? 'neutral')
    return [...tones]
  }, [graph])
  const summary = useMemo(() => flowSummaryText(rfNodes, rfEdges, graph.groups, t), [rfNodes, rfEdges, graph.groups, t])
  const selectedEdges = useMemo(() => {
    if (selected === undefined) return []
    const labelById = new Map(rfNodes.map(item => [item.id, item.data.label || item.id]))
    const connected = rfEdges.filter(edge => edge.source === selected.id || edge.target === selected.id)
    const visible = connected.slice(0, 8).map(edge => {
      const from = labelById.get(edge.source) ?? edge.source
      const to = labelById.get(edge.target) ?? edge.target
      const tag = typeof edge.label === 'string' && edge.label !== '' ? ` (${edge.label})` : ''
      return `${from} → ${to}${tag}`
    })
    if (connected.length > 8) {
      visible.push(t('+{n} more', { n: connected.length - 8 }))
    }
    return visible
  }, [selected, rfNodes, rfEdges, t])
  const onInit = useCallback((instance: ReactFlowInstance<FlowGraphNode, FlowGraphEdge>) => {
    rfInstanceRef.current = instance
  }, [])
  const panFlow = useCallback((dx: -1 | 0 | 1, dy: -1 | 0 | 1) => {
    const instance = rfInstanceRef.current
    if (!instance) return
    const vp = instance.getViewport()
    void instance.setViewport({ x: vp.x - dx * FLOW_PAN_STEP, y: vp.y - dy * FLOW_PAN_STEP, zoom: vp.zoom })
  }, [])
  const zoomInFlow = useCallback(() => { void rfInstanceRef.current?.zoomIn() }, [])
  const zoomOutFlow = useCallback(() => { void rfInstanceRef.current?.zoomOut() }, [])
  const resetFlow = useCallback(() => { void rfInstanceRef.current?.fitView(FIT_VIEW_OPTIONS) }, [])
  const activeSelectedId = selected?.id
  const nudgeSelected = useCallback((dx: -1 | 0 | 1, dy: -1 | 0 | 1) => {
    if (!editable || activeSelectedId === undefined) return
    setRfNodes(before => {
      const current = before.find(item => item.id === activeSelectedId)
      if (!current) return before
      const nextPos = { x: current.position.x + dx * FLOW_NUDGE_STEP, y: current.position.y + dy * FLOW_NUDGE_STEP }
      return applyFlowNodeChanges(before, [{ id: activeSelectedId, type: 'position', position: nextPos }])
    })
  }, [editable, activeSelectedId])
  return <FlowAskContext.Provider value={followup}><div className="dvui-flow" data-focus={focusId === '' ? undefined : focusId}>
    <div id={summaryId} className="dvui-sr-only">{summary}</div>
    <div className="dvui-flow-canvas" style={{ height }}>
      <div className="dvui-flow-toolbar">
        <ViewportControls label={t('Viewport controls')} onPan={panFlow} onZoomIn={zoomInFlow} onZoomOut={zoomOutFlow} onReset={resetFlow} t={t} />
      </div>
      <ReactFlow
        nodes={allNodes}
        edges={shownEdges}
        onInit={onInit}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onSelectionChange={onSelectionChange}
        onNodeMouseEnter={onNodeMouseEnter}
        onNodeMouseLeave={onNodeMouseLeave}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
        minZoom={0.25}
        maxZoom={2.2}
        nodesDraggable={editable}
        nodesConnectable={false}
        elementsSelectable={editable}
        edgesFocusable={false}
        edgesReconnectable={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        panActivationKeyCode={null}
        aria-label={typeof node.label === 'string' && node.label !== '' ? node.label : t('Node graph')}
        aria-describedby={summaryId}
      >
        <Background gap={20} className="dvui-flow-background" />
        <Controls showInteractive={false} showZoom={true} position="top-left" />
        {rfNodes.length >= 8 ? <MiniMap pannable zoomable position="bottom-left" /> : null}
      </ReactFlow>
    </div>
    <div className="dvui-flow-selection">
      <span aria-live="polite">
        {selected === undefined
          ? <span className="dvui-flow-hint">{t('Select a node')}</span>
          : <span className="dvui-flow-detail" data-tone={selected.data.tone}>
            <strong className="dvui-flow-detail-label">{selected.data.label}</strong>
            {selected.data.detail !== '' ? <span className="dvui-flow-detail-text">{selected.data.detail}</span> : null}
            {selectedEdges.length > 0 ? <span className="dvui-flow-detail-edges">{t('Connected edges')}: {selectedEdges.join('; ')}</span> : null}
          </span>}
      </span>
      {editable && selected !== undefined ? <div className="dvui-flow-nudge" role="group" aria-label={selected.data.label}>
        <button type="button" className="dvui-viewport-btn" aria-label={t('Move {label} left', { label: selected.data.label })} onClick={() => nudgeSelected(-1, 0)}>←</button>
        <button type="button" className="dvui-viewport-btn" aria-label={t('Move {label} up', { label: selected.data.label })} onClick={() => nudgeSelected(0, -1)}>↑</button>
        <button type="button" className="dvui-viewport-btn" aria-label={t('Move {label} down', { label: selected.data.label })} onClick={() => nudgeSelected(0, 1)}>↓</button>
        <button type="button" className="dvui-viewport-btn" aria-label={t('Move {label} right', { label: selected.data.label })} onClick={() => nudgeSelected(1, 0)}>→</button>
      </div> : null}
      {selected === undefined ? null : <AskButton ask={ask} element={{ label: selected.data.label, detail: selected.data.detail }} t={t} />}
    </div>
    {legendTones.length >= 2 ? <div className="dvui-flow-legend">{legendTones.map(tone => <span key={tone} className={`dvui-flow-legend-item dvui-flow-edge-${tone}`}><i />{t(`tone.${tone}`)}</span>)}</div> : null}
    {caption !== '' ? <div className="dvui-caption">{caption}</div> : null}
  </div></FlowAskContext.Provider>
}
