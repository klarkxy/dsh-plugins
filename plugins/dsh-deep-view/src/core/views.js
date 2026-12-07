// Adapted from deep-view/src/core/views.js (deep-view 0.1.0, Apache-2.0).
// DSH migration: html is deliberately rejected rather than migrating its frame;
// validation, formulas and answers retain the original bounded JSON semantics,
// while normalizeView absorbs common model authoring habits (inline titles,
// object table rows, tone aliases, hyphenated ids and auto-laid-out graphs).

import * as dagre from '@dagrejs/dagre'
import { compileFormula, createScope, evaluate, isName, MATH_CONSTANTS, show } from './formula.js'

const LAYOUT = ['stack', 'row']
// Containers hold children the way a layout does, so inputs and answer controls
// nested in them stay part of the view.
const CONTAINERS = ['wizard', 'carousel', 'tabs', 'accordion', 'grid']
const DISPLAY = ['text', 'metric', 'table', 'chart', 'progress', 'callout', 'sources', 'steps', 'badge', 'gauge', 'compare', 'decision', 'image', 'gallery', 'beforeAfter', 'timeline', 'tree', 'kanban', 'diff', 'entity', 'mermaid']
const INPUT_TYPES = ['slider', 'choice', 'toggle', 'number', 'input', 'rank', 'range', 'rating', 'date', 'likert', 'math', 'flow', 'explore', 'map', 'calendar']
const ANSWERS = ['options', 'confirm', 'form', 'submit', 'actions', 'wizard', 'suggestions', 'quiz', 'flashcard', 'stepper']
const COMPONENTS = [...LAYOUT, ...CONTAINERS, ...DISPLAY, ...INPUT_TYPES, ...ANSWERS]
const CONTAINER_TYPES = new Set([...LAYOUT, ...CONTAINERS])
const TONES = ['good', 'warn', 'bad', 'accent']
const TEXT_TONES = ['muted']
const CALLOUT_TONES = ['info', 'good', 'warn', 'bad']
export const CHART_KINDS = ['bar', 'hbar', 'line', 'area', 'donut', 'funnel', 'waterfall', 'histogram', 'boxplot', 'scatter', 'sparkline', 'radar', 'heatmap', 'sankey', 'gantt']
// One series describes the whole shape, and a stage or a bin count cannot be negative.
const SINGLE_SERIES_KINDS = new Set(['donut', 'funnel', 'waterfall', 'histogram'])
const NON_NEGATIVE_KINDS = new Set(['funnel', 'histogram', 'radar', 'heatmap'])
// Only these kinds draw a value axis, so only they can place a target line or
// an annotation; the others would drop them silently.
const VALUE_AXIS_KINDS = new Set(['bar', 'hbar', 'line', 'area', 'histogram', 'waterfall'])
const BOX_FIELDS = ['min', 'q1', 'median', 'q3', 'max']
// Model casing varies (`Text`, `TEXT`); a camelCase name such as beforeAfter
// has to survive the lower-casing, so every known type maps back to its own.
const CANONICAL_TYPE = new Map(COMPONENTS.map(name => [name.toLowerCase(), name]))
const INTERACTIVE = new Set(ANSWERS)
const INPUTS = new Set(INPUT_TYPES)
const PROPS = {
  stack: ['id', 'children', 'let', 'label', 'span'],
  row: ['id', 'children', 'let', 'label', 'span'],
  text: ['id', 'text', 'tone'],
  metric: ['id', 'label', 'value', 'unit', 'tone', 'caption', 'delta', 'deltaLabel', 'deltaTone', 'trend', 'target'],
  table: ['id', 'columns', 'rows', 'caption', 'sortable', 'highlightRows', 'freezeFirstColumn'],
  chart: ['id', 'kind', 'categories', 'series', 'unit', 'caption', 'boxes', 'links', 'tasks', 'stacked', 'target', 'annotations'],
  progress: ['id', 'label', 'percent', 'value', 'max', 'valueLabel', 'tone', 'segments', 'variant'],
  callout: ['id', 'text', 'tone'],
  sources: ['id', 'items', 'numbered'],
  steps: ['id', 'items', 'collapsible'],
  slider: ['id', 'label', 'min', 'max', 'step', 'value', 'unit'],
  choice: ['id', 'label', 'options', 'value', 'multi', 'allowCustom', 'customPlaceholder'],
  toggle: ['id', 'label', 'value'],
  number: ['id', 'label', 'min', 'max', 'step', 'value', 'unit'],
  math: ['id', 'mathPoints', 'curves', 'domain', 'range', 'caption', 'panZoom', 'vectors', 'intervals'],
  flow: ['id', 'nodes', 'edges', 'caption', 'direction', 'groups'],
  explore: ['id', 'data', 'xKey', 'yKey', 'colorKey', 'select', 'caption'],
  map: ['id', 'center', 'zoom', 'locations', 'routes', 'caption'],
  options: ['id', 'options', 'multi', 'allowCustom', 'customPlaceholder'],
  confirm: ['id', 'confirmLabel', 'cancelLabel'],
  form: ['id', 'fields', 'submitLabel', 'cancelLabel'],
  submit: ['id', 'label'],
  input: ['id', 'label', 'placeholder', 'value', 'multiline', 'readOnly', 'maxLength'],
  rank: ['id', 'label', 'items', 'value'],
  range: ['id', 'label', 'min', 'max', 'step', 'value', 'unit'],
  rating: ['id', 'label', 'max', 'value'],
  date: ['id', 'label', 'value', 'min', 'max'],
  likert: ['id', 'label', 'scale', 'questions', 'value'],
  actions: ['id', 'actions'],
  wizard: ['id', 'label', 'children'],
  carousel: ['id', 'label', 'children'],
  tabs: ['id', 'label', 'children'],
  accordion: ['id', 'label', 'children'],
  grid: ['id', 'cols', 'children'],
  suggestions: ['id', 'label', 'items'],
  timeline: ['id', 'items', 'caption'],
  tree: ['id', 'items', 'caption'],
  kanban: ['id', 'columns', 'caption'],
  diff: ['id', 'original', 'modified', 'language', 'caption'],
  entity: ['id', 'label', 'subtitle', 'summary', 'image', 'rating', 'tags', 'sources', 'caption'],
  mermaid: ['id', 'code', 'caption'],
  quiz: ['id', 'label', 'questions', 'caption'],
  flashcard: ['id', 'label', 'cards', 'caption'],
  stepper: ['id', 'label', 'items', 'caption'],
  calendar: ['id', 'label', 'view', 'start', 'events', 'caption'],
  badge: ['id', 'text', 'tone'],
  decision: ['id', 'label', 'options', 'criteria', 'scores', 'caption'],
  gauge: ['id', 'label', 'value', 'max', 'unit', 'tone', 'shape', 'caption'],
  compare: ['id', 'columns', 'caption'],
  image: ['id', 'src', 'alt', 'caption'],
  gallery: ['id', 'images', 'caption'],
  beforeAfter: ['id', 'before', 'after', 'caption'],
}
const TABLE_FORMATS = ['number', 'currency', 'percent', 'badge', 'bar', 'sparkline']
const FIELD_PROPS = ['id', 'label', 'placeholder', 'value', 'multiline', 'readOnly']
const STEP_STATUSES = ['done', 'active', 'pending', 'blocked']
const MAX_DEPTH = 8
// Component nesting stops at MAX_DEPTH. This cap is separate: it bounds every
// array and object normalizeView walks. A nested array still fits in
// VIEW_BYTE_LIMIT at a few thousand levels, and the recursive walk overflows
// the stack before that (sooner after this function grew a larger frame).
// Past the cap the raw value stays in place so validation can reject it.
const MAX_NORMALIZE_DEPTH = 64
const MAX_NODES = 64
const MAX_CHILDREN = 16
const MAX_TEXT = 2000
const MAX_CELL = 400
const MAX_COLUMNS = 8
const MAX_ROWS = 50
const MAX_OPTIONS = 8
const MAX_FIELDS = 6
const MAX_RANK_ITEMS = 12
const MAX_LIKERT_QUESTIONS = 8
const MAX_SCALE_POINTS = 7
const MAX_ACTIONS = 6
const MAX_COMPARE_COLUMNS = 3
const MAX_COMPARE_POINTS = 6
const MAX_GALLERY_IMAGES = 8
const MAX_DECISION_OPTIONS = 6
const MAX_DECISION_CRITERIA = 6
const MAX_CALENDAR_EVENTS = 60
const MAX_WIZARD_PAGES = 8
const MAX_BOXES = 12
const MAX_PANELS = 8
const MAX_GRID_COLS = 4
const MIN_SUGGESTIONS = 2
const MAX_SUGGESTIONS = 3
const MAX_TIMELINE_ITEMS = 12
const MAX_TREE_NODES = 24
const MAX_TREE_DEPTH = 4
const MAX_TREE_CHILDREN = 8
const MAX_KANBAN_COLUMNS = 5
const MAX_KANBAN_CARDS = 8
const MAX_DIFF_CHARS = 4000
const MAX_DIFF_LINES = 120
const MAX_MARK = 40
// A radar needs at least three axes to enclose an area, and both kinds stay
// legible only while their grid stays small.
const RADAR_MIN_AXES = 3
const RADAR_MAX_AXES = 8
const MAX_RADAR_SERIES = 3
const MAX_HEATMAP_COLUMNS = 12
const MAX_HEATMAP_ROWS = 8
const MAX_ENTITY_TAGS = 8
const MAX_ENTITY_SOURCES = 6
const MAX_MERMAID_CHARS = 4000
const MAX_SANKEY_LINKS = 24
const MAX_SANKEY_NODES = 12
const MAX_GANTT_TASKS = 20
const MAX_QUIZ_QUESTIONS = 8
const MAX_QUIZ_OPTIONS = 6
const MAX_FLASHCARDS = 12
const MAX_STEPPER_STEPS = 12
const EVENT_TONES = ['neutral', 'accent', 'success', 'warn', 'bad']
const EVENT_TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const BADGE_TONES = ['neutral', 'good', 'warn', 'bad', 'accent']
// Images come from the network only: an https address the browser can fetch.
const TRUSTED_IMAGE = /^https:\/\/[^\s]+$/i
const isTrustedImage = value => typeof value === 'string' && TRUSTED_IMAGE.test(value)
// A workspace image is a relative path inside the session workspace; the Host
// resolves it, so no scheme, absolute path or parent segment is accepted here.
const WORKSPACE_IMAGE = /^(?![/\\])(?!.*(?:^|\/)\.\.(?:\/|$))[\p{L}\p{N}._-][\p{L}\p{N}._\/-]*\.(?:png|jpe?g|gif|webp|avif)$/iu
const isWorkspaceImage = value => typeof value === 'string' && value.length <= 200 && !value.includes('\\') && !value.includes('\0') && WORKSPACE_IMAGE.test(value)
// image and gallery take an https address or a workspace image path; the
// beforeAfter slider keeps https only, because it draws its own pictures.
const isImageSource = value => isTrustedImage(value) || isWorkspaceImage(value)
const MAX_STEPS = 12
const SUMMARY_PART = 40
const SUMMARY_COUNT = 8
const RESERVED = new Set(['true', 'false'])
// An id that names a prototype member would write through an answer object, so
// it is refused wherever a list of ids is declared.
const isSafeId = value => isName(value) && !RESERVED.has(value) && !FORBIDDEN_PROPS.has(value)
// UTF-8 bytes of the blueprint JSON plus the title. Not a wrapped document:
// the tool rejects a show_view whose viewBytes() is over this before it
// normalizes or validates, so the number has to be the bytes the model sent.
export const VIEW_BYTE_LIMIT = 8192

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const quoted = value => JSON.stringify(value)
const allowed = list => list.join(', ')
const isNumber = value => typeof value === 'number' && Number.isFinite(value)
const isScalar = value => typeof value === 'string' || typeof value === 'boolean' || isNumber(value)
const setOwn = (target, key, value) => Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true })

// `{ "=": "a * b" }`: a value worked out from the view's inputs.
export const isFormula = value => isRecord(value) && Object.keys(value).length === 1 && Object.hasOwn(value, '=')

export function viewBytes(title, view) {
  return new TextEncoder().encode(`${JSON.stringify(view) ?? ''}${title ?? ''}`).length
}

const NUMERIC = ['value', 'percent', 'min', 'max', 'step', 'height']
const numeric = value => (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value)) ? Number(value) : value)

const METRIC_TONE_ALIASES = {
  success: 'good', positive: 'good', ok: 'good',
  warning: 'warn', caution: 'warn',
  error: 'bad', danger: 'bad', critical: 'bad', negative: 'bad',
  info: 'accent', primary: 'accent', highlight: 'accent',
}
const CALLOUT_TONE_ALIASES = {
  neutral: 'info', accent: 'info', primary: 'info', default: 'info', note: 'info', tip: 'info',
  success: 'good', positive: 'good', ok: 'good',
  warning: 'warn', caution: 'warn',
  error: 'bad', danger: 'bad', critical: 'bad',
}
const FLOW_TONE_ALIASES = {
  good: 'success', positive: 'success', ok: 'success',
  info: 'accent', primary: 'accent', highlight: 'accent',
  warning: 'warn', caution: 'warn',
  error: 'bad', danger: 'bad', critical: 'bad',
  default: 'neutral', muted: 'neutral',
}
const CHART_KIND_ALIASES = {
  pie: 'donut',
  column: 'bar', vertical: 'bar',
  horizontal: 'hbar', 'horizontal-bar': 'hbar', 'bar-horizontal': 'hbar',
}
const STEP_STATUS_ALIASES = {
  completed: 'done', complete: 'done', success: 'done', finished: 'done',
  running: 'active', in_progress: 'active', 'in-progress': 'active', current: 'active', ongoing: 'active',
  todo: 'pending', waiting: 'pending', queued: 'pending',
  error: 'blocked', failed: 'blocked',
}
const NEEDS_AUTO_ID = new Set(['slider', 'number', 'choice', 'toggle', 'input', 'rank', 'range', 'rating', 'date', 'likert', 'flow', 'map', 'explore', 'math', 'calendar', 'options', 'confirm', 'form', 'submit', 'actions', 'wizard', 'suggestions', 'quiz', 'flashcard', 'stepper'])
const DISPLAY_TYPES = new Set([...LAYOUT, ...DISPLAY])
const FORBIDDEN_PROPS = new Set(['__proto__', 'constructor', 'prototype'])
const asArray = value => isRecord(value) ? [value] : value
const boolean = value => typeof value === 'string' && /^(true|false)$/i.test(value.trim()) ? value.trim().toLowerCase() === 'true' : value
const coordinatePair = value => Array.isArray(value) && value.length === 2 ? value.map(numeric) : value
// Rewrite the named fields of a nested item through `fields`, leaving every
// other key (and any item that is not a plain object) exactly as declared.
// A tree node's own children take the same shorthand, at every level.
const wrapTreeNode = node => mapProps(node, { children: value => { const list = asArray(value); return Array.isArray(list) ? list.map(wrapTreeNode) : list } })
const mapProps = (item, fields) => {
  if (!isRecord(item) || Object.hasOwn(item, '__proto__')) return item
  const next = {}
  for (const key of Object.keys(item)) setOwn(next, key, Object.hasOwn(fields, key) ? fields[key](item[key]) : item[key])
  return next
}

// Shared readers for the batch-two components: normalization, validation, the
// summaries and the answer checks all read the same declared lists.
const rankItems = node => (Array.isArray(node.items) ? node.items : [])
const likertScale = node => (Array.isArray(node.scale) ? node.scale : [])
const likertQuestions = node => (Array.isArray(node.questions) ? node.questions : [])
const actionsOf = node => (Array.isArray(node.actions) ? node.actions : [])
const suggestionsOf = node => (Array.isArray(node.items) ? node.items : [])
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const isIsoDate = value => {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

// An id list a model wrote loosely (hyphenated ids, `title` instead of `label`).
// Returns the cleaned items and the ids that were rewritten, so a declared
// order or answer map can follow them.
function sanitizeIdList(list, prefix, withDetail = false) {
  // Every id that is already valid claims its name first, so a rewritten id
  // never collides with a later item that already spells it that way.
  const used = new Set(list.filter(item => isRecord(item) && typeof item.id === 'string' && isName(item.id) && !RESERVED.has(item.id)).map(item => item.id))
  const remap = new Map()
  const items = list.map((item, index) => {
    if (!isRecord(item) || Object.hasOwn(item, '__proto__')) return item
    const next = {}
    for (const key of Object.keys(item)) {
      if ((key === 'title' || key === 'name' || key === 'text') && item.label === undefined) setOwn(next, 'label', item[key])
      else if (withDetail && key === 'description' && item.detail === undefined) setOwn(next, 'detail', item[key])
      else setOwn(next, key, item[key])
    }
    if (isScalar(next.label) && typeof next.label !== 'string') setOwn(next, 'label', String(next.label))
    const original = next.id
    // A name the validator refuses, such as __proto__, is left in place so the
    // card is rejected rather than silently rewritten.
    if (typeof original !== 'string' || original.trim() === '' || !isName(original) || RESERVED.has(original)) {
      const safe = safeIdentifier(typeof original === 'string' ? original : '', `${prefix}_${index + 1}`, used)
      if (typeof original === 'string') remap.set(original, safe)
      setOwn(next, 'id', safe)
    }
    return next
  })
  return { items, remap }
}

function safeIdentifier(raw, fallbackPrefix, used) {
  const cleaned = typeof raw === 'string'
    ? raw.trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^(\d)/, '_$1').replace(/^_+$/, '')
    : ''
  let candidate = cleaned !== '' && isSafeId(cleaned) ? cleaned : fallbackPrefix
  if (used) {
    let suffix = 2
    const base = candidate
    while (used.has(candidate) || !isSafeId(candidate)) candidate = `${base}_${suffix++}`
    used.add(candidate)
  }
  return candidate
}

// Compute clean layered coordinates when the model omits node (x, y) or leaves
// every node stacked at (0, 0). Explicit non-overlapping coords stay intact.
// The layout is dagre's layered layout (MIT); `direction` picks LR or TB, and
// `groups` cluster their member nodes through dagre's compound graph.
const FLOW_NODE_WIDTH = 180
const FLOW_NODE_HEIGHT = 64
const FLOW_GROUP_PADDING = 26
const FLOW_GROUP_LABEL = 20

// Declared groups plus the `group` a node names, one owner per node, and only
// the groups that actually hold a node.
function flowGroupsOf(nodes, declared) {
  if (!Array.isArray(declared) || declared.length === 0) return []
  const groups = new Map()
  for (const group of declared) {
    if (!isRecord(group) || typeof group.id !== 'string' || group.id === '') continue
    groups.set(group.id, { id: group.id, label: typeof group.label === 'string' ? group.label : group.id, nodes: [] })
  }
  const member = new Set()
  for (const group of declared) {
    // Same skip as the pass above: a group the Map never took has no target,
    // and an empty id must reach the validator instead of throwing here.
    if (!isRecord(group) || typeof group.id !== 'string' || group.id === '') continue
    const target = groups.get(group.id)
    for (const nodeId of Array.isArray(group.nodes) ? group.nodes : []) {
      if (typeof nodeId !== 'string' || nodeId === '') continue
      // A node listed twice stays listed twice, so the validator can reject it.
      target.nodes.push(nodeId)
      member.add(nodeId)
    }
  }
  // A node's own `group` only fills a gap: a declared membership wins.
  for (const item of Array.isArray(nodes) ? nodes : []) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.group !== 'string' || member.has(item.id)) continue
    const target = groups.get(item.group)
    if (target === undefined) continue
    target.nodes.push(item.id)
    member.add(item.id)
  }
  return [...groups.values()].filter(group => group.nodes.length > 0)
}

// A group box wraps its members with room for the label, in the coordinates
// the nodes ended up with.
function flowGroupBoxes(groups, nodes) {
  if (groups.length === 0) return groups
  const byId = new Map((Array.isArray(nodes) ? nodes : []).filter(isRecord).map(item => [item.id, item]))
  return groups.map(group => {
    const members = group.nodes.map(id => byId.get(id)).filter(item => item !== undefined && isNumber(item.x) && isNumber(item.y))
    if (members.length === 0) return group
    const xs = members.map(item => item.x)
    const ys = members.map(item => item.y)
    const x = Math.min(...xs) - FLOW_GROUP_PADDING
    const y = Math.min(...ys) - FLOW_GROUP_PADDING - FLOW_GROUP_LABEL
    const width = Math.max(...xs) + FLOW_NODE_WIDTH + FLOW_GROUP_PADDING - x
    const height = Math.max(...ys) + FLOW_NODE_HEIGHT + FLOW_GROUP_PADDING - y
    return { ...group, x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }
  })
}

function autoLayoutFlow(nodes, edges, direction, groups) {
  const list = Array.isArray(groups) ? groups : []
  if (!Array.isArray(nodes) || nodes.length === 0 || !nodes.every(item => isRecord(item))) {
    return { nodes, groups: flowGroupBoxes(list, nodes) }
  }
  const allMissing = nodes.every(item => item.x === undefined && item.y === undefined)
  const allZero = nodes.length > 1 && nodes.every(item => item.x === 0 && item.y === 0)
  const anyBothMissing = nodes.some(item => item.x === undefined && item.y === undefined)
  if (!allMissing && !allZero && !anyBothMissing) return { nodes, groups: flowGroupBoxes(list, nodes) }

  const ids = nodes.map(item => (typeof item.id === 'string' ? item.id : ''))
  const indexById = new Map(ids.map((id, index) => [id, index]))
  const outgoing = Array.from({ length: nodes.length }, () => [])
  const indegree = new Array(nodes.length).fill(0)
  const links = []
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (!isRecord(edge)) continue
    const u = indexById.get(edge.source)
    const v = indexById.get(edge.target)
    if (u === undefined || v === undefined || u === v) continue
    outgoing[u].push(v)
    indegree[v] += 1
    links.push([edge.source, edge.target])
  }

  // Longest-path ranks only pick the default direction: a wide pipeline reads
  // better top-to-bottom in a narrow chat column.
  const rank = new Array(nodes.length).fill(0)
  const remaining = [...indegree]
  const settled = new Array(nodes.length).fill(false)
  let processed = 0
  while (processed < nodes.length) {
    const queue = []
    for (let index = 0; index < nodes.length; index += 1) if (!settled[index] && remaining[index] <= 0) queue.push(index)
    // A cycle leaves no zero-indegree node: settle one node to break it.
    if (queue.length === 0) {
      const next = settled.findIndex(value => !value)
      if (next >= 0) queue.push(next)
    }
    for (const u of queue) {
      settled[u] = true
      processed += 1
      for (const v of outgoing[u]) {
        if (!settled[v]) rank[v] = Math.max(rank[v], Math.min(nodes.length - 1, rank[u] + 1))
        remaining[v] -= 1
      }
    }
  }
  const rankdir = direction === 'LR' || direction === 'TB' ? direction : Math.max(...rank, 0) >= 4 ? 'TB' : 'LR'

  let graph
  try {
    graph = new dagre.graphlib.Graph({ directed: true, multigraph: false, compound: list.length > 0 })
    graph.setGraph({ rankdir, nodesep: 44, ranksep: 76, marginx: 0, marginy: 0 })
    graph.setDefaultEdgeLabel(() => ({}))
    for (const id of ids) if (id !== '') graph.setNode(id, { width: FLOW_NODE_WIDTH, height: FLOW_NODE_HEIGHT })
    for (const group of list) graph.setNode(`group:${group.id}`, {})
    for (const group of list) for (const nodeId of group.nodes) if (graph.hasNode(nodeId)) graph.setParent(nodeId, `group:${group.id}`)
    for (const [source, target] of links) if (graph.hasNode(source) && graph.hasNode(target)) graph.setEdge(source, target)
    dagre.layout(graph)
  } catch {
    // A layout failure must never reject a card the model declared: keep the
    // coordinates it sent and let the canvas stack what it has.
    return { nodes, groups: flowGroupBoxes(list, nodes) }
  }

  const placed = nodes.map((item, index) => {
    const needs = allMissing || allZero || (item.x === undefined && item.y === undefined)
    const position = graph.node(ids[index])
    if (!needs || position === undefined || !isNumber(position.x) || !isNumber(position.y)) return item
    const next = {}
    for (const key of Object.keys(item)) setOwn(next, key, item[key])
    setOwn(next, 'x', Math.round(position.x - FLOW_NODE_WIDTH / 2))
    setOwn(next, 'y', Math.round(position.y - FLOW_NODE_HEIGHT / 2))
    return next
  })
  return { nodes: placed, groups: flowGroupBoxes(list, placed) }
}

