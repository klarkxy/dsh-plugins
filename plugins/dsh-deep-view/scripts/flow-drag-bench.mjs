import { performance } from 'node:perf_hooks'
import { checkShownView } from '../src/core/index.js'
import { flowGraph, routeDiagram, routeDragPreview } from '../src/flow-diagram.ts'

function buildDenseFlow(labeled) {
  // 40 nodes arranged across 8 ranks of 5 nodes (valid production limit: <=40 nodes, <=80 edges)
  // with cross-rank edges that trigger obstacle avoidance and dense label placement.
  const nodes = Array.from({ length: 40 }, (_, i) => ({
    id: `n${i}`,
    label: `Service Stage ${i + 1}`,
    x: (i % 5) * 210,
    y: Math.floor(i / 5) * 110,
  }))
  const edges = []
  const seen = new Set()
  const addEdge = (from, to) => {
    const key = `${from}->${to}`
    if (from === to || seen.has(key) || edges.length >= 80) return
    seen.add(key)
    edges.push({
      id: `e${edges.length}`,
      source: `n${from}`,
      target: `n${to}`,
      ...(labeled ? { label: `route ${from + 1} -> ${to + 1}` } : {}),
    })
  }
  for (let i = 0; i < 35; i++) addEdge(i, i + 5)
  for (let i = 0; i < 30; i++) addEdge(i, i + 10)
  for (let i = 0; i < 20; i++) addEdge(i, (i + 17) % 40)

  const shown = checkShownView('', { type: 'flow', id: 'bench', nodes, edges })
  if ('error' in shown) throw new Error(`Invalid benchmark graph: ${shown.error}`)
  return flowGraph(shown.view)
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function benchmark(name, labeled, frames = 60) {
  const graph = buildDenseFlow(labeled)
  const dragId = 'n12'
  const base = routeDiagram(graph, new Map())
  const origin = base.nodes.find(n => n.id === dragId)

  const positions = Array.from({ length: frames }, (_, i) => ({
    x: origin.x + Math.sin(i * 0.25) * 180 + i * 2,
    y: origin.y + Math.cos(i * 0.25) * 120 + i,
  }))

  // Warmup
  for (let i = 0; i < 3; i++) {
    routeDiagram(graph, new Map([[dragId, positions[i]]]))
    routeDragPreview(graph, base, dragId, positions[i])
  }

  const baselineSamples = []
  for (const pos of positions) {
    const t0 = performance.now()
    routeDiagram(graph, new Map([[dragId, pos]]))
    baselineSamples.push(performance.now() - t0)
  }

  const previewSamples = []
  for (const pos of positions) {
    const t0 = performance.now()
    const out = routeDragPreview(graph, base, dragId, pos)
    previewSamples.push(performance.now() - t0)
    for (const edge of out.edges) {
      if (edge.path.includes('NaN') || edge.path.includes('Infinity')) {
        throw new Error(`Invalid preview path on ${name}`)
      }
    }
  }

  const finalPos = positions.at(-1)
  const settleT0 = performance.now()
  const settled = routeDiagram(graph, new Map([[dragId, finalPos]]))
  const settleMs = performance.now() - settleT0

  const baseP50 = percentile(baselineSamples, 50)
  const baseP95 = percentile(baselineSamples, 95)
  const prevP50 = percentile(previewSamples, 50)
  const prevP95 = percentile(previewSamples, 95)
  const incidentCount = graph.edges.filter(e => e.source === dragId || e.target === dragId).length

  console.log(
    `${name} (${graph.nodes.length} nodes, ${graph.edges.length} edges, ${incidentCount} incident): ` +
    `baseline p50=${baseP50.toFixed(2)}ms p95=${baseP95.toFixed(2)}ms | ` +
    `preview p50=${prevP50.toFixed(3)}ms p95=${prevP95.toFixed(3)}ms | ` +
    `speedup=${(baseP50 / prevP50).toFixed(1)}x | settle=${settleMs.toFixed(2)}ms (edges=${settled.edges.length})`
  )
}

benchmark('40n/80e unlabeled', false)
benchmark('40n/80e labeled  ', true)
