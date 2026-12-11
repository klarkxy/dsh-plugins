import type { Context } from '@deepseek-ai/cordis'
import { installClientPluginLogger } from '@klarkxy/dsh-plugin-kit/client-logger'
import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import {
  PLUGIN_NAME, TOOL_CALL_KEY, TOOL_CALL_PRIORITY, TOOL_CALL_SLOT,
  copyLocale, trajectoryCopy, trajectorySummary, type CopyLocale, type TrajectoryStats,
} from './contracts.ts'
import {
  ROW_HEIGHT, boxesFor, colorLane, estimateBoxes, laneX, pipFractions,
  railPaths, railWidth, rootOverlayPaths, rowAnchor, type RowBox,
} from './geometry.ts'
import { childrenIndex, layoutTree, type GraphRow, type TrajectoryGraph } from './model.ts'
import { placementFor, type RootSnap, type RootSnapNode } from './placement.ts'
import { callText, indexBlocks, timedCallsFromRoot, type ToolBlock } from './project.ts'
import { styles } from './styles.ts'

export const name = 'dsh-tool-graph-client'
export const inject = ['slots', 'locale'] as const

export interface LocaleSource {
  getSnapshot(): { active: string }
  subscribe(listener: () => void): () => void
}

export interface ToolGraphProps {
  node: RootSnapNode & { readonly key: string }
  useChat<T>(selector: (snap: RootSnap) => T, equal?: (left: T, right: T) => boolean): T
  locale?: LocaleSource
}

type Client = {
  locale?: LocaleSource
  slots: {
    inject(name: string, callback: () => unknown): () => void
    register(spec: { name: string; key: string; priority: number }, render: (props: ToolGraphProps) => unknown): () => void
  }
}

function placementEqual(left: ReturnType<typeof placementFor>, right: ReturnType<typeof placementFor>): boolean {
  return left.lane === right.lane
    && left.laneCount === right.laneCount
    && left.batch === right.batch
    && left.forkHere === right.forkHere
    && left.joinHere === right.joinHere
    && left.continueUp === right.continueUp
    && left.continueDown === right.continueDown
    && left.throughLanes.length === right.throughLanes.length
    && left.throughLanes.every((lane, index) => lane === right.throughLanes[index])
    && left.liveLanes.length === right.liveLanes.length
    && left.liveLanes.every((lane, index) => lane === right.liveLanes[index])
}

function useLocale(locale: LocaleSource | undefined): CopyLocale {
  const active = useSyncExternalStore(
    listener => locale?.subscribe(listener) ?? (() => {}),
    () => locale?.getSnapshot().active ?? 'en',
    () => 'en',
  )
  return copyLocale(active)
}

function located(node: RootSnapNode): { turn?: number; step?: number } {
  if (node.location?.kind === 'step') return { turn: node.location.turn?.turn, step: node.location.step?.step }
  if (node.location?.kind === 'turn') return { turn: node.location.turn?.turn }
  return {}
}

function boxesEqual(left: readonly RowBox[], right: readonly RowBox[]): boolean {
  if (left.length !== right.length) return false
  return left.every((box, index) => box.top === right[index]?.top && box.height === right[index]?.height && box.anchor === right[index]?.anchor)
}