// `chart` with kind "scatter" is the same card as `explore`: normalise it here,
// before the per-type prop rules run, so validation, bindings, answers and
// rendering stay identical for both names.
function scatterChartAsExplore(node) {
  const type = typeof node.type === 'string' ? node.type.trim().toLowerCase() : node.type
  // The kind is compared before normalizeComponent folds it, so it has to be
  // folded here too: a "Scatter" chart must keep its scatter payload rather than
  // lose data/xKey/yKey to the chart prop table and fail validation.
  const kind = typeof node.kind === 'string' ? node.kind.trim().toLowerCase() : node.kind
  if (type !== 'chart' || kind !== 'scatter') return node
  const next = {}
  for (const key of Object.keys(node)) {
    if (key === 'kind' || key === 'categories' || key === 'series' || key === 'boxes' || key === 'unit') continue
    setOwn(next, key, node[key])
  }
  setOwn(next, 'type', 'explore')
  return next
}

// A table cell may hold an inline badge. Cells are not components, so they miss
// the type folding and scalar coercion a badge node gets; give them the same.
function normalizeBadgeCell(cell) {
  if (!isRecord(cell) || Object.hasOwn(cell, '__proto__')) return cell
  const type = typeof cell.type === 'string' ? CANONICAL_TYPE.get(cell.type.trim().toLowerCase()) : undefined
  if (type !== 'badge') return cell
  const next = {}
  for (const key of Object.keys(cell)) {
    if (key === 'type') setOwn(next, 'type', 'badge')
    else if (key === 'text' && isScalar(cell[key]) && typeof cell[key] !== 'string') setOwn(next, 'text', String(cell[key]))
    else if (key === 'tone' && typeof cell[key] === 'string') {
      const tone = cell[key].trim().toLowerCase()
      setOwn(next, 'tone', Object.hasOwn(METRIC_TONE_ALIASES, tone) ? METRIC_TONE_ALIASES[tone] : tone)
    } else setOwn(next, key, cell[key])
  }
  return next
}

function normalizeComponent(out, depth, state) {
  if (Object.hasOwn(out, '__proto__')) return out
  const raw = typeof out.type === 'string' ? out.type.trim() : out.type
  const type = typeof raw === 'string' ? CANONICAL_TYPE.get(raw.toLowerCase()) ?? raw.toLowerCase() : raw
  if (type !== out.type) setOwn(out, 'type', type)
  if (typeof type !== 'string' || !COMPONENTS.includes(type)) return out

  // Providers and models often omit brackets around a one-item collection.
  const collections = CONTAINER_TYPES.has(type) ? ['children']
    : type === 'table' ? ['columns', 'rows']
      : type === 'chart' ? ['categories', 'series', 'boxes', 'annotations', 'links', 'tasks']
        : type === 'steps' || type === 'sources' || type === 'timeline' || type === 'tree' ? ['items']
          : type === 'flow' ? ['nodes', 'edges', 'groups']
            : type === 'math' ? ['mathPoints', 'curves', 'vectors', 'intervals']
              : type === 'progress' ? ['segments']
              : type === 'map' ? ['locations', 'routes']
              : type === 'calendar' ? ['events']
                : type === 'entity' ? ['sources']
                  : type === 'compare' || type === 'kanban' ? ['columns']
                  : type === 'decision' ? ['options', 'criteria']
                  : type === 'gallery' ? ['images']
                    : type === 'form' ? ['fields']
                      : type === 'rank' ? ['items']
                        : type === 'likert' ? ['scale', 'questions']
                          : type === 'actions' ? ['actions']
                            : type === 'suggestions' || type === 'stepper' ? ['items']
                              : type === 'quiz' ? ['questions']
                                : type === 'flashcard' ? ['cards']
                            : type === 'choice' || type === 'options' ? ['options'] : []
  for (const key of collections) if (Object.hasOwn(out, key)) setOwn(out, key, asArray(out[key]))
  // The lists nested inside a tree node and a kanban column are one-item
  // collections as often as the top-level ones are, so they take the same
  // shorthand: a model that omits the brackets still gets the array it meant.
  if (type === 'tree' && Array.isArray(out.items)) setOwn(out, 'items', out.items.map(wrapTreeNode))
  if (type === 'kanban' && Array.isArray(out.columns)) setOwn(out, 'columns', out.columns.map(column => mapProps(column, { cards: asArray })))

  // Providers that serialize numbers and booleans as strings already got
  // `value`/`percent` coerced; the props this batch added take the same route,
  // so a card whose only fault is the provider's encoding still validates.
  for (const key of ['delta', 'target']) if (Object.hasOwn(out, key)) setOwn(out, key, numeric(out[key]))
  for (const key of ['stacked', 'sortable', 'freezeFirstColumn', 'numbered', 'collapsible', 'panZoom']) {
    if (Object.hasOwn(out, key)) setOwn(out, key, boolean(out[key]))
  }
  if (Array.isArray(out.trend)) setOwn(out, 'trend', out.trend.map(numeric))
  if (Array.isArray(out.highlightRows)) setOwn(out, 'highlightRows', out.highlightRows.map(numeric))

  // Models frequently attach `title` directly on a ViewNode instead of the outer
  // { title, view } envelope, or on nested chart/table/flow blocks.
  if (typeof out.title === 'string') {
    const trimmed = out.title.trim()
    delete out.title
    if (depth > 0 && trimmed !== '') {
      if (PROPS[type].includes('label') && out.label === undefined) setOwn(out, 'label', trimmed)
      else if (PROPS[type].includes('caption') && out.caption === undefined) setOwn(out, 'caption', trimmed)
    }
  }

  // Unify tone synonyms across metric/progress, callout, text and flow.
  if (typeof out.tone === 'string') {
    if (type === 'metric' || type === 'progress') {
      if (out.tone === 'neutral' || out.tone === 'default') delete out.tone
      else if (Object.hasOwn(METRIC_TONE_ALIASES, out.tone)) setOwn(out, 'tone', METRIC_TONE_ALIASES[out.tone])
    } else if (type === 'callout') {
      if (Object.hasOwn(CALLOUT_TONE_ALIASES, out.tone)) setOwn(out, 'tone', CALLOUT_TONE_ALIASES[out.tone])
    } else if (type === 'text') {
      if (out.tone === 'default' || out.tone === 'neutral') delete out.tone
      else if (out.tone === 'secondary' || out.tone === 'subtle') setOwn(out, 'tone', 'muted')
    } else if (type === 'badge' || type === 'gauge') {
      // The batch-two components take the same tone words a metric takes.
      const tone = out.tone.trim().toLowerCase()
      setOwn(out, 'tone', Object.hasOwn(METRIC_TONE_ALIASES, tone) ? METRIC_TONE_ALIASES[tone] : tone)
    }
  }

  // Supply or sanitize component ids where required so hyphenated ids ("api-flow")
  // or omitted display-only rich ids never discard a valid card.
  if (NEEDS_AUTO_ID.has(type)) {
    if (out.id === undefined) {
      setOwn(out, 'id', safeIdentifier('', `${type}_${++state.seq}`, state.ids))
    } else if (typeof out.id === 'string' && out.id.trim() !== '' && !isName(out.id) && !RESERVED.has(out.id)) {
      // Only rewrite when called through checkShownView's wire normalization;
      // direct validateView(raw) calls still enforce strict identifier syntax.
      setOwn(out, 'id', safeIdentifier(out.id, `${type}_${++state.seq}`, state.ids))
    } else if (typeof out.id === 'string' && isName(out.id)) {
      state.ids.add(out.id)
    }
  } else if (INPUTS.has(type) && typeof out.id === 'string' && out.id.trim() !== '' && !isName(out.id) && !RESERVED.has(out.id)) {
    setOwn(out, 'id', safeIdentifier(out.id, `${type}_${++state.seq}`, state.ids))
  }

  if ((type === 'text' || type === 'callout' || type === 'badge') && isScalar(out.text) && typeof out.text !== 'string') {
    setOwn(out, 'text', String(out.text))
  }
  for (const key of ['label', 'caption', 'unit']) {
    if (isScalar(out[key]) && typeof out[key] !== 'string') setOwn(out, key, String(out[key]))
  }
  if (['slider', 'number', 'choice', 'toggle', 'input', 'rank', 'range', 'rating', 'date', 'likert'].includes(type) && out.label === undefined && typeof out.id === 'string') setOwn(out, 'label', out.id)

  if (type === 'choice' || type === 'options') {
    if (out.multi !== undefined) setOwn(out, 'multi', boolean(out.multi))
    if (out.allowCustom !== undefined) setOwn(out, 'allowCustom', boolean(out.allowCustom))
    if (isScalar(out.customPlaceholder) && typeof out.customPlaceholder !== 'string') setOwn(out, 'customPlaceholder', String(out.customPlaceholder))
    if (Array.isArray(out.options)) {
      setOwn(out, 'options', out.options.map(option => {
        if (isScalar(option)) return { label: String(option), ...(type === 'choice' ? { value: numeric(option) } : {}) }
        if (!isRecord(option) || Object.hasOwn(option, '__proto__')) return option
        const next = {}
        for (const key of Object.keys(option)) {
          if (['title', 'name', 'text'].includes(key) && option.label === undefined) setOwn(next, 'label', option[key])
          else setOwn(next, key, option[key])
        }
        if (isScalar(next.label) && typeof next.label !== 'string') setOwn(next, 'label', String(next.label))
        return next
      }))
    }
    if (type === 'choice' && out.multi === true && Array.isArray(out.value)) setOwn(out, 'value', out.value.map(numeric))
  }
  if (type === 'toggle' && out.value !== undefined) setOwn(out, 'value', boolean(out.value))

  if (type === 'table') {
    // Infer columns only when every row is a plain object: a single array or
    // scalar row would silently lose its cells under the inferred columns, so
    // mixed shapes keep `columns` undefined and let the validator complain.
    if (out.columns === undefined && Array.isArray(out.rows) && out.rows.every(row => isRecord(row) && !isFormula(row))) {
      // Union every row's keys in first-seen order: a later row may add
      // a column the first one lacks (an empty first row is no evidence at all).
      const keys = []
      for (const row of out.rows) {
        for (const key of Object.keys(row)) if (!FORBIDDEN_PROPS.has(key) && !keys.includes(key)) keys.push(key)
      }
      if (keys.length > 0) setOwn(out, 'columns', keys.map(key => ({ key, label: key })))
    }
    if (Array.isArray(out.columns)) {
      const cols = out.columns.map((col, idx) => {
        if (typeof col === 'string') return { key: `col_${idx}`, label: col }
        if (!isRecord(col) || Object.hasOwn(col, '__proto__')) return col
        const keys = Object.keys(col)
        // format and currency are legitimate column props, so a column that
        // declares one still gets its key filled and its title folded to label.
        if (keys.some(k => !['key', 'id', 'label', 'title', 'name', 'format', 'currency'].includes(k))) return col
        const label = typeof col.label === 'string' ? col.label
          : typeof col.title === 'string' ? col.title
            : typeof col.name === 'string' ? col.name : col.label
        const key = typeof col.key === 'string' && col.key !== '' ? col.key
          : typeof col.id === 'string' && col.id !== '' ? col.id
            : typeof label === 'string' ? `col_${idx}` : col.key
        const nextCol = {}
        if (key !== undefined) setOwn(nextCol, 'key', key)
        if (label !== undefined) setOwn(nextCol, 'label', label)
        if (col.format !== undefined) setOwn(nextCol, 'format', col.format)
        if (col.currency !== undefined) setOwn(nextCol, 'currency', col.currency)
        return nextCol
      })
      setOwn(out, 'columns', cols)
      if (Array.isArray(out.rows)) {
        setOwn(out, 'rows', out.rows.map(row => {
          if (!isRecord(row) || isFormula(row)) return row
          return cols.map(col => isRecord(col)
            ? (Object.hasOwn(row, col.key) ? row[col.key] : Object.hasOwn(row, col.label) ? row[col.label] : '')
            : '')
        }))
      }
    }
    // A cell that holds a badge gets the same folding a badge node gets, and a
    // sparkline cell's numeric strings become the numbers the validator wants.
    if (Array.isArray(out.rows)) {
      const sparklineColumns = new Set((Array.isArray(out.columns) ? out.columns : [])
        .map((col, index) => (isRecord(col) && col.format === 'sparkline' ? index : -1))
        .filter(index => index >= 0))
      setOwn(out, 'rows', out.rows.map(row => Array.isArray(row)
        ? row.map((cell, index) => (sparklineColumns.has(index) && Array.isArray(cell) ? cell.map(numeric) : normalizeBadgeCell(cell)))
        : row))
    }
  } else if (type === 'chart') {
    if (typeof out.kind === 'string') setOwn(out, 'kind', out.kind.trim().toLowerCase())
    if (typeof out.kind === 'string' && Object.hasOwn(CHART_KIND_ALIASES, out.kind)) setOwn(out, 'kind', CHART_KIND_ALIASES[out.kind])
    if (out.categories === undefined && Array.isArray(out.labels)) {
      setOwn(out, 'categories', out.labels)
      delete out.labels
    }
    if (Array.isArray(out.boxes)) {
      setOwn(out, 'boxes', out.boxes.map(box => {
        if (!isRecord(box) || Object.hasOwn(box, '__proto__')) return box
        const next = {}
        for (const key of Object.keys(box)) {
          if ((key === 'title' || key === 'name') && box.label === undefined) setOwn(next, 'label', box[key])
          else setOwn(next, key, BOX_FIELDS.includes(key) ? numeric(box[key]) : box[key])
        }
        if (isScalar(next.label) && typeof next.label !== 'string') setOwn(next, 'label', String(next.label))
        return next
      }))
    }
    if (Array.isArray(out.annotations)) setOwn(out, 'annotations', out.annotations.map(annotation => mapProps(annotation, { value: numeric })))
    if (Array.isArray(out.series)) {
      setOwn(out, 'series', out.series.map(item => {
        if (!isRecord(item) || Object.hasOwn(item, '__proto__')) return item
        const nextSeries = {}
        for (const k of Object.keys(item)) {
          if (k === 'label' && item.name === undefined) setOwn(nextSeries, 'name', item.label)
          else if (k === 'data' && item.values === undefined && Array.isArray(item.data)) setOwn(nextSeries, 'values', item.data.map(numeric))
          else setOwn(nextSeries, k, item[k])
        }
        return nextSeries
      }))
    }
  } else if (type === 'progress' && Array.isArray(out.segments)) {
    setOwn(out, 'segments', out.segments.map(segment => mapProps(segment, { value: numeric })))
  } else if (type === 'steps' && Array.isArray(out.items)) {
    setOwn(out, 'items', out.items.map(item => {
      if (!isRecord(item) || Object.hasOwn(item, '__proto__')) return item
      const nextStep = {}
      for (const k of Object.keys(item)) {
        if (k === 'title' && item.label === undefined) setOwn(nextStep, 'label', item.title)
        else if ((k === 'description' || k === 'text') && item.detail === undefined) setOwn(nextStep, 'detail', item[k])
        else if (k === 'status' && typeof item.status === 'string' && Object.hasOwn(STEP_STATUS_ALIASES, item.status)) setOwn(nextStep, 'status', STEP_STATUS_ALIASES[item.status])
        else setOwn(nextStep, k, item[k])
      }
      return nextStep
    }))
  } else if (type === 'math') {
    for (const key of ['domain', 'range']) if (Object.hasOwn(out, key)) setOwn(out, key, coordinatePair(out[key]))
    if (Array.isArray(out.vectors)) setOwn(out, 'vectors', out.vectors.map(vector => mapProps(vector, { from: coordinatePair, to: coordinatePair })))
    if (Array.isArray(out.intervals)) setOwn(out, 'intervals', out.intervals.map(interval => mapProps(interval, { from: numeric, to: numeric })))
    if (Array.isArray(out.curves)) {
      setOwn(out, 'curves', out.curves.map(curve => mapProps(curve, {
        parametric: value => (isRecord(value) ? mapProps(value, { t: coordinatePair }) : value),
      })))
    }
    if (Array.isArray(out.mathPoints)) {
      setOwn(out, 'mathPoints', out.mathPoints.map(point => {
        if (!isRecord(point) || Object.hasOwn(point, '__proto__')) return point
        const next = {}
        for (const key of Object.keys(point)) setOwn(next, key, key === 'x' || key === 'y' ? numeric(point[key]) : point[key])
        return next
      }))
    }
  } else if (type === 'explore' && Array.isArray(out.data)) {
    setOwn(out, 'data', out.data.map(row => {
      if (!isRecord(row) || Object.hasOwn(row, '__proto__')) return row
      const next = {}
      for (const key of Object.keys(row)) setOwn(next, key, key === out.xKey || key === out.yKey ? numeric(row[key]) : row[key])
      return next
    }))
  } else if (type === 'flow') {
    const nodeIds = new Set()
    const remap = new Map()
    if (Array.isArray(out.nodes)) {
      const normalizedNodes = out.nodes.map((item, idx) => {
        if (!isRecord(item) || Object.hasOwn(item, '__proto__')) return item
        const nextNode = {}
        for (const k of Object.keys(item)) {
          if (k === 'title' && item.label === undefined) setOwn(nextNode, 'label', item.title)
          else if ((k === 'description' || k === 'subtitle') && item.detail === undefined) setOwn(nextNode, 'detail', item[k])
          else if (k === 'tone' && typeof item.tone === 'string' && Object.hasOwn(FLOW_TONE_ALIASES, item.tone)) setOwn(nextNode, 'tone', FLOW_TONE_ALIASES[item.tone])
          else setOwn(nextNode, k, item[k])
        }
        if (typeof nextNode.id === 'string' && nextNode.id.trim() !== '') {
          const original = nextNode.id
          if (!isName(original) || RESERVED.has(original)) {
            const safe = safeIdentifier(original, `node_${idx + 1}`, nodeIds)
            remap.set(original, safe)
            setOwn(nextNode, 'id', safe)
          } else nodeIds.add(original)
        } else if (nextNode.id === undefined && typeof nextNode.label === 'string' && nextNode.label.trim() !== '') {
          setOwn(nextNode, 'id', safeIdentifier(nextNode.label, `node_${idx + 1}`, nodeIds))
        }
        if (typeof nextNode.x === 'string') setOwn(nextNode, 'x', numeric(nextNode.x))
        if (typeof nextNode.y === 'string') setOwn(nextNode, 'y', numeric(nextNode.y))
        if (nextNode.emphasis !== undefined) setOwn(nextNode, 'emphasis', boolean(nextNode.emphasis))
        return nextNode
      })
      const edgeIds = new Set()
      const normalizedEdges = Array.isArray(out.edges)
        ? out.edges.map((edge, idx) => {
          if (!isRecord(edge) || Object.hasOwn(edge, '__proto__')) return edge
          const nextEdge = {}
          for (const k of Object.keys(edge)) {
            if (k === 'from' && edge.source === undefined) setOwn(nextEdge, 'source', edge.from)
            else if (k === 'to' && edge.target === undefined) setOwn(nextEdge, 'target', edge.to)
            else if (k === 'tone' && typeof edge.tone === 'string' && Object.hasOwn(FLOW_TONE_ALIASES, edge.tone)) setOwn(nextEdge, 'tone', FLOW_TONE_ALIASES[edge.tone])
            else if (k === 'width') setOwn(nextEdge, 'width', numeric(edge[k]))
            else setOwn(nextEdge, k, edge[k])
          }
          if (typeof nextEdge.source === 'string' && remap.has(nextEdge.source)) setOwn(nextEdge, 'source', remap.get(nextEdge.source))
          if (typeof nextEdge.target === 'string' && remap.has(nextEdge.target)) setOwn(nextEdge, 'target', remap.get(nextEdge.target))
          if (nextEdge.id === undefined || (typeof nextEdge.id === 'string' && (!isName(nextEdge.id) || RESERVED.has(nextEdge.id) || edgeIds.has(nextEdge.id)))) {
            setOwn(nextEdge, 'id', safeIdentifier(typeof nextEdge.id === 'string' ? nextEdge.id : '', `edge_${idx + 1}`, edgeIds))
          } else if (typeof nextEdge.id === 'string') {
            edgeIds.add(nextEdge.id)
          }
          return nextEdge
        })
        : out.edges
      if (normalizedEdges !== undefined) setOwn(out, 'edges', normalizedEdges)
      // A member id follows the same rewrite its node and edges took, so a
      // hyphenated node id does not leave the group pointing at the old name.
      const normalizedGroups = Array.isArray(out.groups)
        ? out.groups.map(group => mapProps(group, {
          nodes: value => (Array.isArray(value) ? value.map(id => (typeof id === 'string' && remap.has(id) ? remap.get(id) : id)) : value),
        }))
        : out.groups
      const laid = autoLayoutFlow(normalizedNodes, normalizedEdges, out.direction, flowGroupsOf(normalizedNodes, normalizedGroups))
      setOwn(out, 'nodes', laid.nodes)
      // The layout only boxes groups it could place. When every declared id is
      // usable the boxes replace the declarations; otherwise the declarations
      // stay, so an empty, duplicate or unsafe group id reaches the validator
      // instead of being merged away or dropped.
      const declaredGroups = Array.isArray(normalizedGroups) ? normalizedGroups : []
      const safeGroupIds = declaredGroups.filter(group => isRecord(group) && isSafeId(group.id)).map(group => group.id)
      const groupsUsable = safeGroupIds.length === declaredGroups.length && new Set(safeGroupIds).size === safeGroupIds.length
      if (groupsUsable && laid.groups.length > 0) setOwn(out, 'groups', laid.groups)
      else if (!groupsUsable && normalizedGroups !== undefined) setOwn(out, 'groups', normalizedGroups)
    }
  } else if (type === 'map') {
    if (out.center !== undefined) setOwn(out, 'center', coordinatePair(out.center))
    if (out.zoom !== undefined) setOwn(out, 'zoom', numeric(out.zoom))
    if (Array.isArray(out.routes)) {
      setOwn(out, 'routes', out.routes.map(route => isRecord(route) && Array.isArray(route.coordinates)
        ? { ...route, coordinates: route.coordinates.map(coordinatePair) } : route))
    }
    if (Array.isArray(out.locations)) {
      const locIds = new Set()
      setOwn(out, 'locations', out.locations.map((loc, idx) => {
        if (!isRecord(loc) || Object.hasOwn(loc, '__proto__')) return loc
        const nextLoc = {}
        for (const k of Object.keys(loc)) {
          if (k === 'name' && loc.label === undefined) setOwn(nextLoc, 'label', loc.name)
          else if (k === 'description' && loc.detail === undefined) setOwn(nextLoc, 'detail', loc.description)
          else if ((k === 'lat' || k === 'lng' || k === 'lon') && loc.coordinates === undefined) continue
          else setOwn(nextLoc, k, loc[k])
        }
        if (nextLoc.coordinates !== undefined) setOwn(nextLoc, 'coordinates', coordinatePair(nextLoc.coordinates))
        if (nextLoc.coordinates === undefined && isNumber(numeric(loc.lat)) && isNumber(numeric(loc.lng ?? loc.lon))) {
          setOwn(nextLoc, 'coordinates', [numeric(loc.lng ?? loc.lon), numeric(loc.lat)])
        }
        if (nextLoc.id === undefined || (typeof nextLoc.id === 'string' && nextLoc.id.trim() !== '' && (!isName(nextLoc.id) || RESERVED.has(nextLoc.id)))) {
          setOwn(nextLoc, 'id', safeIdentifier(typeof nextLoc.id === 'string' ? nextLoc.id : '', `loc_${idx + 1}`, locIds))
        } else if (typeof nextLoc.id === 'string') locIds.add(nextLoc.id)
        return nextLoc
      }))
    }
  } else if (type === 'input') {
    if (out.multiline !== undefined) setOwn(out, 'multiline', boolean(out.multiline))
    if (out.readOnly !== undefined) setOwn(out, 'readOnly', boolean(out.readOnly))
    if (out.maxLength !== undefined) setOwn(out, 'maxLength', numeric(out.maxLength))
    if (isScalar(out.value) && typeof out.value !== 'string') setOwn(out, 'value', String(out.value))
  } else if (type === 'rank') {
    if (Array.isArray(out.items)) {
      const { items, remap } = sanitizeIdList(out.items, 'item', true)
      setOwn(out, 'items', items)
      if (Array.isArray(out.value)) setOwn(out, 'value', out.value.map(id => (typeof id === 'string' && remap.has(id) ? remap.get(id) : id)))
    }
  } else if (type === 'range') {
    if (Array.isArray(out.value)) setOwn(out, 'value', out.value.map(numeric))
  } else if (type === 'likert') {
    if (Array.isArray(out.scale)) {
      setOwn(out, 'scale', out.scale.map((point, index) => {
        if (isScalar(point)) return { label: String(point), value: index + 1 }
        if (!isRecord(point) || Object.hasOwn(point, '__proto__')) return point
        const next = {}
        for (const key of Object.keys(point)) {
          if ((key === 'title' || key === 'name' || key === 'text') && point.label === undefined) setOwn(next, 'label', point[key])
          else setOwn(next, key, key === 'value' ? numeric(point[key]) : point[key])
        }
        if (isScalar(next.label) && typeof next.label !== 'string') setOwn(next, 'label', String(next.label))
        // A scale point without a value takes its 1-based position, so a plain
        // list of labels is already a usable scale.
        if (next.value === undefined) setOwn(next, 'value', index + 1)
        return next
      }))
    }
    if (Array.isArray(out.questions)) {
      const { items, remap } = sanitizeIdList(out.questions, 'question')
      setOwn(out, 'questions', items)
      if (isRecord(out.value)) {
        const answers = {}
        for (const [key, value] of Object.entries(out.value)) setOwn(answers, remap.get(key) ?? key, numeric(value))
        setOwn(out, 'value', answers)
      }
    }
  } else if (type === 'actions') {
    if (Array.isArray(out.actions)) {
      setOwn(out, 'actions', out.actions.map(action => {
        if (isScalar(action)) return { label: String(action), value: numeric(action) }
        if (!isRecord(action) || Object.hasOwn(action, '__proto__')) return action
        const next = {}
        for (const key of Object.keys(action)) {
          if ((key === 'title' || key === 'name' || key === 'text') && action.label === undefined) setOwn(next, 'label', action[key])
          else setOwn(next, key, key === 'tone' && typeof action[key] === 'string' ? action[key].trim().toLowerCase() : action[key])
        }
        if (isScalar(next.label) && typeof next.label !== 'string') setOwn(next, 'label', String(next.label))
        return next
      }))
    }
  } else if (type === 'quiz' && Array.isArray(out.questions)) {
    // A question id is answered by name, so it is made safe the way the other
    // id lists are.
    setOwn(out, 'questions', sanitizeIdList(out.questions, 'question').items.map(question => {
      if (!isRecord(question) || Object.hasOwn(question, '__proto__') || !Array.isArray(question.options)) return question
      // An option's `value` was already coerced to a number above, so an answer
      // a provider or a model wrote as the same digits no longer matches any
      // option. Store the option's own value instead, so the validator and the
      // card's own marking compare like with like.
      const wanted = numeric(question.answer)
      const option = question.options.find(item => isRecord(item) && isNumber(item.value) && item.value === wanted)
      return option === undefined || question.answer === option.value ? question : mapProps(question, { answer: () => option.value })
    }))
  } else if (type === 'suggestions' && Array.isArray(out.items)) {
    setOwn(out, 'items', out.items.map(item => {
      if (isScalar(item)) return { label: String(item) }
      if (!isRecord(item) || Object.hasOwn(item, '__proto__')) return item
      const next = {}
      for (const key of Object.keys(item)) {
        if ((key === 'title' || key === 'name') && item.label === undefined) setOwn(next, 'label', item[key])
        else if ((key === 'query' || key === 'question') && item.prompt === undefined) setOwn(next, 'prompt', item[key])
        else setOwn(next, key, item[key])
      }
      for (const key of ['label', 'prompt']) if (isScalar(next[key]) && typeof next[key] !== 'string') setOwn(next, key, String(next[key]))
      return next
    }))
  } else if (type === 'compare' && Array.isArray(out.columns)) {
    setOwn(out, 'columns', out.columns.map(column => {
      if (!isRecord(column) || Object.hasOwn(column, '__proto__')) return column
      const next = {}
      for (const key of Object.keys(column)) {
        if ((key === 'title' || key === 'name') && column.label === undefined) setOwn(next, 'label', column[key])
        else if (key === 'bestFor' && column.fit === undefined) setOwn(next, 'fit', column[key])
        else if (key === 'recommended') setOwn(next, 'recommended', boolean(column[key]))
        else setOwn(next, key, column[key])
      }
      if (isScalar(next.label) && typeof next.label !== 'string') setOwn(next, 'label', String(next.label))
      for (const key of ['highlight', 'fit']) if (isScalar(next[key]) && typeof next[key] !== 'string') setOwn(next, key, String(next[key]))
      return next
    }))
  } else if (type === 'gallery' && Array.isArray(out.images)) {
    setOwn(out, 'images', out.images.map(image => {
      if (!isRecord(image) || Object.hasOwn(image, '__proto__')) return image
      const next = {}
      for (const key of Object.keys(image)) {
        if ((key === 'url' || key === 'href') && image.src === undefined) setOwn(next, 'src', image[key])
        else if ((key === 'title' || key === 'description') && image.alt === undefined) setOwn(next, 'alt', image[key])
        else setOwn(next, key, image[key])
      }
      if (isScalar(next.alt) && typeof next.alt !== 'string') setOwn(next, 'alt', String(next.alt))
      return next
    }))
  } else if (type === 'beforeAfter') {
    for (const key of ['before', 'after']) {
      if (!isRecord(out[key]) || Object.hasOwn(out[key], '__proto__')) continue
      const side = {}
      for (const prop of Object.keys(out[key])) {
        if ((prop === 'url' || prop === 'href') && out[key].src === undefined) setOwn(side, 'src', out[key][prop])
        else if ((prop === 'title' || prop === 'description') && out[key].alt === undefined) setOwn(side, 'alt', out[key][prop])
        else setOwn(side, prop, out[key][prop])
      }
      if (isScalar(side.label) && typeof side.label !== 'string') setOwn(side, 'label', String(side.label))
      setOwn(out, key, side)
    }
  } else if (type === 'calendar') {
    if (typeof out.view === 'string') setOwn(out, 'view', out.view.trim().toLowerCase())
    if (Array.isArray(out.events)) {
      setOwn(out, 'events', sanitizeIdList(out.events, 'event', true).items.map(event => {
        if (!isRecord(event) || typeof event.tone !== 'string') return event
        const tone = event.tone.trim().toLowerCase()
        const next = {}
        for (const key of Object.keys(event)) setOwn(next, key, key === 'tone' ? (Object.hasOwn(FLOW_TONE_ALIASES, tone) ? FLOW_TONE_ALIASES[tone] : tone) : event[key])
        return next
      }))
    }
  } else if (type === 'decision') {
    const optionIds = Array.isArray(out.options) ? sanitizeIdList(out.options, 'option') : undefined
    const criterionIds = Array.isArray(out.criteria) ? sanitizeIdList(out.criteria, 'criterion') : undefined
    if (optionIds) setOwn(out, 'options', optionIds.items)
    if (criterionIds) {
      setOwn(out, 'criteria', criterionIds.items.map(item => {
        if (!isRecord(item) || item.weight === undefined) return item
        const next = {}
        for (const key of Object.keys(item)) setOwn(next, key, key === 'weight' ? numeric(item[key]) : item[key])
        return next
      }))
    }
    if (isRecord(out.scores)) {
      const scores = {}
      for (const [optionId, row] of Object.entries(out.scores)) {
        const key = optionIds?.remap.get(optionId) ?? optionId
        if (!isRecord(row)) { setOwn(scores, key, row); continue }
        const next = {}
        for (const [criterionId, value] of Object.entries(row)) setOwn(next, criterionIds?.remap.get(criterionId) ?? criterionId, numeric(value))
        setOwn(scores, key, next)
      }
      setOwn(out, 'scores', scores)
    }
  } else if (type === 'image' || type === 'gauge') {
    if (isScalar(out.alt) && typeof out.alt !== 'string') setOwn(out, 'alt', String(out.alt))
    if (typeof out.shape === 'string') setOwn(out, 'shape', out.shape.trim().toLowerCase())
  } else if (type === 'confirm' && depth < MAX_DEPTH && (typeof out.label === 'string' || typeof out.text === 'string')) {
    // Models routinely pass `label` or `text` to `confirm`; lift it into a
    // sibling text node instead of failing the card.
    const promptText = String(out.label ?? out.text).trim()
    delete out.label
    delete out.text
    if (promptText !== '') return { type: 'stack', children: [{ type: 'text', text: promptText }, out] }
  }
  // A grid column count and a layout span are numbers a provider may send as
  // strings, so they are read the way the other numeric props are.
  if (type === 'grid' && out.cols !== undefined) setOwn(out, 'cols', numeric(out.cols))
  if ((type === 'stack' || type === 'row') && out.span !== undefined) setOwn(out, 'span', numeric(out.span))
  // Keep dangerous keys visible to the validator. Unknown decorative fields on
  // inputs and answers stay strict because silently dropping one could change
  // a formula binding or the meaning of the user's reply.
  if (DISPLAY_TYPES.has(type)) {
    for (const key of Object.keys(out)) {
      // `span` is a layout instruction rather than decoration: dropping one a
      // grid child declared would silently ignore what the author asked for, so
      // it stays for the validator to refuse where a component cannot span.
      if (key !== 'type' && !PROPS[type].includes(key) && !FORBIDDEN_PROPS.has(key) && key !== 'span') delete out[key]
    }
  }
  return out
}

