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
export function railPaths(graph: TrajectoryGraph, boxes: readonly RowBox[]): RailPath[] {
  const paths: RailPath[] = []
  const covered = batchSideRows(graph)
  const graphBottom = boxes.length === 0 ? 0 : bottom(boxes, boxes.length - 1)
  for (let index = 0; index < graph.rows.length; index++) {
    if (covered.has(index)) continue
    const row = graph.rows[index]!
    const box = boxes[index] ?? { top: index * ROW_HEIGHT, height: ROW_HEIGHT }
    paths.push({
      d: `M ${round(laneX(row.lane))} ${round(box.top)} V ${round(box.top + box.height)}`,
      lane: row.lane,
      role: 'stem',
      live: row.call.end === null,
    })
  }
  for (const batch of graph.batches) {
    const forkY = rowAnchor(boxes, batch.forkRow)
    const landY = Math.max(rowAnchor(boxes, batch.landRow), forkY)
    const joinY = rowAnchor(boxes, batch.joinRow)
    const joinEnd = Math.max(bottom(boxes, batch.joinRow), joinY)
    const trunkTop = boxes[batch.forkRow]?.top ?? forkY
    paths.push({
      d: `M ${round(laneX(batch.parentLane))} ${round(trunkTop)} V ${round(joinEnd)}`,
      lane: batch.parentLane,
      role: 'stem',
      live: false,
    })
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
      if (endY > landY) {
        paths.push({
          d: `M ${round(laneX(lane))} ${round(landY)} V ${round(endY)}`,
          lane,
          role: 'stem',
          live,
        })
      }
      if (!live) {
        paths.push({
          d: forkPath(laneX(lane), laneX(batch.parentLane), joinY, joinEnd),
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
export function rootOverlayPaths(placement: RootPlacement, height: number, rootCenterY: number): RailPath[] {
  if (!placement.batch && !placement.continueUp && !placement.continueDown) return []
  const paths: RailPath[] = []
  const span = Math.max(height, rootCenterY + FORK_DROP)
  const landY = Math.min(Math.max(rootCenterY, FORK_DROP), span)
  const joinY = Math.max(span - FORK_DROP, rootCenterY)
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

/** Pip centers in 0..1 for the scroll rail, one per row. */
export function pipFractions(rowCount: number): number[] {
  if (rowCount <= 0) return []
  return Array.from({ length: rowCount }, (_, index) => (index + 0.5) / rowCount)
}
