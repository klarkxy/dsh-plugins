/**
 * Rail geometry for one whole contiguous run. Fork and join curves use a
 * bounded vertical bend (`CURVE_SPAN`) so expanding a row's details stretches
 * straight vertical stems instead of distorting curves. Sibling lanes in one
 * braid share a vertical bend window so higher lanes stay strictly to the right
 * of lower lanes at every height.
 */

import type { GraphBatch, GraphRow, TrajectoryGraph } from './model.ts'

export const LANE_WIDTH = 14
export const RAIL_PAD = 6
export const ROW_HEIGHT = 26
export const CURVE_SPAN = 14

export interface RowBox {
  readonly top: number
  readonly height: number
  /** Distance from the row top to the node. An expanded detail keeps the node on the title. */
  readonly anchor?: number
}

export interface RailPath {
  readonly d: string
  readonly lane: number
  readonly role: 'stem' | 'fork' | 'join'
}

export function laneX(lane: number): number {
  return RAIL_PAD + lane * LANE_WIDTH + LANE_WIDTH / 2
}

/** Trunk plus three branch colors, reused after the third side lane. */
export function colorLane(lane: number): number {
  if (lane <= 0) return 0
  return ((lane - 1) % 3) + 1
}

export function railWidth(laneCount: number): number {
  return RAIL_PAD * 2 + Math.max(laneCount, 1) * LANE_WIDTH
}

export function estimateBoxes(rowCount: number): RowBox[] {
  return Array.from({ length: rowCount }, (_, index) => ({
    top: index * ROW_HEIGHT,
    height: ROW_HEIGHT,
    anchor: ROW_HEIGHT / 2,
  }))
}

export function boxesFor(rowCount: number, measured: readonly RowBox[] | undefined): readonly RowBox[] {
  if (measured && measured.length === rowCount && measured.every(box => box.height > 0)) return measured
  return estimateBoxes(rowCount)
}

function round(value: number): string {
  return (Math.round(value * 100) / 100).toString()
}

export function forkPath(x0: number, x1: number, y0: number, y1: number): string {
  const mid = (y0 + y1) / 2
  return `M ${round(x0)} ${round(y0)} C ${round(x0)} ${round(mid)} ${round(x1)} ${round(mid)} ${round(x1)} ${round(y1)}`
}

/** Node center. Uses the title anchor when a row is taller than its button. */
export function rowAnchor(boxes: readonly RowBox[], index: number): number {
  const box = boxes[index] ?? { top: index * ROW_HEIGHT, height: ROW_HEIGHT, anchor: ROW_HEIGHT / 2 }
  return box.top + (box.anchor ?? box.height / 2)
}

function bottom(boxes: readonly RowBox[], index: number): number {
  const box = boxes[index] ?? { top: index * ROW_HEIGHT, height: ROW_HEIGHT }
  return box.top + box.height
}

interface BatchInfo {
  readonly batch: GraphBatch
  readonly sideLanes: readonly number[]
  readonly liveLanes: ReadonlySet<number>
  readonly hasSettledSide: boolean
  readonly forkStart: number
  readonly forkEnd: number
  readonly target: number
  readonly joinStart: number
  readonly joinEnd: number
}

function liveLanesFor(rowById: ReadonlyMap<string, GraphRow>, batch: GraphBatch): Set<number> {
  const live = new Set<number>()
  for (let index = 0; index < batch.memberIds.length; index++) {
    const lane = batch.lanes[index]
    if (lane === undefined) continue
    const row = rowById.get(batch.memberIds[index]!)
    if (row !== undefined && row.call.end === null && row.call.preparing !== true) {
      live.add(lane)
    }
  }
  return live
}

/** An enclosing braid already draws this parent lane, so a join can target the outer trunk. */
function joinTarget(
  batch: GraphBatch,
  settledSideByJoinRow: ReadonlyMap<number, ReadonlyMap<number, readonly GraphBatch[]>>,
): number {
  let lane = batch.parentLane
  const byLane = settledSideByJoinRow.get(batch.joinRow)
  if (!byLane) return lane
  const seen = new Set<string>([batch.id])
  for (;;) {
    const candidates = byLane.get(lane)
    if (!candidates) return lane
    let outer: GraphBatch | undefined
    for (const candidate of candidates) {
      if (!seen.has(candidate.id)) {
        outer = candidate
        break
      }
    }
    if (!outer) return lane
    seen.add(outer.id)
    lane = outer.parentLane
  }
}

function clampTotal(boxes: readonly RowBox[]): number {
  return boxes.length === 0 ? 0 : bottom(boxes, boxes.length - 1)
}

