/**
 * Rail geometry. Fork curves of one braid share a vertical window and move
 * from the parent x to the lane x, so a higher lane stays to the right of a
 * lower lane at every height in that window.
 */

import type { GraphBatch, RootPlacement, TrajectoryGraph } from './model.ts'

export const LANE_WIDTH = 16
export const RAIL_PAD = 8
export const ROW_HEIGHT = 28
export const FORK_DROP = 12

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
  readonly live: boolean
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

/** Cubic Bézier x with both controls stacked on the endpoint x values. */
export function branchX(t: number, fromX: number, toX: number): number {
  const u = 1 - t
  return u * u * u * fromX + 3 * u * u * t * fromX + 3 * u * t * t * toX + t * t * t * toX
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
  return batch.memberIds.some((id, index) => batch.lanes[index] === lane && graph.rows.find(row => row.id === id)?.call.end === null)
}

/** Row indexes whose side-lane stem is drawn by the batch, not by the row box. */
function batchSideRows(graph: TrajectoryGraph): Set<number> {
  const covered = new Set<number>()
  for (const batch of graph.batches) {
    const lanes = new Set(batch.lanes.filter(lane => lane !== batch.parentLane))
    for (let index = batch.landRow; index <= batch.joinRow; index++) {
      const row = graph.rows[index]
      if (row && lanes.has(row.lane)) covered.add(index)
    }
  }
  return covered
}

/**
 * Stems, shared-window forks, and joins for the calls inside one node.
 * A side lane runs from the shared landing height through every member to the
 * join. It does not stick out above the fork or below the merge, and a call
 * that is still running keeps the lane open instead of curving back.
 */
/**
 * When this side lane is itself merged by an outer braid on the same last row,
 * curves should meet that outer trunk. Otherwise they meet the immediate parent.
 */
/** An enclosing braid already draws this parent lane, so this batch must not draw it again. */
function parentLaneOwned(graph: TrajectoryGraph, batch: GraphBatch): boolean {
  return graph.batches.some(other =>
    other.id !== batch.id
    && other.landRow <= batch.landRow
    && other.joinRow >= batch.joinRow
    && other.lanes.some(lane => lane === batch.parentLane && lane !== other.parentLane))
}

function parentCallLive(graph: TrajectoryGraph, batch: GraphBatch): boolean {
  for (let index = Math.min(batch.forkRow, graph.rows.length - 1); index >= 0; index--) {
    const row = graph.rows[index]
    if (row && row.lane === batch.parentLane) return row.call.end === null
  }
  return false
}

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

