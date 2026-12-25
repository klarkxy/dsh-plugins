/**
 * Rail geometry for one whole contiguous run. Fork curves of one braid share a
 * vertical window and move from the parent x to the lane x, so a higher lane
 * stays to the right of a lower lane at every height in that window.
 */

import type { GraphBatch, TrajectoryGraph } from './model.ts'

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

function isRootBatch(graph: TrajectoryGraph, batch: GraphBatch): boolean {
  const first = graph.rows[batch.landRow]
  return first?.call.parentId === null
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

function batchForkY(graph: TrajectoryGraph, batch: GraphBatch, boxes: readonly RowBox[]): number {
  if (batch.landRow === 0) return 0
  const forkRow = graph.rows[batch.forkRow]
  if (forkRow && (forkRow.lane !== batch.parentLane || isRootBatch(graph, batch))) {
    // A root braid has no parent row; it leaves at the boundary after the
    // preceding serial call. Likewise, a braid following another side lane
    // starts only after that lane has rejoined.
    return bottom(boxes, batch.forkRow)
  }
  return rowAnchor(boxes, batch.forkRow)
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
    const forkY = batchForkY(graph, batch, boxes)
    if (batch.parentLane === 0) {
      trunkStart = trunkStart === undefined ? forkY : Math.min(trunkStart, forkY)
      trunkEnd = trunkEnd === undefined ? forkY : Math.max(trunkEnd, forkY)
    }
    const joinY = rowAnchor(boxes, batch.joinRow)
    const joinEnd = Math.max(bottom(boxes, batch.joinRow), joinY)
    const hasSettledSide = sideLanes.some(lane => !liveLane(graph, batch, lane))
    if (joinTarget(graph, batch) === 0 && hasSettledSide && joinEnd > joinY) {
      trunkStart ??= 0
      trunkEnd = Math.max(trunkEnd ?? 0, joinEnd)
    }
  }
  if (trunkStart !== undefined && trunkEnd !== undefined && trunkEnd > trunkStart) {
    paths.push({
      d: `M ${round(laneX(0))} ${round(trunkStart)} V ${round(trunkEnd)}`,
      lane: 0,
      role: 'stem',
      live: graph.rows.some(row => row.lane === 0 && row.call.end === null),
    })
  }

  for (const batch of graph.batches) {
    const forkY = batchForkY(graph, batch, boxes)
    const landY = Math.max(rowAnchor(boxes, batch.landRow), forkY)
    const joinY = rowAnchor(boxes, batch.joinRow)
    const joinEnd = Math.max(bottom(boxes, batch.joinRow), joinY)
    const target = joinTarget(graph, batch)
    const seen = new Set<number>()
    for (const lane of batch.lanes) {
      if (lane === batch.parentLane || seen.has(lane)) continue
      seen.add(lane)
      const live = liveLane(graph, batch, lane)
      const endY = live ? totalHeight : joinY
      if (landY >= forkY) {
        paths.push({
          d: forkPath(laneX(batch.parentLane), laneX(lane), forkY, landY),
          lane,
          role: 'fork',
          live,
        })
      }
      if (endY > landY) {
        paths.push({
          d: `M ${round(laneX(lane))} ${round(landY)} V ${round(endY)}`,
          lane,
          role: 'stem',
          live,
        })
      }
      if (!live && joinEnd > joinY) {
        paths.push({
          d: forkPath(laneX(lane), laneX(target), joinY, joinEnd),
          lane,
          role: 'join',
          live: false,
        })
      }
    }
  }

  // Geometry is derived from measured boxes, but clamp anyway: a host-side
  // fractional resize must never leave ink outside the run's vertical extent.
  return paths.filter(path => pathYs(path.d).every(y => y >= 0 && y <= totalHeight))
}