/** The keyed tool-call renderer. Display only: it never starts or joins a tool. */
export function ToolGraphNode(props: ToolGraphProps) {
  const locale = useLocale(props.locale)
  const copy = trajectoryCopy(locale)
  const placement = props.useChat(snap => placementFor(snap, props.node.key), placementEqual)
  const root = props.node.data?.root
  const place = located(props.node)
  const calls = useMemo(
    () => root ? timedCallsFromRoot(root, place) : [],
    [root, place.turn, place.step],
  )
  const graph = useMemo(() => {
    const children = childrenIndex(calls)
    const floor = placement.batch ? placement.laneCount : 0
    return layoutTree(calls.filter(call => call.parentId === null), children, placement.lane, floor)
  }, [calls, placement.lane, placement.batch, placement.laneCount])
  const blocks = useMemo(() => root ? indexBlocks(root) : new Map<string, ToolBlock>(), [root])
  const stats = useMemo<TrajectoryStats>(() => ({
    calls: graph.rows.length,
    parallelBranches: graph.batches.reduce((sum, batch) => sum + (batch.memberIds.length >= 2 ? batch.memberIds.length : 0), 0)
      + (placement.batch ? Math.max(placement.laneCount - 1, 0) : 0),
    subagents: graph.rows.filter(row => row.kind === 'subagent').length,
    running: graph.rows.filter(row => row.call.end === null).length,
  }), [graph, placement.batch, placement.laneCount])
  const [collapsed, setCollapsed] = useState(false)
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const listRef = useRef<HTMLOListElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [measured, setMeasured] = useState<RowBox[] | undefined>(undefined)
  const [scroll, setScroll] = useState({ top: 0, height: 1, client: 1 })
  const openKey = [...open].join('|')
  useLayoutEffect(() => {
    if (collapsed) return
    const list = listRef.current
    if (!list) return
    const measure = () => {
      const next = Array.from(list.children).map(child => {
        const row = child as HTMLElement
        const button = row.querySelector('.tgr-row-button')
        const buttonHeight = button instanceof HTMLElement ? button.offsetHeight : 0
        return {
          top: row.offsetTop,
          height: row.offsetHeight,
          anchor: buttonHeight > 0 ? buttonHeight / 2 : row.offsetHeight / 2,
        }
      })
      setMeasured(prev => prev && boxesEqual(prev, next) ? prev : next)
      const scroller = scrollRef.current
      if (!scroller) return
      const nextScroll = { top: scroller.scrollTop, height: scroller.scrollHeight, client: scroller.clientHeight }
      setScroll(prev => prev.top === nextScroll.top && prev.height === nextScroll.height && prev.client === nextScroll.client ? prev : nextScroll)
    }
    measure()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    for (const child of list.children) observer.observe(child)
    if (scrollRef.current) observer.observe(scrollRef.current)
    return () => observer.disconnect()
  }, [collapsed, graph, openKey])
  const boxes = useMemo(() => boxesFor(graph.rows.length, measured), [graph.rows.length, measured])
  const texts = useMemo(() => {
    const map = new Map<string, ReturnType<typeof callText>>()
    for (const row of graph.rows) map.set(row.id, callText(blocks.get(row.id) ?? { callId: row.id, name: row.call.name }))
    return map
  }, [graph, blocks])
  const laneCount = Math.max(graph.laneCount, placement.laneCount, 1)
  const width = railWidth(laneCount)
  const height = boxes.length === 0 ? 0 : boxes[boxes.length - 1]!.top + boxes[boxes.length - 1]!.height
  const paths = useMemo(() => {
    const anchor = boxes[0] ? rowAnchor(boxes, 0) : ROW_HEIGHT / 2
    const joinAnchor = boxes.length > 1 ? rowAnchor(boxes, boxes.length - 1) : undefined
    return [
      ...railPaths(graph, boxes, placement),
      ...rootOverlayPaths(placement, height, anchor, joinAnchor),
    ]
  }, [graph, boxes, placement, height])
  const long = graph.rows.length >= 8
  const statsLine = graph.rows.length === 0 ? copy.empty : trajectorySummary(stats, locale)
  const rootText = root ? texts.get(graph.rows[0]?.id ?? '') : undefined
  const summary = rootText?.labeled && rootText.summary ? `${rootText.summary} · ${statsLine}` : statsLine
  return (
    <div
      className="tgr-root"
      data-continue-up={placement.continueUp ? 'true' : 'false'}
      data-continue-down={placement.continueDown ? 'true' : 'false'}
      data-root-batch={placement.batch ? 'true' : 'false'}
    >
      <button
        type="button"
        className="tgr-toggle"
        aria-expanded={!collapsed}
        aria-label={collapsed ? copy.expand : copy.collapse}
        onClick={() => setCollapsed(value => !value)}
      >
        <MiniGraph graph={graph} laneCount={laneCount} placement={placement} />
        <span className="tgr-summary-text">{summary}</span>
      </button>
      {collapsed ? null : (
        <div className="tgr-frame">
          <div
            className="tgr-scroll"
            data-long={long ? 'true' : 'false'}
            ref={scrollRef}
            onScroll={event => {
              const target = event.currentTarget
              setScroll({ top: target.scrollTop, height: target.scrollHeight, client: target.clientHeight })
            }}
          >
            <svg className="tgr-rail" width={width} height={Math.max(height, 1)} aria-hidden="true">
              {paths.map((path, index) => (
                <path
                  key={`${path.role}:${index}`}
                  d={path.d}
                  className={`tgr-stroke tgr-lane-${colorLane(path.lane)}${path.live ? ' tgr-live' : ''}`}
                />
              ))}
              {graph.rows.map((row, index) => (
                <Glyph key={row.id} row={row} cx={laneX(row.lane)} cy={rowAnchor(boxes, index)} />
              ))}
            </svg>
            <ol className="tgr-rows" ref={listRef} style={{ paddingLeft: width }}>
              {graph.rows.map(row => {
                const text = texts.get(row.id) ?? callText({ callId: row.id, name: row.call.name })
                const expanded = open.has(row.id)
                return (
                  <li key={row.id} className="tgr-row">
                    <button
                      type="button"
                      className="tgr-row-button"
                      aria-expanded={expanded}
                      data-call-id={row.id}
                      data-lane={row.lane}
                      data-glyph={row.glyph}
                      data-kind={row.kind}
                      data-batch={row.batchId ?? ''}
                      onClick={() => setOpen(current => {
                        const next = new Set(current)
                        if (next.has(row.id)) next.delete(row.id)
                        else next.add(row.id)
                        return next
                      })}
                    >
                      <span className="tgr-name">{row.call.name || row.id}</span>
                      {text.summary ? <span className="tgr-arg">{text.summary}</span> : null}
                      {row.call.end === null ? <span className="tgr-state">{copy.running}</span> : null}
                      {row.call.error ? <span className="tgr-state tgr-state-error">{copy.failed}</span> : null}
                    </button>
                    {expanded ? (
                      <div className="tgr-detail">
                        {text.argumentsText ? (
                          <>
                            <div className="tgr-detail-label">{copy.args}</div>
                            <pre>{text.argumentsText}</pre>
                          </>
                        ) : null}
                        {text.resultText ? (
                          <>
                            <div className="tgr-detail-label">{copy.result}</div>
                            <pre>{text.resultText}</pre>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </div>
          {long ? (
            <Minimap
              rows={graph.rows}
              boxes={boxes}
              scroll={scroll}
              onJump={ratio => {
                const scroller = scrollRef.current
                if (!scroller) return
                const room = scroller.scrollHeight - scroller.clientHeight
                const target = ratio * scroller.scrollHeight - scroller.clientHeight / 2
                scroller.scrollTop = Math.min(room, Math.max(0, target))
              }}
            />
          ) : null}
        </div>
      )}
    </div>
  )
}

const MiniGraph = memo(function MiniGraph(props: { graph: TrajectoryGraph; laneCount: number; placement: ReturnType<typeof placementFor> }) {
  const rowCount = props.graph.rows.length
  const width = railWidth(props.laneCount)
  const height = Math.max(rowCount * ROW_HEIGHT, ROW_HEIGHT)
  const paths = useMemo(() => {
    const boxes = estimateBoxes(rowCount)
    const anchor = boxes[0] ? rowAnchor(boxes, 0) : ROW_HEIGHT / 2
    const joinAnchor = boxes.length > 1 ? rowAnchor(boxes, boxes.length - 1) : undefined
    return [
      ...railPaths(props.graph, boxes, props.placement),
      ...rootOverlayPaths(props.placement, height, anchor, joinAnchor),
    ]
  }, [props.graph, props.placement, rowCount, height])
  return (
    <svg className="tgr-mini" viewBox={`0 0 ${width} ${height}`} width="22" height="16" aria-hidden="true">
      {paths.map((path, index) => (
        <path key={index} d={path.d} className={`tgr-stroke tgr-lane-${colorLane(path.lane)}`} />
      ))}
    </svg>
  )
})

function Glyph(props: { row: GraphRow; cx: number; cy: number }) {
  const tone = props.row.call.error ? 'tgr-glyph-error' : `tgr-lane-${colorLane(props.row.lane)}`
  const live = props.row.call.end === null ? ' tgr-live' : ''
  if (props.row.glyph === 'diamond') {
    const { cx, cy } = props
    return <polygon points={`${cx},${cy - 5} ${cx + 5},${cy} ${cx},${cy + 5} ${cx - 5},${cy}`} className={`tgr-glyph ${tone}${live}`} />
  }
  if (props.row.glyph === 'concentric') {
    return (
      <g className={tone + live}>
        <circle cx={props.cx} cy={props.cy} r={5.5} className="tgr-glyph tgr-ring" />
        <circle cx={props.cx} cy={props.cy} r={2.5} className={`tgr-glyph ${tone}`} />
      </g>
    )
  }
  return <circle cx={props.cx} cy={props.cy} r={props.row.glyph === 'bullet' ? 3 : 4.5} className={`tgr-glyph ${tone}${live}`} />
}

function Minimap(props: {
  rows: readonly GraphRow[]
  boxes: readonly RowBox[]
  scroll: { top: number; height: number; client: number }
  onJump(ratio: number): void
}) {
  const fractions = props.boxes.length === props.rows.length
    ? pipFractions(props.boxes)
    : pipFractions(estimateBoxes(props.rows.length))
  const lensTop = props.scroll.height <= 0 ? 0 : props.scroll.top / props.scroll.height
  const lensHeight = props.scroll.height <= 0 ? 1 : Math.min(1, props.scroll.client / props.scroll.height)
  const jump = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.height <= 0) return
    props.onJump((event.clientY - rect.top) / rect.height)
  }
  return (
    <div
      className="tgr-minimap"
      data-minimap="true"
      aria-hidden="true"
      onPointerDown={jump}
    >
      <div className="tgr-minimap-spine" />
      {fractions.map((fraction, index) => (
        <span
          key={props.rows[index]!.id}
          className={`tgr-pip tgr-lane-${colorLane(props.rows[index]!.lane)}`}
          style={{ top: `${fraction * 100}%` }}
        />
      ))}
      <div className="tgr-lens" style={{ top: `${lensTop * 100}%`, height: `${Math.max(lensHeight * 100, 12)}%` }} />
    </div>
  )
}

export function apply(ctx: Context): void {
  const logger = installClientPluginLogger(ctx, PLUGIN_NAME)
  const client = ctx as unknown as Client
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const style = document.createElement('style')
    style.setAttribute('data-plugin', PLUGIN_NAME)
    style.textContent = styles
    document.head.appendChild(style)
    return () => { style.remove() }
  }, 'tool-graph.styles')
  // Replaces client-ui-tool's ToolCallTree. Do not redeclare `tool.call.toolview`:
  // the shipped entry already owns that child slot, and a second declaration throws.
  // This entry also does not touch conversation.chat.flow or conversation.view.
  ctx.effect(() => client.slots.inject(TOOL_CALL_SLOT, () => client.slots.register({
    name: TOOL_CALL_SLOT,
    key: TOOL_CALL_KEY,
    priority: TOOL_CALL_PRIORITY,
  }, props => <ToolGraphNode {...props} locale={props.locale ?? client.locale} />)), 'tool-graph.node')
  logger.debug('slot.ready', 'Registered the tool-call trajectory renderer.')
}
