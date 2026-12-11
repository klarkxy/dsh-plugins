import { describe, expect, it } from 'vitest'
import { branchX, colorLane, estimateBoxes, pipFractions, railPaths, rootOverlayPaths } from './geometry.ts'
import { childrenIndex, layoutTree, type RootPlacement, type TimedCall } from './model.ts'

function call(partial: Partial<TimedCall> & Pick<TimedCall, 'id'>): TimedCall {
  return {
    name: 'read', turn: 1, step: 1, start: 0, end: null, parentId: 'root', order: 0, error: false, ...partial,
  }
}

describe('non-crossing fork curves', () => {
  it('keeps a higher lane to the right of a lower lane through the shared window', () => {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const left = branchX(t, 16, 32)
      const right = branchX(t, 16, 48)
      expect(left).toBeLessThanOrEqual(right)
      if (t > 0 && t < 1) expect(left).toBeLessThan(right)
    }
    expect(branchX(0, 16, 48)).toBe(16)
    expect(branchX(1, 16, 48)).toBe(48)
  })

  it('lands every member of one braid on the same vertical window', () => {
    const root: TimedCall = { id: 'root', name: 'run_code', turn: 1, step: 1, start: 0, end: null, parentId: null, order: 0, error: false }
    const children = [0, 1, 2].map(order => call({ id: `c${order}`, order, start: order }))
    const graph = layoutTree([root], childrenIndex([root, ...children]))
    const paths = railPaths(graph, estimateBoxes(graph.rows.length)).filter(path => path.role === 'fork')
    expect(paths).toHaveLength(3)
    const lands = paths.map(path => Number(path.d.split(' ').at(-1)))
    expect(new Set(lands).size).toBe(1)
    const trunks = railPaths(graph, estimateBoxes(graph.rows.length)).filter(path => path.role === 'stem' && path.lane === 0)
    expect(trunks.length).toBeGreaterThan(0)
    expect(colorLane(0)).toBe(0)
    expect(colorLane(1)).toBe(1)
    expect(colorLane(4)).toBe(1)
    expect(paths.filter(path => path.role === 'join')).toHaveLength(0)
  })

  it('keeps a finished side lane continuous until the join and leaves a running lane open', () => {
    const root: TimedCall = { id: 'root', name: 'run_code', turn: 1, step: 1, start: 0, end: 40, parentId: null, order: 0, error: false }
    const done = [
      call({ id: 'early', start: 1, end: 20, order: 0 }),
      call({ id: 'late', start: 2, end: 30, order: 1 }),
    ]
    const finished = railPaths(layoutTree([root], childrenIndex([root, ...done])), estimateBoxes(3))
    const earlyStem = finished.find(path => path.role === 'stem' && path.lane === 1 && path.d.includes('V'))
    expect(earlyStem?.d.endsWith('V 70')).toBe(true)
    expect(finished.some(path => path.role === 'join' && path.lane === 1)).toBe(true)
    expect(finished.some(path => path.role === 'stem' && path.lane === 1 && path.d.startsWith('M 32 28'))).toBe(false)

    const open = [
      call({ id: 'early', start: 1, end: null, order: 0 }),
      call({ id: 'late', start: 2, end: 10, order: 1 }),
    ]
    const running = railPaths(layoutTree([root], childrenIndex([root, ...open])), estimateBoxes(3))
    expect(running.some(path => path.role === 'join' && path.lane === 1)).toBe(false)
    expect(running.some(path => path.role === 'join' && path.lane === 2)).toBe(true)
  })

  it('anchors a tall row on its title instead of the middle of the detail', () => {
    const root: TimedCall = { id: 'root', name: 'run_code', turn: 1, step: 1, start: 0, end: 40, parentId: null, order: 0, error: false }
    const child = call({ id: 'agent', name: 'subagent', start: 1, end: 10 })
    const graph = layoutTree([root], childrenIndex([root, child]))
    const boxes = [
      { top: 0, height: 200, anchor: 14 },
      { top: 200, height: 28, anchor: 14 },
    ]
    const fork = railPaths(graph, boxes).find(path => path.role === 'fork')
    expect(fork?.d.endsWith('214')).toBe(true)
  })
})

