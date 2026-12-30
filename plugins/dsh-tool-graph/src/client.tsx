import type { Context } from '@deepseek-ai/cordis'
import { installClientPluginLogger } from '@klarkxy/dsh-plugin-kit/client-logger'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react'
import {
  MIRROR_TOOLVIEW_SLOT, NATIVE_TOOLVIEW_SLOT, PLUGIN_NAME,
  copyLocale, toolVerb, trajectoryCopy, type CopyLocale, type TrajectoryCopy,
} from './contracts.ts'
import { boxesFor, colorLane, laneX, railPaths, railWidth, ROW_HEIGHT, rowAnchor, type RowBox } from './geometry.ts'
import { childrenIndex, layoutTree, type GraphBatch, type GraphRow } from './model.ts'
import {
  installToolGraphSlot, NativeRowBoundary, NativeToolRow,
  type BridgeLogger, type BridgeSlotRegistry, type SlotRenderFn,
} from './native-bridge.tsx'
import { locationOf, toolRunEqual, toolRunFor, type RootSnap, type RootSnapNode, type RunMember } from './run.ts'
import {
  argsRawOf, argsRecord, callText, changeStats, classifyPatchLines, displayPath,
  compareEdit, editDiff, projectRun, toolNameOf, type ToolBlock,
} from './project.ts'
import { styles } from './styles.ts'

export const name = 'dsh-tool-graph-client'
export const inject = ['slots', 'locale'] as const

export interface LocaleSource {
  getSnapshot(): { active: string }
  subscribe(listener: () => void): () => void
}

export interface SessionsSnap {
  readonly byId?: Readonly<Record<string, { readonly cwd?: string } | undefined>>
}

export interface ToolGraphProps {
  node: RootSnapNode & { readonly key: string }
  useChat<T>(selector: (snap: RootSnap) => T, equal?: (left: T, right: T) => boolean): T
  sessionId?: string
  useSessions?<T>(selector: (state: SessionsSnap) => T): T
  locale?: LocaleSource
  cwd?: string
  nativeTree?: ComponentType<Record<string, unknown>>
  renderSlot?: SlotRenderFn
  onNativeError?: (callId: string, error: unknown) => void
  logger?: BridgeLogger
  readonly [key: string]: unknown
}

const BURST_WINDOW_MS = 1000
const BURST_WARN_COOLDOWN_MS = 10_000
const RENDER_BURST_THRESHOLD = 60
const MEASURE_BURST_THRESHOLD = 30

interface BurstTracker {
  windowStart: number
  count: number
  lastWarnAt: number
}

function recordBurst(tracker: BurstTracker, threshold: number, now = Date.now()): number | null {
  if (now - tracker.windowStart >= BURST_WINDOW_MS) {
    tracker.windowStart = now
    tracker.count = 1
    return null
  }
  tracker.count += 1
  if (tracker.count >= threshold && now - tracker.lastWarnAt >= BURST_WARN_COOLDOWN_MS) {
    tracker.lastWarnAt = now
    return tracker.count
  }
  return null
}

type Client = {
  locale?: LocaleSource
  slots: BridgeSlotRegistry
}

function useLocale(locale: LocaleSource | undefined): CopyLocale {
  const active = useSyncExternalStore(
    listener => locale?.subscribe(listener) ?? (() => {}),
    () => locale?.getSnapshot().active ?? 'en',
    () => 'en',
  )
  return copyLocale(active)
}

function boxesEqual(left: readonly RowBox[], right: readonly RowBox[]): boolean {
  if (left.length !== right.length) return false
  return left.every((box, index) => box.top === right[index]?.top && box.height === right[index]?.height && box.anchor === right[index]?.anchor)
}

function extractHostProps(props: ToolGraphProps): Record<string, unknown> {
  const {
    nativeTree: _nativeTree,
    locale: _locale,
    onNativeError: _onNativeError,
    logger: _logger,
    node: _node,
    renderSlot: _renderSlot,
    ...rest
  } = props
  return rest
}

