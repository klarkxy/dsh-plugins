import { describe, expect, it } from 'vitest'
import { branchX, colorLane, estimateBoxes, pipFractions, railPaths } from './geometry.ts'
import { childrenIndex, layoutTree, type TimedCall } from './model.ts'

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
  })
})

describe('minimap pips', () => {
  it('places one pip per row, strictly down the rail', () => {
    const pips = pipFractions(4)
    expect(pips).toHaveLength(4)
    expect(pips[0]).toBeGreaterThan(0)
    expect(pips.at(-1)).toBeLessThan(1)
    expect([...pips].sort((a, b) => a - b)).toEqual(pips)
    expect(pipFractions(0)).toEqual([])
  })
})
