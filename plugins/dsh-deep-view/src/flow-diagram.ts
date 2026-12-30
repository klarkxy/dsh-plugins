import type { FlowEdge, FlowGroup, FlowNode, ViewNode } from './contracts.ts'

export type Point = { x: number; y: number }
type Box = Point & { width: number; height: number }
type Shape = Box & { lines: string[]; leader?: Point }
export type DiagramNode = FlowNode & Shape
export type DiagramEdge = FlowEdge & { id: string }
export type Diagram = {
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  groups: (FlowGroup & Box & { heading: string })[]
  direction: 'LR' | 'TB'
}
export type RoutedEdge = {
  edge: DiagramEdge
  points: Point[]
  path: string
  label?: Shape
}
export type DiagramLayout = {
  nodes: DiagramNode[]
  edges: RoutedEdge[]
  bounds: Box
}

const tones = new Set(['accent', 'success', 'warn', 'bad'])
const toneOf = (tone: FlowNode['tone']) => tone && tones.has(tone) ? tone : 'neutral'
const finite = (n?: number) => n !== undefined && Number.isFinite(n) ? n : 0

// Compress large gaps independently on each axis. Including the far side
// of each group keeps its frame aligned with the nodes it contains.
function coordinates(view: ViewNode) {
  const axis = (key: 'x' | 'y', size: 'width' | 'height') => {
    const values = [
      ...(view.nodes ?? []).map(n => finite(n?.[key])),
      ...(view.groups ?? []).flatMap(g => [finite(g?.[key]), finite(g?.[key]) + finite(g?.[size])]),
    ]
    const sorted = [...new Set(values)].sort((a, b) => a - b)
    const positions = new Map<number, number>()
    const span = sorted.at(-1)! - sorted[0]!
    const gap = span > 16000 ? Math.max(220, 16000 / Math.max(1, sorted.length - 1)) : Infinity
    let offset = 0
    for (const [i, value] of sorted.entries()) {
      if (i) offset += Math.min(gap, value - sorted[i - 1]!)
      positions.set(value, offset)
    }
    return (value = 0) => positions.get(Number.isNaN(value) ? 0 : value) ?? 0
  }
  return { x: axis('x', 'width'), y: axis('y', 'height') }
}

// Deterministic across server rendering and the browser. Keep long labels
// available in the accessible name, SVG title and selected-node details.
function textBox(text: string, size: number, limit: number) {
  const lines: string[] = []
  let line = ''
  let width = 0
  let widest = 0
  for (const char of text) {
    const advance = size * (/[^\u0000-\u00ff]/.test(char) ? 1.04 : /[il .,:|]/.test(char) ? .36 : /[MW@]/.test(char) ? .94 : .59)
    if (width + advance > limit || char === '\n') {
      if (lines.length) {
        line = (width + size <= limit ? line : [...line].slice(0, -1).join('')) + '…'
        widest = limit
        break
      }
      lines.push(line.trim())
      widest = width
      line = ''
      width = 0
      if (char === '\n') continue
    }
    width += advance
    line += char
  }
  lines.push(line.trim())
  return { lines, width: Math.ceil(Math.max(widest, width)) }
}

export function flowGraph(view: ViewNode): Diagram {
  const frame = coordinates(view)
  const ids = new Set<string>()
  const nodes: DiagramNode[] = []
  for (const item of view.nodes ?? []) {
    if (!item?.id || ids.has(item.id)) continue
    ids.add(item.id)
    const { lines, width } = textBox(item.label, 14, 156)
    // Coordinates refer to the top left of the 180 × 64 Dagre slot.
    nodes.push({ ...item, tone: toneOf(item.tone), lines, width: Math.min(180, Math.max(112, width + 36)),
      height: lines.length === 1 ? 50 : 62, x: frame.x(finite(item.x)) + 90, y: frame.y(finite(item.y)) + 32 })
  }
  const edges: DiagramEdge[] = []
  for (const item of view.edges ?? []) {
    if (!item || item.source === item.target || !ids.has(item.source) || !ids.has(item.target)) continue
    edges.push({ ...item, id: item.id || 'edge-' + edges.length, tone: toneOf(item.tone),
      width: item.width && Number.isFinite(item.width) ? Math.min(6, Math.max(1, item.width)) : undefined })
  }
  const groups = (view.groups ?? []).flatMap(group => {
    const width = frame.x(finite(group?.x) + finite(group?.width)) - frame.x(finite(group?.x))
    const height = frame.y(finite(group?.y) + finite(group?.height)) - frame.y(finite(group?.y))
    if (width <= 0 || height <= 0) return []
    const text = textBox(group.label ?? '', 12, Math.max(12, width - 36)).lines
    const heading = text.length > 1 ? text[0] + '…' : text[0]!
    return [{ ...group, heading, x: frame.x(finite(group.x)) + width / 2, y: frame.y(finite(group.y)) + height / 2, width, height }]
  })
  return { nodes, edges, groups, direction: view.direction ?? 'TB' }
}