// Some providers serialize nested arrays as `{ item: [...] }` (XML-style) and
// numbers as strings. Normalize the blueprint before validation so a model is
// not asked to retry a call whose only fault is the provider's encoding or a
// harmless schema alias.
// A form field's `value` is the text the user starts with, so `value` inside a
// `fields` array keeps its type: "42" must stay text, not become a number.
// Returns a new object; the input is not mutated.
export function normalizeView(value, inFormFields = false, depth = 0, state = { seq: 0, ids: new Set(), nesting: 0 }) {
  return normalizeNode(value, inFormFields, depth, state, true)
}

// Component normalization (type casing, auto ids, decorative-field drops)
// applies only where the validator reads components: the root and layout
// `children` elements. Everywhere else — table/explore data rows, form fields,
// choice options — a `type` key is payload data, not a component marker, so
// only the structural fixes (unwrapping, numeric coercion) still apply.
function normalizeNode(value, inFormFields, depth, state, asComponent) {
  // `depth` is layout nesting for normalizeComponent. `state.nesting` counts
  // every array element and object, which is what overflows the stack.
  if (state.nesting > MAX_NORMALIZE_DEPTH) return value
  state.nesting += 1
  try {
    if (Array.isArray(value)) return value.map(item => normalizeNode(item, inFormFields, depth, state, asComponent))
    if (!isRecord(value)) return value
    const keys = Object.keys(value)
    // Unwrap recursively: a provider may nest the wrapper, as { item: { item: [...] } }.
    if (keys.length === 1 && keys[0] === 'item') {
      const inner = normalizeNode(value.item, inFormFields, depth, state, asComponent)
      if (Array.isArray(inner)) return inner
    }
    // Define own properties: an incoming "__proto__" key must become data the
    // validator can reject, not hit the prototype setter and vanish from the JSON.
    const out = {}
    const isContainer = asComponent && typeof value.type === 'string' && CONTAINER_TYPES.has(value.type.trim().toLowerCase())
    for (const key of keys) {
      const nextDepth = isContainer && key === 'children' ? depth + 1 : depth
      setOwn(out, key, normalizeNode(value[key], inFormFields || key === 'fields', nextDepth, state, isContainer && key === 'children'))
    }
    // An `input` value is the text the user starts with, exactly like a form
    // field's: "007" must stay text rather than become the number 7.
    const textValue = inFormFields || (typeof out.type === 'string' && out.type.trim().toLowerCase() === 'input')
    for (const field of NUMERIC) if ((field !== 'value' || !textValue) && Object.hasOwn(out, field)) out[field] = numeric(out[field])
    if (Array.isArray(out.values)) out.values = out.values.map(numeric)
    return asComponent ? normalizeComponent(scatterChartAsExplore(out), depth, state) : out
  } finally {
    state.nesting -= 1
  }
}

export function validateView(view) {
  const ctx = { ids: new Set(), nodes: 0, interactive: false, inputs: new Map(), lets: new Map(), formulas: [] }
  const error = checkNode(view, 'view', 1, ctx) ?? checkFormulas(ctx)
  return error === undefined ? { ok: true, interactive: ctx.interactive } : { ok: false, error }
}

// What show_view checks before it shows a view: the same answer on the host and
// in the client. The bytes are measured as sent, before normalizeView unwraps the
// provider's encoding, or a wrapped view could shrink under the byte limit. The
// normalized view and the trimmed title come back; the title may be empty.
export function checkShownView(title, sent) {
  let bytes
  try { bytes = viewBytes(title, sent) } catch { return { error: 'The view is not JSON data.' } }
  if (bytes > VIEW_BYTE_LIMIT) return { error: `The view is ${bytes} bytes; the limit is ${VIEW_BYTE_LIMIT}.` }
  if (title !== undefined && title !== null && typeof title !== 'string') return { error: 'title: expected a string' }
  const inlineTitle = (title === undefined || title === null || title.trim() === '')
    && isRecord(sent) && typeof sent.type === 'string' && typeof sent.title === 'string'
    ? sent.title : undefined
  if (isRecord(sent) && Object.hasOwn(sent, 'title') && sent.title !== undefined && sent.title !== null && typeof sent.title !== 'string') {
    return { error: 'title: expected a string' }
  }
  const named = String(title || inlineTitle || '').trim()
  // The byte check above only catches JSON.stringify. Normalization is capped,
  // and any RangeError that still escapes becomes a rejected view rather than
  // an uncaught exception on the tool call.
  let view
  let checked
  try {
    view = normalizeView(sent)
    checked = validateView(view)
  } catch (error) {
    if (error instanceof RangeError) return { error: 'The view is nested too deeply to check.' }
    throw error
  }
  if (!checked.ok) return { error: checked.error }
  // Normalization can grow the wire form — inferred columns add empty cells,
  // shorthand options expand to { label, value }, ids and labels are filled —
  // and presentation re-shows the normalized snapshot, so an accepted card
  // must still fit the limit after normalization or the replay would reject it.
  const normalizedBytes = viewBytes(named, view)
  if (normalizedBytes > VIEW_BYTE_LIMIT) return { error: `After normalization the view is ${normalizedBytes} bytes; the limit is ${VIEW_BYTE_LIMIT}.` }
  return { title: named, view, interactive: checked.interactive }
}

function checkNode(node, path, depth, ctx) {
  if (!isRecord(node)) return `${path}: expected a component object`
  if (depth > MAX_DEPTH) return `${path}: ${depth} levels exceeds the limit of ${MAX_DEPTH}`
  ctx.nodes += 1
  if (ctx.nodes > MAX_NODES) return `${path}: ${ctx.nodes} components exceeds the limit of ${MAX_NODES}`
  const type = node.type
  if (!COMPONENTS.includes(type)) return `${path}.type: unknown component ${quoted(type)}; allowed: ${allowed(COMPONENTS)}`
  if (node.id !== undefined && !INPUTS.has(type) && !INTERACTIVE.has(type)) {
    const idError = checkId(node, path, ctx)
    if (idError !== undefined) return idError
  }
  const props = PROPS[type]
  for (const key of Object.keys(node)) {
    if (key === 'type' || props.includes(key)) continue
    return `${path}.${key}: unknown property ${quoted(key)}; allowed: ${allowed(props)}`
  }
  if (INTERACTIVE.has(type)) ctx.interactive = true
  switch (type) {
    case 'stack': case 'row': case 'wizard': case 'carousel': return checkLayout(node, path, depth, ctx)
    case 'tabs': case 'accordion': return checkPanels(node, path, depth, ctx)
    case 'grid': return checkGrid(node, path, depth, ctx)
    case 'suggestions': return checkSuggestions(node, path, ctx)
    case 'timeline': return checkTimeline(node, path, ctx)
    case 'tree': return checkTree(node, path, ctx)
    case 'kanban': return checkKanban(node, path, ctx)
    case 'diff': return checkDiff(node, path, ctx)
    case 'entity': return checkEntity(node, path, ctx)
    case 'mermaid': return checkMermaid(node, path, ctx)
    case 'quiz': return checkQuiz(node, path, ctx)
    case 'flashcard': return checkFlashcard(node, path, ctx)
    case 'stepper': return checkStepper(node, path, ctx)
    case 'text': return checkText(node, path, ctx)
    case 'metric': return checkMetric(node, path, ctx)
    case 'table': return checkTable(node, path, ctx)
    case 'chart': return checkChart(node, path, ctx)
    case 'progress': return checkProgress(node, path, ctx)
    case 'callout': return checkCallout(node, path, ctx)
    case 'sources': return checkSources(node, path)
    case 'steps': return checkSteps(node, path, ctx)
    case 'slider': case 'number': return checkNumberInput(node, path, ctx)
    case 'choice': return checkChoice(node, path, ctx)
    case 'toggle': return checkToggle(node, path, ctx)
    case 'math': case 'flow': case 'explore': case 'map': case 'calendar': return checkRichNode(node, path, ctx)
    case 'badge': return checkBadge(node, path, ctx)
    case 'gauge': return checkGauge(node, path, ctx)
    case 'compare': return checkCompare(node, path, ctx)
    case 'decision': return checkDecision(node, path, ctx)
    case 'image': return checkImage(node, path, ctx)
    case 'gallery': return checkGallery(node, path, ctx)
    case 'beforeAfter': return checkBeforeAfter(node, path, ctx)
    case 'input': return checkTextInput(node, path, ctx)
    case 'rank': return checkRank(node, path, ctx)
    case 'range': return checkRange(node, path, ctx)
    case 'rating': return checkRating(node, path, ctx)
    case 'date': return checkDate(node, path, ctx)
    case 'likert': return checkLikert(node, path, ctx)
    case 'options': return checkOptions(node, path, ctx)
    case 'actions': return checkActions(node, path, ctx)
    case 'confirm': return checkConfirm(node, path, ctx)
    case 'form': return checkForm(node, path, ctx)
    default: return checkSubmit(node, path, ctx)
  }
}

function checkLayout(node, path, depth, ctx) {
  if (node.let !== undefined) {
    if (depth !== 1) return `${path}.let: only the outermost component can define names`
    if (!isRecord(node.let)) return `${path}.let: expected an object of names to formulas`
    for (const [name, source] of Object.entries(node.let)) {
      if (!isSafeId(name)) return `${path}.let.${name}: a name is letters, digits and _, and starts with a letter or _`
      if (typeof source !== 'string') return `${path}.let.${name}: expected a formula string`
      ctx.lets.set(name, { source, path: `${path}.let.${name}` })
    }
  }
  // A wizard answers like any other control, so its id is checked and registered the same way.
  if (node.type === 'wizard') {
    const idError = checkId(node, path, ctx)
    if (idError !== undefined) return idError
  }
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  if (node.span !== undefined && (!Number.isInteger(node.span) || node.span < 1 || node.span > MAX_GRID_COLS)) return `${path}.span: expected a whole number from 1 to ${MAX_GRID_COLS}`
  if (!Array.isArray(node.children)) return `${path}.children: expected an array of 1 to ${MAX_CHILDREN} components`
  if (node.children.length < 1 || node.children.length > MAX_CHILDREN) return `${path}.children: expected 1 to ${MAX_CHILDREN} children; got ${node.children.length}`
  if (node.type === 'wizard' && (node.children.length < 2 || node.children.length > MAX_WIZARD_PAGES)) return `${path}.children: expected 2 to ${MAX_WIZARD_PAGES} pages; got ${node.children.length}`
  for (let index = 0; index < node.children.length; index += 1) {
    const error = checkNode(node.children[index], `${path}.children[${index}]`, depth + 1, ctx)
    if (error !== undefined) return error
  }
  return undefined
}