/** Extract every vertical coordinate referenced by an SVG path (including `V` commands). */
export function pathYs(d: string): number[] {
  const tokens = d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? []
  const ys: number[] = []
  let command = ''
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]!
    if (/^[A-Za-z]$/.test(token)) {
      command = token
      index += 1
      continue
    }
    if (command === 'V') {
      ys.push(Number(token))
      index += 1
    } else if (command === 'H') {
      index += 1
    } else if (command === 'M' || command === 'L' || command === 'C') {
      if (index + 1 < tokens.length) ys.push(Number(tokens[index + 1]))
      index += 2
    } else {
      index += 1
    }
  }
  return ys
}

function firstSideRow(graph: TrajectoryGraph, batch: GraphBatch): number {
  for (let index = batch.landRow; index <= batch.joinRow; index++) {
    const row = graph.rows[index]
    if (row && row.lane !== batch.parentLane) return index
  }
  return batch.landRow
}

function lastRowOnLane(graph: TrajectoryGraph, batch: GraphBatch, lane: number): number {
  for (let index = batch.joinRow; index >= batch.landRow; index--) {
    if (graph.rows[index]?.lane === lane) return index
  }
  return batch.joinRow
}

function batchForkWindow(graph: TrajectoryGraph, batch: GraphBatch, boxes: readonly RowBox[]): readonly [number, number] {
  const landRow = graph.rows[batch.landRow]
  const landY = rowAnchor(boxes, batch.landRow)
  const sideY = rowAnchor(boxes, firstSideRow(graph, batch))

  // When the first member continues on the parent lane and either starts the
  // run or follows a side-lane join, peel side branches cleanly below `landY`
  // so no curve overhangs row 0 or crosses an incoming join above `landRow`.
  if (landRow?.lane === batch.parentLane) {
    const prevRow = batch.landRow > 0 ? graph.rows[batch.forkRow] : undefined
    if (!prevRow || prevRow.lane !== batch.parentLane) {
      const start = landY
      const end = Math.min(start + CURVE_SPAN, Math.max(start, sideY))
      return [start, end]
    }
  }

  const prevAnchor = batch.landRow === 0 ? 0 : rowAnchor(boxes, batch.forkRow)
  const start = Math.max(prevAnchor, landY - CURVE_SPAN)
  return [start, Math.max(start, landY)]
}

function batchJoinWindow(
  graph: TrajectoryGraph,
  batch: GraphBatch,
  boxes: readonly RowBox[],
  target: number,
): readonly [number, number] {
  const joinY = rowAnchor(boxes, batch.joinRow)
  const nextRow = graph.rows[batch.joinRow + 1]
  // Merge directly into the next node when it sits on the target lane so there
  // is no floating gap between the merge curve and the following row's dot.
  const end = nextRow && nextRow.lane === target
    ? rowAnchor(boxes, batch.joinRow + 1)
    : Math.max(bottom(boxes, batch.joinRow), joinY)
  const start = Math.max(joinY, end - CURVE_SPAN)
  return [start, Math.max(start, end)]
}

/**
 * Stems, shared-window forks, and joins for one contiguous run. The trunk never
 * sticks out above its first trunk node or below its last one, except for the
 * connector needed where a batch forks from or joins back onto lane 0. A single
 * solo call draws only its glyph.
 */
