import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import { AskButton } from './ask.tsx'
import { flowGraph, routeDiagram, routeDragPreview, type DiagramNode, type Point } from './flow-diagram.ts'
import { FlowSteps, flowSteps, preferDiagram } from './flow-steps.tsx'
import type { RichNodeProps } from './rich-types.ts'
import { english, LineIcon } from './ui.tsx'

type Drag = { id: string; start: Point; origin: Point; pointer: number; moved: boolean; position?: Point }
type DragPreview = { id: string; position: Point }

function scheduleFrame(callback: FrameRequestCallback): number {
  const raf = globalThis.requestAnimationFrame ?? globalThis.window?.requestAnimationFrame
  return raf(callback)
}

function cancelScheduledFrame(id: number): void {
  const cancel = globalThis.cancelAnimationFrame ?? globalThis.window?.cancelAnimationFrame
  cancel(id)
}

function pointerInDiagram(event: PointerEvent<SVGGElement>): Point | undefined {
  const matrix = event.currentTarget.ownerSVGElement?.getScreenCTM?.()
  if (!matrix) return
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
  if (Number.isFinite(point.x) && Number.isFinite(point.y)) return point
}

export function FlowView({ node, lookup, setInput, t = english, editable = true, ask }: RichNodeProps & { editable?: boolean }) {
  const graph = useMemo(() => flowGraph(node), [node.nodes, node.edges, node.groups, node.direction])
  const steps = useMemo(() => flowSteps(graph), [graph])
  const [diagram, setDiagram] = useState<boolean>()
  const showDiagram = !steps || (diagram ?? preferDiagram(steps))
  const graphLabel = typeof node.label === 'string' && node.label || t('Node graph')
  const marker = useId()
  const bind = node.id
  const value = (() => { try { return bind ? lookup(bind) : '' } catch { return '' } })()
  const external = typeof value === 'string' ? value : ''
  const [picked, setPicked] = useState(external)
  const previous = useRef({ graph, bind })
  const [inspected, setInspected] = useState<string>()
  const [hover, setHover] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [moved, setMoved] = useState(() => new Map<string, Point>())
  const [preview, setPreview] = useState<DragPreview | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const drag = useRef<Drag | null>(null)
  const raf = useRef<number | null>(null)
  const suppressClick = useRef<number | undefined>(undefined)
  const cancelFrame = () => {
    if (raf.current !== null) {
      cancelScheduledFrame(raf.current)
      raf.current = null
    }
  }
  const cancelDrag = () => {
    cancelFrame()
    drag.current = null
    fixed.current = undefined
    suppressClick.current = undefined
    setPreview(null)
  }
  useEffect(() => cancelFrame, [])
  const select = (id: string) => {
    if (!editable) { setInspected(id); return }
    setPicked(id)
    if (bind) setInput(bind, id)
  }
  useEffect(() => {
    setPicked(external)
    setInspected(undefined)
  }, [external, bind, editable])
  useEffect(() => {
    setMoved(prev => prev.size ? new Map() : prev)
    setHover('')
    setInspected(undefined)
    cancelDrag()
    // An older snapshot may share a binding with a newer graph. Only
    // invalidate a local choice when this graph itself is replaced.
    const last = previous.current
    previous.current = { graph, bind }
    if (last.bind === bind && picked && last.graph.nodes.some(item => item.id === picked)
      && !graph.nodes.some(item => item.id === picked) && (!external || external === picked)) {
      setPicked('')
      if (editable && bind) setInput(bind, '')
    }
  }, [graph, bind])
  useEffect(() => {
    if (expanded && !showDiagram) close()
    else if (expanded) dialog.current?.showModal()
  }, [expanded, showDiagram])
  const active = editable ? picked : inspected ?? picked
  const selected = graph.nodes.find(item => item.id === active)
  const focus = hover || selected?.id
  const related = new Set([focus])
  for (const edge of graph.edges) {
    if (focus === edge.source) related.add(edge.target)
    if (focus === edge.target) related.add(edge.source)
  }

  const baseLayout = useMemo(() => showDiagram ? routeDiagram(graph, moved) : undefined, [graph, moved, showDiagram])
  const layout = useMemo(
    () => baseLayout && preview ? routeDragPreview(graph, baseLayout, preview.id, preview.position) : baseLayout,
    [graph, baseLayout, preview],
  )
  const bounds = layout?.bounds
  const startDrag = (event: PointerEvent<SVGGElement>, item: DiagramNode) => {
    if (drag.current) return
    suppressClick.current = undefined
    if (!editable || event.button !== 0 || event.pointerType === 'touch') return
    const start = pointerInDiagram(event)
    if (!start) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: item.id, pointer: event.pointerId, origin: item, start, moved: false }
  }
  // Pointer capture keeps the drag local to this SVG. The viewport stays
  // fixed during the gesture so moving an outside node cannot chase the mouse.
  const fixed = useRef<typeof bounds>(undefined)
  const move = (event: PointerEvent<SVGGElement>) => {
    const d = drag.current
    if (!d || d.pointer !== event.pointerId || !bounds) return
    if (!(event.buttons & 1)) { cancelDrag(); return }
    const current = pointerInDiagram(event)
    if (!current) return
    const dx = current.x - d.start.x, dy = current.y - d.start.y
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) fixed.current = bounds
    d.moved = true
    suppressClick.current = d.pointer
    d.position = { x: d.origin.x + dx, y: d.origin.y + dy }
    if (raf.current === null) {
      raf.current = scheduleFrame(() => {
        raf.current = null
        const activeDrag = drag.current
        if (!activeDrag || !activeDrag.moved || !activeDrag.position) return
        setPreview({ id: activeDrag.id, position: activeDrag.position })
      })
    }
  }
  const stop = (event: PointerEvent<SVGGElement>) => {
    const d = drag.current
    if (!d || d.pointer !== event.pointerId) return
    cancelFrame()
    drag.current = null
    fixed.current = undefined
    if (d.moved && d.position) {
      const { id, position } = d
      setPreview(null)
      setMoved(previous => new Map(previous).set(id, position))
    } else {
      setPreview(null)
    }
  }
  const changeMode = (next: boolean) => {
    cancelDrag()
    setDiagram(next)
    setHover('')
  }
  const close = () => {
    cancelDrag()
    setExpanded(false)
    setZoom(1)
    setHover('')
  }
  const frame = drag.current?.moved && fixed.current ? fixed.current : bounds
  const maxZoom = Math.min(3, 16000 / (frame?.width || 1))
  const scale = Math.min(zoom, maxZoom)
  const drawing = layout && frame && <>
    <div className="dvui-flow-scroll">
      <svg className="dvui-flow-svg" role="group" aria-label={graphLabel}
        viewBox={[frame.x, frame.y, frame.width, frame.height].join(' ')}
        style={{ width: frame.width * scale, maxWidth: expanded ? 'none' : '100%',
          minWidth: !expanded && frame.width > 600 ? Math.min(6000, frame.width * .8) : undefined }}
        onClick={event => { if (event.target === event.currentTarget && active) select('') }}>
        {graph.groups.map(group => <g key={group.id} className="dvui-flow-group">
          <rect x={group.x - group.width / 2} y={group.y - group.height / 2} width={group.width} height={group.height} rx={16} />
          <title>{group.label}</title>
          <text aria-label={group.label} x={group.x - group.width / 2 + 14} y={group.y - group.height / 2 + 22}>{group.heading}</text>
        </g>)}
        {layout.edges.map(({ edge, path, label }, index) => {
          const moving = edge.flow === 'forward' || edge.flow === 'reverse'
          const dash = edge.style === 'dotted' ? '2 5' : edge.style === 'dashed' || moving ? '6 5' : undefined
          const arrow = marker + '-' + index
          return <g key={edge.id} className="dvui-flow-edge" data-tone={edge.tone}
            data-dim={!!focus && focus !== edge.source && focus !== edge.target || undefined}>
            <defs><marker id={arrow} markerWidth="9" markerHeight="9" refX="8" refY="4.5"
              orient="auto" markerUnits="userSpaceOnUse">
              <path d="M1 1 L8 4.5 L1 8" stroke="currentColor" strokeWidth={1.4} fill="none" strokeLinecap="round" />
            </marker></defs>
            <path className="dvui-flow-link" data-motion={moving ? edge.flow : undefined} d={path}
              stroke="currentColor" strokeWidth={edge.width ?? 1.35} strokeDasharray={dash}
              strokeLinecap="round" fill="none" markerEnd={'url(#' + arrow + ')'} />
            {label && <g className="dvui-flow-edge-label">
              <title>{edge.label}</title>
              {label.leader && <line x1={label.leader.x} y1={label.leader.y} x2={label.x - Math.sign(label.x - label.leader.x) * label.width / 2} y2={label.y} stroke="currentColor" strokeDasharray="2 3" />}
              <rect x={label.x - label.width / 2} y={label.y - label.height / 2} width={label.width} height={label.height} rx={4} />
              <text textAnchor="middle">{label.lines.map((line, i) =>
                <tspan key={i} x={label.x} y={label.y + 4 + 16 * (i - (label.lines.length - 1) / 2)}>{line}</tspan>)}</text>
            </g>}
          </g>
        })}
        {layout.nodes.map(item => {
          const { id, x, y, width, height, lines, label } = item
          const toggle = () => select(id === active ? '' : id)
          return <g key={id} className="dvui-flow-node" data-id={id} data-tone={item.tone}
            transform={'translate(' + x + ' ' + y + ')'} role="button" tabIndex={0}
            aria-label={label} aria-pressed={id === active} data-emphasis={item.emphasis || undefined}
            data-dim={!!focus && !related.has(id) || undefined}
            onPointerEnter={event => { if (event.pointerType !== 'touch') setHover(id) }}
            onPointerLeave={() => setHover('')}
            onPointerDown={event => startDrag(event, item)} onPointerMove={move}
            onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
            onClick={event => {
              const pointer = (event.nativeEvent as globalThis.PointerEvent).pointerId
              if (suppressClick.current === undefined || (pointer !== undefined && pointer !== suppressClick.current)) toggle()
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                if (!event.repeat) toggle()
              }
            }}>
            <title>{label}</title>
            <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={14} />
            <text textAnchor="middle">{lines.map((line, i) =>
              <tspan key={i} x={0} y={5 + 19 * (i - (lines.length - 1) / 2)}>{line}</tspan>)}</text>
          </g>
        })}
      </svg>
    </div>
    <div aria-live="polite">
      {selected && <div className="dvui-flow-selection">
        <span className="dvui-flow-detail" data-tone={selected.tone}>
          <strong className="dvui-flow-detail-label">{selected.label}</strong>
          {selected.detail && <span className="dvui-flow-detail-text">{selected.detail}</span>}
        </span>
        <AskButton ask={ask && expanded ? element => { dialog.current?.close(); ask(element) } : ask}
          element={{ label: selected.label, detail: selected.detail ?? '' }} t={t} />
      </div>}
    </div>
  </>
  return <div className="dvui-flow" data-steps={!showDiagram || undefined}>
    <div className="dvui-flow-head">
      {steps && <button className="dvui-icon-action dvui-flow-mode" type="button"
        aria-label={t(showDiagram ? 'Steps' : 'Node graph')} title={t(showDiagram ? 'Steps' : 'Node graph')}
        onClick={() => changeMode(!showDiagram)}>
        <LineIcon paths={showDiagram
          ? ['M3 5h1m3 0h10M3 10h1m3 0h10M3 15h1m3 0h10']
          : ['M7 2h6v5H7zM10 7v3m-6 3v-3h12v3M1 13h6v5H1zM13 13h6v5h-6z']} />
      </button>}
      {showDiagram && <button className="dvui-icon-action dvui-flow-expand" type="button" aria-label={t('Expand')} onClick={() => setExpanded(true)}>
        <LineIcon paths={['M3 8V3h5M12 3h5v5M17 12v5h-5M8 17H3v-5']} />
      </button>}
    </div>
    {!showDiagram && steps
      ? <FlowSteps key={bind} steps={steps} selected={picked} open={active} editable={editable} onSelect={select} ask={ask} t={t} />
      : <div className="dvui-flow-canvas">
        {expanded ? <dialog className="dvui-flow-dialog" ref={dialog} onClose={close} aria-label={graphLabel}>
          <div className="dvui-flow-head">
            <button type="button" className="dvui-icon-action" aria-label={t('Zoom out')} disabled={scale <= .5} onClick={() => setZoom(Math.max(.5, scale - .25))}>−</button>
            <span>{Math.round(scale * 100)}%</span>
            <button type="button" className="dvui-icon-action" aria-label={t('Zoom in')} disabled={scale >= maxZoom} onClick={() => setZoom(Math.min(maxZoom, scale + .25))}>+</button>
            <button type="button" className="dvui-icon-action dvui-flow-expand" aria-label={t('Collapse')} onClick={() => dialog.current?.close()}>
              <LineIcon paths={['M5 5l10 10M5 15L15 5']} />
            </button>
          </div>
          {drawing}
        </dialog> : drawing}
      </div>}
    {typeof node.caption === 'string' && node.caption && <div className="dvui-caption">{node.caption}</div>}
  </div>
}
