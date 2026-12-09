/**
 * Sibling tool-call nodes are separate chat rows. When a run of them is
 * contiguous and their root calls overlap in one step, each row takes a side
 * lane and draws only the piece of the rail that falls inside itself.
 * A reasoning row or any other kind breaks the run.
 */

import type { RootPlacement, TimedCall } from './model.ts'
import { SOLO_PLACEMENT, contiguousOverlap, placeContiguousRoots, visibleToolRun } from './model.ts'
import type { ToolBlock } from './project.ts'
import { timedCallsFromRoot } from './project.ts'

export interface RootSnapNode {
  readonly kind?: string
  readonly visibility?: string
  readonly location?: {
    readonly kind?: string
    readonly turn?: { readonly turn?: number }
    readonly step?: { readonly step?: number }
  }
  readonly data?: { readonly root?: ToolBlock }
}

export interface RootSnap {
  readonly order: readonly string[]
  readonly nodes: { get(key: string): RootSnapNode | undefined }
}

export function placementFor(snap: RootSnap, key: string): RootPlacement {
  if (!Array.isArray(snap?.order) || typeof snap.nodes?.get !== 'function') return SOLO_PLACEMENT
  const visible: { key: string; kind: string; hidden: boolean }[] = []
  for (const id of snap.order) {
    const node = snap.nodes.get(id)
    if (!node?.kind || node.visibility === 'hidden') continue
    visible.push({ key: id, kind: node.kind, hidden: false })
  }
  const index = visible.findIndex(node => node.key === key)
  if (index < 0 || visible[index]?.kind !== 'tool-call') return SOLO_PLACEMENT
  const edges = {
    continueUp: visible[index - 1]?.kind === 'tool-call',
    continueDown: visible[index + 1]?.kind === 'tool-call',
  }
  const run = visibleToolRun(visible, key) ?? []
  const members: TimedCall[] = []
  for (const id of run) {
    const node = snap.nodes.get(id)
    const root = node?.data?.root
    if (!node || !root?.callId) {
      members.push(gap(id, members.length))
      continue
    }
    const call = timedCallsFromRoot(root, locationOf(node))[0]
    members.push(call ? { ...call, id } : gap(id, members.length))
  }
  return placeContiguousRoots(contiguousOverlap(members, key), key, edges)
}

function locationOf(node: RootSnapNode): { turn?: number; step?: number } {
  const location = node.location
  if (location?.kind === 'step') return { turn: location.turn?.turn, step: location.step?.step }
  if (location?.kind === 'turn') return { turn: location.turn?.turn }
  return {}
}

function gap(id: string, order: number): TimedCall {
  return { id, name: '', turn: 0, step: -1, start: null, end: null, parentId: null, order, error: false }
}
