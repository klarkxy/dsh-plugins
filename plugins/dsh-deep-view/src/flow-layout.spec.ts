import { describe, expect, it } from 'vitest'
import { checkShownView } from './core/index.js'
import type { ShownView } from './contracts.ts'

// The flow layout moved to dagre. These are the geometry guarantees the old
// layered layout had: no overlapping nodes, no crossing edges, and explicit
// coordinates left exactly as the model sent them.

const NODE_WIDTH = 180
const NODE_HEIGHT = 64

type Placed = { id: string; x: number; y: number }
function shown(view: unknown): ShownView {
  const result = checkShownView(undefined, view)
  if ('error' in result) throw new Error(`rejected: ${result.error}`)
  return result
}
const placed = (view: ShownView): Placed[] => (view.view.nodes as unknown as Placed[])
const centre = (node: Placed): [number, number] => [node.x + NODE_WIDTH / 2, node.y + NODE_HEIGHT / 2]
const byId = (nodes: Placed[]) => new Map(nodes.map(node => [node.id, node]))

function cross(o: [number, number], a: [number, number], b: [number, number]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}
function segmentsCross(p1: [number, number], p2: [number, number], p3: [number, number], p4: [number, number]): boolean {
  const d1 = cross(p3, p4, p1)
  const d2 = cross(p3, p4, p2)
  const d3 = cross(p1, p2, p3)
  const d4 = cross(p1, p2, p4)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}
function overlaps(a: Placed, b: Placed): boolean {
  return a.x < b.x + NODE_WIDTH && b.x < a.x + NODE_WIDTH && a.y < b.y + NODE_HEIGHT && b.y < a.y + NODE_HEIGHT
}

