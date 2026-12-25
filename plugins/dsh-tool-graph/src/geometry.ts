/**
 * Rail geometry for one whole contiguous run. Fork and join curves use a
 * bounded vertical bend (`CURVE_SPAN`) so expanding a row's details stretches
 * straight vertical stems instead of distorting curves. Sibling lanes in one
 * braid share a vertical bend window so higher lanes stay strictly to the right
 * of lower lanes at every height.
 */

import type { GraphBatch, TrajectoryGraph } from './model.ts'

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

export function boxesFor(rowCount: number, measured: readonly RowBox[] | undefined): RowBox[] {
  if (measured && measured.length === rowCount && measured.every(box => box.height > 0)) return [...measured]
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

function liveLane(graph: TrajectoryGraph, batch: GraphBatch, lane: number): boolean {
  return batch.memberIds.some((id, index) => {
    if (batch.lanes[index] !== lane) return false
    const row = graph.rows.find(item => item.id === id)
    return row !== undefined && row.call.end === null && row.call.preparing !== true
  })
}

/** An enclosing braid already draws this parent lane, so a join can target the outer trunk. */
function joinTarget(graph: TrajectoryGraph, batch: GraphBatch): number {
  let lane = batch.parentLane
  const seen = new Set<string>([batch.id])
  for (;;) {
    const outer = graph.batches.find(other =>
      !seen.has(other.id)
      && other.joinRow === batch.joinRow
      && other.lanes.some(member => member === lane && member !== other.parentLane)
      && !liveLane(graph, other, lane))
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
  const trunkRows = graph.rows.flatMap((row, index) => row.lane === 0 ? [index] : [])

  let trunkStart: number | undefined
  let trunkEnd: number | undefined
  if (trunkRows.length > 0) {
    trunkStart = rowAnchor(boxes, trunkRows[0]!)
    trunkEnd = rowAnchor(boxes, trunkRows[trunkRows.length - 1]!)
  }

  for (const batch of graph.batches) {
    const sideLanes = batch.lanes.filter(lane => lane !== batch.parentLane)
    if (sideLanes.length === 0) continue
    const [forkStart] = batchForkWindow(graph, batch, boxes)
    if (batch.parentLane === 0) {
      trunkStart = trunkStart === undefined ? forkStart : Math.min(trunkStart, forkStart)
      trunkEnd = trunkEnd === undefined ? forkStart : Math.max(trunkEnd, forkStart)
    }
    const target = joinTarget(graph, batch)
    const [joinStart, joinEnd] = batchJoinWindow(graph, batch, boxes, target)
    const hasSettledSide = sideLanes.some(lane => !liveLane(graph, batch, lane))
    if (target === 0 && hasSettledSide && joinEnd > joinStart) {
      trunkStart ??= forkStart
      trunkEnd = Math.max(trunkEnd ?? 0, joinEnd)
    }
  }
  if (trunkStart !== undefined && trunkEnd !== undefined && trunkEnd > trunkStart) {
    paths.push({
      d: `M ${round(laneX(0))} ${round(trunkStart)} V ${round(trunkEnd)}`,
      lane: 0,
      role: 'stem',
    })
  }

  for (const batch of graph.batches) {
    const [forkStart, forkEnd] = batchForkWindow(graph, batch, boxes)
    const target = joinTarget(graph, batch)
    const [joinStart, joinEnd] = batchJoinWindow(graph, batch, boxes, target)
    const seen = new Set<number>()
    for (const lane of batch.lanes) {
      if (lane === batch.parentLane || seen.has(lane)) continue
      seen.add(lane)
      const live = liveLane(graph, batch, lane)
      let laneEndAnchor = rowAnchor(boxes, lastRowOnLane(graph, batch, lane))
      if (live) {
        for (const other of graph.batches) {
          if (other.id === batch.id || other.landRow < batch.landRow || other.joinRow > batch.joinRow) continue
          if (other.parentLane === lane) {
            const [nestedForkStart] = batchForkWindow(graph, other, boxes)
            laneEndAnchor = Math.max(laneEndAnchor, nestedForkStart)
          }
          const nestedTarget = joinTarget(graph, other)
          if (nestedTarget === lane && other.lanes.some(member => member !== other.parentLane && !liveLane(graph, other, member))) {
            const [, nestedJoinEnd] = batchJoinWindow(graph, other, boxes, nestedTarget)
            laneEndAnchor = Math.max(laneEndAnchor, nestedJoinEnd)
          }
        }
      }
      const stemEnd = live
        ? (batch.joinRow < graph.rows.length - 1 ? totalHeight : laneEndAnchor)
        : joinStart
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
