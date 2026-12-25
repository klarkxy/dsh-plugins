import { describe, expect, it } from 'vitest'
import { boxesFor, CURVE_SPAN, estimateBoxes, laneX, pathYs, railPaths, ROW_HEIGHT, type RowBox } from './geometry.ts'
import { childrenIndex, layoutTree, type TimedCall, type TrajectoryGraph } from './model.ts'

function call(overrides: Partial<TimedCall> & { id: string }): TimedCall {
  return {
    name: 'read', turn: 1, step: 1, start: 0, end: 10,
    parentId: null, order: 0, error: false, ...overrides,
  }
}

function vertical(path: { d: string }): readonly [number, number, number] {
  const match = /^M ([0-9.]+) ([0-9.]+) V ([0-9.]+)$/.exec(path.d)
  if (!match) throw new Error(path.d)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

describe('run rail geometry', () => {
  it('starts and ends the trunk at the first and last trunk anchors', () => {
    const first = call({ id: 'first', start: 0, end: 5, order: 0 })
    const a = call({ id: 'a', step: 2, start: 10, end: 20, order: 1 })
    const b = call({ id: 'b', step: 2, start: 11, end: 21, order: 2 })
    const last = call({ id: 'last', step: 3, start: 30, end: 40, order: 3 })
    const all = [first, a, b, last]
    const graph = layoutTree(all.filter(row => row.parentId === null), childrenIndex(all), 0, 0)
    const boxes = estimateBoxes(graph.rows.length)
    const trunk = railPaths(graph, boxes).find(path => path.role === 'stem' && path.lane === 0)
    expect(vertical(trunk!)).toEqual([laneX(0), ROW_HEIGHT / 2, 3 * ROW_HEIGHT + ROW_HEIGHT / 2])
  })

  it('peels a top root parallel branch cleanly from the first row anchor without overhanging y=0', () => {
    const a = call({ id: 'a', start: 0, end: 20, order: 0 })
    const b = call({ id: 'b', start: 5, end: 25, order: 1 })
    const graph = layoutTree([a, b], childrenIndex([a, b]), 0, 0)
    const fork = railPaths(graph, estimateBoxes(graph.rows.length)).find(path => path.role === 'fork')
    expect(fork?.d.startsWith(`M ${laneX(0)} ${ROW_HEIGHT / 2} `)).toBe(true)
  })

  it('keeps fork and join curves compact and merges directly into the next trunk node when details are expanded', () => {
    const a = call({ id: 'a', start: 0, end: 20, order: 0 })
    const b = call({ id: 'b', start: 5, end: 25, order: 1, error: true })
    const c = call({ id: 'c', step: 2, start: 30, end: null, order: 2 })
    const all = [a, b, c]
    const graph = layoutTree(all, childrenIndex(all), 0, 0)
    const boxes: RowBox[] = [
      { top: 0, height: 110, anchor: 13 },
      { top: 110, height: 140, anchor: 13 },
      { top: 250, height: 90, anchor: 13 },
    ]
    const paths = railPaths(graph, boxes)
    const fork = paths.find(path => path.role === 'fork')!
    const join = paths.find(path => path.role === 'join')!
    const forkYs = pathYs(fork.d)
    const joinYs = pathYs(join.d)
    expect(Math.max(...forkYs) - Math.min(...forkYs)).toBeLessThanOrEqual(CURVE_SPAN)
    expect(Math.max(...joinYs) - Math.min(...joinYs)).toBeLessThanOrEqual(CURVE_SPAN)
    expect(join.d.endsWith(`${laneX(0)} 263`)).toBe(true)
  })

  it('extends the trunk to meet joins when a run ends with a nested parallel batch', () => {
    const parent = call({ id: 'parent', name: 'subagent', start: 0, end: 30, order: 0 })
    const b = call({ id: 'b', parentId: 'parent', start: 5, end: 20, order: 0 })
    const c = call({ id: 'c', parentId: 'parent', start: 6, end: 21, order: 1 })
    const all = [parent, b, c]
    const graph = layoutTree([parent], childrenIndex(all), 0, 0)
    const boxes = estimateBoxes(graph.rows.length)
    const paths = railPaths(graph, boxes)
    const trunk = paths.find(path => path.role === 'stem' && path.lane === 0)
    expect(trunk).toBeDefined()
    expect(vertical(trunk!)).toEqual([laneX(0), ROW_HEIGHT / 2, 3 * ROW_HEIGHT])
    const joins = paths.filter(path => path.role === 'join')
    expect(joins).toHaveLength(1)
    expect(joins[0]?.d.endsWith(`${laneX(0)} ${3 * ROW_HEIGHT}`)).toBe(true)
  })

  it('avoids crossing curves between consecutive parallel batches', () => {
    const all = [
      call({ id: 'a', step: 1, start: 0, end: 10, order: 0 }),
      call({ id: 'b', step: 1, start: 5, end: 15, order: 1 }),
      call({ id: 'c', step: 2, start: 20, end: 30, order: 2 }),
      call({ id: 'd', step: 2, start: 25, end: 35, order: 3 }),
    ]
    const graph = layoutTree(all, childrenIndex(all), 0, 0)
    const boxes = estimateBoxes(graph.rows.length)
    const paths = railPaths(graph, boxes)
    const firstJoin = paths.filter(path => path.role === 'join')[0]!
    const secondFork = paths.filter(path => path.role === 'fork')[1]!
    const joinEndY = Math.max(...pathYs(firstJoin.d))
    const forkStartY = Math.min(...pathYs(secondFork.d))
    expect(forkStartY).toBeGreaterThanOrEqual(joinEndY)
  })

  it('keeps every path vertical coordinate (including V endpoints) inside the measured height', () => {
    expect(pathYs('M 16 14 V 200')).toEqual([14, 200])
    expect(pathYs('M 16 0 C 16 7 32 7 32 14')).toEqual([0, 7, 7, 14])
    const a = call({ id: 'a', start: 0, end: 20, order: 0 })
    const b = call({ id: 'b', start: 5, end: 25, order: 1 })
    const c = call({ id: 'c', step: 2, start: 30, end: 40, order: 2 })
    const all = [a, b, c]
    const graph = layoutTree(all, childrenIndex(all), 0, 0)
    const boxes = estimateBoxes(graph.rows.length)
    const height = boxes.at(-1)!.top + boxes.at(-1)!.height
    for (const path of railPaths(graph, boxes)) {
      const ys = pathYs(path.d)
      expect(ys.length).toBeGreaterThan(0)
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(0)
      expect(Math.max(...ys)).toBeLessThanOrEqual(height)
    }
  })

  it('extends a live side lane stem to cover nested child forks and joins at the end of a run', () => {
    const a = call({ id: 'a', start: 0, end: 20, order: 0 })
    const b = call({ id: 'b', name: 'subagent', start: 5, end: null, order: 1 })
    const c1 = call({ id: 'c1', parentId: 'b', start: 6, end: 12, order: 0 })
    const c2 = call({ id: 'c2', parentId: 'b', start: 7, end: 13, order: 1 })
    const all = [a, b, c1, c2]
    const graph = layoutTree([a, b], childrenIndex(all), 0, 0)
    const boxes = estimateBoxes(graph.rows.length)
    const paths = railPaths(graph, boxes)
    const lane1Stem = paths.find(path => path.role === 'stem' && path.lane === 1)
    const nestedJoin = paths.find(path => path.role === 'join' && path.lane === 2)
    expect(lane1Stem).toBeDefined()
    expect(nestedJoin).toBeDefined()
    const joinEndY = Math.max(...pathYs(nestedJoin!.d))
    expect(vertical(lane1Stem!)[2]).toBeGreaterThanOrEqual(joinEndY)
  })

  it('draws no rail for one solo call', () => {
    const solo = call({ id: 'solo' })
    const graph = layoutTree([solo], childrenIndex([solo]), 0, 0)
    expect(railPaths(graph, estimateBoxes(1))).toEqual([])
  })

  it('returns the same reference from boxesFor when measured boxes are valid', () => {
    const measured: RowBox[] = [
      { top: 0, height: 26, anchor: 13 },
      { top: 26, height: 40, anchor: 13 },
    ]
    expect(boxesFor(2, measured)).toBe(measured)
    expect(boxesFor(2, undefined)).toEqual(estimateBoxes(2))
    expect(boxesFor(3, measured)).toEqual(estimateBoxes(3))
    expect(boxesFor(2, [{ top: 0, height: 0, anchor: 0 }, { top: 0, height: 26, anchor: 13 }])).toEqual(estimateBoxes(2))
  })

  it('produces identical paths on nested live and settled batches including outer join targets', () => {
    const rootA = call({ id: 'a', start: 0, end: 20, order: 0 })
    const rootB = call({ id: 'b', name: 'subagent', start: 5, end: null, order: 1 })
    const mid1 = call({ id: 'm1', parentId: 'b', name: 'subagent', start: 6, end: 25, order: 0 })
    const mid2 = call({ id: 'm2', parentId: 'b', name: 'subagent', start: 7, end: null, order: 1 })
    const leaf1 = call({ id: 'l1', parentId: 'm1', start: 8, end: 14, order: 0 })
    const leaf2 = call({ id: 'l2', parentId: 'm1', start: 9, end: 15, order: 1 })
    const leaf3 = call({ id: 'l3', parentId: 'm2', start: 10, end: 16, order: 0 })
    const leaf4 = call({ id: 'l4', parentId: 'm2', start: 11, end: 17, order: 1 })
    const all = [rootA, rootB, mid1, mid2, leaf1, leaf2, leaf3, leaf4]
    const graph = layoutTree([rootA, rootB], childrenIndex(all), 0, 0)
    const boxes = estimateBoxes(graph.rows.length)
    const paths = railPaths(graph, boxes)

    expect(paths).toEqual([
      { d: 'M 27 77 C 27 84 41 84 41 91', lane: 2, role: 'fork' },
      { d: 'M 41 91 V 117', lane: 2, role: 'stem' },
      { d: 'M 41 117 C 41 123.5 27 123.5 27 130', lane: 2, role: 'join' },
      { d: 'M 55 155 C 55 162 69 162 69 169', lane: 4, role: 'fork' },
      { d: 'M 69 169 V 195', lane: 4, role: 'stem' },
      { d: 'M 69 195 C 69 201.5 55 201.5 55 208', lane: 4, role: 'join' },
      { d: 'M 27 51 C 27 58 55 58 55 65', lane: 3, role: 'fork' },
      { d: 'M 55 65 V 208', lane: 3, role: 'stem' },
      { d: 'M 13 13 C 13 20 27 20 27 27', lane: 1, role: 'fork' },
      { d: 'M 27 27 V 130', lane: 1, role: 'stem' },
    ])

    const lane1Stem = paths.find(path => path.role === 'stem' && path.lane === 1)
    const lane2Join = paths.find(path => path.role === 'join' && path.lane === 2)
    const lane3Stem = paths.find(path => path.role === 'stem' && path.lane === 3)
    const lane4Join = paths.find(path => path.role === 'join' && path.lane === 4)
    expect(lane1Stem).toBeDefined()
    expect(lane2Join).toBeDefined()
    expect(lane3Stem).toBeDefined()
    expect(lane4Join).toBeDefined()
    // Live outer lane 1 covers leaf1/leaf2 joining onto lane 1; live inner lane 3 covers leaf3/leaf4 joining onto lane 3.
    const lane2JoinEndY = Math.max(...pathYs(lane2Join!.d))
    const lane4JoinEndY = Math.max(...pathYs(lane4Join!.d))
    expect(vertical(lane1Stem!)[2]).toBeGreaterThanOrEqual(lane2JoinEndY)
    expect(vertical(lane3Stem!)[2]).toBeGreaterThanOrEqual(lane4JoinEndY)
    expect(lane4Join!.d.endsWith(`${laneX(3)} ${lane4JoinEndY}`)).toBe(true)

    // When mid2 settles, leaf3/leaf4 chain through mid2's joinTarget onto live outer lane 1, extending lane 1's stem.
    const settledMid2 = call({ id: 'm2', parentId: 'b', name: 'subagent', start: 7, end: 26, order: 1 })
    const settledAll = [rootA, rootB, mid1, settledMid2, leaf1, leaf2, leaf3, leaf4]
    const settledGraph = layoutTree([rootA, rootB], childrenIndex(settledAll), 0, 0)
    const settledPaths = railPaths(settledGraph, estimateBoxes(settledGraph.rows.length))
    expect(settledPaths).toEqual([
      { d: 'M 27 77 C 27 84 41 84 41 91', lane: 2, role: 'fork' },
      { d: 'M 41 91 V 117', lane: 2, role: 'stem' },
      { d: 'M 41 117 C 41 123.5 27 123.5 27 130', lane: 2, role: 'join' },
      { d: 'M 55 155 C 55 162 69 162 69 169', lane: 4, role: 'fork' },
      { d: 'M 69 169 V 195', lane: 4, role: 'stem' },
      { d: 'M 69 195 C 69 201.5 27 201.5 27 208', lane: 4, role: 'join' },
      { d: 'M 27 51 C 27 58 55 58 55 65', lane: 3, role: 'fork' },
      { d: 'M 55 65 V 195', lane: 3, role: 'stem' },
      { d: 'M 55 195 C 55 201.5 27 201.5 27 208', lane: 3, role: 'join' },
      { d: 'M 13 13 C 13 20 27 20 27 27', lane: 1, role: 'fork' },
      { d: 'M 27 27 V 208', lane: 1, role: 'stem' },
    ])
    const chainedJoin = settledPaths.find(path => path.role === 'join' && path.lane === 4)
    const extendedLane1Stem = settledPaths.find(path => path.role === 'stem' && path.lane === 1)
    expect(chainedJoin).toBeDefined()
    expect(extendedLane1Stem).toBeDefined()
    const chainedJoinEndY = Math.max(...pathYs(chainedJoin!.d))
    expect(chainedJoin!.d.endsWith(`${laneX(1)} ${chainedJoinEndY}`)).toBe(true)
    expect(vertical(extendedLane1Stem!)[2]).toBeGreaterThanOrEqual(chainedJoinEndY)

    // Live side lane before the end of the run extends to full height.
    const trailing = call({ id: 'tail', step: 2, start: 50, end: 60, order: 2 })
    const withTail = layoutTree([rootA, rootB, trailing], childrenIndex([...all, trailing]), 0, 0)
    const tailBoxes = estimateBoxes(withTail.rows.length)
    const tailHeight = tailBoxes.at(-1)!.top + tailBoxes.at(-1)!.height
    const tailLane1Stem = railPaths(withTail, tailBoxes).find(path => path.role === 'stem' && path.lane === 1)
    expect(vertical(tailLane1Stem!)[2]).toBe(tailHeight)
  })

  it('guards against cyclic batch metadata when resolving join targets', () => {
    const graph: TrajectoryGraph = {
      rows: [
        { id: 'r0', call: call({ id: 'r0' }), kind: 'read', glyph: 'bullet', lane: 1, parentLane: 2, batchId: 'b1', fork: true, join: false },
        { id: 'r1', call: call({ id: 'r1' }), kind: 'read', glyph: 'bullet', lane: 2, parentLane: 1, batchId: 'b2', fork: false, join: true },
      ],
      batches: [
        { id: 'b1', parentLane: 2, lanes: [1], memberIds: ['r0'], forkRow: 0, joinRow: 1, landRow: 0 },
        { id: 'b2', parentLane: 1, lanes: [2], memberIds: ['r1'], forkRow: 0, joinRow: 1, landRow: 0 },
      ],
      laneCount: 3,
    }
    const paths = railPaths(graph, estimateBoxes(2))
    expect(paths.some(path => path.role === 'join')).toBe(true)
  })
})