const nodes = (count: number) => Array.from({ length: count }, (_, index) => ({ id: String.fromCharCode(97 + index), label: `Node ${index}` }))
const CASES: Record<string, { nodes: unknown[]; edges: { source: string; target: string }[]; acyclic: boolean }> = {
  chain: { nodes: nodes(5), edges: [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e']].map(([source, target]) => ({ source, target })), acyclic: true },
  diamond: { nodes: nodes(4), edges: [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']].map(([source, target]) => ({ source, target })), acyclic: true },
  fanOut: { nodes: nodes(5), edges: [['a', 'b'], ['a', 'c'], ['a', 'd'], ['a', 'e']].map(([source, target]) => ({ source, target })), acyclic: true },
  mixed: { nodes: nodes(6), edges: [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd'], ['d', 'e'], ['c', 'f']].map(([source, target]) => ({ source, target })), acyclic: true },
  cycle: { nodes: nodes(4), edges: [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'a']].map(([source, target]) => ({ source, target })), acyclic: false },
  isolated: { nodes: nodes(4), edges: [], acyclic: true },
}

describe('dagre flow layout', () => {
  for (const [name, graph] of Object.entries(CASES)) {
    it(`lays out the ${name} graph without overlapping nodes or crossing edges`, () => {
      const view = shown({ type: 'flow', id: 'pick', nodes: graph.nodes, edges: graph.edges })
      const list = placed(view)
      expect(list).toHaveLength(graph.nodes.length)
      for (const node of list) {
        expect(Number.isFinite(node.x), `${name} ${node.id} x`).toBe(true)
        expect(Number.isFinite(node.y), `${name} ${node.id} y`).toBe(true)
      }
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          expect(overlaps(list[i], list[j]), `${name} ${list[i].id}/${list[j].id} overlap`).toBe(false)
        }
      }
      const map = byId(list)
      for (let i = 0; i < graph.edges.length; i += 1) {
        for (let j = i + 1; j < graph.edges.length; j += 1) {
          const first = graph.edges[i]
          const second = graph.edges[j]
          const shared = first.source === second.source || first.source === second.target
            || first.target === second.source || first.target === second.target
          if (shared) continue
          expect(segmentsCross(centre(map.get(first.source)!), centre(map.get(first.target)!), centre(map.get(second.source)!), centre(map.get(second.target)!)),
            `${name} ${first.source}->${first.target} crosses ${second.source}->${second.target}`).toBe(false)
        }
      }
    })
  }

  it('flows left to right by default and top to bottom on request', () => {
    const edges = [['a', 'b'], ['b', 'c'], ['c', 'd']].map(([source, target]) => ({ source, target }))
    for (const [direction, axis] of [[undefined, 'x'], ['LR', 'x'], ['TB', 'y']] as const) {
      const view = shown({ type: 'flow', id: 'pick', nodes: nodes(4), edges, ...(direction === undefined ? {} : { direction }) })
      const map = byId(placed(view))
      for (const edge of edges) {
        const from = map.get(edge.source)![axis]
        const to = map.get(edge.target)![axis]
        expect(to, `${direction ?? 'default'} ${edge.source}->${edge.target}`).toBeGreaterThan(from)
      }
    }
  })

  it('keeps the coordinates a card already declared', () => {
    const view = shown({ type: 'flow', id: 'pick', nodes: [
      { id: 'a', label: 'Alpha', x: 0, y: 0 },
      { id: 'b', label: 'Beta', x: 240, y: 60 },
      { id: 'c', label: 'Gamma', x: 480, y: 120 },
    ], edges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }] })
    expect(placed(view)).toEqual([
      { id: 'a', label: 'Alpha', x: 0, y: 0 },
      { id: 'b', label: 'Beta', x: 240, y: 60 },
      { id: 'c', label: 'Gamma', x: 480, y: 120 },
    ])
  })

  it('puts every member node inside its group box', () => {
    const view = shown({ type: 'flow', id: 'pick', nodes: nodes(4), edges: [{ source: 'a', target: 'b' }, { source: 'c', target: 'd' }],
      groups: [{ id: 'core', label: 'Core', nodes: ['a', 'b'] }, { id: 'edge', label: 'Edge', nodes: ['c', 'd'] }] })
    const groups = view.view.groups as unknown as { id: string; label: string; nodes: string[]; x: number; y: number; width: number; height: number }[]
    expect(groups.map(group => group.id)).toEqual(['core', 'edge'])
    const map = byId(placed(view))
    for (const group of groups) {
      expect(group.label).toBe(group.id === 'core' ? 'Core' : 'Edge')
      for (const id of group.nodes) {
        const node = map.get(id)!
        expect(node.x, `${id} inside ${group.id}`).toBeGreaterThanOrEqual(group.x)
        expect(node.y, `${id} inside ${group.id}`).toBeGreaterThanOrEqual(group.y)
        expect(node.x + NODE_WIDTH, `${id} inside ${group.id}`).toBeLessThanOrEqual(group.x + group.width)
        expect(node.y + NODE_HEIGHT, `${id} inside ${group.id}`).toBeLessThanOrEqual(group.y + group.height)
      }
    }
  })

  it('accepts a node-level group and rejects the mistakes a model makes', () => {
    const viaNode = shown({ type: 'flow', id: 'pick', nodes: [{ id: 'a', label: 'A', group: 'core' }, { id: 'b', label: 'B' }], edges: [],
      groups: [{ id: 'core', label: 'Core' }] })
    expect((viaNode.view.groups as unknown as { nodes: string[] }[])[0].nodes).toEqual(['a'])
    const bad = [
      { type: 'flow', id: 'pick', nodes: nodes(2), edges: [], direction: 'RL' },
      { type: 'flow', id: 'pick', nodes: nodes(2), edges: [], groups: [{ id: 'core', nodes: ['zzz'] }] },
      { type: 'flow', id: 'pick', nodes: [{ id: 'a', label: 'A', group: 'core' }], edges: [] },
      { type: 'flow', id: 'pick', nodes: nodes(2), edges: [], groups: [{ id: 'a', label: 'clashes with a node' }] },
      { type: 'flow', id: 'pick', nodes: nodes(2), edges: [{ source: 'a', target: 'b', width: 9 }] },
      { type: 'flow', id: 'pick', nodes: nodes(2), edges: [], groups: [{ id: 'core', nodes: ['a'] }, { id: 'other', nodes: ['a'] }] },
    ]
    for (const view of bad) expect('error' in checkShownView(undefined, view), JSON.stringify(view).slice(0, 60)).toBe(true)
  })
})