const overlap = (a: Box, b: Box, margin: number) =>
  Math.abs(a.x - b.x) < (a.width + b.width) / 2 + margin && Math.abs(a.y - b.y) < (a.height + b.height) / 2 + margin
const segment = (a: Point, b: Point): Box => ({
  x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y),
})
const swap = (p: Point) => ({ x: p.y, y: p.x })
const transpose = (b: Box) => ({ ...swap(b), width: b.height, height: b.width })

// Work in the vertical direction, transposing horizontal connections. Try
// the central elbow first, then route around intervening ranks via a free lane.
function elbows(start: Point, end: Point, obstacles: Box[], used: Box[]): Point[] {
  const mid = (start.y + end.y) / 2
  const half = Math.abs(end.y - start.y) / 2
  const sign = Math.sign(end.y - start.y)
  const elbow = (y: number) => [start, { x: start.x, y }, { x: end.x, y }, end]
  let fallback: Point[] | undefined
  const viable = (path: Point[], margin: number) => {
    const pieces = path.slice(1).map((p, i) => segment(path[i]!, p))
    if (pieces.some(piece => obstacles.some(box => overlap(piece, box, margin)))) return false
    fallback ??= path
    return !pieces.some(piece => piece.width > 0 && used.some(line =>
      line.width > 0 && Math.abs(line.y - piece.y) < 4 && Math.abs(line.x - piece.x) < (line.width + piece.width) / 2))
  }
  if (viable(elbow(mid), 7)) return elbow(mid)
  for (let i = 1; i <= 12 && i * 6 < half - 3; i++) {
    for (const y of [mid - 6 * i, mid + 6 * i]) if (viable(elbow(y), 7)) return elbow(y)
  }
  const lanes = [start.x, end.x, ...obstacles.flatMap(b => [b.x - b.width / 2 - 16, b.x + b.width / 2 + 16])]
  const cost = (x: number) => Math.abs(x - start.x) + Math.abs(x - end.x)
  const ordered = [...new Set(lanes)].sort((a, b) => cost(a) - cost(b))
  for (const clearance of [18, 11, 6, 3, 1]) {
    const lead = sign * Math.min(clearance, half * .75)
    for (const x of ordered) {
      const path = [start, { x: start.x, y: start.y + lead }, { x, y: start.y + lead },
        { x, y: end.y - lead }, { x: end.x, y: end.y - lead }, end]
      if (viable(path, Math.min(7, clearance))) return path
    }
    if (fallback) return fallback
  }
  return elbow(mid)
}

function simplify(points: Point[]) {
  const out: Point[] = []
  for (const p of points) {
    const a = out.at(-2)
    const b = out.at(-1)
    if (b && b.x === p.x && b.y === p.y) continue
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) out.pop()
    out.push(p)
  }
  return out
}

export function roundedPath(points: Point[]): string {
  const first = points[0]!
  let d = 'M' + first.x + ',' + first.y
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!, b = points[i]!, c = points[i + 1]!
    const r = Math.min(7, Math.hypot(a.x - b.x, a.y - b.y) / 2, Math.hypot(c.x - b.x, c.y - b.y) / 2)
    const toward = (p: Point) => (b.x + Math.sign(p.x - b.x) * r) + ',' + (b.y + Math.sign(p.y - b.y) * r)
    d += ' L' + toward(a) + ' Q' + b.x + ',' + b.y + ' ' + toward(c)
  }
  return d + ' L' + points.at(-1)!.x + ',' + points.at(-1)!.y
}