// A property that may be a literal of `kind` or a formula giving one. Formulas are
// checked once the whole tree, with every input and name, is known.
function checkValue(node, key, path, ctx, kind, { required = false, max = MAX_TEXT } = {}) {
  const value = node[key]
  const at = `${path}.${key}`
  if (value === undefined) return required ? `${at}: ${expected(kind)}` : undefined
  if (isFormula(value)) {
    ctx.formulas.push({ source: value['='], path: at, kind })
    return undefined
  }
  if (kind === 'number') return isNumber(value) ? undefined : `${at}: ${expected(kind)}`
  if (Array.isArray(kind)) return kind.includes(value) ? undefined : `${at}: unknown tone ${quoted(value)}; allowed: ${allowed(kind)}`
  if (kind === 'string') {
    if (typeof value !== 'string') return `${at}: ${expected(kind)}`
    return value.length > max ? `${at}: ${value.length} characters exceeds the limit of ${max}` : undefined
  }
  if (!isScalar(value)) return `${at}: ${expected(kind)}`
  return undefined
}
const expected = kind => (kind === 'number' ? 'expected a number' : kind === 'string' ? 'expected a string' : Array.isArray(kind) ? `expected one of ${allowed(kind)}` : 'expected a string or a number')

// A tab or an accordion panel is a labelled layout, so every panel has a title
// the header can show and the body stays a normal component tree.
function checkPanels(node, path, depth, ctx) {
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  if (!Array.isArray(node.children)) return `${path}.children: expected an array of 2 to ${MAX_PANELS} panels`
  if (node.children.length < 2 || node.children.length > MAX_PANELS) return `${path}.children: expected 2 to ${MAX_PANELS} panels; got ${node.children.length}`
  const labels = new Set()
  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index], at = `${path}.children[${index}]`
    if (!isRecord(child) || (child.type !== 'stack' && child.type !== 'row')) return `${at}: a panel is a stack or a row carrying a label`
    const error = richLabel(child.label, `${at}.label`) ?? (labels.has(child.label) ? `${at}.label: duplicate label ${quoted(child.label)}` : undefined)
    if (error !== undefined) return error
    labels.add(child.label)
    const childError = checkNode(child, at, depth + 1, ctx)
    if (childError !== undefined) return childError
  }
  return undefined
}

// A grid lays its children out in `cols` columns; a layout child may span
// several of them, and a span wider than the grid would create implicit tracks.
function checkGrid(node, path, depth, ctx) {
  if (node.cols !== undefined && (!Number.isInteger(node.cols) || node.cols < 2 || node.cols > MAX_GRID_COLS)) return `${path}.cols: expected a whole number from 2 to ${MAX_GRID_COLS}`
  const cols = node.cols ?? 2
  if (!Array.isArray(node.children)) return `${path}.children: expected an array of 1 to ${MAX_CHILDREN} components`
  if (node.children.length < 1 || node.children.length > MAX_CHILDREN) return `${path}.children: expected 1 to ${MAX_CHILDREN} children; got ${node.children.length}`
  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index], at = `${path}.children[${index}]`
    if (isRecord(child) && child.span !== undefined && (!Number.isInteger(child.span) || child.span < 1 || child.span > cols)) return `${at}.span: expected a whole number from 1 to ${cols}`
    const error = checkNode(child, at, depth + 1, ctx)
    if (error !== undefined) return error
  }
  return undefined
}

function checkSuggestions(node, path, ctx) {
  const idError = checkId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  const items = suggestionsOf(node)
  if (items.length < MIN_SUGGESTIONS || items.length > MAX_SUGGESTIONS) return `${path}.items: expected ${MIN_SUGGESTIONS} to ${MAX_SUGGESTIONS} follow-ups; got ${items.length}`
  const labels = new Set()
  const prompts = new Set()
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index], at = `${path}.items[${index}]`
    if (!isRecord(item)) return `${at}: expected a { label, prompt? } object`
    for (const key of Object.keys(item)) {
      if (key !== 'label' && key !== 'prompt') return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, prompt`
    }
    const error = richLabel(item.label, `${at}.label`)
      ?? (labels.has(item.label) ? `${at}.label: duplicate label ${quoted(item.label)}` : undefined)
      ?? (item.prompt !== undefined && (typeof item.prompt !== 'string' || item.prompt.trim() === '' || item.prompt.length > MAX_TEXT) ? `${at}.prompt: expected a non-empty string` : undefined)
    if (error !== undefined) return error
    labels.add(item.label)
    // Two chips filling the composer with the same text would be indistinguishable.
    const prompt = item.prompt ?? item.label
    if (prompts.has(prompt)) return `${at}.prompt: duplicate follow-up text ${quoted(prompt)}`
    prompts.add(prompt)
  }
  return undefined
}

// The tone vocabulary the event-shaped components share.
const ITEM_TONES = EVENT_TONES
const markError = (value, at) => (value !== undefined && (typeof value !== 'string' || value.length > MAX_MARK) ? `${at}: expected a string of at most ${MAX_MARK} characters` : undefined)
const detailError = (value, at) => (value !== undefined && (typeof value !== 'string' || value.length > MAX_TEXT) ? `${at}: expected a string of at most ${MAX_TEXT} characters` : undefined)
const toneError = (value, at) => (value !== undefined && !ITEM_TONES.includes(value) ? `${at}: unsupported tone` : undefined)

function checkTimeline(node, path, ctx) {
  const items = Array.isArray(node.items) ? node.items : []
  if (items.length < 1 || items.length > MAX_TIMELINE_ITEMS) return `${path}.items: expected 1 to ${MAX_TIMELINE_ITEMS} entries`
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index], at = `${path}.items[${index}]`
    if (!isRecord(item)) return `${at}: expected a { label, time?, detail?, tone? } object`
    for (const key of Object.keys(item)) {
      if (!['label', 'time', 'detail', 'tone'].includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, time, detail, tone`
    }
    const error = richLabel(item.label, `${at}.label`) ?? markError(item.time, `${at}.time`) ?? detailError(item.detail, `${at}.detail`) ?? toneError(item.tone, `${at}.tone`)
    if (error !== undefined) return error
  }
  return checkValue(node, 'caption', path, ctx, 'string')
}

// A tree is bounded by its own node budget rather than the card's component
// count, so a deep hierarchy cannot hide an unbounded payload.
function checkTreeNodes(list, path, depth, count) {
  if (depth > MAX_TREE_DEPTH) return `${path}: ${depth} levels exceeds the limit of ${MAX_TREE_DEPTH}`
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index], at = `${path}[${index}]`
    if (!isRecord(item)) return `${at}: expected a { label, detail?, tone?, children? } object`
    for (const key of Object.keys(item)) {
      if (!['label', 'detail', 'tone', 'children'].includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, detail, tone, children`
    }
    const error = richLabel(item.label, `${at}.label`) ?? detailError(item.detail, `${at}.detail`) ?? toneError(item.tone, `${at}.tone`)
    if (error !== undefined) return error
    count.n += 1
    if (count.n > MAX_TREE_NODES) return `${at}: more than ${MAX_TREE_NODES} tree nodes`
    if (item.children !== undefined) {
      if (!Array.isArray(item.children) || item.children.length < 1 || item.children.length > MAX_TREE_CHILDREN) return `${at}.children: expected 1 to ${MAX_TREE_CHILDREN} children`
      const childError = checkTreeNodes(item.children, `${at}.children`, depth + 1, count)
      if (childError !== undefined) return childError
    }
  }
  return undefined
}

function checkTree(node, path, ctx) {
  if (!Array.isArray(node.items) || node.items.length < 1 || node.items.length > MAX_TREE_CHILDREN) return `${path}.items: expected 1 to ${MAX_TREE_CHILDREN} roots`
  const error = checkTreeNodes(node.items, `${path}.items`, 1, { n: 0 })
  return error ?? checkValue(node, 'caption', path, ctx, 'string')
}

// A read-only board: the columns and cards are declared, never moved.
function checkKanban(node, path, ctx) {
  const columns = Array.isArray(node.columns) ? node.columns : []
  if (columns.length < 1 || columns.length > MAX_KANBAN_COLUMNS) return `${path}.columns: expected 1 to ${MAX_KANBAN_COLUMNS} columns`
  const labels = new Set()
  for (let index = 0; index < columns.length; index += 1) {
    const column = columns[index], at = `${path}.columns[${index}]`
    if (!isRecord(column)) return `${at}: expected a { label, tone?, cards? } object`
    for (const key of Object.keys(column)) {
      if (!['label', 'tone', 'cards'].includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, tone, cards`
    }
    const error = richLabel(column.label, `${at}.label`)
      ?? (labels.has(column.label) ? `${at}.label: duplicate label ${quoted(column.label)}` : undefined)
      ?? toneError(column.tone, `${at}.tone`)
    if (error !== undefined) return error
    labels.add(column.label)
    const cards = column.cards === undefined ? [] : column.cards
    if (!Array.isArray(cards) || cards.length > MAX_KANBAN_CARDS) return `${at}.cards: expected at most ${MAX_KANBAN_CARDS} cards`
    for (let at2 = 0; at2 < cards.length; at2 += 1) {
      const card = cards[at2], cardAt = `${at}.cards[${at2}]`
      if (!isRecord(card)) return `${cardAt}: expected a { label, detail?, tone? } object`
      for (const key of Object.keys(card)) {
        if (!['label', 'detail', 'tone'].includes(key)) return `${cardAt}.${key}: unknown property ${quoted(key)}; allowed: label, detail, tone`
      }
      const cardError = richLabel(card.label, `${cardAt}.label`) ?? detailError(card.detail, `${cardAt}.detail`) ?? toneError(card.tone, `${cardAt}.tone`)
      if (cardError !== undefined) return cardError
    }
  }
  return checkValue(node, 'caption', path, ctx, 'string')
}

function checkDiff(node, path, ctx) {
  for (const key of ['original', 'modified']) {
    const value = node[key]
    if (typeof value !== 'string') return `${path}.${key}: expected a string`
    if (value.length > MAX_DIFF_CHARS) return `${path}.${key}: ${value.length} characters exceeds the limit of ${MAX_DIFF_CHARS}`
    if (value.split('\n').length > MAX_DIFF_LINES) return `${path}.${key}: expected at most ${MAX_DIFF_LINES} lines`
  }
  const error = markError(node.language, `${path}.language`)
  return error ?? checkValue(node, 'caption', path, ctx, 'string')
}

