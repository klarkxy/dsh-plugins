import { describe, expect, it } from 'vitest'
import { childrenIndex, layoutTree, type TimedCall } from './model.ts'

function call(overrides: Partial<TimedCall> & { id: string }): TimedCall {
  return {
    name: 'read', turn: 1, step: 1, start: 0, end: 10,
    parentId: null, order: 0, error: false, ...overrides,
  }
}

describe('root-run layout', () => {
  it('keeps the first parallel call on the parent lane, branches extra siblings to side lanes, and returns later steps to the trunk', () => {
    const a = call({ id: 'a', start: 0, end: 20, order: 0 })
    const b = call({ id: 'b', start: 5, end: 25, order: 1 })
    const c = call({ id: 'c', step: 2, start: 30, end: 40, order: 2 })
    const graph = layoutTree([a, b, c], childrenIndex([a, b, c]), 0, 0)
    expect(graph.rows.map(row => [row.id, row.lane])).toEqual([['a', 0], ['b', 1], ['c', 0]])
    expect(graph.batches).toHaveLength(1)
    expect(graph.batches[0]?.memberIds).toEqual(['a', 'b'])
  })

  it('keeps serial roots on the trunk and still branches nested subagents', () => {
    const a = call({ id: 'a', start: 0, end: 5, order: 0 })
    const b = call({ id: 'b', name: 'subagent', start: 10, end: 20, order: 1 })
    const child = call({ id: 'child', name: 'subagent', parentId: 'b', start: 11, end: 12, order: 0 })
    const graph = layoutTree([a, b], childrenIndex([a, b, child]), 0, 0)
    expect(graph.rows.map(row => [row.id, row.lane])).toEqual([['a', 0], ['b', 0], ['child', 1]])
  })

  it('reuses settled side lanes across consecutive parallel batches in the same run', () => {
    const all = [
      call({ id: 'a', step: 1, start: 0, end: 10, order: 0 }),
      call({ id: 'b', step: 1, start: 5, end: 15, order: 1 }),
      call({ id: 'c', step: 2, start: 20, end: 30, order: 2 }),
      call({ id: 'd', step: 2, start: 25, end: 35, order: 3 }),
      call({ id: 'e', step: 3, start: 40, end: 50, order: 4 }),
      call({ id: 'f', step: 3, start: 45, end: 55, order: 5 }),
    ]
    const graph = layoutTree(all, childrenIndex(all), 0, 0)
    expect(graph.rows.map(row => [row.id, row.lane])).toEqual([
      ['a', 0], ['b', 1],
      ['c', 0], ['d', 1],
      ['e', 0], ['f', 1],
    ])
    expect(graph.laneCount).toBe(2)
  })

  it('keeps sibling branches clear of nested parallel lanes while still letting later batches reuse lanes', () => {
    const a = call({ id: 'a', name: 'subagent', step: 1, start: 0, end: 20, order: 0 })
    const a1 = call({ id: 'a1', parentId: 'a', step: 1, start: 1, end: 10, order: 0 })
    const a2 = call({ id: 'a2', parentId: 'a', step: 1, start: 2, end: 11, order: 1 })
    const b = call({ id: 'b', step: 1, start: 5, end: 25, order: 1 })
    const c = call({ id: 'c', step: 2, start: 30, end: 40, order: 2 })
    const d = call({ id: 'd', step: 2, start: 35, end: 45, order: 3 })
    const all = [a, a1, a2, b, c, d]
    const graph = layoutTree([a, b, c, d], childrenIndex(all), 0, 0)
    expect(graph.rows.map(row => [row.id, row.lane])).toEqual([
      ['a', 0], ['a1', 0], ['a2', 1], ['b', 2],
      ['c', 0], ['d', 1],
    ])
    expect(graph.laneCount).toBe(3)
  })

  it('keeps preparing nested subagents on the parent lane instead of branching them as live side lanes', () => {
    const parent = call({ id: 'parent', name: 'subagent', start: 0, end: null, order: 0 })
    const queued = call({ id: 'queued', name: 'subagent', parentId: 'parent', start: null, end: null, preparing: true, order: 0 })
    const graph = layoutTree([parent], childrenIndex([parent, queued]), 0, 0)
    expect(graph.rows.map(row => [row.id, row.lane])).toEqual([['parent', 0], ['queued', 0]])
    expect(graph.batches).toEqual([])
  })
})