export function railPaths(graph: TrajectoryGraph, boxes: readonly RowBox[]): RailPath[] {
  if (graph.rows.length <= 1 && graph.batches.length === 0) return []
  const paths: RailPath[] = []
  const totalHeight = clampTotal(boxes)

  const rowById = new Map<string, GraphRow>()
  let firstTrunkRow = -1
  let lastTrunkRow = -1
  for (let index = 0; index < graph.rows.length; index++) {
    const row = graph.rows[index]!
    if (!rowById.has(row.id)) rowById.set(row.id, row)
    if (row.lane === 0) {
      if (firstTrunkRow < 0) firstTrunkRow = index
      lastTrunkRow = index
    }
  }

  let trunkStart: number | undefined
  let trunkEnd: number | undefined
  if (firstTrunkRow >= 0) {
    trunkStart = rowAnchor(boxes, firstTrunkRow)
    trunkEnd = rowAnchor(boxes, lastTrunkRow)
  }

  const batchSideLanes: number[][] = []
  const batchLiveLanes: Set<number>[] = []
  const settledSideByJoinRow = new Map<number, Map<number, GraphBatch[]>>()

  for (const batch of graph.batches) {
    const seenSide = new Set<number>()
    const sideLanes: number[] = []
    for (const lane of batch.lanes) {
      if (lane === batch.parentLane || seenSide.has(lane)) continue
      seenSide.add(lane)
      sideLanes.push(lane)
    }
    const liveLanes = liveLanesFor(rowById, batch)
    batchSideLanes.push(sideLanes)
    batchLiveLanes.push(liveLanes)

    for (const lane of sideLanes) {
      if (liveLanes.has(lane)) continue
      let byLane = settledSideByJoinRow.get(batch.joinRow)
      if (!byLane) {
        byLane = new Map<number, GraphBatch[]>()
        settledSideByJoinRow.set(batch.joinRow, byLane)
      }
      let list = byLane.get(lane)
      if (!list) {
        list = []
        byLane.set(lane, list)
      }
      list.push(batch)
    }
  }

  const batchInfos: BatchInfo[] = []
  const batchesByParentLane = new Map<number, BatchInfo[]>()
  const settledBatchesByTarget = new Map<number, BatchInfo[]>()

  for (let index = 0; index < graph.batches.length; index++) {
    const batch = graph.batches[index]!
    const sideLanes = batchSideLanes[index]!
    const liveLanes = batchLiveLanes[index]!
    const hasSettledSide = sideLanes.some(lane => !liveLanes.has(lane))
    const [forkStart, forkEnd] = batchForkWindow(graph, batch, boxes)
    const target = joinTarget(batch, settledSideByJoinRow)
    const [joinStart, joinEnd] = batchJoinWindow(graph, batch, boxes, target)
    const info: BatchInfo = {
      batch,
      sideLanes,
      liveLanes,
      hasSettledSide,
      forkStart,
      forkEnd,
      target,
      joinStart,
      joinEnd,
    }
    batchInfos.push(info)

    let byParent = batchesByParentLane.get(batch.parentLane)
    if (!byParent) {
      byParent = []
      batchesByParentLane.set(batch.parentLane, byParent)
    }
    byParent.push(info)

    if (hasSettledSide) {
      let byTarget = settledBatchesByTarget.get(target)
      if (!byTarget) {
        byTarget = []
        settledBatchesByTarget.set(target, byTarget)
      }
      byTarget.push(info)
    }
  }

  for (const info of batchInfos) {
    if (info.sideLanes.length === 0) continue
    if (info.batch.parentLane === 0) {
      trunkStart = trunkStart === undefined ? info.forkStart : Math.min(trunkStart, info.forkStart)
      trunkEnd = trunkEnd === undefined ? info.forkStart : Math.max(trunkEnd, info.forkStart)
    }
    if (info.target === 0 && info.hasSettledSide && info.joinEnd > info.joinStart) {
      trunkStart ??= info.forkStart
      trunkEnd = Math.max(trunkEnd ?? 0, info.joinEnd)
    }
  }
  if (trunkStart !== undefined && trunkEnd !== undefined && trunkEnd > trunkStart) {
    paths.push({
      d: `M ${round(laneX(0))} ${round(trunkStart)} V ${round(trunkEnd)}`,
      lane: 0,
      role: 'stem',
    })
  }

  const lastRowIndex = graph.rows.length - 1
  for (const info of batchInfos) {
    const { batch, sideLanes, liveLanes, forkStart, forkEnd, target, joinStart, joinEnd } = info
    for (const lane of sideLanes) {
      const live = liveLanes.has(lane)
      let stemEnd: number
      if (live) {
        if (batch.joinRow < lastRowIndex) {
          stemEnd = totalHeight
        } else {
          let laneEndAnchor = rowAnchor(boxes, lastRowOnLane(graph, batch, lane))
          const forkedChildren = batchesByParentLane.get(lane)
          if (forkedChildren) {
            for (const other of forkedChildren) {
              if (other.batch.id === batch.id || other.batch.landRow < batch.landRow || other.batch.joinRow > batch.joinRow) continue
              laneEndAnchor = Math.max(laneEndAnchor, other.forkStart)
            }
          }
          const joiningChildren = settledBatchesByTarget.get(lane)
          if (joiningChildren) {
            for (const other of joiningChildren) {
              if (other.batch.id === batch.id || other.batch.landRow < batch.landRow || other.batch.joinRow > batch.joinRow) continue
              laneEndAnchor = Math.max(laneEndAnchor, other.joinEnd)
            }
          }
          stemEnd = laneEndAnchor
        }
      } else {
        stemEnd = joinStart
      }
      if (forkEnd > forkStart) {
        paths.push({
          d: forkPath(laneX(batch.parentLane), laneX(lane), forkStart, forkEnd),
          lane,
          role: 'fork',
        })
      }
      if (stemEnd > forkEnd) {
        paths.push({
          d: `M ${round(laneX(lane))} ${round(forkEnd)} V ${round(stemEnd)}`,
          lane,
          role: 'stem',
        })
      }
      if (!live && joinEnd > joinStart) {
        paths.push({
          d: forkPath(laneX(lane), laneX(target), joinStart, joinEnd),
          lane,
          role: 'join',
        })
      }
    }
  }

  // Geometry is derived from measured boxes, but clamp anyway: a host-side
  // fractional resize must never leave ink outside the run's vertical extent.
  return paths.filter(path => pathYs(path.d).every(y => y >= 0 && y <= totalHeight))
}