function shallowRecordEqual(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  for (let index = 0; index < leftKeys.length; index++) {
    const key = leftKeys[index]!
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false
    if (!Object.is(left[key], right[key])) return false
  }
  return true
}

function soloMember(node: ToolGraphProps['node']): RunMember[] {
  const root = node.data?.root
  return root ? [{ key: node.key, root, location: locationOf(node) }] : []
}

let nextNativeTreeId = 1
const nativeTreeIds = new WeakMap<object, number>()
function nativeTreeId(tree: ToolGraphProps['nativeTree']): number {
  if (!tree) return 0
  let id = nativeTreeIds.get(tree)
  if (id === undefined) {
    id = nextNativeTreeId++
    nativeTreeIds.set(tree, id)
  }
  return id
}

/** The keyed tool-call renderer. Display only: it never starts or joins a tool. */
export function ToolGraphNode(props: ToolGraphProps) {
  const { nativeTree, renderSlot, onNativeError, logger } = props
  const locale = useLocale(props.locale)
  const copy = trajectoryCopy(locale)
  const sessionCwd = props.useSessions?.(state => (props.sessionId ? state?.byId?.[props.sessionId]?.cwd : undefined))
  const cwd = props.cwd ?? sessionCwd
  const selectedRun = props.useChat(snap => toolRunFor(snap, props.node.key), toolRunEqual)
  const members = useMemo(
    () => !selectedRun.leader ? [] : selectedRun.members.length > 0 ? selectedRun.members : soloMember(props.node),
    [selectedRun, props.node],
  )
  const projected = useMemo(() => projectRun(members), [members])
  const graph = useMemo(() => {
    const roots = projected.calls.filter(call => call.parentId === null)
    return layoutTree(roots, childrenIndex(projected.calls), 0, 0)
  }, [projected])
  const texts = useMemo(() => {
    const map = new Map<string, ReturnType<typeof callText>>()
    for (const row of graph.rows) {
      const block = projected.blocks.get(row.id)
      if (block) map.set(row.id, callText(block, { cwd }))
    }
    return map
  }, [graph, projected, cwd])
  const hostPropsRef = useRef<Record<string, unknown> | undefined>(undefined)
  const nextHostProps = extractHostProps(props)
  if (!hostPropsRef.current || !shallowRecordEqual(hostPropsRef.current, nextHostProps)) {
    hostPropsRef.current = nextHostProps
  }
  const hostProps = hostPropsRef.current
  const renderToolview = useCallback<SlotRenderFn>(
    (slotKey, owner, opts) => {
      if (slotKey === NATIVE_TOOLVIEW_SLOT && renderSlot) {
        return renderSlot(MIRROR_TOOLVIEW_SLOT, owner, opts)
      }
      return (opts?.fallback as ReactNode) ?? null
    },
    [renderSlot],
  )
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const [failedRows, setFailedRows] = useState<ReadonlyMap<string, string>>(() => new Map())
  const treeId = nativeTreeId(nativeTree)
  const listRef = useRef<HTMLOListElement>(null)
  const [measured, setMeasured] = useState<readonly RowBox[] | undefined>(undefined)
  const renderBurstRef = useRef<BurstTracker>({ windowStart: 0, count: 0, lastWarnAt: -BURST_WARN_COOLDOWN_MS })
  const measureBurstRef = useRef<BurstTracker>({ windowStart: 0, count: 0, lastWarnAt: -BURST_WARN_COOLDOWN_MS })
  useEffect(() => {
    if (!logger || !selectedRun.leader || graph.rows.length === 0) return
    const burst = recordBurst(renderBurstRef.current, RENDER_BURST_THRESHOLD)
    if (burst === null) return
    let liveCount = 0
    let preparingCount = 0
    for (const row of graph.rows) {
      if (row.call.preparing === true) preparingCount += 1
      else if (row.call.end === null) liveCount += 1
    }
    logger.warn('render.burst', 'ToolGraphNode committed unusually frequently within 1s.', undefined, {
      count: burst,
      rowCount: graph.rows.length,
      liveCount,
      preparingCount,
      useNative: nativeTree !== undefined,
    })
  })
  const openKey = [...open].join('|')
  const hasList = selectedRun.leader && graph.rows.length > 0
  const measureMetaRef = useRef({
    logger,
    rowCount: graph.rows.length,
    useNative: nativeTree !== undefined,
  })
  measureMetaRef.current = {
    logger,
    rowCount: graph.rows.length,
    useNative: nativeTree !== undefined,
  }
  const observerRef = useRef<ResizeObserver | null>(null)
  const observedChildrenRef = useRef<Set<Element>>(new Set())
  const rafIdRef = useRef<number | null>(null)
  const microtaskScheduledRef = useRef(false)
  const microtaskTokenRef = useRef(0)

  const cancelScheduledMeasure = useCallback(() => {
    if (rafIdRef.current !== null) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafIdRef.current)
      }
      rafIdRef.current = null
    }
    if (microtaskScheduledRef.current) {
      microtaskTokenRef.current += 1
      microtaskScheduledRef.current = false
    }
  }, [])

  const measure = useCallback(() => {
    cancelScheduledMeasure()
    const list = listRef.current
    if (!list) return
    const { logger: currentLogger, rowCount, useNative } = measureMetaRef.current
    if (currentLogger) {
      const burst = recordBurst(measureBurstRef.current, MEASURE_BURST_THRESHOLD)
      if (burst !== null) {
        currentLogger.warn('layout.measure_burst', 'ToolGraphNode ResizeObserver measured unusually frequently within 1s.', undefined, {
          count: burst,
          rowCount,
          useNative,
        })
      }
    }
    const next = Array.from(list.children).map(child => {
      const row = child as HTMLElement
      const header = row.querySelector('[data-disclosure-header], [data-disclosure-row], .tgr-row-button')
      let anchor = Math.min(row.offsetHeight / 2, ROW_HEIGHT / 2)
      if (header instanceof HTMLElement) {
        const rowRect = row.getBoundingClientRect()
        const headerRect = header.getBoundingClientRect()
        if (headerRect.height > 0 && rowRect.height > 0) {
          anchor = (headerRect.top - rowRect.top) + headerRect.height / 2
        } else if (header.offsetHeight > 0) {
          anchor = header.offsetHeight / 2
        }
      }
      return {
        top: row.offsetTop,
        height: row.offsetHeight,
        anchor,
      }
    })
    setMeasured(prev => prev && boxesEqual(prev, next) ? prev : next)
  }, [cancelScheduledMeasure])

  const scheduleMeasure = useCallback(() => {
    if (rafIdRef.current !== null || microtaskScheduledRef.current) return
    if (typeof requestAnimationFrame === 'function') {
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null
        measure()
      })
      return
    }
    const token = ++microtaskTokenRef.current
    microtaskScheduledRef.current = true
    queueMicrotask(() => {
      if (microtaskTokenRef.current !== token) return
      microtaskScheduledRef.current = false
      measure()
    })
  }, [measure])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!hasList || !list || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(scheduleMeasure)
    observerRef.current = observer
    observer.observe(list)
    return () => {
      cancelScheduledMeasure()
      observer.disconnect()
      observerRef.current = null
      observedChildrenRef.current.clear()
    }
  }, [hasList, scheduleMeasure, cancelScheduledMeasure])

  useLayoutEffect(() => {
    const list = listRef.current
    const observer = observerRef.current
    if (!hasList || !list || !observer) return
    const observed = observedChildrenRef.current
    const currentChildren = new Set<Element>()
    for (let child = list.firstElementChild; child !== null; child = child.nextElementSibling) {
      currentChildren.add(child)
      if (!observed.has(child)) {
        observer.observe(child)
        observed.add(child)
      }
    }
    if (observed.size !== currentChildren.size) {
      for (const prevChild of observed) {
        if (!currentChildren.has(prevChild)) {
          if (typeof observer.unobserve === 'function') {
            observer.unobserve(prevChild)
          }
          observed.delete(prevChild)
        }
      }
    }
  }, [graph, hasList])

  useLayoutEffect(() => {
    if (!hasList || !listRef.current) return
    measure()
  }, [hasList, graph.rows.length, openKey, nativeTree, measure])
  const boxes = useMemo(() => boxesFor(graph.rows.length, measured), [graph.rows.length, measured])
  const height = boxes.length === 0 ? 0 : boxes[boxes.length - 1]!.top + boxes[boxes.length - 1]!.height
  const width = railWidth(graph.laneCount)
  const paths = useMemo(() => railPaths(graph, boxes), [graph, boxes])
  const batchById = useMemo(() => {
    const map = new Map<string, GraphBatch>()
    for (const batch of graph.batches) {
      if (!map.has(batch.id)) map.set(batch.id, batch)
    }
    return map
  }, [graph])
  const rowById = useMemo(() => {
    const map = new Map<string, GraphRow>()
    for (const row of graph.rows) {
      map.set(row.id, row)
    }
    return map
  }, [graph])

  if (!selectedRun.leader || graph.rows.length === 0) return null

  return (
    <div className="tgr-root">
      <svg className="tgr-rail" width={width} height={Math.max(height, 1)} aria-hidden="true">
        {paths.map((path, index) => (
          <path
            key={`${path.role}:${index}`}
            d={path.d}
            className={`tgr-stroke tgr-lane-${colorLane(path.lane)}`}
          />
        ))}
        {graph.rows.map((row, index) => (
          <Glyph key={row.id} row={row} cx={laneX(row.lane)} cy={rowAnchor(boxes, index)} />
        ))}
      </svg>
      <ol className="tgr-rows" ref={listRef} aria-label={copy.timelineLabel} style={{ paddingLeft: `${width}px` }}>
        {graph.rows.map(row => {
          const block = projected.blocks.get(row.id)
          const text = texts.get(row.id)
          const batch = row.batchId ? batchById.get(row.batchId) : undefined
          const parallel = row.fork && batch && batch.memberIds.length >= 2 ? batch.memberIds.length : 0
          const hierarchyParts: string[] = []
          if (row.lane > 0) hierarchyParts.push(copy.branchDepth(row.lane))
          if (row.call.parentId !== null) {
            const parentRow = rowById.get(row.call.parentId)
            if (parentRow) {
              const parentVerb = toolVerb(parentRow.call.name, locale)
              const parentSummary = texts.get(parentRow.id)?.summary
              const parentLabel = parentVerb && parentSummary
                ? `${parentVerb} ${parentSummary}`
                : (parentVerb || parentSummary)
              if (parentLabel) hierarchyParts.push(copy.childOf(parentLabel))
            }
          }
          if (batch && batch.memberIds.length >= 2) {
            const memberIndex = batch.memberIds.indexOf(row.id)
            if (memberIndex >= 0) hierarchyParts.push(copy.parallelMember(memberIndex + 1, batch.memberIds.length))
          }
          const hierarchyText = hierarchyParts.join(copy.listSeparator)
          const expanded = open.has(row.id)
          const preparing = row.call.preparing === true
          const live = !preparing && row.call.end === null
          const phase = preparing ? 'preparing' : live ? 'running' : 'settled'
          const resetKey = `${treeId}:${phase}`
          const rawName = row.call.name || row.id
          const useNative = nativeTree !== undefined && block !== undefined && failedRows.get(row.id) !== resetKey
          const fallbackRow = (
            <FallbackChanges block={block}>{(stats, edit) => <>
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
                <span className="tgr-name" title={rawName}>{toolVerb(row.call.name, locale) || row.id}</span>
                {text?.summary ? <span className="tgr-sep" aria-hidden="true" /> : null}
                {text?.summary ? <span className="tgr-arg">{text.summary}</span> : null}
                {hierarchyText ? <span className="tgr-sr-only">{`${copy.listSeparator}${hierarchyText}`}</span> : null}
                <span className="tgr-meta">
                  {stats?.added ? <span className="tgr-diff-add">+{stats.added}</span> : null}
                  {stats?.removed ? <span className="tgr-diff-remove">−{stats.removed}</span> : null}
                  {parallel ? <span className="tgr-parallel">{copy.parallel(parallel)}</span> : null}
                  {live ? <span className="tgr-state">{copy.running}</span> : null}
                  {preparing ? <span className="tgr-state tgr-state-queued">{copy.queued}</span> : null}
                  {row.call.error ? <span className="tgr-state tgr-state-error">{copy.failed}</span> : null}
                  <svg className="tgr-chevron" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                    <path d="M4.5 2.75L7.75 6L4.5 9.25" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </button>
              {expanded && block ? <Detail block={block} edit={edit} text={text} copy={copy} cwd={cwd} /> : null}
            </>}</FallbackChanges>
          )
          return (
            <li
              key={row.id}
              className="tgr-row"
              data-native={useNative || undefined}
              data-parallel={parallel || undefined}
              data-open={(!useNative && expanded) || undefined}
              data-live={live || undefined}
              data-preparing={preparing || undefined}
              data-call-id={useNative ? row.id : undefined}
              data-lane={useNative ? row.lane : undefined}
              data-glyph={useNative ? row.glyph : undefined}
              data-kind={useNative ? row.kind : undefined}
              data-batch={useNative ? (row.batchId ?? '') : undefined}
              data-chat-anchor-key={!useNative ? `call:${row.id}` : undefined}
              data-chat-call-id={!useNative ? row.id : undefined}
            >
              {useNative ? (
                <NativeRowBoundary
                  key={resetKey}
                  resetKey={resetKey}
                  fallback={fallbackRow}
                  onError={(error, info) => {
                    setFailedRows(current => {
                      if (current.get(row.id) === resetKey) return current
                      const next = new Map(current)
                      next.set(row.id, resetKey)
                      return next
                    })
                    onNativeError?.(row.id, error)
                    logger?.warn('row.native.crashed', 'Native tool row crashed; degraded that row to fallback renderer.', error, {
                      toolName: row.call.name || 'unknown',
                      phase,
                      lane: row.lane,
                      hasComponentStack: Boolean(info.componentStack),
                    })
                  }}
                >
                  <div className="tgr-native-host">
                    {hierarchyText ? <span className="tgr-sr-only">{hierarchyText}</span> : null}
                    <NativeToolRow
                      NativeTree={nativeTree}
                      hostProps={hostProps}
                      baseNode={props.node}
                      rowKey={row.id}
                      block={block}
                      renderToolview={renderToolview}
                    />
                    {parallel ? <span className="tgr-parallel">{copy.parallel(parallel)}</span> : null}
                  </div>
                </NativeRowBoundary>
              ) : fallbackRow}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function Glyph(props: { row: GraphRow; cx: number; cy: number }) {
  const preparing = props.row.call.preparing === true
  const live = !preparing && props.row.call.end === null
  const tone = props.row.call.error
    ? 'tgr-glyph-error'
    : live && props.row.lane === 0
      ? 'tgr-glyph-live'
      : `tgr-lane-${colorLane(props.row.lane)}`
  const pulse = live ? <circle cx={props.cx} cy={props.cy} r={5.5} className={`tgr-pulse ${tone}`} /> : null
  if (preparing) {
    return (
      <g>
        <circle cx={props.cx} cy={props.cy} r={4.5} className="tgr-ring-knockout" />
        <circle cx={props.cx} cy={props.cy} r={3} className="tgr-glyph-queued" />
      </g>
    )
  }
  if (props.row.glyph === 'diamond') {
    const { cx, cy } = props
    return (
      <g>
        {pulse}
        <polygon points={`${cx},${cy - 4} ${cx + 4},${cy} ${cx},${cy + 4} ${cx - 4},${cy}`} className={`tgr-glyph ${tone}`} />
      </g>
    )
  }
  if (props.row.glyph === 'concentric') {
    return (
      <g>
        {pulse}
        <circle cx={props.cx} cy={props.cy} r={6.25} className="tgr-ring-knockout" />
        <circle cx={props.cx} cy={props.cy} r={4.5} className={`tgr-ring ${tone}`} />
        <circle cx={props.cx} cy={props.cy} r={2} className={`tgr-glyph-core ${tone}`} />
      </g>
    )
  }
  return (
    <g>
      {pulse}
      <circle cx={props.cx} cy={props.cy} r={props.row.glyph === 'bullet' ? 2.75 : 3.25} className={`tgr-glyph ${tone}`} />
    </g>
  )
}

// Native rows never mount this component. Retain the match indices across
// layout, expansion and streaming updates and build line objects only on demand.
type EditComparison = ReturnType<typeof compareEdit>
function FallbackChanges({ block, children }: {
  block: ToolBlock | undefined
  children(stats: ReturnType<typeof changeStats>, edit?: EditComparison): ReactNode
}) {
  const args = useMemo(() => block && toolNameOf(block) === 'edit' ? argsRecord(block) : undefined, [block])
  const before = args?.old_string ?? args?.oldString
  const after = args?.new_string ?? args?.newString
  const edit = useMemo(() => args ? compareEdit(before, after) : undefined, [!!args, before, after])
  const stats = useMemo(() => block ? changeStats(block, edit) : undefined, [block, edit])
  return children(stats, edit)
}

interface DetailProps {
  readonly edit?: EditComparison
  readonly block: ToolBlock
  readonly text: ReturnType<typeof callText> | undefined
  readonly copy: TrajectoryCopy
  readonly cwd?: string
}

function Detail(props: DetailProps) {
  const { block, copy } = props
  const args = argsRecord(block)
  const name = toolNameOf(block)
  const result = props.text?.resultText ?? ''
  const error = props.text?.errorText ?? ''
  const sections: ReactNode[] = []

  if (name === 'bash' || name === 'pwsh' || name === 'run_code') {
    const description = stringArg(args, 'description')
    const command = stringArg(args, 'command') || stringArg(args, 'cmd') || stringArg(args, 'code')
    if (description && description !== props.text?.summary) {
      sections.push(<div key="description" className="tgr-detail-text">{description}</div>)
    }
    if (command) sections.push(<LineBlock key="command" copy={copy} label={copy.command} lines={linesOf(command).map((line, index) => index === 0 ? `$ ${line}` : line)} />)
    if (result) sections.push(<LineBlock key="output" copy={copy} label={copy.output} lines={linesOf(result)} />)
  } else if (name === 'edit') {
    sections.push(<PathLine key="path" path={stringArg(args, 'path') || stringArg(args, 'file_path')} copy={copy} cwd={props.cwd} />)
    const diff = (props.edit ? editDiff(props.edit) : []).map(({ kind, text }) => ({
      text: (kind === 'add' ? '+ ' : kind === 'remove' ? '- ' : '  ') + text,
      tone: kind === 'context' ? '' : kind,
    }))
    if (diff.length) sections.push(<LineBlock key="diff" copy={copy} label={copy.diff} lines={diff} />)
    if (args?.replace_all === true) sections.push(<div key="replace-all" className="tgr-detail-note">{copy.replaceAll}</div>)
    if (result) sections.push(<LineBlock key="result" copy={copy} label={copy.result} lines={linesOf(result)} />)
  } else if (name === 'apply_patch') {
    sections.push(<PathLine key="path" path={stringArg(args, 'path') || stringArg(args, 'file_path')} copy={copy} cwd={props.cwd} />)
    const patch = stringArg(args, 'patch') || stringArg(args, 'content') || stringArg(args, 'input')
    if (patch) {
      sections.push(<LineBlock key="patch" copy={copy} label={copy.patch} lines={classifyPatchLines(patch).map(({ text, kind }) => ({
        text,
        tone: kind === 'header' || kind === 'hunk' ? 'mute' : kind === 'add' ? 'add' : kind === 'remove' ? 'remove' : '',
      }))} />)
    }
    if (result) sections.push(<LineBlock key="result" copy={copy} label={copy.result} lines={linesOf(result)} />)
  } else if (name === 'write') {
    sections.push(<PathLine key="path" path={stringArg(args, 'path') || stringArg(args, 'file_path')} copy={copy} cwd={props.cwd} />)
    const content = stringArg(args, 'content')
    if (content) sections.push(<LineBlock key="content" copy={copy} label={copy.content} lines={linesOf(content)} />)
    if (result) sections.push(<LineBlock key="result" copy={copy} label={copy.result} lines={linesOf(result)} />)
  } else if (name === 'read' || name === 'read_image') {
    sections.push(<PathLine key="path" path={stringArg(args, 'path') || stringArg(args, 'file_path')} copy={copy} cwd={props.cwd} />)
    const offset = numberArg(args, 'offset')
    const limit = numberArg(args, 'limit')
    if (offset !== undefined && limit !== undefined) sections.push(<div key="range" className="tgr-detail-note">{copy.lines(offset, offset + limit - 1)}</div>)
    else if (offset !== undefined) sections.push(<div key="range" className="tgr-detail-note">{copy.fromLine(offset)}</div>)
    if (result) sections.push(<LineBlock key="result" copy={copy} label={copy.result} lines={linesOf(result)} />)
  } else if (name === 'grep' || name === 'glob') {
    if (args) sections.push(<Chips key="chips" args={args} copy={copy} cwd={props.cwd} />)
    if (result) sections.push(<LineBlock key="result" copy={copy} label={copy.result} lines={linesOf(result)} />)
  } else if (name === 'web_search' || name === 'web_fetch') {
    const value = name === 'web_search' ? stringArg(args, 'query') : stringArg(args, 'url')
    if (value) sections.push(<div key="target" className="tgr-detail-text"><span className="tgr-detail-inline-label">{name === 'web_search' ? copy.query : copy.url}</span>{value}</div>)
    if (result) sections.push(<LineBlock key="result" copy={copy} label={copy.result} lines={linesOf(result)} />)
  } else if (name === 'subagent' || name === 'subagent_fork' || name === 'spawn_teammate') {
    const agent = stringArg(args, 'name')
    const description = stringArg(args, 'description')
    if (agent) sections.push(<div key="agent" className="tgr-detail-text"><span className="tgr-detail-inline-label">{copy.name}</span>{agent}</div>)
    if (description) sections.push(<div key="description" className="tgr-detail-text"><span className="tgr-detail-inline-label">{copy.description}</span>{description}</div>)
    const prompt = stringArg(args, 'prompt')
    if (prompt) sections.push(<LineBlock key="prompt" copy={copy} label={copy.prompt} lines={linesOf(prompt)} />)
    if (result) sections.push(<LineBlock key="result" copy={copy} label={copy.result} lines={linesOf(result)} />)
  } else {
    sections.push(<GenericArgs key="args" block={block} copy={copy} />)
    if (result) sections.push(<LineBlock key="result" copy={copy} label={copy.result} lines={linesOf(result)} />)
  }

  return (
    <div className="tgr-detail">
      {error ? <div className="tgr-error-line">{error}</div> : null}
      {sections}
    </div>
  )
}

type DetailLine = string | { text: string; tone?: string }

function linesOf(text: string): string[] {
  return text === '' ? [] : text.split(/\r?\n/)
}

function normalizeLines(lines: readonly DetailLine[]): { text: string; tone?: string }[] {
  return lines.map(line => typeof line === 'string' ? { text: line } : line)
}

function LineBlock(props: { label: string; lines: readonly DetailLine[]; copy: TrajectoryCopy }) {
  const [all, setAll] = useState(false)
  const labelId = useId()
  const lines = normalizeLines(props.lines)
  const shown = all ? lines : lines.slice(0, 12)
  return (
    <section className="tgr-detail-section">
      <div id={labelId} className="tgr-detail-label">{props.label}</div>
      <div className="tgr-block" tabIndex={0} role="region" aria-labelledby={labelId}>{shown.map((line, index) => (
        <div key={index} className={line.tone ? `tgr-line-${line.tone}` : undefined}>{line.text || ' '}</div>
      ))}</div>
      {lines.length > 12 ? (
        <button type="button" className="tgr-more" onClick={() => setAll(value => !value)}>
          {all ? props.copy.showLess : props.copy.showAll(lines.length)}
        </button>
      ) : null}
    </section>
  )
}

function PathLine(props: { path: string; copy: TrajectoryCopy; cwd?: string }) {
  if (!props.path) return null
  return <div className="tgr-detail-text"><span className="tgr-detail-inline-label">{props.copy.path}</span>{displayPath(props.path, props.cwd)}</div>
}

function Chips(props: { args: Record<string, unknown>; copy: TrajectoryCopy; cwd?: string }) {
  const chips = Object.entries(props.args).filter(([, value]) =>
    (typeof value === 'string' && value.length <= 120 && !value.includes('\n'))
    || typeof value === 'number'
    || typeof value === 'boolean')
  if (chips.length === 0) return null
  return (
    <div className="tgr-chips">
      {chips.map(([key, value]) => (
        <span key={key} className="tgr-chip">
          <span className="tgr-chip-key">{chipLabel(key, props.copy)}</span>
          {typeof value === 'string' && ['path', 'file_path', 'filePath', 'file'].includes(key) ? displayPath(value, props.cwd) : String(value)}
        </span>
      ))}
    </div>
  )
}

function chipLabel(key: string, copy: TrajectoryCopy): string {
  if (key === 'pattern' || key === 'glob') return copy.pattern
  if (['path', 'file_path', 'filePath', 'file'].includes(key)) return copy.path
  if (key === 'query') return copy.query
  if (key === 'url') return copy.url
  if (key === 'description') return copy.description
  if (key === 'name') return copy.name
  return key
}

function GenericArgs(props: { block: ToolBlock; copy: TrajectoryCopy }) {
  const args = argsRecord(props.block)
  if (!args) {
    const raw = argsRawOf(props.block)
    return raw ? <LineBlock copy={props.copy} label={props.copy.arguments} lines={linesOf(raw)} /> : null
  }
  const inline: [string, unknown][] = []
  const blocks: [string, string][] = []
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string') {
      if (!value.includes('\n') && value.length <= 100) inline.push([key, value])
      else blocks.push([key, value])
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      inline.push([key, value])
    } else if (value !== undefined) {
      blocks.push([key, JSON.stringify(value, null, 2)])
    }
  }
  return (
    <section className="tgr-detail-section">
      <div className="tgr-detail-label">{props.copy.arguments}</div>
      {inline.length ? (
        <dl className="tgr-kv">
          {inline.map(([key, value]) => (
            <div key={key} className="tgr-kv-row"><dt>{key}</dt><dd>{String(value)}</dd></div>
          ))}
        </dl>
      ) : null}
      {blocks.map(([key, value]) => <LineBlock key={key} copy={props.copy} label={key} lines={linesOf(value)} />)}
    </section>
  )
}

function stringArg(args: Record<string, unknown> | undefined, key: string): string {
  const value = args?.[key]
  return typeof value === 'string' ? value : ''
}

function numberArg(args: Record<string, unknown> | undefined, key: string): number | undefined {
  const value = args?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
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
  // Shadows client-ui-tool's ToolCallTree while delegating each flattened row back
  // to the native ToolCallTree and mirrored tool.call.toolview / tool.call.images
  // entries so native DSH cards and plugin toolviews stay intact.
  ctx.effect(() => installToolGraphSlot(
    client.slots,
    (props, nativeTree) => (
      <ToolGraphNode
        {...(props as ToolGraphProps)}
        locale={(props.locale as LocaleSource | undefined) ?? client.locale}
        nativeTree={nativeTree}
        logger={logger}
      />
    ),
    logger,
  ), 'tool-graph.node')
  logger.debug('slot.ready', 'Registered the tool-call trajectory renderer.')
}
