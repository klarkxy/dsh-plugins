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

const tones = new Set(['accent', 'success', 'warn', 'bad'])
const toneOf = (tone: FlowNode['tone']) => tone && tones.has(tone) ? tone : 'neutral'
const finite = (n?: number) => n !== undefined && Number.isFinite(n) ? n : 0

// Translate the whole layout before scaling. A large offset alone must never
// collapse neighboring positions into a single clipped coordinate.
function coordinates(view: ViewNode) {
  const items = [...(view.nodes ?? []), ...(view.groups ?? [])]
  const xs = items.map(n => finite(n?.x))
  const ys = items.map(n => finite(n?.y))
  const x = Math.min(...xs), y = Math.min(...ys)
  const size = Math.max(1, ...xs.map(v => v - x), ...ys.map(v => v - y),
    ...(view.groups ?? []).flatMap(g => [finite(g?.width), finite(g?.height)]))
  const scale = Number.isFinite(size) ? Math.min(1, 16000 / size) : 8000 / Number.MAX_VALUE
  const relative = (v: number | undefined, origin: number) => Number.isFinite(size)
    ? (finite(v) - origin) * scale : finite(v) * scale - origin * scale
  return { x: (value?: number) => relative(value, x), y: (value?: number) => relative(value, y), scale }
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
        line = [...line].slice(0, -1).join('') + '…'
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
      height: lines.length === 1 ? 50 : 62, x: frame.x(item.x) + 90, y: frame.y(item.y) + 32 })
  }
  const edges: DiagramEdge[] = []
  for (const item of view.edges ?? []) {
    if (!item || item.source === item.target || !ids.has(item.source) || !ids.has(item.target)) continue
    edges.push({ ...item, id: item.id || 'edge-' + edges.length, tone: toneOf(item.tone),
      width: item.width && Number.isFinite(item.width) ? Math.min(6, Math.max(1, item.width)) : undefined })
  }
  const groups = (view.groups ?? []).flatMap(group => {
    const width = finite(group?.width) * frame.scale
    const height = finite(group?.height) * frame.scale
    if (width <= 0 || height <= 0) return []
    const text = textBox(group.label ?? '', 12, Math.max(12, width - 36)).lines
    const heading = text.length > 1 ? text[0] + '…' : text[0]!
    return [{ ...group, heading, x: frame.x(group.x) + width / 2, y: frame.y(group.y) + height / 2, width, height }]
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

function placeLabel(label: string, points: Point[], occupied: Box[]): Shape {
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
  // Keep labels distinguishable even if every segment is already occupied.
  const start = sections[0]!
  const x = Math.max(...occupied.map(b => b.x + b.width / 2)) + box.width / 2 + 8
  return { ...box, x, y: start.y, leader: { x: start.x, y: start.y } }
}

export function routeDiagram(graph: Diagram, moved: Map<string, Point>) {
  const nodes = graph.nodes.map(node => ({ ...node, ...moved.get(node.id) }))
  const byId = new Map(nodes.map(node => [node.id, node]))
  const occupied: Box[] = [...nodes]
  const ports = new Map<string, { edge: DiagramEdge; cross: number }[]>()
  const connections = graph.edges.map(edge => {
    const a = byId.get(edge.source)!, b = byId.get(edge.target)!
    const across = Math.abs(a.x - b.x) >= (a.width + b.width) / 2 + 12
    const horizontal = (across && graph.direction === 'LR') || Math.abs(a.y - b.y) < (a.height + b.height) / 2 + 12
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
    const anchor = (node: Box, side: number, list: typeof from) => ({
      x: node.x + node.width * ((list.findIndex(entry => entry.edge === edge) + 1) / (list.length + 1) - .5),
      y: node.y + side * (node.height / 2 + 1),
    })
    const obstacles = nodes.filter(node => node !== a && node !== b)
    const route = elbows(anchor(start, sign, from), anchor(end, -sign, to), horizontal ? obstacles.map(transpose) : obstacles, horizontal ? used.map(transpose) : used)
    const points = simplify(horizontal ? route.map(swap) : route)
    if (points.length < 2) return { edge, points, path: '' }
    used.push(...points.slice(1).map((p, i) => segment(points[i]!, p)))
    const label = edge.label ? placeLabel(edge.label, points, occupied) : undefined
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
