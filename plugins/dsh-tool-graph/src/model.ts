/**
 * Git-trajectory layout for one tool-call node.
 *
 * DeepSeek Harness records a call's turn, step, start time, and result time.
 * It does not record a batch id, so calls that share a step and whose
 * half-open [start, end) ranges overlap are treated as one parallel braid.
 * A missing start never joins a braid. A call that is still running has no
 * end and overlaps everything later in that step that has already started.
 */

export const RUNNING_END = Number.POSITIVE_INFINITY

export interface TimedCall {
  readonly id: string
  readonly name: string
  readonly turn: number
  readonly step: number
  readonly start: number | null
  readonly end: number | null
  readonly parentId: string | null
  readonly order: number
  readonly error: boolean
}

export type RowKind = 'read' | 'search' | 'edit' | 'command' | 'subagent' | 'tool'
export type Glyph = 'bullet' | 'dot' | 'diamond' | 'concentric'

const SUBAGENT_NAMES = new Set(['subagent', 'subagent_fork', 'spawn_teammate'])
const COMMAND_NAMES = new Set(['bash', 'pwsh', 'terminal_open', 'terminal_signal', 'run_code'])
const READ_NAMES = new Set(['read', 'read_image', 'web_fetch'])
const SEARCH_NAMES = new Set(['grep', 'glob', 'web_search'])
const EDIT_NAMES = new Set(['write', 'edit', 'apply_patch'])

export function rowKind(name: string): RowKind {
  if (SUBAGENT_NAMES.has(name)) return 'subagent'
  if (COMMAND_NAMES.has(name)) return 'command'
  if (READ_NAMES.has(name)) return 'read'
  if (SEARCH_NAMES.has(name)) return 'search'
  if (EDIT_NAMES.has(name)) return 'edit'
  return 'tool'
}

export function glyphFor(kind: RowKind): Glyph {
  if (kind === 'subagent') return 'concentric'
  if (kind === 'edit') return 'diamond'
  if (kind === 'read' || kind === 'search') return 'bullet'
  return 'dot'
}

/** Known start required. Running calls stay open. An inverted end collapses to a point. */
export function intervalOf(call: TimedCall): readonly [number, number] | null {
  if (call.start === null || !Number.isFinite(call.start)) return null
  if (call.end === null) return [call.start, RUNNING_END]
  if (!Number.isFinite(call.end)) return [call.start, RUNNING_END]
  return [call.start, Math.max(call.end, call.start)]
}

/**
 * Same step and overlapping half-open ranges. Touching endpoints (one call
 * ends at the instant the next starts) stay serial.
 */
export function callsOverlap(left: TimedCall, right: TimedCall): boolean {
  // A new turn numbers steps from 1 again. An unfinished call must not braid
  // with the next turn's step 1 just because the step numbers match.
  if (left.turn !== right.turn || left.step !== right.step) return false
  const a = intervalOf(left)
  const b = intervalOf(right)
  if (!a || !b) return false
  return a[0] < b[1] && b[0] < a[1]
}

/** Overlap components of size 2 or more, members in input order. */
export function parallelGroups(calls: readonly TimedCall[]): TimedCall[][] {
  return components(calls)
    .filter(group => group.length >= 2)
}

function components(calls: readonly TimedCall[]): TimedCall[][] {
  const parent = calls.map((_, index) => index)
  const find = (index: number): number => {
    let root = index
    while (parent[root] !== root) root = parent[root]!
    let cursor = index
    while (parent[cursor] !== root) {
      const next = parent[cursor]!
      parent[cursor] = root
      cursor = next
    }
    return root
  }
  const union = (left: number, right: number) => {
    const a = find(left)
    const b = find(right)
    if (a !== b) parent[b] = a
  }
  for (let i = 0; i < calls.length; i++) {
    for (let j = i + 1; j < calls.length; j++) {
      if (callsOverlap(calls[i]!, calls[j]!)) union(i, j)
    }
  }
  const groups = new Map<number, TimedCall[]>()
  const order: number[] = []
  for (let i = 0; i < calls.length; i++) {
    const root = find(i)
    let group = groups.get(root)
    if (!group) {
      group = []
      groups.set(root, group)
      order.push(root)
    }
    group.push(calls[i]!)
  }
  return order.map(root => groups.get(root)!)
}

