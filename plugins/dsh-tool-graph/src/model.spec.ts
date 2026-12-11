import { describe, expect, it } from 'vitest'
import {
  callsOverlap, childrenIndex, contiguousOverlap, layoutTree, parallelGroups, placeContiguousRoots,
  rowKind, siblingSegments, visibleToolRun, type TimedCall,
} from './model.ts'

function call(partial: Partial<TimedCall> & Pick<TimedCall, 'id'>): TimedCall {
  return {
    name: 'read',
    turn: 1,
    step: 1,
    start: 0,
    end: 10,
    parentId: null,
    order: 0,
    error: false,
    ...partial,
  }
}

describe('parallel overlap grouping', () => {
  it('groups same-step calls whose ranges overlap, including a call that is still running', () => {
    const running = call({ id: 'a', start: 0, end: null })
    const inside = call({ id: 'b', start: 5, end: 8 })
    expect(callsOverlap(running, inside)).toBe(true)
    expect(parallelGroups([running, inside])).toEqual([[running, inside]])
  })

  it('keeps a handoff serial when one call ends at the instant the next starts', () => {
    const first = call({ id: 'a', start: 0, end: 10 })
    const second = call({ id: 'b', start: 10, end: 20, order: 1 })
    expect(callsOverlap(first, second)).toBe(false)
    expect(parallelGroups([first, second])).toEqual([])
  })

  it('does not braid the same step number across turns', () => {
    const unfinished = call({ id: 'a', turn: 1, step: 1, start: 0, end: null })
    const nextTurn = call({ id: 'b', turn: 2, step: 1, start: 5, end: 9, order: 1 })
    expect(callsOverlap(unfinished, nextTurn)).toBe(false)
  })

  it('does not group calls from different steps or calls with no start time', () => {
    const known = call({ id: 'a', start: 0, end: 10, step: 1 })
    const otherStep = call({ id: 'b', start: 1, end: 4, step: 2, order: 1 })
    const headless = call({ id: 'c', start: null, end: 6, step: 1, order: 2 })
    expect(callsOverlap(known, otherStep)).toBe(false)
    expect(callsOverlap(known, headless)).toBe(false)
    expect(parallelGroups([known, otherStep, headless])).toEqual([])
  })

  it('treats a long call that overlaps two short ones as one braid', () => {
    const long = call({ id: 'a', start: 0, end: 10 })
    const early = call({ id: 'b', start: 1, end: 3, order: 1 })
    const late = call({ id: 'c', start: 9, end: 12, order: 2 })
    const [group] = parallelGroups([long, early, late])
    expect(group?.map(item => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('does not braid across a sibling that is not in the overlap', () => {
    const first = call({ id: 'a', start: 0, end: 10, parentId: 'root' })
    const between = call({ id: 'b', start: 20, end: 25, order: 1, parentId: 'root' })
    const third = call({ id: 'c', start: 5, end: 8, order: 2, parentId: 'root' })
    expect(parallelGroups([first, between, third]).map(group => group.map(item => item.id))).toEqual([['a', 'c']])
    expect(siblingSegments([first, between, third]).map(segment => segment.kind)).toEqual(['serial', 'serial', 'serial'])
  })
})

describe('graph layout', () => {
  const root = call({ id: 'root', name: 'run_code', start: 0, end: null })

  it('fans overlapping subcalls onto side lanes and leaves serial calls on the trunk', () => {
    const read = call({ id: 'read', name: 'read', parentId: 'root', start: 2, end: 10, order: 0 })
    const grep = call({ id: 'grep', name: 'grep', parentId: 'root', start: 3, end: 9, order: 1 })
    const later = call({ id: 'edit', name: 'edit', parentId: 'root', start: 30, end: 40, order: 2 })
    const children = childrenIndex([root, read, grep, later])
    const graph = layoutTree([root], children)
    const lane = Object.fromEntries(graph.rows.map(row => [row.id, row.lane]))
    expect(lane).toEqual({ root: 0, read: 1, grep: 2, edit: 0 })
    expect(graph.rows.find(row => row.id === 'read')?.glyph).toBe('bullet')
    expect(graph.rows.find(row => row.id === 'edit')?.glyph).toBe('diamond')
    expect(graph.batches).toHaveLength(1)
    expect(graph.batches[0]?.memberIds).toEqual(['read', 'grep'])
    expect(graph.batches[0]?.lanes).toEqual([1, 2])
    expect(graph.batches[0]?.forkRow).toBe(0)
    expect(graph.laneCount).toBe(3)
  })

  it('gives a subagent its own side lane and a concentric node, then nests its parallel children further out', () => {
    const agent = call({ id: 'agent', name: 'subagent', parentId: 'root', start: 1, end: 50, order: 0 })
    const left = call({ id: 'left', name: 'bash', parentId: 'agent', start: 2, end: 9, order: 0 })
    const right = call({ id: 'right', name: 'bash', parentId: 'agent', start: 3, end: 8, order: 1 })
    const children = childrenIndex([root, agent, left, right])
    const graph = layoutTree([root], children)
    const byId = Object.fromEntries(graph.rows.map(row => [row.id, row]))
    expect(byId.agent).toMatchObject({ lane: 1, glyph: 'concentric', kind: 'subagent', fork: true })
    expect(byId.left?.lane).toBe(2)
    expect(byId.right?.lane).toBe(3)
    expect(rowKind('spawn_teammate')).toBe('subagent')
    expect(graph.laneCount).toBe(4)
  })

  it('shifts a root onto the lane chosen for a sibling batch', () => {
    const graph = layoutTree([root], () => [], 2)
    expect(graph.rows[0]).toMatchObject({ id: 'root', lane: 2 })
    expect(graph.laneCount).toBe(3)
  })

  it('places nested parallel calls to the right of the sibling root lanes', () => {
    const read = call({ id: 'read', name: 'read', parentId: 'root', start: 2, end: 10, order: 0 })
    const grep = call({ id: 'grep', name: 'grep', parentId: 'root', start: 3, end: 9, order: 1 })
    const graph = layoutTree([root], childrenIndex([root, read, grep]), 1, 3)
    expect(graph.rows.map(row => [row.id, row.lane])).toEqual([
      ['root', 1],
      ['read', 3],
      ['grep', 4],
    ])
  })

  it('keeps the lane floor through a serial child before a parallel fan', () => {
    const child = call({ id: 'read', name: 'read', parentId: 'root', start: 20, end: 80, order: 0 })
    const grep = call({ id: 'grep', name: 'grep', parentId: 'read', start: 30, end: 50, order: 0 })
    const glob = call({ id: 'glob', name: 'glob', parentId: 'read', start: 40, end: 60, order: 1 })
    const graph = layoutTree([root], childrenIndex([root, child, grep, glob]), 1, 3)
    expect(graph.rows.map(row => [row.id, row.lane])).toEqual([
      ['root', 1],
      ['read', 1],
      ['grep', 3],
      ['glob', 4],
    ])
  })
})

describe('adjacent root calls', () => {
  it('breaks the visible tool run at any non-tool row', () => {
    const nodes = [
      { key: 'a', kind: 'tool-call', hidden: false },
      { key: 'think', kind: 'assistant-step', hidden: false },
      { key: 'b', kind: 'tool-call', hidden: false },
      { key: 'c', kind: 'tool-call', hidden: true },
      { key: 'd', kind: 'tool-call', hidden: false },
    ]
    expect(visibleToolRun(nodes, 'a')).toEqual(['a'])
    expect(visibleToolRun(nodes, 'b')).toEqual(['b', 'd'])
    expect(visibleToolRun(nodes, 'think')).toBeNull()
  })

  it('places a contiguous overlapping run on side lanes and a solo root on the trunk', () => {
    const members = [
      call({ id: 'a', start: 0, end: null }),
      call({ id: 'b', start: 1, end: null }),
      call({ id: 'c', start: 2, end: 4 }),
    ]
    const edges = { continueUp: false, continueDown: true }
    expect(placeContiguousRoots(members, 'b', edges)).toMatchObject({
      lane: 2, laneCount: 4, batch: true, forkHere: false, joinHere: false, continueDown: true,
      throughLanes: [0, 1, 2, 3],
    })
    expect(placeContiguousRoots([members[0]!], 'a', edges).lane).toBe(0)
    expect(contiguousOverlap(members, 'a').map(item => item.id)).toEqual(['a', 'b', 'c'])
  })
})