// A person, place, product or paper card: a picture, a score, tags and sources.
// A picture is fetched only from an https address, and a card without one shows
// its placeholder rather than reaching for an untrusted source.
function checkEntity(node, path, ctx) {
  const error = richLabel(node.label, `${path}.label`)
    ?? markError(node.subtitle, `${path}.subtitle`)
    ?? detailError(node.summary, `${path}.summary`)
  if (error !== undefined) return error
  if (node.image !== undefined) {
    const at = `${path}.image`
    if (!isRecord(node.image)) return `${at}: expected a { src, alt } object`
    for (const key of Object.keys(node.image)) {
      if (key !== 'src' && key !== 'alt') return `${at}.${key}: unknown property ${quoted(key)}; allowed: src, alt`
    }
    if (!isTrustedImage(node.image.src)) return `${at}.src: expected an https address`
    if (typeof node.image.alt !== 'string' || node.image.alt.trim() === '') return `${at}.alt: expected a non-empty string`
  }
  if (node.rating !== undefined) {
    const at = `${path}.rating`
    if (!isRecord(node.rating)) return `${at}: expected a { value, max? } object`
    for (const key of Object.keys(node.rating)) {
      if (key !== 'value' && key !== 'max') return `${at}.${key}: unknown property ${quoted(key)}; allowed: value, max`
    }
    const max = node.rating.max ?? 5
    if (!isNumber(node.rating.value)) return `${at}.value: expected a number`
    if (!isNumber(max) || max < 1 || max > 10) return `${at}.max: expected a number from 1 to 10`
    if (node.rating.value < 0 || node.rating.value > max) return `${at}.value: expected a number from 0 to ${max}`
  }
  if (node.tags !== undefined) {
    if (!Array.isArray(node.tags) || node.tags.length > MAX_ENTITY_TAGS) return `${path}.tags: expected at most ${MAX_ENTITY_TAGS} tags`
    for (let index = 0; index < node.tags.length; index += 1) {
      const tag = node.tags[index]
      if (typeof tag !== 'string' || tag.trim() === '' || tag.length > MAX_MARK) return `${path}.tags[${index}]: expected a non-empty string of at most ${MAX_MARK} characters`
    }
  }
  if (node.sources !== undefined) {
    if (!Array.isArray(node.sources) || node.sources.length > MAX_ENTITY_SOURCES) return `${path}.sources: expected at most ${MAX_ENTITY_SOURCES} sources`
    for (let index = 0; index < node.sources.length; index += 1) {
      const source = node.sources[index], at = `${path}.sources[${index}]`
      if (!isRecord(source)) return `${at}: expected a { label, url } object`
      for (const key of Object.keys(source)) {
        if (key !== 'label' && key !== 'url') return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, url`
      }
      if (typeof source.label !== 'string' || source.label.trim() === '') return `${at}.label: expected a non-empty string`
      if (typeof source.url !== 'string' || !/^https?:\/\/[^\s]+$/i.test(source.url)) return `${at}.url: expected an http(s) address`
    }
  }
  return checkValue(node, 'caption', path, ctx, 'string')
}

// The diagram source is bounded here; whether Mermaid can parse it is the
// renderer's answer, shown inside the node rather than failing the card.
function checkMermaid(node, path, ctx) {
  if (typeof node.code !== 'string' || node.code.trim() === '') return `${path}.code: expected a non-empty Mermaid source string`
  if (node.code.length > MAX_MERMAID_CHARS) return `${path}.code: ${node.code.length} characters exceeds the limit of ${MAX_MERMAID_CHARS}`
  return checkValue(node, 'caption', path, ctx, 'string')
}

// A graded question set: every question declares its own options and the value
// that is correct, so the card can mark a pick without asking the model again.
function checkQuiz(node, path, ctx) {
  const idError = checkId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  const questions = Array.isArray(node.questions) ? node.questions : []
  if (questions.length < 1 || questions.length > MAX_QUIZ_QUESTIONS) return `${path}.questions: expected 1 to ${MAX_QUIZ_QUESTIONS} questions`
  const ids = new Set()
  for (let index = 0; index < questions.length; index += 1) {
    const question = questions[index], at = `${path}.questions[${index}]`
    if (!isRecord(question)) return `${at}: expected a question object`
    for (const key of Object.keys(question)) {
      if (!['id', 'label', 'options', 'answer', 'explanation'].includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: id, label, options, answer, explanation`
    }
    if (!isSafeId(question.id) || ids.has(question.id)) return `${at}.id: expected a unique safe question id`
    ids.add(question.id)
    const error = richLabel(question.label, `${at}.label`) ?? detailError(question.explanation, `${at}.explanation`)
    if (error !== undefined) return error
    const options = Array.isArray(question.options) ? question.options : []
    if (options.length < 2 || options.length > MAX_QUIZ_OPTIONS) return `${at}.options: expected 2 to ${MAX_QUIZ_OPTIONS} options`
    const values = new Set()
    for (let at2 = 0; at2 < options.length; at2 += 1) {
      const option = options[at2], optionAt = `${at}.options[${at2}]`
      if (!isRecord(option)) return `${optionAt}: expected a { label, value? } object`
      for (const key of Object.keys(option)) {
        if (key !== 'label' && key !== 'value') return `${optionAt}.${key}: unknown property ${quoted(key)}; allowed: label, value`
      }
      if (typeof option.label !== 'string' || option.label.trim() === '') return `${optionAt}.label: expected a non-empty string`
      const value = option.value ?? option.label
      if (!isScalar(value)) return `${optionAt}.value: expected a string, a number or true/false`
      if (values.has(value)) return `${optionAt}.value: duplicate value ${quoted(value)}`
      values.add(value)
    }
    if (!values.has(question.answer)) return `${at}.answer: expected one of the options' values`
  }
  return checkValue(node, 'caption', path, ctx, 'string')
}

function checkFlashcard(node, path, ctx) {
  const idError = checkId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  const cards = Array.isArray(node.cards) ? node.cards : []
  if (cards.length < 1 || cards.length > MAX_FLASHCARDS) return `${path}.cards: expected 1 to ${MAX_FLASHCARDS} cards`
  for (let index = 0; index < cards.length; index += 1) {
    const card = cards[index], at = `${path}.cards[${index}]`
    if (!isRecord(card)) return `${at}: expected a { front, back, detail? } object`
    for (const key of Object.keys(card)) {
      if (!['front', 'back', 'detail'].includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: front, back, detail`
    }
    const error = richLabel(card.front, `${at}.front`) ?? richLabel(card.back, `${at}.back`) ?? detailError(card.detail, `${at}.detail`)
    if (error !== undefined) return error
  }
  return checkValue(node, 'caption', path, ctx, 'string')
}

function checkStepper(node, path, ctx) {
  const idError = checkId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  const items = Array.isArray(node.items) ? node.items : []
  if (items.length < 1 || items.length > MAX_STEPPER_STEPS) return `${path}.items: expected 1 to ${MAX_STEPPER_STEPS} steps`
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index], at = `${path}.items[${index}]`
    if (!isRecord(item)) return `${at}: expected a { label, detail?, tone? } object`
    for (const key of Object.keys(item)) {
      if (!['label', 'detail', 'tone'].includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, detail, tone`
    }
    const error = richLabel(item.label, `${at}.label`) ?? detailError(item.detail, `${at}.detail`) ?? toneError(item.tone, `${at}.tone`)
    if (error !== undefined) return error
  }
  return checkValue(node, 'caption', path, ctx, 'string')
}

function checkText(node, path, ctx) {
  return checkValue(node, 'text', path, ctx, 'string', { required: true })
    ?? checkValue(node, 'tone', path, ctx, TEXT_TONES)
}

function checkMetric(node, path, ctx) {
  if (typeof node.label !== 'string') return `${path}.label: expected a string`
  if (node.value === undefined) return `${path}.value: expected a string or a number`
  if (typeof node.value === 'number' && !Number.isFinite(node.value)) return `${path}.value: expected a finite number`
  return checkValue(node, 'value', path, ctx, 'scalar')
    ?? checkValue(node, 'unit', path, ctx, 'string')
    ?? checkValue(node, 'tone', path, ctx, TONES)
    ?? checkValue(node, 'caption', path, ctx, 'string')
    ?? checkValue(node, 'delta', path, ctx, 'number')
    ?? checkValue(node, 'deltaLabel', path, ctx, 'string')
    ?? checkValue(node, 'deltaTone', path, ctx, ['good', 'bad', 'neutral'])
    ?? checkValue(node, 'target', path, ctx, 'number')
    ?? checkMetricTrend(node, path)
}

// A metric's mini trend is a short series of plain numbers: no formulas, so a
// card can carry one without declaring an input.
function checkMetricTrend(node, path) {
  if (node.trend === undefined) return undefined
  if (!Array.isArray(node.trend) || node.trend.length < 2 || node.trend.length > 40) return `${path}.trend: expected 2 to 40 numbers`
  for (let index = 0; index < node.trend.length; index += 1) {
    if (!isNumber(node.trend[index])) return `${path}.trend[${index}]: expected a number`
  }
  return undefined
}

function checkTable(node, path, ctx) {
  if (!Array.isArray(node.columns)) return `${path}.columns: expected an array of at most ${MAX_COLUMNS} columns`
  if (node.columns.length > MAX_COLUMNS) return `${path}.columns: ${node.columns.length} columns exceeds the limit of ${MAX_COLUMNS}`
  for (let index = 0; index < node.columns.length; index += 1) {
    const column = node.columns[index]
    const at = `${path}.columns[${index}]`
    if (!isRecord(column)) return `${at}: expected a column object`
    for (const key of Object.keys(column)) {
      if (key !== 'key' && key !== 'label' && key !== 'format' && key !== 'currency') return `${at}.${key}: unknown property ${quoted(key)}; allowed: key, label, format, currency`
    }
    if (typeof column.key !== 'string' || column.key === '') return `${at}.key: expected a non-empty string`
    if (typeof column.label !== 'string') return `${at}.label: expected a string`
    if (column.format !== undefined && !TABLE_FORMATS.includes(column.format)) return `${at}.format: unknown format ${quoted(column.format)}; allowed: ${allowed(TABLE_FORMATS)}`
    if (column.currency !== undefined && (typeof column.currency !== 'string' || !/^[A-Z]{3}$/.test(column.currency))) return `${at}.currency: expected a three-letter ISO code`
  }
  if (!Array.isArray(node.rows)) return `${path}.rows: expected an array of at most ${MAX_ROWS} rows`
  if (node.rows.length > MAX_ROWS) return `${path}.rows: ${node.rows.length} rows exceeds the limit of ${MAX_ROWS}`
  for (let row = 0; row < node.rows.length; row += 1) {
    const cells = node.rows[row]
    if (!Array.isArray(cells)) return `${path}.rows[${row}]: expected an array of cells`
    for (let column = 0; column < cells.length; column += 1) {
      const at = `${path}.rows[${row}][${column}]`
      if (isFormula(cells[column])) { ctx.formulas.push({ source: cells[column]['='], path: at, kind: 'scalar' }); continue }
      // A sparkline column holds a short series of numbers in each cell; every
      // other column keeps the cell shapes it always accepted.
      if (node.columns[column]?.format === 'sparkline') {
        if (!Array.isArray(cells[column]) || cells[column].length < 2 || cells[column].length > 40 || cells[column].some(item => !isNumber(item))) return `${at}: expected 2 to 40 numbers`
        continue
      }
      // A cell may hold an inline badge; every other cell is text or a number.
      if (isRecord(cells[column]) && cells[column].type === 'badge') {
        const badKey = Object.keys(cells[column]).find(key => key !== 'type' && (FORBIDDEN_PROPS.has(key) || !PROPS.badge.includes(key)))
        if (badKey !== undefined) return `${at}.${badKey}: unknown property ${quoted(badKey)}; allowed: ${allowed(PROPS.badge)}`
        const badgeError = checkBadge(cells[column], at, ctx)
        if (badgeError !== undefined) return badgeError
        continue
      }
      const text = cellText(cells[column])
      if (text.length > MAX_CELL) return `${at}: ${text.length} characters exceeds the limit of ${MAX_CELL}`
    }
  }
  if (node.sortable !== undefined && typeof node.sortable !== 'boolean') return `${path}.sortable: expected a boolean`
  if (node.freezeFirstColumn !== undefined && typeof node.freezeFirstColumn !== 'boolean') return `${path}.freezeFirstColumn: expected a boolean`
  if (node.highlightRows !== undefined) {
    if (!Array.isArray(node.highlightRows) || node.highlightRows.length > MAX_ROWS) return `${path}.highlightRows: expected at most ${MAX_ROWS} row indexes`
    for (const row of node.highlightRows) {
      if (!Number.isInteger(row) || row < 0 || row >= node.rows.length) return `${path}.highlightRows: expected row indexes within the table`
    }
  }
  if (node.caption !== undefined) return checkValue(node, 'caption', path, ctx, 'string')
  return undefined
}

function checkChart(node, path, ctx) {
  // The normaliser usually converts a scatter chart first; this covers a view
  // validated without normalisation.
  if (node.kind === 'scatter') return checkRichNode({ ...node, type: 'explore' }, path, ctx)
  if (node.kind !== undefined && !CHART_KINDS.includes(node.kind)) return `${path}.kind: unknown chart ${quoted(node.kind)}; allowed: ${allowed(CHART_KINDS)}`
  // Refusing beats dropping: a donut, funnel, box plot or sparkline has no
  // value axis to draw a target line or an annotation on.
  if (node.kind !== undefined && !VALUE_AXIS_KINDS.has(node.kind) && (node.target !== undefined || node.annotations !== undefined)) {
    return `${path}: a ${node.kind} chart takes no target or annotations; allowed: ${allowed([...VALUE_AXIS_KINDS])}`
  }
  // A box plot carries its own five-number summaries instead of categories and series.
  if (node.kind === 'boxplot') return checkBoxplot(node, path, ctx)
  // So do a sankey and a gantt, each with its own data shape.
  if (node.kind === 'sankey') return checkSankey(node, path, ctx)
  if (node.kind === 'gantt') return checkGantt(node, path, ctx)
  if (!Array.isArray(node.categories) || node.categories.length === 0) return `${path}.categories: expected a non-empty array of labels`
  for (let index = 0; index < node.categories.length; index += 1) {
    const label = node.categories[index]
    if (typeof label !== 'string' && !isNumber(label)) return `${path}.categories[${index}]: expected a string`
  }
  if (!Array.isArray(node.series) || node.series.length === 0) return `${path}.series: expected a non-empty array of { name?, values }`
  if (SINGLE_SERIES_KINDS.has(node.kind) && node.series.length > 1) return `${path}.series: a ${node.kind} takes one series; got ${node.series.length}`
  for (let index = 0; index < node.series.length; index += 1) {
    const series = node.series[index]
    const at = `${path}.series[${index}]`
    if (!isRecord(series)) return `${at}: expected a series object`
    for (const key of Object.keys(series)) {
      if (key !== 'name' && key !== 'values' && key !== 'type') return `${at}.${key}: unknown property ${quoted(key)}; allowed: name, values, type`
    }
    if (series.name !== undefined && typeof series.name !== 'string') return `${at}.name: expected a string`
    // A series drawn as a line over the bars makes a combo chart.
    if (series.type !== undefined && !['bar', 'line'].includes(series.type)) return `${at}.type: expected bar or line`
    if (!Array.isArray(series.values)) return `${at}.values: expected an array of numbers`
    if (series.values.length !== node.categories.length) return `${at}.values: ${series.values.length} values for ${node.categories.length} categories`
    for (let item = 0; item < series.values.length; item += 1) {
      const value = series.values[item]
      if (isFormula(value)) ctx.formulas.push({ source: value['='], path: `${at}.values[${item}]`, kind: 'number', ...(NON_NEGATIVE_KINDS.has(node.kind) ? { nonNegative: true } : {}) })
      else if (!isNumber(value)) return `${at}.values[${item}]: expected a number`
      else if (NON_NEGATIVE_KINDS.has(node.kind) && value < 0) return `${at}.values[${item}]: a ${node.kind} takes values from 0 up`
    }
  }
  if (node.stacked !== undefined && typeof node.stacked !== 'boolean') return `${path}.stacked: expected a boolean`
  if (node.target !== undefined && !isNumber(node.target)) return `${path}.target: expected a number`
  if (node.annotations !== undefined) {
    if (!Array.isArray(node.annotations) || node.annotations.length > 8) return `${path}.annotations: expected at most 8 annotations`
    const labels = node.categories.map(label => String(label))
    for (let index = 0; index < node.annotations.length; index += 1) {
      const annotation = node.annotations[index], at = `${path}.annotations[${index}]`
      if (!isRecord(annotation) || Object.keys(annotation).some(key => !['label', 'value', 'category'].includes(key))) return `${at}: expected { label, value?, category? }`
      if (typeof annotation.label !== 'string' || annotation.label.trim() === '') return `${at}.label: expected a non-empty string`
      if (annotation.value !== undefined && !isNumber(annotation.value)) return `${at}.value: expected a number`
      if (annotation.category !== undefined && !labels.includes(String(annotation.category))) return `${at}.category: expected a declared category`
    }
  }
  const shapeError = checkChartShape(node, path)
  if (shapeError !== undefined) return shapeError
  if (node.unit !== undefined && typeof node.unit !== 'string') return `${path}.unit: expected a string`
  if (node.caption !== undefined && typeof node.caption !== 'string') return `${path}.caption: expected a string`
  return undefined
}

// The grid-shaped kinds read the same categories and series as a bar chart but
// draw them differently, so their own bounds are checked once the shared shape
// has passed.
function checkChartShape(node, path) {
  if (node.kind === 'radar') {
    if (node.categories.length < RADAR_MIN_AXES || node.categories.length > RADAR_MAX_AXES) return `${path}.categories: a radar takes ${RADAR_MIN_AXES} to ${RADAR_MAX_AXES} axes`
    if (node.series.length > MAX_RADAR_SERIES) return `${path}.series: a radar takes at most ${MAX_RADAR_SERIES} series`
  }
  if (node.kind === 'heatmap') {
    if (node.categories.length > MAX_HEATMAP_COLUMNS) return `${path}.categories: a heatmap takes at most ${MAX_HEATMAP_COLUMNS} columns`
    if (node.series.length > MAX_HEATMAP_ROWS) return `${path}.series: a heatmap takes at most ${MAX_HEATMAP_ROWS} rows`
  }
  return undefined
}

const nameError = (value, at) => (typeof value !== 'string' || value.trim() === '' || value.length > MAX_MARK ? `${at}: expected a non-empty name of at most ${MAX_MARK} characters` : undefined)

// A flow diagram: the nodes are whatever endpoints the links name, so the node
// count is bounded as well as the link count.
function checkSankey(node, path, ctx) {
  const links = Array.isArray(node.links) ? node.links : []
  if (links.length < 2 || links.length > MAX_SANKEY_LINKS) return `${path}.links: expected 2 to ${MAX_SANKEY_LINKS} links`
  const names = new Set()
  for (let index = 0; index < links.length; index += 1) {
    const link = links[index], at = `${path}.links[${index}]`
    if (!isRecord(link)) return `${at}: expected a { source, target, value } object`
    for (const key of Object.keys(link)) {
      if (key !== 'source' && key !== 'target' && key !== 'value') return `${at}.${key}: unknown property ${quoted(key)}; allowed: source, target, value`
    }
    const error = nameError(link.source, `${at}.source`)
      ?? nameError(link.target, `${at}.target`)
      ?? (link.source === link.target ? `${at}: a link needs two distinct nodes` : undefined)
      ?? (!isNumber(link.value) || link.value <= 0 ? `${at}.value: expected a number above 0` : undefined)
    if (error !== undefined) return error
    names.add(link.source)
    names.add(link.target)
  }
  if (names.size < 2 || names.size > MAX_SANKEY_NODES) return `${path}.links: expected 2 to ${MAX_SANKEY_NODES} distinct nodes; got ${names.size}`
  if (node.unit !== undefined && typeof node.unit !== 'string') return `${path}.unit: expected a string`
  return checkValue(node, 'caption', path, ctx, 'string')
}

function checkGantt(node, path, ctx) {
  const tasks = Array.isArray(node.tasks) ? node.tasks : []
  if (tasks.length < 1 || tasks.length > MAX_GANTT_TASKS) return `${path}.tasks: expected 1 to ${MAX_GANTT_TASKS} tasks`
  for (let index = 0; index < tasks.length; index += 1) {
    const task = tasks[index], at = `${path}.tasks[${index}]`
    if (!isRecord(task)) return `${at}: expected a { label, start, end, detail?, tone? } object`
    for (const key of Object.keys(task)) {
      if (!['label', 'start', 'end', 'detail', 'tone'].includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, start, end, detail, tone`
    }
    const error = richLabel(task.label, `${at}.label`)
      ?? (!isIsoDate(task.start) ? `${at}.start: expected an ISO date (YYYY-MM-DD)` : undefined)
      ?? (!isIsoDate(task.end) ? `${at}.end: expected an ISO date (YYYY-MM-DD)` : undefined)
      ?? (isIsoDate(task.start) && isIsoDate(task.end) && task.start > task.end ? `${at}: expected start on or before end` : undefined)
      ?? detailError(task.detail, `${at}.detail`)
      ?? toneError(task.tone, `${at}.tone`)
    if (error !== undefined) return error
  }
  if (node.unit !== undefined && typeof node.unit !== 'string') return `${path}.unit: expected a string`
  return checkValue(node, 'caption', path, ctx, 'string')
}

function checkBoxplot(node, path, ctx) {
  const boxes = Array.isArray(node.boxes) ? node.boxes : []
  if (boxes.length < 1 || boxes.length > MAX_BOXES) return `${path}.boxes: expected 1 to ${MAX_BOXES} boxes`
  const labels = new Set()
  for (let index = 0; index < boxes.length; index += 1) {
    const box = boxes[index], at = `${path}.boxes[${index}]`
    if (!isRecord(box)) return `${at}: expected a box object`
    for (const key of Object.keys(box)) {
      if (key !== 'label' && !BOX_FIELDS.includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, ${BOX_FIELDS.join(', ')}`
    }
    const error = richLabel(box.label, `${at}.label`) ?? (labels.has(box.label) ? `${at}.label: duplicate label ${quoted(box.label)}` : undefined)
    if (error !== undefined) return error
    labels.add(box.label)
    const numbers = BOX_FIELDS.map(key => box[key])
    if (numbers.some(value => !isNumber(value) || Math.abs(value) > 1e12)) return `${at}: expected finite min, q1, median, q3 and max`
    for (let at2 = 1; at2 < numbers.length; at2 += 1) {
      if (numbers[at2] < numbers[at2 - 1]) return `${at}: expected min <= q1 <= median <= q3 <= max`
    }
  }
  if (node.unit !== undefined && typeof node.unit !== 'string') return `${path}.unit: expected a string`
  if (node.caption !== undefined && typeof node.caption !== 'string') return `${path}.caption: expected a string`
  return undefined
}

function checkProgress(node, path, ctx) {
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  if (node.variant !== undefined && !['bar', 'ring'].includes(node.variant)) return `${path}.variant: expected bar or ring`
  // A segmented bar carries its own parts, so it needs neither percent nor value.
  if (node.segments !== undefined) {
    if (!Array.isArray(node.segments) || node.segments.length === 0 || node.segments.length > 8) return `${path}.segments: expected 1 to 8 segments`
    for (let index = 0; index < node.segments.length; index += 1) {
      const segment = node.segments[index], at = `${path}.segments[${index}]`
      if (!isRecord(segment) || Object.keys(segment).some(key => !['label', 'value', 'tone'].includes(key))) return `${at}: expected { label?, value, tone? }`
      if (segment.label !== undefined && typeof segment.label !== 'string') return `${at}.label: expected a string`
      // The shape above declares value as required, so the check has to require it.
      const valueError = checkValue(segment, 'value', at, ctx, 'number', { required: true })
      if (valueError !== undefined) return valueError
      if (!isFormula(segment.value) && segment.value < 0) return `${at}.value: expected a number from 0 up`
      if (segment.tone !== undefined && !['neutral', ...TONES].includes(segment.tone)) return `${at}.tone: unknown tone ${quoted(segment.tone)}; allowed: ${allowed(['neutral', ...TONES])}`
    }
  } else if ((node.percent === undefined) === (node.value === undefined)) {
    return `${path}: give percent (0 to 100), or value with max`
  }
  if (node.percent !== undefined && !isFormula(node.percent)) {
    if (typeof node.percent !== 'number' || !Number.isFinite(node.percent) || node.percent < 0 || node.percent > 100) return `${path}.percent: expected a number from 0 to 100`
  }
  if (node.value !== undefined && node.max === undefined) return `${path}.max: expected a number with value`
  if (node.value === undefined && node.max !== undefined) return `${path}.value: expected a number with max`
  return checkValue(node, 'percent', path, ctx, 'number')
    ?? checkValue(node, 'value', path, ctx, 'number')
    ?? checkValue(node, 'max', path, ctx, 'number')
    ?? checkValue(node, 'valueLabel', path, ctx, 'scalar')
    ?? checkValue(node, 'tone', path, ctx, TONES)
}

function checkCallout(node, path, ctx) {
  return checkValue(node, 'text', path, ctx, 'string', { required: true })
    ?? checkValue(node, 'tone', path, ctx, CALLOUT_TONES)
}

function checkSources(node, path) {
  if (node.numbered !== undefined && typeof node.numbered !== 'boolean') return `${path}.numbered: expected a boolean`
  if (!Array.isArray(node.items) || node.items.length === 0) return `${path}.items: expected a non-empty array of { label, url }`
  for (let index = 0; index < node.items.length; index += 1) {
    const item = node.items[index]
    const at = `${path}.items[${index}]`
    if (!isRecord(item)) return `${at}: expected a { label, url } object`
    for (const key of Object.keys(item)) {
      if (key !== 'label' && key !== 'url') return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, url`
    }
    if (typeof item.label !== 'string' || item.label.trim() === '') return `${at}.label: expected a non-empty string`
    if (typeof item.url !== 'string' || !/^https?:\/\/[^\s]+$/i.test(item.url)) return `${at}.url: expected an http(s) address`
  }
  return undefined
}

// One step in a flow: a label, an optional detail line and a status. `detail`
// and `status` may be formulas so a view can derive its stage from inputs.
function checkSteps(node, path, ctx) {
  if (!Array.isArray(node.items) || node.items.length === 0) return `${path}.items: expected an array of 1 to ${MAX_STEPS} steps`
  if (node.items.length > MAX_STEPS) return `${path}.items: ${node.items.length} steps exceeds the limit of ${MAX_STEPS}`
  for (let index = 0; index < node.items.length; index += 1) {
    const item = node.items[index]
    const at = `${path}.items[${index}]`
    if (!isRecord(item)) return `${at}: expected a { label, detail?, status? } object`
    for (const key of Object.keys(item)) {
      if (key !== 'label' && key !== 'detail' && key !== 'status' && key !== 'time') return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, detail, status, time`
    }
    if (typeof item.label !== 'string' || item.label.trim() === '') return `${at}.label: expected a non-empty string`
    const error = checkValue(item, 'detail', at, ctx, 'scalar')
      ?? checkValue(item, 'status', at, ctx, STEP_STATUSES)
      ?? checkValue(item, 'time', at, ctx, 'string')
    if (error !== undefined) return error
  }
  if (node.collapsible !== undefined && typeof node.collapsible !== 'boolean') return `${path}.collapsible: expected a boolean`
  return undefined
}

function checkInputId(node, path, ctx) {
  if (!isSafeId(node.id)) return `${path}.id: an input id is letters, digits and _, and starts with a letter or _, so formulas can use it`
  if (ctx.ids.has(node.id)) return `${path}.id: duplicate id ${quoted(node.id)}`
  ctx.ids.add(node.id)
  // A <pointId>X/<pointId>Y name an earlier math node publishes is taken too;
  // an input taking that name would silently overwrite the binding.
  if (ctx.inputs.has(node.id)) return `${path}.id: ${quoted(node.id)} collides with a math point binding`
  if (typeof node.label !== 'string') return `${path}.label: expected a string`
  return undefined
}

function checkNumberInput(node, path, ctx) {
  const idError = checkInputId(node, path, ctx)
  if (idError !== undefined) return idError
  for (const key of ['min', 'max', 'step']) {
    if (node[key] !== undefined && !isNumber(node[key])) return `${path}.${key}: expected a number`
  }
  if (node.type === 'slider' && (node.min === undefined || node.max === undefined)) return `${path}: a slider needs min and max`
  if (node.min !== undefined && node.max !== undefined && node.max <= node.min) return `${path}.max: expected more than min (${node.min})`
  if (node.step !== undefined && node.step <= 0) return `${path}.step: expected more than 0`
  if (!isNumber(node.value)) return `${path}.value: expected a number`
  if ((node.min !== undefined && node.value < node.min) || (node.max !== undefined && node.value > node.max)) return `${path}.value: expected a number from ${node.min ?? '-∞'} to ${node.max ?? '∞'}`
  if (node.unit !== undefined && typeof node.unit !== 'string') return `${path}.unit: expected a string`
  ctx.inputs.set(node.id, node.value)
  return undefined
}

function checkChoice(node, path, ctx) {
  const idError = checkInputId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.multi !== undefined && typeof node.multi !== 'boolean') return `${path}.multi: expected a boolean`
  if (node.allowCustom !== undefined && typeof node.allowCustom !== 'boolean') return `${path}.allowCustom: expected a boolean`
  if (node.customPlaceholder !== undefined) {
    if (typeof node.customPlaceholder !== 'string') return `${path}.customPlaceholder: expected a string`
    if (node.customPlaceholder.length > MAX_TEXT) return `${path}.customPlaceholder: ${node.customPlaceholder.length} characters exceeds the limit of ${MAX_TEXT}`
  }
  if (!Array.isArray(node.options) || node.options.length === 0) return `${path}.options: expected a non-empty array of { label, value }`
  const labels = new Set()
  const values = new Set()
  for (let index = 0; index < node.options.length; index += 1) {
    const option = node.options[index]
    const at = `${path}.options[${index}]`
    if (!isRecord(option)) return `${at}: expected a { label, value } object`
    for (const key of Object.keys(option)) {
      if (key !== 'label' && key !== 'value') return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, value`
    }
    if (typeof option.label !== 'string' || option.label.trim() === '') return `${at}.label: expected a non-empty string`
    if (labels.has(option.label)) return `${at}.label: duplicate label ${quoted(option.label)}`
    labels.add(option.label)
    const value = option.value ?? option.label
    if (!isScalar(value)) return `${at}.value: expected a string, a number or true/false`
    if (values.has(value)) return `${at}.value: duplicate value ${quoted(value)}`
    values.add(value)
  }
  if (node.multi === true) {
    if (node.value !== undefined) {
      if (!Array.isArray(node.value)) return `${path}.value: expected an array of option values`
      const seen = new Set()
      let customCount = 0
      for (let index = 0; index < node.value.length; index += 1) {
        const item = node.value[index]
        if (!isScalar(item)) return `${path}.value[${index}]: expected a string, a number or true/false`
        if (seen.has(item)) return `${path}.value[${index}]: duplicate value ${quoted(item)}`
        seen.add(item)
        if (!values.has(item)) {
          if (node.allowCustom === true && typeof item === 'string' && item.trim() !== '' && item.length <= MAX_TEXT && customCount < 1) customCount += 1
          else return `${path}.value[${index}]: expected one of the options' values`
        }
      }
    }
    ctx.inputs.set(node.id, Array.isArray(node.value) ? [...node.value] : [])
    return undefined
  }
  const chosen = node.value ?? choiceValue(node.options[0])
  const validCustom = node.allowCustom === true && typeof chosen === 'string' && chosen.trim() !== '' && chosen.length <= MAX_TEXT
  if (!values.has(chosen) && !validCustom) return `${path}.value: expected one of the options' values`
  ctx.inputs.set(node.id, chosen)
  return undefined
}

function checkToggle(node, path, ctx) {
  const idError = checkInputId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.value !== undefined && typeof node.value !== 'boolean') return `${path}.value: expected true or false`
  ctx.inputs.set(node.id, node.value === true)
  return undefined
}

function checkTextInput(node, path, ctx) {
  const idError = checkInputId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.placeholder !== undefined && typeof node.placeholder !== 'string') return `${path}.placeholder: expected a string`
  if (node.value !== undefined) {
    if (typeof node.value !== 'string') return `${path}.value: expected a string`
    if (node.value.length > MAX_TEXT) return `${path}.value: ${node.value.length} characters exceeds the limit of ${MAX_TEXT}`
  }
  if (node.multiline !== undefined && typeof node.multiline !== 'boolean') return `${path}.multiline: expected a boolean`
  if (node.readOnly !== undefined && typeof node.readOnly !== 'boolean') return `${path}.readOnly: expected a boolean`
  if (node.maxLength !== undefined && (!Number.isInteger(node.maxLength) || node.maxLength < 1 || node.maxLength > MAX_TEXT)) {
    return `${path}.maxLength: expected a whole number from 1 to ${MAX_TEXT}`
  }
  if (node.maxLength !== undefined && typeof node.value === 'string' && node.value.length > node.maxLength) return `${path}.value: ${node.value.length} characters exceeds maxLength ${node.maxLength}`
  ctx.inputs.set(node.id, typeof node.value === 'string' ? node.value : '')
  return undefined
}

function checkRank(node, path, ctx) {
  const idError = checkInputId(node, path, ctx)
  if (idError !== undefined) return idError
  const items = rankItems(node)
  if (items.length < 2 || items.length > MAX_RANK_ITEMS) return `${path}.items: expected 2 to ${MAX_RANK_ITEMS} items`
  const ids = new Set()
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index], at = `${path}.items[${index}]`
    if (!isRecord(item)) return `${at}: expected a { id, label, detail? } object`
    for (const key of Object.keys(item)) {
      if (key !== 'id' && key !== 'label' && key !== 'detail') return `${at}.${key}: unknown property ${quoted(key)}; allowed: id, label, detail`
    }
    if (!isSafeId(item.id) || ids.has(item.id)) return `${at}.id: expected a unique safe item id`
    const error = richLabel(item.label, `${at}.label`) ?? (item.detail !== undefined && typeof item.detail !== 'string' ? `${at}.detail: expected a string` : undefined)
    if (error !== undefined) return error
    ids.add(item.id)
  }
  const order = node.value === undefined ? [...ids] : node.value
  if (!Array.isArray(order) || order.length !== ids.size || new Set(order).size !== ids.size || order.some(id => !ids.has(id))) {
    return `${path}.value: expected every item id exactly once`
  }
  ctx.inputs.set(node.id, [...order])
  return undefined
}