export interface SiblingSegment {
  readonly kind: 'serial' | 'parallel' | 'subagent'
  readonly members: readonly TimedCall[]
}

/**
 * Sibling calls in dispatch order. An overlap component fans out only when its
 * members sit next to each other; a non-member between them would force the
 * braid to jump, so those calls stay on the trunk instead. A lone subagent
 * still leaves the trunk. A call with no start time stays serial.
 */
export function siblingSegments(children: readonly TimedCall[]): SiblingSegment[] {
  const consumed = new Set<string>()
  const segments: SiblingSegment[] = []
  for (const call of children) {
    if (consumed.has(call.id)) continue
    const side = contiguousOverlap(children, call.id)
    if (side.length >= 2) {
      for (const member of side) consumed.add(member.id)
      segments.push({ kind: 'parallel', members: side })
      continue
    }
    consumed.add(call.id)
    segments.push(rowKind(call.name) === 'subagent'
      ? { kind: 'subagent', members: [call] }
      : { kind: 'serial', members: [call] })
  }
  return segments
}

export interface GraphRow {
  id: string
  call: TimedCall
  kind: RowKind
  glyph: Glyph
  lane: number
  parentLane: number
  batchId: string | null
  fork: boolean
  join: boolean
}

export interface GraphBatch {
  readonly id: string
  readonly parentLane: number
  readonly lanes: readonly number[]
  readonly memberIds: readonly string[]
  /** Row the curves leave (the parent, or the first member when it is the top). */
  readonly forkRow: number
  /** Last row of the braid, including nested rows of its members. */
  readonly joinRow: number
  /** Row of the first member, where every fork curve of this braid lands. */
  readonly landRow: number
}

export interface TrajectoryGraph {
  readonly rows: readonly GraphRow[]
  readonly batches: readonly GraphBatch[]
  readonly laneCount: number
}

export function childrenIndex(calls: readonly TimedCall[]): (id: string) => readonly TimedCall[] {
  const map = new Map<string | null, TimedCall[]>()
  for (const call of calls) {
    const list = map.get(call.parentId) ?? []
    list.push(call)
    map.set(call.parentId, list)
  }
  for (const list of map.values()) list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  return id => map.get(id) ?? []
}

/**
 * Lay out one or more roots. `rootLane` shifts the whole tree so a root that
 * is itself a sibling parallel call can sit on a side lane.
 */
export function layoutTree(
  roots: readonly TimedCall[],
  childrenOf: (id: string) => readonly TimedCall[],
  rootLane = 0,
  /** First side lane available to the root. Keeps nested calls off sibling root lanes. */
  laneFloor = 0,
): TrajectoryGraph {
  const rows: GraphRow[] = []
  const batches: GraphBatch[] = []
  let maxLane = rootLane

  const emit = (call: TimedCall, lane: number, parentLane: number, floor: number) => {
    maxLane = Math.max(maxLane, lane)
    rows.push({
      id: call.id,
      call,
      kind: rowKind(call.name),
      glyph: glyphFor(rowKind(call.name)),
      lane,
      parentLane,
      batchId: null,
      fork: false,
      join: false,
    })
    for (const segment of siblingSegments(childrenOf(call.id))) {
      if (segment.kind === 'serial') {
        for (const child of segment.members) emit(child, lane, lane, floor)
        continue
      }
      const startRow = rows.length
      const memberLanes: number[] = []
      let cursor = Math.max(lane + 1, floor)
      for (const child of segment.members) {
        memberLanes.push(cursor)
        emit(child, cursor, lane, floor)
        cursor = maxLane + 1
      }
      const joinRow = rows.length - 1
      const batchId = `b:${call.id}:${segment.members[0]!.id}`
      const forkRow = startRow > 0 ? startRow - 1 : 0
      batches.push({
        id: batchId,
        parentLane: lane,
        lanes: memberLanes,
        memberIds: segment.members.map(member => member.id),
        forkRow,
        joinRow,
        landRow: startRow,
      })
      const memberIds = new Set(segment.members.map(member => member.id))
      for (const row of rows) {
        if (!memberIds.has(row.id)) continue
        row.batchId = batchId
      }
      const first = rows[startRow]
      const last = rows[joinRow]
      if (first) first.fork = true
      if (last) last.join = true
    }
  }

  for (const root of roots) emit(root, rootLane, rootLane, laneFloor)
  return { rows, batches, laneCount: rows.length === 0 ? 1 : maxLane + 1 }
}