function placeLabel(label: string, endpoints: string, points: Point[], occupied: Box[]): Shape {
  const { width, lines } = textBox(label, 12, 134)
  const sections = points.slice(1).map((p, i) => segment(points[i]!, p))
  sections.sort((a, b) => b.width + b.height - a.width - a.height)
  const box = { width: width + 10, height: lines.length * 16 + 4, lines }
  for (const { x, y, width: w, height: h } of sections) {
    const offset = w ? box.height / 2 + 4 : box.width / 2 + 6
    const along = w ? box.width + 6 : box.height + 6
    const length = w || h
    for (let i = 0; i <= Math.min(80, Math.floor(length / along)); i++) {
      for (const distance of i ? [-i * along / 2, i * along / 2] : [0]) {
        for (const shift of [offset, -offset, 0]) {
          const candidate = { ...box, x: x + (w ? distance : shift), y: y + (w ? -shift : distance) }
          if (!occupied.some(b => overlap(candidate, b, 3))) return candidate
        }
      }
    }
  }
  // Try a clear leader on either side before resorting to a separate
  // label column. Reserve the leader so later labels cannot cover it.
  for (const section of sections) {
    for (const fraction of [0, -.25, .25, -.4, .4]) {
      const leader = { x: section.x + section.width * fraction, y: section.y + section.height * fraction }
      for (const sign of [1, -1]) {
        for (let step = 1; step <= 8; step++) {
          const x = leader.x + sign * (box.width / 2 + step * 24)
          const candidate = { ...box, x, y: leader.y, leader }
          const line = segment(leader, { x: x - sign * box.width / 2, y: leader.y })
          if (occupied.some(b => overlap(line, b, 1))) break
          if (occupied.some(b => overlap(candidate, b, 3))) continue
          occupied.push(line)
          return candidate
        }
      }
    }
  }
  // A fully obstructed segment has no legible leader. Use an explicit
  // endpoint caption instead of drawing through other labels or nodes.
  const x = Math.max(...occupied.map(b => b.x + b.width / 2)) + box.width / 2 + 8
  const caption = textBox(endpoints, 12, 134).lines[0]!
  return { ...box, x: x + (144 - box.width) / 2, y: sections[0]!.y,
    width: 144, height: box.height + 16, lines: [caption, ...box.lines] }
}

export function routeDiagram(graph: Diagram, moved: Map<string, Point>): DiagramLayout {
  const nodes = graph.nodes.map(node => ({ ...node, ...moved.get(node.id) }))
  const byId = new Map(nodes.map(node => [node.id, node]))
  const occupied: Box[] = [...nodes]
  const ports = new Map<string, { edge: DiagramEdge; cross: number }[]>()
  const connections = graph.edges.map(edge => {
    const a = byId.get(edge.source)!, b = byId.get(edge.target)!
    const gapX = Math.abs(a.x - b.x) - (a.width + b.width) / 2
    const gapY = Math.abs(a.y - b.y) - (a.height + b.height) / 2
    const horizontal = Math.min(gapX, gapY) >= 12 ? graph.direction === 'LR' : gapX > gapY
    const start = horizontal ? transpose(a) : a
    const end = horizontal ? transpose(b) : b
    const sign = end.y >= start.y ? 1 : -1
    const port = (id: string, side: number, cross: number) => {
      const key = id + (horizontal ? ':x' : ':y') + side
      const list = ports.get(key) ?? []
      list.push({ edge, cross })
      ports.set(key, list)
      return list
    }
    return { edge, a, b, start, end, sign, horizontal, from: port(a.id, sign, end.x), to: port(b.id, -sign, start.x) }
  })
  for (const list of ports.values()) list.sort((a, b) => a.cross - b.cross)
  const used: Box[] = []
  const edges = connections.map(({ edge, a, b, start, end, sign, horizontal, from, to }) => {
    const gap = Math.abs(end.y - start.y) - (start.height + end.height) / 2
    const inset = Math.min(1, Math.max(0, gap / 4))
    const anchor = (node: Box, side: number, list: typeof from) => ({
      x: node.x + node.width * ((list.findIndex(entry => entry.edge === edge) + 1) / (list.length + 1) - .5),
      y: node.y + side * (node.height / 2 + inset),
    })
    const obstacles = nodes.filter(node => node !== a && node !== b)
    const route = elbows(anchor(start, sign, from), anchor(end, -sign, to), horizontal ? obstacles.map(transpose) : obstacles, horizontal ? used.map(transpose) : used)
    const points = simplify(horizontal ? route.map(swap) : route)
    if (points.length < 2) return { edge, points, path: '' }
    used.push(...points.slice(1).map((p, i) => segment(points[i]!, p)))
    const label = edge.label ? placeLabel(edge.label, a.label + ' → ' + b.label, points, occupied) : undefined
    if (label) occupied.push(label)
    return { edge, points, path: roundedPath(points), label }
  })
  const boxes: Box[] = [...occupied, ...graph.groups, ...edges.flatMap(link => link.points.map(p => ({ ...p, width: 0, height: 0 })))]
  const bounds = (axis: 'x' | 'y', size: 'width' | 'height') => {
    if (!boxes.length) return [0, 1] as const
    const low = Math.min(...boxes.map(b => b[axis] - b[size] / 2)) - 14
    return [low, Math.max(...boxes.map(b => b[axis] + b[size] / 2)) + 14 - low] as const
  }
  const [x, width] = bounds('x', 'width')
  const [y, height] = bounds('y', 'height')
  return { nodes, edges, bounds: { x, y, width, height } }
}

