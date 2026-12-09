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
  return Array.from({ length: rowCount }, (_, index) => ({ top: index * ROW_HEIGHT, height: ROW_HEIGHT }))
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

function center(boxes: readonly RowBox[], index: number): number {
  const box = boxes[index] ?? { top: index * ROW_HEIGHT, height: ROW_HEIGHT }
  return box.top + box.height / 2
}

function bottom(boxes: readonly RowBox[], index: number): number {
  const box = boxes[index] ?? { top: index * ROW_HEIGHT, height: ROW_HEIGHT }
  return box.top + box.height
}

function liveLane(graph: TrajectoryGraph, batch: GraphBatch, lane: number): boolean {
  return batch.memberIds.some((id, index) => batch.lanes[index] === lane && graph.rows.find(row => row.id === id)?.call.end === null)
}

/** Stems, shared-window forks, and joins for the calls inside one node. */
export function railPaths(graph: TrajectoryGraph, boxes: readonly RowBox[]): RailPath[] {
  const paths: RailPath[] = []
  for (let index = 0; index < graph.rows.length; index++) {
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
    const forkY = center(boxes, batch.forkRow)
    const landY = Math.max(center(boxes, batch.landRow), forkY)
    const joinY = center(boxes, batch.joinRow)
    const joinEnd = Math.max(bottom(boxes, batch.joinRow), joinY)
    // The member rows sit on side lanes, so the trunk has to be drawn across
    // the braid or it disappears between the fork and the join.
    const trunkTop = boxes[batch.forkRow]?.top ?? forkY
    paths.push({
      d: `M ${round(laneX(batch.parentLane))} ${round(trunkTop)} V ${round(joinEnd)}`,
      lane: batch.parentLane,
      role: 'stem',
      live: false,
    })
    batch.lanes.forEach((lane, index) => {
      const memberId = batch.memberIds[index]
      const memberRow = graph.rows.findIndex(row => row.id === memberId)
      const memberY = memberRow >= 0 ? center(boxes, memberRow) : landY
      paths.push({
        d: forkPath(laneX(batch.parentLane), laneX(lane), forkY, landY),
        lane,
        role: 'fork',
        live: liveLane(graph, batch, lane),
      })
      if (memberY > landY) {
        paths.push({
          d: `M ${round(laneX(lane))} ${round(landY)} V ${round(memberY)}`,
          lane,
          role: 'stem',
          live: liveLane(graph, batch, lane),
        })
      }
      paths.push({
        d: forkPath(laneX(lane), laneX(batch.parentLane), joinY, joinEnd),
        lane,
        role: 'join',
        live: false,
      })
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
  for (const lane of placement.throughLanes) {
    paths.push({
      d: `M ${round(laneX(lane))} 0 V ${round(span)}`,
      lane,
      role: 'stem',
      live: false,
    })
  }
  if (placement.forkHere) {
    const landY = Math.min(Math.max(rootCenterY, FORK_DROP), span)
    for (const lane of placement.throughLanes) {
      if (lane === 0) continue
      paths.push({
        d: forkPath(laneX(0), laneX(lane), 0, landY),
        lane,
        role: 'fork',
        live: false,
      })
    }
  }
  if (placement.joinHere) {
    const joinY = Math.max(span - FORK_DROP, rootCenterY)
    for (const lane of placement.throughLanes) {
      if (lane === 0) continue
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