export interface FlowNodeRef {
  readonly key: string
  readonly kind: string
  readonly hidden: boolean
}

/** Contiguous visible tool-call keys around `key`. A non-tool row breaks the run. */
export function visibleToolRun(nodes: readonly FlowNodeRef[], key: string): readonly string[] | null {
  const visible = nodes.filter(node => !node.hidden)
  const index = visible.findIndex(node => node.key === key)
  if (index < 0 || visible[index]?.kind !== 'tool-call') return null
  let start = index
  let end = index
  while (start > 0 && visible[start - 1]?.kind === 'tool-call') start--
  while (end + 1 < visible.length && visible[end + 1]?.kind === 'tool-call') end++
  return visible.slice(start, end + 1).map(node => node.key)
}

/**
 * The overlap component that contains `selfId`, or just that call when the
 * component is split by a non-member (the rail cannot braid across a gap).
 */
export function contiguousOverlap(membersInOrder: readonly TimedCall[], selfId: string): readonly TimedCall[] {
  const self = membersInOrder.find(member => member.id === selfId)
  if (!self) return []
  const ids = new Set(components(membersInOrder).find(group => group.some(member => member.id === selfId))?.map(member => member.id))
  let seen = false
  let gap = false
  for (const member of membersInOrder) {
    if (ids.has(member.id)) {
      if (gap) return [self]
      seen = true
    } else if (seen) {
      gap = true
    }
  }
  return seen ? membersInOrder.filter(member => ids.has(member.id)) : [self]
}

export interface RootPlacement {
  readonly lane: number
  readonly laneCount: number
  readonly batch: boolean
  /** Lanes drawn through this row so adjacent tool rows share one rail. */
  readonly throughLanes: readonly number[]
  /** Side lanes whose root call is still running, so the rail does not merge them. */
  readonly liveLanes: readonly number[]
  readonly forkHere: boolean
  readonly joinHere: boolean
  readonly continueUp: boolean
  readonly continueDown: boolean
}

export const SOLO_PLACEMENT: RootPlacement = {
  lane: 0,
  laneCount: 1,
  batch: false,
  throughLanes: [0],
  liveLanes: [],
  forkHere: false,
  joinHere: false,
  continueUp: false,
  continueDown: false,
}

/**
 * Place contiguous root calls that overlap in the same step on side lanes.
 * The first lane (0) stays the trunk they leave and rejoin. A run of one
 * stays on the trunk.
 */
export function placeContiguousRoots(
  members: readonly TimedCall[],
  selfId: string,
  edges: { readonly continueUp: boolean; readonly continueDown: boolean },
): RootPlacement {
  if (members.length < 2) {
    return { ...SOLO_PLACEMENT, continueUp: edges.continueUp, continueDown: edges.continueDown }
  }
  const index = members.findIndex(member => member.id === selfId)
  if (index < 0) return { ...SOLO_PLACEMENT, continueUp: edges.continueUp, continueDown: edges.continueDown }
  const throughLanes = [0, ...members.map((_, lane) => lane + 1)]
  return {
    lane: index + 1,
    laneCount: members.length + 1,
    batch: true,
    throughLanes,
    liveLanes: members.flatMap((member, memberIndex) => member.end === null ? [memberIndex + 1] : []),
    forkHere: index === 0,
    joinHere: index === members.length - 1,
    continueUp: edges.continueUp,
    continueDown: edges.continueDown,
  }
}