function checkRange(node, path, ctx) {
  const idError = checkInputId(node, path, ctx)
  if (idError !== undefined) return idError
  for (const key of ['min', 'max', 'step']) {
    if (node[key] !== undefined && !isNumber(node[key])) return `${path}.${key}: expected a number`
  }
  if (node.min === undefined || node.max === undefined) return `${path}: a range needs min and max`
  if (node.max <= node.min) return `${path}.max: expected more than min (${node.min})`
  if (node.step !== undefined && node.step <= 0) return `${path}.step: expected more than 0`
  if (!Array.isArray(node.value) || node.value.length !== 2 || !node.value.every(isNumber)) return `${path}.value: expected [low, high]`
  const [low, high] = node.value
  if (low < node.min || high > node.max) return `${path}.value: expected numbers from ${node.min} to ${node.max}`
  if (low > high) return `${path}.value: expected low no more than high`
  if (node.unit !== undefined && typeof node.unit !== 'string') return `${path}.unit: expected a string`
  ctx.inputs.set(node.id, [low, high])
  return undefined
}

function checkRating(node, path, ctx) {
  const idError = checkInputId(node, path, ctx)
  if (idError !== undefined) return idError
  const max = node.max ?? 5
  if (!Number.isInteger(max) || max < 2 || max > 10) return `${path}.max: expected a whole number from 2 to 10`
  if (!isNumber(node.value)) return `${path}.value: expected a number`
  if (node.value < 0 || node.value > max) return `${path}.value: expected a number from 0 to ${max}`
  ctx.inputs.set(node.id, node.value)
  return undefined
}

function checkDate(node, path, ctx) {
  const idError = checkInputId(node, path, ctx)
  if (idError !== undefined) return idError
  for (const key of ['min', 'max']) {
    if (node[key] !== undefined && !isIsoDate(node[key])) return `${path}.${key}: expected an ISO date (YYYY-MM-DD)`
  }
  if (node.min !== undefined && node.max !== undefined && node.min > node.max) return `${path}.max: expected a date on or after min (${node.min})`
  const range = Array.isArray(node.value)
  if (range) {
    if (node.value.length !== 2 || !node.value.every(isIsoDate)) return `${path}.value: expected [start, end] ISO dates`
    if (node.value[0] > node.value[1]) return `${path}.value: expected start on or before end`
  } else if (!isIsoDate(node.value)) return `${path}.value: expected an ISO date (YYYY-MM-DD)`
  for (const date of range ? node.value : [node.value]) {
    if (node.min !== undefined && date < node.min) return `${path}.value: expected a date from ${node.min}`
    if (node.max !== undefined && date > node.max) return `${path}.value: expected a date up to ${node.max}`
  }
  ctx.inputs.set(node.id, range ? [...node.value] : node.value)
  return undefined
}

function checkLikert(node, path, ctx) {
  const idError = checkInputId(node, path, ctx)
  if (idError !== undefined) return idError
  const scale = likertScale(node)
  if (scale.length < 2 || scale.length > MAX_SCALE_POINTS) return `${path}.scale: expected 2 to ${MAX_SCALE_POINTS} scale points`
  const values = new Set()
  const labels = new Set()
  for (let index = 0; index < scale.length; index += 1) {
    const point = scale[index], at = `${path}.scale[${index}]`
    if (!isRecord(point)) return `${at}: expected a { label, value } object`
    for (const key of Object.keys(point)) {
      if (key !== 'label' && key !== 'value') return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, value`
    }
    const error = richLabel(point.label, `${at}.label`) ?? (labels.has(point.label) ? `${at}.label: duplicate label ${quoted(point.label)}` : undefined)
    if (error !== undefined) return error
    labels.add(point.label)
    if (!isNumber(point.value)) return `${at}.value: expected a number`
    if (values.has(point.value)) return `${at}.value: duplicate value ${quoted(point.value)}`
    values.add(point.value)
  }
  const questions = likertQuestions(node)
  if (questions.length < 1 || questions.length > MAX_LIKERT_QUESTIONS) return `${path}.questions: expected 1 to ${MAX_LIKERT_QUESTIONS} questions`
  const ids = new Set()
  for (let index = 0; index < questions.length; index += 1) {
    const question = questions[index], at = `${path}.questions[${index}]`
    if (!isRecord(question)) return `${at}: expected a { id, label } object`
    for (const key of Object.keys(question)) {
      if (key !== 'id' && key !== 'label') return `${at}.${key}: unknown property ${quoted(key)}; allowed: id, label`
    }
    if (!isSafeId(question.id) || ids.has(question.id)) return `${at}.id: expected a unique safe question id`
    const error = richLabel(question.label, `${at}.label`)
    if (error !== undefined) return error
    ids.add(question.id)
  }
  const answers = node.value === undefined ? {} : node.value
  if (!isRecord(answers)) return `${path}.value: expected an object of question ids to scale values`
  for (const [key, value] of Object.entries(answers)) {
    if (!ids.has(key)) return `${path}.value.${key}: unknown question; allowed: ${allowed([...ids])}`
    if (!values.has(value)) return `${path}.value.${key}: expected one of the scale values`
  }
  ctx.inputs.set(node.id, { ...answers })
  return undefined
}

function checkActions(node, path, ctx) {
  const idError = checkId(node, path, ctx)
  if (idError !== undefined) return idError
  const actions = actionsOf(node)
  if (actions.length < 1 || actions.length > MAX_ACTIONS) return `${path}.actions: expected 1 to ${MAX_ACTIONS} buttons`
  const labels = new Set()
  const values = new Set()
  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index], at = `${path}.actions[${index}]`
    if (!isRecord(action)) return `${at}: expected a { label, value?, tone? } object`
    for (const key of Object.keys(action)) {
      if (key !== 'label' && key !== 'value' && key !== 'tone') return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, value, tone`
    }
    if (typeof action.label !== 'string' || action.label.trim() === '') return `${at}.label: expected a non-empty string`
    if (labels.has(action.label)) return `${at}.label: duplicate label ${quoted(action.label)}`
    labels.add(action.label)
    const value = action.value ?? action.label
    if (!isScalar(value)) return `${at}.value: expected a string, a number or true/false`
    if (values.has(value)) return `${at}.value: duplicate value ${quoted(value)}`
    values.add(value)
    if (action.tone !== undefined && !['primary', 'secondary', 'danger'].includes(action.tone)) return `${at}.tone: expected primary, secondary or danger`
  }
  return undefined
}

function checkBadge(node, path, ctx) {
  return checkValue(node, 'text', path, ctx, 'string', { required: true })
    ?? checkValue(node, 'tone', path, ctx, BADGE_TONES)
}

function checkGauge(node, path, ctx) {
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  if (node.shape !== undefined && !['ring', 'arc'].includes(node.shape)) return `${path}.shape: expected ring or arc`
  const error = checkValue(node, 'value', path, ctx, 'number', { required: true })
    ?? checkValue(node, 'max', path, ctx, 'number')
    ?? checkValue(node, 'unit', path, ctx, 'string')
    ?? checkValue(node, 'tone', path, ctx, TONES)
    ?? checkValue(node, 'caption', path, ctx, 'string')
  if (error !== undefined) return error
  if (node.max !== undefined && !isFormula(node.max) && node.max <= 0) return `${path}.max: expected more than 0`
  return undefined
}

function checkCompare(node, path, ctx) {
  const columns = Array.isArray(node.columns) ? node.columns : []
  if (columns.length < 2 || columns.length > MAX_COMPARE_COLUMNS) return `${path}.columns: expected 2 to ${MAX_COMPARE_COLUMNS} columns`
  const labels = new Set()
  for (let index = 0; index < columns.length; index += 1) {
    const column = columns[index], at = `${path}.columns[${index}]`
    if (!isRecord(column)) return `${at}: expected a column object`
    for (const key of Object.keys(column)) {
      if (!['label', 'highlight', 'pros', 'cons', 'fit', 'recommended'].includes(key)) {
        return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, highlight, pros, cons, fit, recommended`
      }
    }
    const error = richLabel(column.label, `${at}.label`) ?? (labels.has(column.label) ? `${at}.label: duplicate label ${quoted(column.label)}` : undefined)
    if (error !== undefined) return error
    labels.add(column.label)
    for (const key of ['highlight', 'fit']) {
      if (column[key] !== undefined && (typeof column[key] !== 'string' || column[key].length > MAX_CELL)) return `${at}.${key}: expected a string of at most ${MAX_CELL} characters`
    }
    for (const key of ['pros', 'cons']) {
      const points = column[key]
      if (points === undefined) continue
      if (!Array.isArray(points) || points.length > MAX_COMPARE_POINTS) return `${at}.${key}: expected at most ${MAX_COMPARE_POINTS} points`
      for (let at2 = 0; at2 < points.length; at2 += 1) {
        if (typeof points[at2] !== 'string' || points[at2].trim() === '' || points[at2].length > MAX_CELL) return `${at}.${key}[${at2}]: expected a non-empty string`
      }
    }
    if (column.recommended !== undefined && typeof column.recommended !== 'boolean') return `${at}.recommended: expected a boolean`
  }
  return checkValue(node, 'caption', path, ctx, 'string')
}

// An image always carries the alt text its fallback shows when the load fails.
function checkImagePart(part, at) {
  if (!isRecord(part)) return `${at}: expected an object`
  for (const key of Object.keys(part)) {
    if (!['src', 'alt', 'caption', 'label', 'text'].includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: src, alt, caption, label, text`
  }
  const hasSrc = part.src !== undefined
  const hasText = part.text !== undefined
  if (!hasSrc && !hasText) return `${at}: expected src or text`
  if (hasSrc && !isTrustedImage(part.src)) return `${at}.src: expected an https address`
  if (hasSrc && (typeof part.alt !== 'string' || part.alt.trim() === '')) return `${at}.alt: expected a non-empty string with src`
  if (hasText && (typeof part.text !== 'string' || part.text.length > MAX_TEXT)) return `${at}.text: expected a string of at most ${MAX_TEXT} characters`
  for (const key of ['caption', 'label']) {
    if (part[key] !== undefined && typeof part[key] !== 'string') return `${at}.${key}: expected a string`
  }
  return undefined
}

function checkDecision(node, path, ctx) {
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  const options = Array.isArray(node.options) ? node.options : []
  if (options.length < 2 || options.length > MAX_DECISION_OPTIONS) return `${path}.options: expected 2 to ${MAX_DECISION_OPTIONS} options`
  const optionIds = new Set()
  for (let index = 0; index < options.length; index += 1) {
    const option = options[index], at = `${path}.options[${index}]`
    if (!isRecord(option)) return `${at}: expected an { id, label } object`
    for (const key of Object.keys(option)) {
      if (key !== 'id' && key !== 'label') return `${at}.${key}: unknown property ${quoted(key)}; allowed: id, label`
    }
    if (!isSafeId(option.id) || optionIds.has(option.id)) return `${at}.id: expected a unique safe option id`
    const error = richLabel(option.label, `${at}.label`)
    if (error !== undefined) return error
    optionIds.add(option.id)
  }
  const criteria = Array.isArray(node.criteria) ? node.criteria : []
  if (criteria.length < 1 || criteria.length > MAX_DECISION_CRITERIA) return `${path}.criteria: expected 1 to ${MAX_DECISION_CRITERIA} criteria`
  const criterionIds = new Set()
  for (let index = 0; index < criteria.length; index += 1) {
    const criterion = criteria[index], at = `${path}.criteria[${index}]`
    if (!isRecord(criterion)) return `${at}: expected a { id, label, weight } object`
    for (const key of Object.keys(criterion)) {
      if (key !== 'id' && key !== 'label' && key !== 'weight') return `${at}.${key}: unknown property ${quoted(key)}; allowed: id, label, weight`
    }
    if (!isSafeId(criterion.id) || criterionIds.has(criterion.id)) return `${at}.id: expected a unique safe criterion id`
    const error = richLabel(criterion.label, `${at}.label`)
      ?? (!isNumber(criterion.weight) || criterion.weight < 0 || criterion.weight > 100 ? `${at}.weight: expected a number from 0 to 100` : undefined)
    if (error !== undefined) return error
    criterionIds.add(criterion.id)
  }
  // Every option needs a score for every criterion, or a total would be a guess.
  if (!isRecord(node.scores)) return `${path}.scores: expected an object of option ids to criterion scores`
  for (const optionId of optionIds) {
    if (!Object.hasOwn(node.scores, optionId)) return `${path}.scores.${optionId}: expected a score row`
  }
  for (const [optionId, row] of Object.entries(node.scores)) {
    if (!optionIds.has(optionId)) return `${path}.scores.${optionId}: unknown option; allowed: ${allowed([...optionIds])}`
    if (!isRecord(row)) return `${path}.scores.${optionId}: expected an object of criterion ids to numbers`
    for (const criterionId of criterionIds) {
      if (!Object.hasOwn(row, criterionId)) return `${path}.scores.${optionId}.${criterionId}: expected a score`
    }
    for (const [criterionId, value] of Object.entries(row)) {
      if (!criterionIds.has(criterionId)) return `${path}.scores.${optionId}.${criterionId}: unknown criterion; allowed: ${allowed([...criterionIds])}`
      if (!isNumber(value) || Math.abs(value) > 1e6) return `${path}.scores.${optionId}.${criterionId}: expected a finite number`
    }
  }
  return checkValue(node, 'caption', path, ctx, 'string')
}

function checkImage(node, path, ctx) {
  if (!isImageSource(node.src)) return `${path}.src: expected an https address or a workspace image path`
  if (typeof node.alt !== 'string' || node.alt.trim() === '') return `${path}.alt: expected a non-empty string`
  return checkValue(node, 'caption', path, ctx, 'string')
}

function checkGallery(node, path, ctx) {
  const images = Array.isArray(node.images) ? node.images : []
  if (images.length < 1 || images.length > MAX_GALLERY_IMAGES) return `${path}.images: expected 1 to ${MAX_GALLERY_IMAGES} images`
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index], at = `${path}.images[${index}]`
    if (!isRecord(image)) return `${at}: expected an image object`
    for (const key of Object.keys(image)) {
      if (key !== 'src' && key !== 'alt' && key !== 'caption') return `${at}.${key}: unknown property ${quoted(key)}; allowed: src, alt, caption`
    }
    if (!isImageSource(image.src)) return `${at}.src: expected an https address or a workspace image path`
    if (typeof image.alt !== 'string' || image.alt.trim() === '') return `${at}.alt: expected a non-empty string`
    if (image.caption !== undefined && typeof image.caption !== 'string') return `${at}.caption: expected a string`
  }
  return checkValue(node, 'caption', path, ctx, 'string')
}

function checkBeforeAfter(node, path, ctx) {
  for (const key of ['before', 'after']) {
    if (node[key] === undefined) return `${path}.${key}: expected an image or text side`
    const error = checkImagePart(node[key], `${path}.${key}`)
    if (error !== undefined) return error
  }
  // Two pictures compare against each other, and so do two texts; mixing them
  // would leave one side of the slider unreadable.
  const picture = node.before.src !== undefined
  if (picture !== (node.after.src !== undefined)) return `${path}: give both sides a src, or both a text`
  return checkValue(node, 'caption', path, ctx, 'string')
}

function richId(node, path, ctx) {
  if (!isSafeId(node.id)) return `${path}.id: an interaction id is letters, digits and _, and starts with a letter or _`
  if (ctx.ids.has(node.id)) return `${path}.id: duplicate id ${quoted(node.id)}`
  ctx.ids.add(node.id)
  // Same guard as checkInputId: a rich node id may not take a math point's
  // derived <pointId>X/<pointId>Y binding published by an earlier node.
  if (ctx.inputs.has(node.id)) return `${path}.id: ${quoted(node.id)} collides with a math point binding`
  return undefined
}
const pair = (value) => Array.isArray(value) && value.length === 2 && value.every(isNumber) && Math.abs(value[0]) <= 1e7 && Math.abs(value[1]) <= 1e7
const richLabel = (value, at) => typeof value !== 'string' || value.trim() === '' || value.length > MAX_TEXT ? `${at}: expected a non-empty label` : undefined