export function railPaths(graph: TrajectoryGraph, boxes: readonly RowBox[], placement?: RootPlacement): RailPath[] {
  const paths: RailPath[] = []
  const covered = batchSideRows(graph)
  const graphBottom = boxes.length === 0 ? 0 : bottom(boxes, boxes.length - 1)
  const rootLand = Math.min(Math.max(rowAnchor(boxes, 0), FORK_DROP), Math.max(graphBottom, FORK_DROP))
  const rootJoin = boxes.length > 1
    ? Math.max(rowAnchor(boxes, boxes.length - 1), rootLand)
    : Math.max(graphBottom - FORK_DROP, rootLand)
  const clip = (lane: number, y0: number, y1: number): readonly [number, number] | null => {
    if (!placement || placement.lane <= 0 || lane !== placement.lane) return [y0, y1]
    let start = y0
    let end = y1
    if (placement.forkHere) start = Math.max(start, rootLand)
    if (placement.joinHere && !placement.liveLanes.includes(lane)) end = Math.min(end, rootJoin)
    return end > start ? [start, end] : null
  }
  const stem = (lane: number, y0: number, y1: number, live: boolean) => {
    const span = clip(lane, y0, y1)
    if (!span) return
    paths.push({
      d: `M ${round(laneX(lane))} ${round(span[0])} V ${round(span[1])}`,
      lane,
      role: 'stem',
      live,
    })
  }
  for (let index = 0; index < graph.rows.length; index++) {
    if (covered.has(index)) continue
    const row = graph.rows[index]!
    const box = boxes[index] ?? { top: index * ROW_HEIGHT, height: ROW_HEIGHT }
    stem(row.lane, box.top, box.top + box.height, row.call.end === null)
  }
  for (const batch of graph.batches) {
    const forkRow = graph.rows[batch.forkRow]
    // The previous row is another side branch, not the parent. Fork from where
    // that branch rejoined the parent, or the two curves cross.
    const forkY = forkRow && forkRow.lane !== batch.parentLane
      ? bottom(boxes, batch.forkRow)
      : rowAnchor(boxes, batch.forkRow)
    const landY = Math.max(rowAnchor(boxes, batch.landRow), forkY)
    const joinY = rowAnchor(boxes, batch.joinRow)
    const joinEnd = Math.max(bottom(boxes, batch.joinRow), joinY)
    let target = joinTarget(graph, batch)
    if (
      placement
      && placement.lane > 0
      && placement.joinHere
      && !placement.liveLanes.includes(placement.lane)
      && batch.joinRow === graph.rows.length - 1
      && target === placement.lane
    ) target = 0
    if (!parentLaneOwned(graph, batch)) {
      const from = bottom(boxes, batch.forkRow)
      const to = target === batch.parentLane ? joinEnd : joinY
      if (to > from) stem(batch.parentLane, from, to, parentCallLive(graph, batch) && target === batch.parentLane)
    }
    const seen = new Set<number>()
    batch.lanes.forEach(lane => {
      if (lane === batch.parentLane || seen.has(lane)) return
      seen.add(lane)
      const live = liveLane(graph, batch, lane)
      const endY = live ? Math.max(joinEnd, graphBottom) : joinY
      paths.push({
        d: forkPath(laneX(batch.parentLane), laneX(lane), forkY, landY),
        lane,
        role: 'fork',
        live,
      })
      if (endY > landY) stem(lane, landY, endY, live)
      if (!live) {
        paths.push({
          d: forkPath(laneX(lane), laneX(target), joinY, joinEnd),
          lane,
          role: 'join',
          live: false,
        })
      }
    })
  }
  return paths
}

/**
 * Pieces of a braid whose other roots are sibling chat nodes. Curves stay
 * inside this node; verticals run to the edges so the next tool row can continue them.
 */
export function rootOverlayPaths(placement: RootPlacement, height: number, rootCenterY: number, joinAnchor?: number): RailPath[] {
  if (!placement.batch && !placement.continueUp && !placement.continueDown) return []
  const paths: RailPath[] = []
  const span = Math.max(height, rootCenterY + FORK_DROP)
  const landY = Math.min(Math.max(rootCenterY, FORK_DROP), span)
  const joinY = joinAnchor ?? Math.max(span - FORK_DROP, rootCenterY)
  const live = new Set(placement.liveLanes)
  for (const lane of placement.throughLanes) {
    // This node's own lane is the graph stem. The overlay only continues the
    // trunk and the sibling lanes that are not drawn here.
    if (lane !== 0 && lane === placement.lane) continue
    const y0 = lane > 0 && placement.forkHere ? landY : 0
    const y1 = lane > 0 && placement.joinHere && !live.has(lane) ? joinY : span
    if (y1 <= y0) continue
    paths.push({
      d: `M ${round(laneX(lane))} ${round(y0)} V ${round(y1)}`,
      lane,
      role: 'stem',
      live: live.has(lane),
    })
  }
  if (placement.forkHere) {
    for (const lane of placement.throughLanes) {
      if (lane === 0) continue
      paths.push({
        d: forkPath(laneX(0), laneX(lane), 0, landY),
        lane,
        role: 'fork',
        live: live.has(lane),
      })
    }
  }
  if (placement.joinHere) {
    for (const lane of placement.throughLanes) {
      if (lane === 0 || live.has(lane)) continue
      paths.push({
        d: forkPath(laneX(lane), laneX(0), joinY, span),
        lane,
        role: 'join',
        live: false,
      })
    }
  }
  return paths
}

/**
 * Pip centers in 0..1. Measured rows use their title anchor over the content
 * height, so an expanded detail does not leave its pip on an even slot.
 */
export function pipFractions(boxes: readonly RowBox[]): number[] {
  if (boxes.length === 0) return []
  const total = boxes[boxes.length - 1]!.top + boxes[boxes.length - 1]!.height
  if (total <= 0) return boxes.map((_, index) => (index + 0.5) / boxes.length)
  return boxes.map(box => Math.min(1, Math.max(0, (box.top + (box.anchor ?? box.height / 2)) / total)))
}