// Fast drag-preview update: keep non-incident edges and labels from the
// pre-drag layout and route only incident edges with a direct central elbow.
export function routeDragPreview(graph: Diagram, base: DiagramLayout, draggedId: string, position: Point): DiagramLayout {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return base
  let found = false
  const nodes = base.nodes.map(node => {
    if (node.id !== draggedId) return node
    found = true
    return { ...node, x: position.x, y: position.y }
  })
  if (!found) return base
  const byId = new Map(nodes.map(node => [node.id, node]))
  const ports = new Map<string, { edge: DiagramEdge; cross: number }[]>()
  const incident = new Map<DiagramEdge, {
    start: Box
    end: Box
    sign: number
    horizontal: boolean
    from: { edge: DiagramEdge; cross: number }[]
    to: { edge: DiagramEdge; cross: number }[]
  }>()
  for (const { edge } of base.edges) {
    if (edge.source !== draggedId && edge.target !== draggedId) continue
    const a = byId.get(edge.source)!, b = byId.get(edge.target)!
    const gapX = Math.abs(a.x - b.x) - (a.width + b.width) / 2
    const gapY = Math.abs(a.y - b.y) - (a.height + b.height) / 2
    const horizontal = Math.min(gapX, gapY) >= 12 ? graph.direction === 'LR' : gapX > gapY
    const start = horizontal ? transpose(a) : a
    const end = horizontal ? transpose(b) : b
    const sign = end.y >= start.y ? 1 : -1
    const port = (id: string, side: number, cross: number) => {
      const key = id + (horizontal ? ':x' : ':y') + side
      const list = ports.get(key) ?? []
      list.push({ edge, cross })
      ports.set(key, list)
      return list
    }
    incident.set(edge, { start, end, sign, horizontal, from: port(a.id, sign, end.x), to: port(b.id, -sign, start.x) })
  }
  if (!incident.size) return { nodes, edges: base.edges, bounds: base.bounds }
  for (const list of ports.values()) list.sort((a, b) => a.cross - b.cross)
  const edges = base.edges.map(item => {
    const info = incident.get(item.edge)
    if (!info) return item
    const { start, end, sign, horizontal, from, to } = info
    const gap = Math.abs(end.y - start.y) - (start.height + end.height) / 2
    const inset = Math.min(1, Math.max(0, gap / 4))
    const anchor = (node: Box, side: number, list: typeof from) => ({
      x: node.x + node.width * ((list.findIndex(entry => entry.edge === item.edge) + 1) / (list.length + 1) - .5),
      y: node.y + side * (node.height / 2 + inset),
    })
    const p0 = anchor(start, sign, from)
    const p1 = anchor(end, -sign, to)
    const mid = (p0.y + p1.y) / 2
    const route = [p0, { x: p0.x, y: mid }, { x: p1.x, y: mid }, p1]
    const points = simplify(horizontal ? route.map(swap) : route)
    if (points.length < 2) return { edge: item.edge, points, path: '' }
    let label: Shape | undefined
    if (item.edge.label) {
      let best = segment(points[0]!, points[1]!)
      for (let i = 2; i < points.length; i++) {
        const next = segment(points[i - 1]!, points[i]!)
        if (next.width + next.height > best.width + best.height) best = next
      }
      const { width, lines } = textBox(item.edge.label, 12, 134)
      label = { x: best.x, y: best.y, width: width + 10, height: lines.length * 16 + 4, lines }
    }
    return { edge: item.edge, points, path: roundedPath(points), label }
  })
  return { nodes, edges, bounds: base.bounds }
}