function checkRichNode(node, path, ctx) {
  const idError = richId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.caption !== undefined && typeof node.caption !== 'string') return `${path}.caption: expected a string`
  if (node.type === 'math') {
    if (!Array.isArray(node.mathPoints) || node.mathPoints.length < 1 || node.mathPoints.length > 8) return `${path}.mathPoints: expected 1 to 8 points`
    const ids = new Set()
    for (let index = 0; index < node.mathPoints.length; index++) {
      const point = node.mathPoints[index], at = `${path}.mathPoints[${index}]`
      if (!isRecord(point) || !isSafeId(point.id) || ids.has(point.id)) return `${at}.id: expected a unique safe point id`
      if (Object.keys(point).some(key => !['id', 'label', 'x', 'y', 'constrain'].includes(key))) return `${at}: unknown point property`
      if (!isNumber(point.x) || !isNumber(point.y) || Math.abs(point.x) > 1e6 || Math.abs(point.y) > 1e6) return `${at}: expected finite x/y within ±1000000`
      if (point.label !== undefined && typeof point.label !== 'string') return `${at}.label: expected a string`
      if (point.constrain !== undefined && !['free', 'horizontal', 'vertical'].includes(point.constrain)) return `${at}.constrain: expected free, horizontal or vertical`
      ids.add(point.id)
      for (const key of [`${point.id}X`, `${point.id}Y`]) {
        // A derived binding may not shadow an input already bound or the math
        // node's own id; later input ids are refused in checkInputId/richId so
        // the same collision is rejected whatever order the nodes come in.
        if (ctx.inputs.has(key) || key === node.id) return `${at}: duplicate binding ${key}`
        ctx.inputs.set(key, point[key.endsWith('X') ? 'x' : 'y'])
      }
    }
    if (node.curves !== undefined && (!Array.isArray(node.curves) || node.curves.length > 4)) return `${path}.curves: expected at most 4 curves`
    for (let index = 0; index < (node.curves ?? []).length; index++) {
      const curve = node.curves[index], at = `${path}.curves[${index}]`
      if (!isRecord(curve) || Object.keys(curve).some(key => !['label', 'expression', 'parametric'].includes(key))) return `${at}: unknown curve property`
      if (curve.label !== undefined && typeof curve.label !== 'string') return `${at}.label: expected a string`
      // A curve is either y = f(x) or a parametric pair; never both, never neither.
      const hasExpression = typeof curve.expression === 'string'
      if (hasExpression === (curve.parametric !== undefined)) return `${at}: give expression, or parametric { x, y, t? }`
      if (hasExpression) {
        if (curve.expression.length > 300) return `${at}.expression: expected a bounded formula`
        const compiled = compileFormula(curve.expression)
        if (compiled.error !== undefined) return `${at}.expression: ${compiled.error}`
        // Defer identifier resolution to checkFormulas so curves can read sliders
        // placed below the plot as well as outermost `let` bindings.
        ctx.formulas.push({ source: curve.expression, path: `${at}.expression`, kind: 'curve' })
      } else {
        const parametric = curve.parametric
        if (!isRecord(parametric) || Object.keys(parametric).some(key => !['x', 'y', 't'].includes(key))) return `${at}.parametric: expected { x, y, t? }`
        for (const key of ['x', 'y']) {
          if (typeof parametric[key] !== 'string' || parametric[key].length > 300) return `${at}.parametric.${key}: expected a bounded formula`
          const compiled = compileFormula(parametric[key])
          if (compiled.error !== undefined) return `${at}.parametric.${key}: ${compiled.error}`
          ctx.formulas.push({ source: parametric[key], path: `${at}.parametric.${key}`, kind: 'parametric' })
        }
        if (parametric.t !== undefined && (!pair(parametric.t) || parametric.t[0] === parametric.t[1])) return `${at}.parametric.t: expected two distinct finite numbers`
      }
    }
    for (const key of ['domain', 'range']) if (node[key] !== undefined && (!pair(node[key]) || node[key][0] === node[key][1])) return `${path}.${key}: expected two distinct finite numbers`
    if (node.panZoom !== undefined && typeof node.panZoom !== 'boolean') return `${path}.panZoom: expected a boolean`
    if (node.vectors !== undefined) {
      if (!Array.isArray(node.vectors) || node.vectors.length > 8) return `${path}.vectors: expected at most 8 vectors`
      for (let index = 0; index < node.vectors.length; index += 1) {
        const vector = node.vectors[index], at = `${path}.vectors[${index}]`
        if (!isRecord(vector) || Object.keys(vector).some(key => !['from', 'to', 'label'].includes(key))) return `${at}: expected { from, to, label? }`
        if (!pair(vector.from) || !pair(vector.to)) return `${at}: expected [x, y] for from and to`
        if (vector.label !== undefined && typeof vector.label !== 'string') return `${at}.label: expected a string`
      }
    }
    if (node.intervals !== undefined) {
      if (!Array.isArray(node.intervals) || node.intervals.length > 8) return `${path}.intervals: expected at most 8 intervals`
      for (let index = 0; index < node.intervals.length; index += 1) {
        const interval = node.intervals[index], at = `${path}.intervals[${index}]`
        if (!isRecord(interval) || Object.keys(interval).some(key => !['from', 'to', 'label'].includes(key))) return `${at}: expected { from, to, label? }`
        if (!isNumber(interval.from) || !isNumber(interval.to) || interval.from === interval.to) return `${at}: expected two distinct finite numbers`
        if (interval.label !== undefined && typeof interval.label !== 'string') return `${at}.label: expected a string`
      }
    }
    ctx.inputs.set(node.id, mathDefaults(node))
    return undefined
  }
  if (node.type === 'calendar') {
    if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
    if (node.view !== undefined && !['week', 'month'].includes(node.view)) return `${path}.view: expected week or month`
    if (node.start !== undefined && !isIsoDate(node.start)) return `${path}.start: expected an ISO date (YYYY-MM-DD)`
    const events = Array.isArray(node.events) ? node.events : []
    if (events.length < 1 || events.length > MAX_CALENDAR_EVENTS) return `${path}.events: expected 1 to ${MAX_CALENDAR_EVENTS} events`
    const ids = new Set()
    for (let index = 0; index < events.length; index += 1) {
      const event = events[index], at = `${path}.events[${index}]`
      if (!isRecord(event)) return `${at}: expected an event object`
      for (const key of Object.keys(event)) {
        if (!['id', 'label', 'date', 'time', 'tone', 'detail'].includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: id, label, date, time, tone, detail`
      }
      if (!isSafeId(event.id) || ids.has(event.id)) return `${at}.id: expected a unique safe event id`
      const error = richLabel(event.label, `${at}.label`)
        ?? (!isIsoDate(event.date) ? `${at}.date: expected an ISO date (YYYY-MM-DD)` : undefined)
        ?? (event.time !== undefined && (typeof event.time !== 'string' || !EVENT_TIME.test(event.time)) ? `${at}.time: expected HH:MM` : undefined)
        ?? (event.detail !== undefined && typeof event.detail !== 'string' ? `${at}.detail: expected a string` : undefined)
        ?? (event.tone !== undefined && !EVENT_TONES.includes(event.tone) ? `${at}.tone: unsupported tone` : undefined)
      if (error !== undefined) return error
      ids.add(event.id)
    }
    ctx.inputs.set(node.id, '')
    return undefined
  }
  if (node.type === 'flow') {
    if (!Array.isArray(node.nodes) || node.nodes.length < 1 || node.nodes.length > 40) return `${path}.nodes: expected 1 to 40 nodes`
    const ids = new Set()
    for (let index = 0; index < node.nodes.length; index++) {
      const item = node.nodes[index], at = `${path}.nodes[${index}]`
      if (!isRecord(item) || !isSafeId(item.id) || ids.has(item.id)) return `${at}.id: expected a unique safe node id`
      if (Object.keys(item).some(key => !['id', 'label', 'detail', 'x', 'y', 'tone', 'emphasis', 'group'].includes(key))) return `${at}: unknown node property`
      const error = richLabel(item.label, `${at}.label`) ?? (item.detail !== undefined && typeof item.detail !== 'string' ? `${at}.detail: expected a string` : undefined) ?? (!isNumber(item.x) || !isNumber(item.y) ? `${at}: expected finite x/y` : undefined)
      if (error) return error
      if (item.tone !== undefined && !['neutral', 'accent', 'success', 'warn', 'bad'].includes(item.tone)) return `${at}.tone: unsupported tone`
      if (item.emphasis !== undefined && typeof item.emphasis !== 'boolean') return `${at}.emphasis: expected a boolean`
      ids.add(item.id)
    }
    if (node.edges !== undefined && (!Array.isArray(node.edges) || node.edges.length > 80)) return `${path}.edges: expected at most 80 edges`
    for (let index = 0; index < (node.edges ?? []).length; index++) {
      const edge = node.edges[index], at = `${path}.edges[${index}]`
      if (!isRecord(edge) || !isName(edge.id) || Object.keys(edge).some(key => !['id', 'source', 'target', 'label', 'tone', 'style', 'flow', 'width'].includes(key))) return `${at}: expected a safe edge object`
      if (edge.width !== undefined && (!isNumber(edge.width) || edge.width < 1 || edge.width > 6)) return `${at}.width: expected a number from 1 to 6`
      if (!ids.has(edge.source) || !ids.has(edge.target) || edge.source === edge.target) return `${at}: source and target must be distinct declared nodes`
      if (edge.label !== undefined && typeof edge.label !== 'string') return `${at}.label: expected a string`
      if (edge.tone !== undefined && !['neutral', 'accent', 'success', 'warn', 'bad'].includes(edge.tone)) return `${at}.tone: unsupported tone`
      if (edge.style !== undefined && !['solid', 'dashed', 'dotted'].includes(edge.style)) return `${at}.style: expected solid, dashed or dotted`
      if (edge.flow !== undefined && !['forward', 'reverse', 'none'].includes(edge.flow)) return `${at}.flow: expected forward, reverse or none`
    }
    if (node.direction !== undefined && !['LR', 'TB'].includes(node.direction)) return `${path}.direction: expected LR or TB`
    if (node.groups !== undefined) {
      if (!Array.isArray(node.groups) || node.groups.length > 8) return `${path}.groups: expected at most 8 groups`
      const groupIds = new Set()
      const owned = new Set()
      for (let index = 0; index < node.groups.length; index += 1) {
        const group = node.groups[index], at = `${path}.groups[${index}]`
        if (!isRecord(group) || !isSafeId(group.id) || groupIds.has(group.id) || ids.has(group.id)) return `${at}.id: expected a unique safe group id that is not a node id`
        if (Object.keys(group).some(key => !['id', 'label', 'nodes', 'x', 'y', 'width', 'height'].includes(key))) return `${at}: unknown group property`
        if (group.label !== undefined && typeof group.label !== 'string') return `${at}.label: expected a string`
        if (group.nodes !== undefined && (!Array.isArray(group.nodes) || group.nodes.some(id => typeof id !== 'string' || !ids.has(id)))) return `${at}.nodes: expected declared node ids`
        for (const id of group.nodes ?? []) {
          if (owned.has(id)) return `${at}.nodes: ${quoted(id)} is already in another group`
          owned.add(id)
        }
        groupIds.add(group.id)
      }
      for (const item of node.nodes) {
        if (item.group !== undefined && (typeof item.group !== 'string' || !groupIds.has(item.group))) return `${path}.nodes: ${quoted(item.group)} is not a declared group`
      }
    } else {
      for (const item of node.nodes) if (item.group !== undefined) return `${path}.nodes: declare groups before assigning a node to one`
    }
    ctx.inputs.set(node.id, '')
    return undefined
  }
  if (node.type === 'explore') {
    if (!Array.isArray(node.data) || node.data.length < 1 || node.data.length > 200) return `${path}.data: expected 1 to 200 inline records`
    for (const key of ['xKey', 'yKey']) if (!isSafeId(node[key])) return `${path}.${key}: expected a safe field name`
    if (node.colorKey !== undefined && !isSafeId(node.colorKey)) return `${path}.colorKey: expected a safe field name`
    if (node.select !== undefined && !['point', 'interval'].includes(node.select)) return `${path}.select: expected point or interval`
    for (let index = 0; index < node.data.length; index++) {
      const row = node.data[index]
      if (!isRecord(row) || Object.keys(row).some(key => !isSafeId(key)) || Object.keys(row).length > 12) return `${path}.data[${index}]: expected a bounded flat record`
      for (const key of ['xKey', 'yKey']) if (!isNumber(row[node[key]]) || Math.abs(row[node[key]]) > 1e12) return `${path}.data[${index}].${node[key]}: expected a finite number`
      if (node.colorKey !== undefined && !isScalar(row[node.colorKey])) return `${path}.data[${index}].${node.colorKey}: expected a scalar category`
      if (Object.values(row).some(value => !isScalar(value) || typeof value === 'string' && value.length > MAX_CELL)) return `${path}.data[${index}]: cells must be bounded scalars`
    }
    // An omitted select means point, as exploreMeta on the client resolves it.
    ctx.inputs.set(node.id, node.select === 'interval' ? {} : [])
    return undefined
  }
  if (!Array.isArray(node.locations) || node.locations.length < 1 || node.locations.length > 60) return `${path}.locations: expected 1 to 60 locations`
  const ids = new Set()
  for (let index = 0; index < node.locations.length; index++) {
    const location = node.locations[index], at = `${path}.locations[${index}]`
    if (!isRecord(location) || !isSafeId(location.id) || ids.has(location.id)) return `${at}.id: expected a unique safe location id`
    if (Object.keys(location).some(key => !['id', 'label', 'detail', 'coordinates'].includes(key))) return `${at}: unknown location property`
    const error = richLabel(location.label, `${at}.label`) ?? (location.detail !== undefined && typeof location.detail !== 'string' ? `${at}.detail: expected a string` : undefined) ?? (!pair(location.coordinates) || Math.abs(location.coordinates[0]) > 180 || Math.abs(location.coordinates[1]) > 90 ? `${at}.coordinates: expected [longitude, latitude]` : undefined)
    if (error) return error
    ids.add(location.id)
  }
  if (node.center !== undefined && (!pair(node.center) || Math.abs(node.center[0]) > 180 || Math.abs(node.center[1]) > 90)) return `${path}.center: expected [longitude, latitude]`
  if (node.zoom !== undefined && (!isNumber(node.zoom) || node.zoom < 0 || node.zoom > 22)) return `${path}.zoom: expected a number from 0 to 22`
  if (node.routes !== undefined && (!Array.isArray(node.routes) || node.routes.length > 8)) return `${path}.routes: expected at most 8 routes`
  for (let index = 0; index < (node.routes ?? []).length; index++) {
    const route = node.routes[index]
    if (!isRecord(route) || Object.keys(route).some(key => !['label', 'coordinates'].includes(key)) || !Array.isArray(route.coordinates) || route.coordinates.length < 2 || route.coordinates.length > 200) return `${path}.routes[${index}]: expected a route with 2 to 200 coordinates`
    if (route.coordinates.some(point => !pair(point) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90)) return `${path}.routes[${index}]: invalid coordinates`
  }
  ctx.inputs.set(node.id, '')
  return undefined
}

function checkOptions(node, path, ctx) {
  const idError = checkId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.multi !== undefined && typeof node.multi !== 'boolean') return `${path}.multi: expected a boolean`
  if (node.allowCustom !== undefined && typeof node.allowCustom !== 'boolean') return `${path}.allowCustom: expected a boolean`
  if (node.customPlaceholder !== undefined) {
    if (typeof node.customPlaceholder !== 'string') return `${path}.customPlaceholder: expected a string`
    if (node.customPlaceholder.length > MAX_TEXT) return `${path}.customPlaceholder: ${node.customPlaceholder.length} characters exceeds the limit of ${MAX_TEXT}`
  }
  if (!Array.isArray(node.options)) return `${path}.options: expected an array of 1 to ${MAX_OPTIONS} options`
  if (node.options.length < 1 || node.options.length > MAX_OPTIONS) return `${path}.options: expected 1 to ${MAX_OPTIONS} options; got ${node.options.length}`
  const labels = new Set()
  for (let index = 0; index < node.options.length; index += 1) {
    const option = node.options[index]
    const at = `${path}.options[${index}]`
    if (!isRecord(option)) return `${at}: expected an option object`
    for (const key of Object.keys(option)) {
      if (key !== 'label' && key !== 'description') return `${at}.${key}: unknown property ${quoted(key)}; allowed: label, description`
    }
    if (typeof option.label !== 'string' || option.label.trim() === '') return `${at}.label: expected a non-empty string`
    if (labels.has(option.label)) return `${at}.label: duplicate label ${quoted(option.label)}`
    labels.add(option.label)
    if (option.description !== undefined && typeof option.description !== 'string') return `${at}.description: expected a string`
  }
  return undefined
}

function checkConfirm(node, path, ctx) {
  const idError = checkId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.confirmLabel !== undefined && typeof node.confirmLabel !== 'string') return `${path}.confirmLabel: expected a string`
  if (node.cancelLabel !== undefined && typeof node.cancelLabel !== 'string') return `${path}.cancelLabel: expected a string`
  return undefined
}

function checkForm(node, path, ctx) {
  const idError = checkId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.submitLabel !== undefined && typeof node.submitLabel !== 'string') return `${path}.submitLabel: expected a string`
  if (node.cancelLabel !== undefined && typeof node.cancelLabel !== 'string') return `${path}.cancelLabel: expected a string`
  if (!Array.isArray(node.fields)) return `${path}.fields: expected an array of at most ${MAX_FIELDS} fields`
  if (node.fields.length > MAX_FIELDS) return `${path}.fields: ${node.fields.length} fields exceeds the limit of ${MAX_FIELDS}`
  const seen = new Set()
  for (let index = 0; index < node.fields.length; index += 1) {
    const field = node.fields[index]
    const at = `${path}.fields[${index}]`
    if (!isRecord(field)) return `${at}: expected a field object`
    for (const key of Object.keys(field)) {
      if (!FIELD_PROPS.includes(key)) return `${at}.${key}: unknown property ${quoted(key)}; allowed: ${allowed(FIELD_PROPS)}`
    }
    if (typeof field.id !== 'string' || field.id === '') return `${at}.id: expected a non-empty string`
    if (field.id === '__proto__') return `${at}.id: "__proto__" cannot be an id`
    if (seen.has(field.id)) return `${at}.id: duplicate field id ${quoted(field.id)}`
    seen.add(field.id)
    if (typeof field.label !== 'string') return `${at}.label: expected a string`
    if (field.placeholder !== undefined && typeof field.placeholder !== 'string') return `${at}.placeholder: expected a string`
    if (field.value !== undefined) {
      // The value is the text the field starts with; it stays a string end to
      // end (normalizeView keeps a fields[].value literal unsourced as text).
      if (typeof field.value !== 'string') return `${at}.value: expected a string`
      if (field.value.length > MAX_TEXT) return `${at}.value: ${field.value.length} characters exceeds the limit of ${MAX_TEXT}`
    }
    if (field.multiline !== undefined && typeof field.multiline !== 'boolean') return `${at}.multiline: expected a boolean`
    if (field.readOnly !== undefined && typeof field.readOnly !== 'boolean') return `${at}.readOnly: expected a boolean`
  }
  return undefined
}

function checkSubmit(node, path, ctx) {
  const idError = checkId(node, path, ctx)
  if (idError !== undefined) return idError
  if (node.label !== undefined && typeof node.label !== 'string') return `${path}.label: expected a string`
  return undefined
}

function checkId(node, path, ctx) {
  if (typeof node.id !== 'string' || node.id === '') return `${path}.id: expected a non-empty string`
  // A `__proto__` id would write through to a plain object's prototype where the
  // answer is kept, losing it silently.
  if (node.id === '__proto__') return `${path}.id: "__proto__" cannot be an id`
  if (ctx.ids.has(node.id)) return `${path}.id: duplicate id ${quoted(node.id)}`
  ctx.ids.add(node.id)
  return undefined
}

// Every formula parses, reads only inputs and names the view defines, and gives the
// right kind of value with the inputs as the Bot set them.
function checkFormulas(ctx) {
  const userNames = [...ctx.inputs.keys(), ...ctx.lets.keys()]
  const known = new Set([...userNames, ...MATH_CONSTANTS.keys()])
  const lets = new Map()
  for (const [name, entry] of ctx.lets) {
    if (ctx.inputs.has(name)) return `${entry.path}: ${quoted(name)} is already an input id`
    const compiled = compileFormula(entry.source)
    if (compiled.error !== undefined) return `${entry.path}: ${compiled.error}`
    const unknown = compiled.names.find(item => !known.has(item))
    if (unknown !== undefined) return `${entry.path}: unknown name ${quoted(unknown)}; known: ${allowed(userNames) || '(none)'}`
    lets.set(name, compiled.tree)
  }
  const lookup = createScope(ctx.inputs, lets)
  for (const [name, entry] of ctx.lets) {
    const result = evaluate(lets.get(name), lookup)
    if (result.error !== undefined) return `${entry.path}: ${result.error}`
  }
  for (const formula of ctx.formulas) {
    const compiled = compileFormula(formula.source)
    if (compiled.error !== undefined) return `${formula.path}: ${compiled.error}`
    if (formula.kind === 'curve' || formula.kind === 'parametric') {
      // A curve reads the running variable and nothing else it did not declare.
      const free = formula.kind === 'curve' ? 'x' : 't'
      const unknown = compiled.names.find(item => item !== free && !known.has(item))
      if (unknown !== undefined) return `${formula.path}: unknown name ${quoted(unknown)}; known: ${allowed([free, ...userNames])}`
      continue
    }
    const unknown = compiled.names.find(item => !known.has(item))
    if (unknown !== undefined) return `${formula.path}: unknown name ${quoted(unknown)}; known: ${allowed(userNames) || '(none)'}`
    const result = evaluate(compiled.tree, lookup)
    if (result.error !== undefined) return `${formula.path}: ${result.error}`
    const problem = kindProblem(result.value, formula.kind)
    if (problem !== undefined) return `${formula.path}: the formula gives ${quoted(result.value)}; ${problem}`
    if (formula.nonNegative === true && isNumber(result.value) && result.value < 0) return `${formula.path}: the formula gives ${quoted(result.value)}; expected a number from 0 up`
  }
  return undefined
}

function kindProblem(value, kind) {
  if (kind === 'number') return isNumber(value) ? undefined : 'expected a number'
  if (Array.isArray(kind)) return kind.includes(value) ? undefined : `expected one of ${allowed(kind)}`
  if (kind === 'string') return isScalar(value) ? undefined : 'expected text'
  return isScalar(value) ? undefined : 'expected a string or a number'
}

function cellText(value) {
  if (typeof value === 'string') return value
  const text = JSON.stringify(value)
  return typeof text === 'string' ? text : ''
}

// -------------------------------------------------------------------------
// Working a blueprint out: the client draws with these, the summary reads them.

const compiled = new WeakMap()
const treeOf = (formula) => {
  let entry = compiled.get(formula)
  if (entry === undefined) {
    entry = compileFormula(formula['='])
    compiled.set(formula, entry)
  }
  return entry
}

export const choiceValue = option => option?.value ?? option?.label

/** A node whose children belong to the view: a layout or a batch-two container. */
function isContainerNode(node) {
  if (!isRecord(node) || typeof node.type !== 'string') return false
  const canonical = CANONICAL_TYPE.get(node.type.trim().toLowerCase())
  return canonical !== undefined && CONTAINER_TYPES.has(canonical)
}

function walk(node, visit) {
  if (!isRecord(node)) return
  visit(node)
  if (isContainerNode(node) && Array.isArray(node.children)) for (const child of node.children) walk(child, visit)
}

export function viewInputs(view) {
  const found = []
  walk(view, (node) => { if (INPUTS.has(node.type)) found.push(node) })
  return found
}

export function inputDefault(node) {
  if (node.type === 'toggle') return node.value === true
  if (node.type === 'choice') return node.multi === true ? (Array.isArray(node.value) ? [...node.value] : []) : (node.value ?? choiceValue(Array.isArray(node.options) ? node.options[0] : undefined))
  if (node.type === 'math') return mathDefaults(node)
  if (node.type === 'explore') return node.select === 'interval' ? {} : []
  if (node.type === 'flow' || node.type === 'map' || node.type === 'calendar') return ''
  if (node.type === 'input') return typeof node.value === 'string' ? node.value : ''
  if (node.type === 'rank') return Array.isArray(node.value) ? [...node.value] : rankItems(node).map(item => item?.id)
  if (node.type === 'range') return Array.isArray(node.value) ? [node.value[0], node.value[1]] : [node.min, node.max]
  if (node.type === 'date') return Array.isArray(node.value) ? [...node.value] : node.value
  if (node.type === 'likert') return isRecord(node.value) ? { ...node.value } : {}
  return node.value
}

export function mathDefaults(node) {
  return Object.fromEntries((node.mathPoints ?? []).map(point => [point.id, [point.x, point.y]]))
}

// Component ids expose small JSON values, not library event objects. Math
// coordinates also appear as <pointId>X/<pointId>Y so existing formulas can use them.
export function viewBindings(view) {
  const bindings = []
  for (const node of viewInputs(view)) {
    if (node.type === 'math') for (const point of node.mathPoints ?? []) {
      bindings.push({ id: `${point.id}X`, value: undefined, kind: 'math', node }, { id: `${point.id}Y`, value: undefined, kind: 'math', node })
    }
    bindings.push({ id: node.id, value: undefined, kind: node.type, node })
  }
  return bindings
}

export const hasInputs = view => viewInputs(view).length > 0

// The values a view's formulas read: each input's default unless `values` sets it.
export function viewScope(view, values = {}) {
  const inputs = new Map()
  for (const binding of viewBindings(view)) {
    const { id, node } = binding
    if (binding.kind === 'math' && id !== node.id) {
      const point = node.mathPoints.find(item => `${item.id}X` === id || `${item.id}Y` === id)
      const sent = isRecord(values[node.id]) ? values[node.id][point.id] : undefined
      const coordinate = Array.isArray(sent) ? sent[id.endsWith('X') ? 0 : 1] : point[id.endsWith('X') ? 'x' : 'y']
      inputs.set(id, coordinate)
    } else inputs.set(id, Object.hasOwn(values, id) ? values[id] : inputDefault(node))
  }
  const lets = new Map()
  for (const [name, source] of Object.entries(isRecord(view?.let) ? view.let : {})) {
    const entry = compileFormula(source)
    if (entry.tree !== undefined) lets.set(name, entry.tree)
  }
  return createScope(inputs, lets)
}

// A property's value: the literal, or the formula worked out. A formula that fails
// with these inputs gives `fallback`.
export function resolve(value, lookup, fallback = undefined) {
  if (!isFormula(value)) return value
  const entry = treeOf(value)
  if (entry.tree === undefined) return fallback
  const result = evaluate(entry.tree, lookup)
  return result.error === undefined ? result.value : fallback
}

export const asText = value => (value === undefined || value === null ? '' : show(value))

// -------------------------------------------------------------------------
// Summaries

function clip(text) {
  const flat = String(text).replace(/\s+/g, ' ').trim()
  return flat.length <= SUMMARY_PART ? flat : flat.slice(0, SUMMARY_PART)
}

const lineCount = value => (typeof value === 'string' && value !== '' ? value.split('\n').length : 0)
const choiceLabel = (node, value) => (Array.isArray(node.options) ? node.options : []).find(option => choiceValue(option) === value)?.label ?? asText(value)

export function richSelectionSummary(node, value) {
  if (node.type === 'math') return Object.fromEntries((node.mathPoints ?? []).map(point => [point.id, value?.[point.id] ?? [point.x, point.y]]))
  if (node.type === 'flow') return { selected: (node.nodes ?? []).find(item => item.id === value)?.label ?? '' }
  if (node.type === 'map') return { selected: (node.locations ?? []).find(item => item.id === value)?.label ?? '' }
  if (node.type === 'calendar') return { selected: (node.events ?? []).find(item => item.id === value)?.label ?? '' }
  if (node.type === 'explore') return { selected: value }
  return { value }
}

function inputText(node, value) {
  if (node.type === 'toggle') return value === true ? 'on' : 'off'
  // A one-line summary: a multiline answer keeps its words, not its breaks.
  if (node.type === 'input') return String(value ?? '').replace(/\s+/g, ' ').trim()
  if (node.type === 'rank') {
    const byId = new Map(rankItems(node).map(item => [item?.id, item]))
    return (Array.isArray(value) ? value : []).map(id => byId.get(id)?.label ?? asText(id)).join(' > ')
  }
  if (node.type === 'range') {
    const [low, high] = Array.isArray(value) ? value : []
    return `${asText(low)}–${asText(high)}${node.unit ? ` ${node.unit}` : ''}`
  }
  if (node.type === 'rating') return `${asText(value)} / ${node.max ?? 5}`
  if (node.type === 'date') return Array.isArray(value) ? value.map(asText).join('–') : asText(value)
  if (node.type === 'likert') {
    const byId = new Map(likertQuestions(node).map(question => [question?.id, question]))
    return Object.entries(isRecord(value) ? value : {}).map(([key, picked]) => `${byId.get(key)?.label ?? key}=${asText(picked)}`).join(', ')
  }
  if (node.type === 'choice') return node.multi === true ? (Array.isArray(value) && value.length > 0 ? value.map(item => choiceLabel(node, item)).join(', ') : 'None') : choiceLabel(node, value)
  if (node.type === 'math') return (node.mathPoints ?? []).map(point => `${point.label || point.id}=(${Array.isArray(value?.[point.id]) ? value[point.id].map(asText).join(', ') : 'unset'})`).join(', ')
  if (node.type === 'flow') return (node.nodes ?? []).find(item => item.id === value)?.label || 'No selection'
  if (node.type === 'map') return (node.locations ?? []).find(item => item.id === value)?.label || 'No selection'
  if (node.type === 'calendar') return (node.events ?? []).find(item => item.id === value)?.label || 'No selection'
  if (node.type === 'explore') return node.select === 'interval'
    ? (isRecord(value) ? Object.entries(value).map(([key, range]) => `${key}=${Array.isArray(range) ? range.map(asText).join('–') : asText(range)}`).join(', ') : 'No selection')
    : `${Array.isArray(value) ? value.length : 0} selected`
  return `${asText(value)}${node.unit ? ` ${node.unit}` : ''}`
}

function progressPercent(node, lookup) {
  if (node.percent !== undefined) return Number(resolve(node.percent, lookup, 0))
  const max = Number(resolve(node.max, lookup, 0))
  return max > 0 ? (Number(resolve(node.value, lookup, 0)) / max) * 100 : 0
}

function gaugePercent(node, lookup) {
  const max = Number(resolve(node.max ?? 100, lookup, 100))
  const percent = max > 0 ? (Number(resolve(node.value, lookup, 0)) / max) * 100 : 0
  return Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
}

function componentSummary(node, lookup) {
  const value = item => asText(resolve(item, lookup, ''))
  switch (node.type) {
    case 'text': return `text: ${value(node.text)}`
    case 'metric': return `metric: ${node.label}=${value(node.value)}`
    case 'table': return `table: ${(Array.isArray(node.columns) ? node.columns : []).map(column => column?.label ?? column?.key ?? '').filter(Boolean).join('/')}`
    case 'chart': {
      if (node.kind === 'boxplot') return `chart: ${(Array.isArray(node.boxes) ? node.boxes : []).map(box => box?.label).filter(Boolean).join('/')}`
      if (node.kind === 'sankey') return `chart: ${(Array.isArray(node.links) ? node.links : []).map(link => `${link?.source}>${link?.target}`).join('/')}`
      if (node.kind === 'gantt') return `chart: ${(Array.isArray(node.tasks) ? node.tasks : []).map(task => task?.label).filter(Boolean).join('/')}`
      const series = Array.isArray(node.series) ? node.series[0] : undefined
      const values = Array.isArray(series?.values) ? series.values : []
      const unit = node.unit ? ` ${node.unit}` : ''
      return `chart: ${(Array.isArray(node.categories) ? node.categories : []).map((label, index) => `${label}=${value(values[index])}${unit}`).join(', ')}`
    }
    case 'progress': return `progress: ${node.label ? `${node.label} ` : ''}${Math.round(progressPercent(node, lookup))}%`
    case 'callout': return `callout: ${value(node.text)}`
    case 'sources': return `sources: ${(Array.isArray(node.items) ? node.items : []).map(item => item?.label).filter(Boolean).join('/')}`
    case 'steps': return `steps: ${(Array.isArray(node.items) ? node.items : []).map(item => item?.label).filter(Boolean).join('/')}`
    case 'slider': case 'number': case 'choice': case 'toggle': case 'math': case 'flow': case 'explore': case 'map': case 'calendar':
    case 'input': case 'rank': case 'range': case 'rating': case 'date': case 'likert': return `${node.type}: ${node.label || node.id}=${inputText(node, inputDefault(node))}`
    case 'actions': return `actions: ${actionsOf(node).map(action => action?.label).filter(Boolean).join('/')}`
    case 'badge': return `badge: ${value(node.text)}`
    case 'gauge': return `gauge: ${node.label ? `${node.label} ` : ''}${Math.round(gaugePercent(node, lookup))}%`
    case 'compare': return `compare: ${(Array.isArray(node.columns) ? node.columns : []).map(column => column?.label).filter(Boolean).join(' vs ')}`
    case 'decision': return `decision: ${(Array.isArray(node.options) ? node.options : []).map(option => option?.label).filter(Boolean).join('/')}`
    case 'image': return `image: ${node.alt ?? ''}`
    case 'gallery': return `gallery: ${(Array.isArray(node.images) ? node.images : []).length} images`
    case 'beforeAfter': return `beforeAfter: ${node.before?.label ?? 'before'} / ${node.after?.label ?? 'after'}`
    case 'tabs': case 'accordion': return `${node.type}: ${(Array.isArray(node.children) ? node.children : []).map(child => child?.label).filter(Boolean).join('/')}`
    case 'grid': return `grid: ${node.cols ?? 2} columns`
    case 'suggestions': return `suggestions: ${suggestionsOf(node).map(item => item?.label).filter(Boolean).join('/')}`
    case 'timeline': return `timeline: ${(Array.isArray(node.items) ? node.items : []).map(item => item?.label).filter(Boolean).join('/')}`
    case 'tree': return `tree: ${(Array.isArray(node.items) ? node.items : []).map(item => item?.label).filter(Boolean).join('/')}`
    case 'kanban': return `kanban: ${(Array.isArray(node.columns) ? node.columns : []).map(column => column?.label).filter(Boolean).join('/')}`
    case 'diff': return `diff: ${lineCount(node.original)} to ${lineCount(node.modified)} lines`
    case 'entity': return `entity: ${node.label ?? ''}`
    case 'mermaid': return `mermaid: ${typeof node.code === 'string' ? node.code.split('\n')[0] : ''}`
    case 'quiz': return `quiz: ${(Array.isArray(node.questions) ? node.questions : []).length} questions`
    case 'flashcard': return `flashcard: ${(Array.isArray(node.cards) ? node.cards : []).length} cards`
    case 'stepper': return `stepper: ${(Array.isArray(node.items) ? node.items : []).map(item => item?.label).filter(Boolean).join('/')}`
    case 'options': return `options: ${(Array.isArray(node.options) ? node.options : []).map(option => option?.label).filter(Boolean).join('/')}`
    case 'confirm': return 'confirm'
    case 'form': return `form: ${(Array.isArray(node.fields) ? node.fields : []).map(field => field?.label ?? field?.id).filter(Boolean).join('/')}`
    case 'submit': return `submit: ${node.label ?? 'Send'}`
    default: return undefined
  }
}

// One line for a handoff or a checkpoint. Containers add nothing of their own;
// each component keeps one short phrase, and the line stops after a few. Formulas
// show what they give with the inputs as the Bot set them.
export function viewSummary(view) {
  const parts = []
  const lookup = viewScope(view)
  const visit = (node) => {
    if (parts.length >= SUMMARY_COUNT || !isRecord(node)) return
    const line = componentSummary(node, lookup)
    if (line !== undefined) parts.push(clip(line))
    if (parts.length >= SUMMARY_COUNT || !isContainerNode(node) || !Array.isArray(node.children)) return
    for (const child of node.children) visit(child)
  }
  visit(view)
  return parts.join('; ')
}

// The inputs of an answer as `Label=value` pairs, for the Bot's history.
export function inputsSummary(view, inputs) {
  if (!isRecord(inputs)) return ''
  return viewInputs(view)
    .filter(node => Object.hasOwn(inputs, node.id))
    .map(node => `${node.label || node.id}=${inputText(node, inputs[node.id])}`)
    .join('; ')
}

export function answersSummary(view, inputs) {
  if (!isRecord(inputs)) return ''
  return viewInputs(view)
    .filter(node => ['math', 'flow', 'explore', 'map', 'calendar'].includes(node.type) && Object.hasOwn(inputs, node.id))
    .map(node => ({ id: node.id, ...richSelectionSummary(node, inputs[node.id]) }))
}

// -------------------------------------------------------------------------
// Answers

function interactiveNodes(node, found = []) {
  walk(node, (item) => { if (INTERACTIVE.has(item.type)) found.push(item) })
  return found
}

// `action` is the id of the component the user submitted. One submit settles
// the whole card, so only that component's values are kept, plus the inputs'
// values when the view has inputs.
export function validateViewAnswer(view, action, values) {
  const nodes = interactiveNodes(view)
  if (typeof action !== 'string' || action === '') return { error: `action: expected an interactive component id; allowed: ${allowed(nodes.map(node => node.id))}` }
  const node = nodes.find(item => item.id === action)
  if (node === undefined) return { error: `action: no interactive component with id ${quoted(action)}; allowed: ${allowed(nodes.map(item => item.id))}` }
  if (!isRecord(values)) return { error: 'values: expected an object' }
  const inputs = validateInputs(view, values.inputs)
  if (inputs.error !== undefined) return inputs
  const extra = inputs.inputs === undefined ? {} : { inputs: inputs.inputs }
  if (node.type === 'submit' || node.type === 'wizard') return { ...extra }
  const own = node.type === 'options' ? validateOptions(node, values)
    : node.type === 'confirm' ? validateConfirm(values)
      : node.type === 'actions' ? validateActions(node, values)
        : node.type === 'suggestions' ? validateSuggestions(node, values)
          : node.type === 'quiz' ? validateQuiz(node, values)
            : node.type === 'flashcard' ? validateFlashcard(node, values)
              : node.type === 'stepper' ? validateStepper(node, values)
                : validateForm(node, values)
  return own.error === undefined ? { ...own, ...extra } : own
}

function validateRichInput(node, value, at) {
  if (node.type === 'flow') {
    if (value !== '' && !(node.nodes ?? []).some(item => item.id === value)) return `${at}: expected a declared node id or an empty selection`
  }
  if (node.type === 'map') {
    if (value !== '' && !(node.locations ?? []).some(item => item.id === value)) return `${at}: expected a declared location id or an empty selection`
  }
  if (node.type === 'calendar') {
    if (value !== '' && !(node.events ?? []).some(item => item.id === value)) return `${at}: expected a declared event id or an empty selection`
  }
  if (node.type === 'math') {
    if (!isRecord(value)) return `${at}: expected point coordinates`
    const ids = (node.mathPoints ?? []).map(point => point.id)
    if (Object.keys(value).some(key => !ids.includes(key))) return `${at}: unknown point`
    for (const point of node.mathPoints ?? []) {
      if (!pair(value[point.id]) || Math.abs(value[point.id][0]) > 1e6 || Math.abs(value[point.id][1]) > 1e6) return `${at}.${point.id}: expected finite [x, y] within ±1000000`
    }
  }
  if (node.type === 'explore') {
    if (node.select !== 'interval') {
      // Point values are categories: the client picks on colorKey when the view
      // declares one, else on xKey — so the answer must be a value a row has.
      const category = node.colorKey ?? node.xKey
      if (!Array.isArray(value) || value.length > node.data.length || value.some(item => !isScalar(item) || !node.data.some(row => row[category] === item))) return `${at}: expected declared category values`
      if (new Set(value).size !== value.length) return `${at}: duplicate selection`
    } else {
      // Interval keys are the real field names only; the literal 'xKey'/'yKey'
      // the old check admitted never reach the client.
      if (!isRecord(value) || Object.keys(value).some(key => key !== node.xKey && key !== node.yKey)) return `${at}: expected a bounded interval`
      for (const [key, range] of Object.entries(value)) {
        if (!Array.isArray(range) || range.length !== 2 || !range.every(isNumber) || range[0] > range[1]) return `${at}.${key}: expected an ordered numeric range`
      }
    }
  }
  return undefined
}

// The batch-two local inputs: each returns the value the answer keeps.
function validateBatchInput(node, value, at) {
  switch (node.type) {
    case 'input': {
      if (typeof value !== 'string') return { error: `${at}: expected a string` }
      if (value.length > MAX_TEXT) return { error: `${at}: ${value.length} characters exceeds the limit of ${MAX_TEXT}` }
      if (node.maxLength !== undefined && value.length > node.maxLength) return { error: `${at}: ${value.length} characters exceeds maxLength ${node.maxLength}` }
      // A read-only input answers what the card declared, not what was sent.
      return { has: true, value: node.readOnly === true ? (typeof node.value === 'string' ? node.value : '') : value }
    }
    case 'rank': {
      const ids = rankItems(node).map(item => item?.id)
      if (!Array.isArray(value) || value.length !== ids.length || new Set(value).size !== ids.length || value.some(id => !ids.includes(id))) {
        return { error: `${at}: expected every item id exactly once` }
      }
      return { has: true, value: [...value] }
    }
    case 'range': {
      if (!Array.isArray(value) || value.length !== 2 || !value.every(isNumber)) return { error: `${at}: expected [low, high]` }
      if (value[0] < node.min || value[1] > node.max) return { error: `${at}: expected numbers from ${node.min} to ${node.max}` }
      if (value[0] > value[1]) return { error: `${at}: expected low no more than high` }
      return { has: true, value: [value[0], value[1]] }
    }
    case 'rating': {
      const max = node.max ?? 5
      if (!isNumber(value)) return { error: `${at}: expected a number` }
      if (value < 0 || value > max) return { error: `${at}: expected a number from 0 to ${max}` }
      return { has: true, value }
    }
    case 'date': {
      const range = Array.isArray(node.value)
      if (range) {
        if (!Array.isArray(value) || value.length !== 2 || !value.every(isIsoDate)) return { error: `${at}: expected [start, end] ISO dates` }
        if (value[0] > value[1]) return { error: `${at}: expected start on or before end` }
      } else if (!isIsoDate(value)) return { error: `${at}: expected an ISO date (YYYY-MM-DD)` }
      for (const date of range ? value : [value]) {
        if (node.min !== undefined && date < node.min) return { error: `${at}: expected a date from ${node.min}` }
        if (node.max !== undefined && date > node.max) return { error: `${at}: expected a date up to ${node.max}` }
      }
      return { has: true, value: range ? [value[0], value[1]] : value }
    }
    case 'likert': {
      const questions = likertQuestions(node).map(question => question?.id)
      const scale = new Set(likertScale(node).map(point => point?.value))
      if (!isRecord(value)) return { error: `${at}: expected an object of question ids to scale values` }
      const answers = {}
      for (const [key, picked] of Object.entries(value)) {
        if (!questions.includes(key)) return { error: `${at}.${key}: unknown question; allowed: ${allowed(questions)}` }
        if (!scale.has(picked)) return { error: `${at}.${key}: expected one of the scale values` }
        setOwn(answers, key, picked)
      }
      return { has: true, value: answers }
    }
    default: return {}
  }
}

// A follow-up chip answers with the text the composer receives, so the answer
// carries that text rather than the chip's label.
function validateSuggestions(node, values) {
  const declared = suggestionsOf(node).map(item => (isRecord(item) ? (typeof item.prompt === 'string' ? item.prompt : item.label) : undefined))
  if (typeof values.chosen !== 'string') return { error: 'values.chosen: expected the text of a declared follow-up' }
  if (!declared.includes(values.chosen)) return { error: `values.chosen: expected one of ${declared.map(quoted).join(', ')}` }
  return { chosen: values.chosen }
}

// A quiz answers with one picked value per answered question.
function validateQuiz(node, values) {
  const questions = Array.isArray(node.questions) ? node.questions : []
  if (!isRecord(values.answers)) return { error: 'values.answers: expected an object of question ids to chosen values' }
  const answers = {}
  for (const [key, picked] of Object.entries(values.answers)) {
    const question = questions.find(item => item?.id === key)
    if (question === undefined) return { error: `values.answers.${key}: unknown question; allowed: ${allowed(questions.map(item => item?.id))}` }
    const declared = (Array.isArray(question.options) ? question.options : []).map(choiceValue)
    if (!declared.includes(picked)) return { error: `values.answers.${key}: expected one of ${declared.map(quoted).join(', ')}` }
    // An id that names a prototype member would write through a plain object,
    // so the answer is defined as an own property the way likert's is.
    setOwn(answers, key, picked)
  }
  return { answers }
}

// A deck answers with how far the reader got, which is the one thing a
// flashcard run can honestly report.
function validateFlashcard(node, values) {
  const cards = Array.isArray(node.cards) ? node.cards : []
  if (!Number.isInteger(values.seen) || values.seen < 1 || values.seen > cards.length) return { error: `values.seen: expected a whole number from 1 to ${cards.length}` }
  return { seen: values.seen }
}

// A walkthrough answers with the step the reader stopped on.
function validateStepper(node, values) {
  const items = Array.isArray(node.items) ? node.items : []
  if (!Number.isInteger(values.reached) || values.reached < 1 || values.reached > items.length) return { error: `values.reached: expected a whole number from 1 to ${items.length}` }
  return { reached: values.reached }
}

function validateActions(node, values) {
  const declared = actionsOf(node).map(choiceValue)
  if (!isScalar(values.chosen)) return { error: 'values.chosen: expected the value of a declared button' }
  if (!declared.includes(values.chosen)) return { error: `values.chosen: expected one of ${declared.map(quoted).join(', ')}` }
  return { chosen: values.chosen }
}

// Every input of the view, as sent or else as the Bot set it.
function validateInputs(view, sent) {
  const nodes = viewInputs(view)
  if (nodes.length === 0) return sent === undefined ? {} : { error: 'values.inputs: this view has no inputs' }
  if (sent !== undefined && !isRecord(sent)) return { error: 'values.inputs: expected an object of input ids to values' }
  const given = sent ?? {}
  const ids = nodes.map(node => node.id)
  const unknown = Object.keys(given).find(key => !ids.includes(key))
  if (unknown !== undefined) return { error: `values.inputs.${unknown}: unknown input; allowed: ${allowed(ids)}` }
  const inputs = {}
  for (const node of nodes) {
    const value = Object.hasOwn(given, node.id) ? given[node.id] : inputDefault(node)
    const at = `values.inputs.${node.id}`
    if (node.type === 'toggle' && typeof value !== 'boolean') return { error: `${at}: expected true or false` }
    if (node.type === 'choice') {
      const checkedChoice = validateChoiceInput(node, value, at)
      if (checkedChoice.error !== undefined) return { error: checkedChoice.error }
      setOwn(inputs, node.id, checkedChoice.value)
      continue
    }
    if (node.type === 'slider' || node.type === 'number') {
      if (!isNumber(value)) return { error: `${at}: expected a number` }
      if ((node.min !== undefined && value < node.min) || (node.max !== undefined && value > node.max)) return { error: `${at}: expected a number from ${node.min ?? '-∞'} to ${node.max ?? '∞'}` }
    }
    const batch = validateBatchInput(node, value, at)
    if (batch.error !== undefined) return { error: batch.error }
    if (batch.has) { setOwn(inputs, node.id, batch.value); continue }
    const richError = validateRichInput(node, value, at)
    if (richError !== undefined) return { error: richError }
    setOwn(inputs, node.id, value)
  }
  return { inputs }
}

function validateChoiceInput(node, value, at) {
  const declared = new Set((Array.isArray(node.options) ? node.options : []).map(choiceValue))
  if (node.multi === true) {
    if (!Array.isArray(value)) return { error: `${at}: expected an array of option values` }
    const normalized = []
    const seen = new Set()
    let customCount = 0
    for (const raw of value) {
      if (!isScalar(raw)) return { error: `${at}: expected scalar option values` }
      if (declared.has(raw)) {
        if (seen.has(raw)) return { error: `${at}: duplicate selection ${quoted(raw)}` }
        seen.add(raw)
        normalized.push(raw)
        continue
      }
      if (node.allowCustom === true && typeof raw === 'string') {
        const trimmed = raw.trim()
        if (trimmed === '') return { error: `${at}: custom value cannot be empty` }
        if (trimmed.length > MAX_TEXT) return { error: `${at}: ${trimmed.length} characters exceeds the limit of ${MAX_TEXT}` }
        if (declared.has(trimmed)) {
          if (seen.has(trimmed)) return { error: `${at}: duplicate selection ${quoted(trimmed)}` }
          seen.add(trimmed)
          normalized.push(trimmed)
          continue
        }
        customCount += 1
        if (customCount > 1) return { error: `${at}: at most one custom value is allowed` }
        seen.add(trimmed)
        normalized.push(trimmed)
        continue
      }
      return { error: `${at}: expected one of the options' values` }
    }
    return { value: normalized }
  }
  if (declared.has(value)) return { value }
  if (node.allowCustom === true && typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return { error: `${at}: custom value cannot be empty` }
    if (trimmed.length > MAX_TEXT) return { error: `${at}: ${trimmed.length} characters exceeds the limit of ${MAX_TEXT}` }
    return { value: trimmed }
  }
  return { error: `${at}: expected one of the options' values` }
}

function validateOptions(node, values) {
  if (!Array.isArray(values.selected)) return { error: 'values.selected: expected an array of option labels' }
  const labels = new Set((node.options ?? []).map(option => option?.label))
  const picked = []
  let customCount = 0
  for (const raw of values.selected) {
    if (typeof raw !== 'string') continue
    if (labels.has(raw)) {
      picked.push(raw)
    } else if (node.allowCustom === true) {
      const trimmed = raw.trim()
      if (trimmed === '') continue
      if (trimmed.length > MAX_TEXT) return { error: `values.selected: ${trimmed.length} characters exceeds the limit of ${MAX_TEXT}` }
      if (labels.has(trimmed)) {
        picked.push(trimmed)
      } else {
        customCount += 1
        if (customCount > 1) return { error: 'values.selected: at most one custom option is allowed' }
        picked.push(trimmed)
      }
    }
  }
  const selected = node.multi === true ? [...new Set(picked)] : picked.slice(0, 1)
  if (selected.length === 0) return { error: 'values.selected: select at least one option' }
  return { selected }
}

function validateConfirm(values) {
  if (typeof values.confirmed !== 'boolean') return { error: 'values.confirmed: expected a boolean' }
  return { confirmed: values.confirmed }
}

function validateForm(node, values) {
  // A cancel is its own answer: no field values are read or stored.
  if (values.canceled === true) return { canceled: true }
  if (!isRecord(values.fields)) return { error: 'values.fields: expected an object of field ids to strings' }
  const declaredFields = (node.fields ?? []).filter(field => typeof field?.id === 'string')
  const declared = declaredFields.map(field => field.id)
  const byId = new Map(declaredFields.map(field => [field.id, field]))
  const allowedIds = new Set(declared)
  const fields = {}
  for (const [key, value] of Object.entries(values.fields)) {
    if (!allowedIds.has(key)) return { error: `values.fields.${key}: unknown field; allowed: ${allowed(declared)}` }
    if (typeof value !== 'string') return { error: `values.fields.${key}: expected a string` }
    if (value.length > MAX_TEXT) return { error: `values.fields.${key}: ${value.length} characters exceeds the limit of ${MAX_TEXT}` }
    const spec = byId.get(key)
    // A read-only field answers what the card declared, not what was sent.
    fields[key] = spec?.readOnly === true ? (spec.value ?? '') : value
  }
  return { fields }
}