function vertical(path: { d: string }): readonly [number, number, number] {
  const match = /^M ([0-9.]+) ([0-9.]+) V ([0-9.]+)$/.exec(path.d)
  if (!match) throw new Error(path.d)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

describe('nested and root-batch rails', () => {
  it('keeps a subagent lane free of stubs when its own calls run in parallel', () => {
    const root: TimedCall = { id: 'root', name: 'run_code', turn: 1, step: 1, start: 0, end: 50, parentId: null, order: 0, error: false }
    const agent = call({ id: 'agent', name: 'subagent', parentId: 'root', start: 1, end: 40, order: 0 })
    const left = call({ id: 'left', name: 'bash', parentId: 'agent', start: 2, end: 10, order: 0 })
    const right = call({ id: 'right', name: 'bash', parentId: 'agent', start: 3, end: 12, order: 1 })
    const graph = layoutTree([root], childrenIndex([root, agent, left, right]))
    const paths = railPaths(graph, estimateBoxes(graph.rows.length))
    for (const [, y0, y1] of paths.filter(path => path.role === 'stem' && path.lane === 1).map(vertical)) {
      expect(y0).toBeGreaterThanOrEqual(42)
      expect(y1).toBeLessThanOrEqual(98)
    }
    for (const path of paths.filter(path => path.role === 'join' && (path.lane === 2 || path.lane === 3))) {
      expect(path.d.endsWith('16 112')).toBe(true)
    }
  })

  it('clips a top-level side lane to the fork landing and the join', () => {
    const root: TimedCall = { id: 'a', name: 'read', turn: 1, step: 1, start: 0, end: 10, parentId: null, order: 0, error: false }
    const graph = layoutTree([root], () => [], 1)
    const boxes = estimateBoxes(1)
    const placement: RootPlacement = {
      lane: 1, laneCount: 2, batch: true, throughLanes: [0, 1], liveLanes: [],
      forkHere: true, joinHere: true, continueUp: false, continueDown: false,
    }
    const paths = [...railPaths(graph, boxes, placement), ...rootOverlayPaths(placement, 28, 14)]
    for (const [, y0, y1] of paths.filter(path => path.role === 'stem' && path.lane === 1).map(vertical)) {
      expect(y0).toBeGreaterThanOrEqual(14)
      expect(y1).toBeLessThanOrEqual(16)
    }
    expect(paths.some(path => path.role === 'fork' && path.lane === 1 && path.d.endsWith('32 14'))).toBe(true)
    expect(paths.some(path => path.role === 'join' && path.lane === 1 && path.d.endsWith('16 28'))).toBe(true)
  })

  it('keeps the trunk through a second side branch and forks only after the first rejoins', () => {
    const root: TimedCall = { id: 'root', name: 'run_code', turn: 1, step: 1, start: 0, end: null, parentId: null, order: 0, error: false }
    const first = call({ id: 'one', name: 'subagent', parentId: 'root', start: 1, end: 10, order: 0 })
    const second = call({ id: 'two', name: 'subagent', parentId: 'root', start: 20, end: 30, order: 1 })
    const graph = layoutTree([root], childrenIndex([root, first, second]))
    const paths = railPaths(graph, estimateBoxes(graph.rows.length))
    const trunk = paths.filter(path => path.role === 'stem' && path.lane === 0).map(vertical)
    expect(trunk.some(([, y0, y1]) => y0 <= 56 && y1 >= 84)).toBe(true)
    const firstJoin = paths.find(path => path.role === 'join' && path.d.includes('42'))
    const secondFork = paths.filter(path => path.role === 'fork').at(-1)
    const joinEnd = firstJoin ? Number(firstJoin.d.split(' ').at(-1)) : 0
    const forkStart = secondFork ? Number(secondFork.d.split(' ')[2]) : 0
    expect(forkStart).toBeGreaterThanOrEqual(joinEnd)
  })
})

describe('minimap pips', () => {
  it('places one pip per row, strictly down the rail', () => {
    const pips = pipFractions(estimateBoxes(4))
    expect(pips).toHaveLength(4)
    expect(pips[0]).toBeGreaterThan(0)
    expect(pips.at(-1)).toBeLessThan(1)
    expect([...pips].sort((a, b) => a - b)).toEqual(pips)
    expect(pipFractions([])).toEqual([])
    const uneven = pipFractions([
      { top: 0, height: 300, anchor: 150 },
      { top: 300, height: 28, anchor: 14 },
    ])
    expect(uneven[0]).toBeCloseTo(150 / 328)
    expect(uneven[1]).toBeCloseTo(314 / 328)
    expect(uneven[0]).toBeGreaterThan(0.25)
  })
})
