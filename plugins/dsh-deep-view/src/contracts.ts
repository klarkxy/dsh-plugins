import type { RpcResult as SharedRpcResult } from '@klarkxy/dsh-plugin-kit/contracts'
export type RpcResult<T = unknown> = SharedRpcResult<T>
export const PLUGIN_NAME = '@klarkxy/dsh-deep-view'
export const RPC_CHANNEL = '/dsh-deep-view'
export const VIEW_OWNER = 'dsh-deep-view'
export const CANVAS_OWNER = 'deep-view/canvas'
/** Historical `show_widget` owner kept for read-only rendering of past tool results. */
export const WIDGET_OWNER = 'deep-view/widget'
/** Upper bound for one inline HTML card body (a `deepui-html` fence prefix). */
export const INLINE_HTML_MAX_CHARS = 128 * 1024
export const HOST_SERVICE = 'dshDeepView'
export type DeepViewConfig = {
  /** Restrict native `ask_user_question` in user-facing sessions so questions route through Deep View. */
  replaceNativeAskUser?: boolean
  /** Show follow-up actions on selected reply text. Off by default. */
  selectionFollowups?: boolean
}
export type DeepViewHost = {
  /** Move an open card and route stale session lookups to a replacement root session. */
  handoffSession(fromSessionId: string, toSessionId: string): boolean
}

export type Scalar = string | number | boolean
export type Formula = { '=': string }
export type Value = Scalar | Formula
export type ChoiceOption = { label: string; value?: Scalar }
export type StepStatus = 'done' | 'active' | 'pending' | 'blocked'
/** One part of a segmented progress bar. */
export type ProgressSegment = { label?: string; value: Value; tone?: 'good' | 'warn' | 'bad' | 'accent' | 'neutral' }
export type SourceItem = { label: string; url: string }
export type StepItem = { label: string; detail?: Value; status?: Value; time?: Value }
export type MathPoint = { id: string; label?: string; x: number; y: number; constrain?: 'free' | 'horizontal' | 'vertical' }
/** A curve is either `y = f(x)` or a parametric pair `x(t)`, `y(t)`. */
export type MathParametric = { x: string; y: string; t?: [number, number] }
export type MathCurve = { label?: string; expression?: string; parametric?: MathParametric }
/** An arrow from one point to another. */
export type MathVector = { from: [number, number]; to: [number, number]; label?: string }
/** A shaded vertical band between two x values. */
export type MathInterval = { from: number; to: number; label?: string }
export type FlowNode = { id: string; label: string; detail?: string; x?: number; y?: number; tone?: 'neutral' | 'accent' | 'success' | 'warn' | 'bad'; emphasis?: boolean; group?: string }
export type FlowEdge = { id?: string; source: string; target: string; label?: string; tone?: 'neutral' | 'accent' | 'success' | 'warn' | 'bad'; style?: 'solid' | 'dashed' | 'dotted'; flow?: 'forward' | 'reverse' | 'none'; width?: number }
/** A sub-graph frame: its members come from `nodes` and from each node's `group`. */
export type FlowGroup = { id: string; label?: string; nodes?: string[]; x?: number; y?: number; width?: number; height?: number }
export type ScatterDatum = Record<string, Scalar>
export type ExploreDatum = ScatterDatum
/** How a table column renders its cells. */
export type TableFormat = 'number' | 'currency' | 'percent' | 'badge' | 'bar' | 'sparkline'
/** A labelled point on a chart: `category` pins it to a category, `value` to a value. */
export type ChartAnnotation = { label: string; value?: number; category?: string }
export type MapLocation = { id: string; label: string; detail?: string; coordinates: [number, number] }
export type MapRoute = { label?: string; coordinates: [number, number][] }
/** A structured diff line: unchanged context, an addition or a deletion. */
export type DiffLine = { type: 'context' | 'add' | 'del'; text: string }
/** One diff hunk with an optional unified-diff header. */
export type DiffHunk = { header?: string; lines: DiffLine[] }
/** Optional line totals shown above a diff. */
export type DiffStat = { added: number; removed: number }
/** Button emphasis a submit control can declare. */
export type SubmitTone = 'primary' | 'neutral' | 'danger'
/** Collapsible container emphasis. */
export type DisclosureTone = 'neutral' | 'info' | 'warn' | 'bad'
export type ViewBinding = { id: string; value: unknown; kind?: 'input' | 'math' | 'flow' | 'scatter' | 'map'; node?: ViewNode }

// The wire shares `items` between sources ({label,url}) and steps
// ({label,detail?,status?}); the validator enforces the shape per node type.
// Narrow with `isSourceItem`/`isStepItem` before reading `url` or `status`.
export function isSourceItem(item: unknown): item is SourceItem {
  return item !== null && typeof item === 'object' && 'url' in item
}
export function isStepItem(item: unknown): item is StepItem {
  return item !== null && typeof item === 'object' && !('url' in item)
}

export type ViewNode = {
  type: 'stack' | 'row' | 'tabs' | 'disclosure' | 'submit-row'
    | 'text' | 'callout' | 'badge' | 'metric' | 'progress' | 'table' | 'chart' | 'steps' | 'sources' | 'image'
    | 'code' | 'diff'
    | 'flow' | 'math' | 'map'
    | 'slider' | 'number' | 'choice' | 'toggle' | 'input'
    | 'action'
    | 'options' | 'submit'
  id?: string
  when?: Value
  children?: ViewNode[]
  let?: Record<string, string>
  state?: Record<string, Scalar>
  set?: Record<string, Value>
  text?: Value
  label?: string
  value?: Value | Scalar[]
  tone?: Value
  /** `callout`: live-region politeness; `polite` announces as status, `assertive` as alert. */
  live?: 'polite' | 'assertive'
  caption?: Value
  /** `code`: monospace block; the host supplies untrusted-size content. */
  code?: string
  language?: string
  title?: string
  lineNumbers?: boolean
  maxLines?: number
  wrap?: boolean
  /** `diff`: structured hunks with optional totals. */
  hunks?: DiffHunk[]
  stat?: DiffStat
  /** `disclosure`: the summary label and initial open state. */
  summary?: string
  defaultOpen?: boolean
  /** `submit`: in-flight and unavailable states accepted from the host or a model-sent view; either disables the button. */
  busy?: boolean
  disabled?: boolean
  columns?: { key: string; label: string; format?: TableFormat; currency?: string }[]
  rows?: Value[][]
  kind?: 'bar' | 'hbar' | 'line' | 'area' | 'donut' | 'scatter' | 'sparkline' | 'histogram' | 'waterfall'
  categories?: Scalar[]
  series?: { name?: string; values: (number | Formula)[]; type?: 'bar' | 'line' }[]
  unit?: string
  /** `metric`: the period-over-period change, its label and tone override. */
  delta?: Value
  deltaLabel?: string
  deltaTone?: 'good' | 'bad' | 'neutral'
  /** `metric`: a short series drawn as a mini trend. */
  trend?: number[]
  /** `progress`: the parts of a segmented bar, and the bar or ring variant. */
  segments?: ProgressSegment[]
  variant?: 'bar' | 'ring'
  /** `steps`: fold each step's detail behind a disclosure. */
  collapsible?: boolean
  /** `sources`: number the items, show their domain and give each one a citation anchor. */
  numbered?: boolean
  /** `table`: click-to-sort headers, highlighted rows and a frozen first column. */
  sortable?: boolean
  highlightRows?: number[]
  freezeFirstColumn?: boolean
  /** `chart`: stack the series, draw a target line, and mark points with annotations. */
  stacked?: boolean
  /** `metric` goal and `chart` target line: a number, or a formula giving one. */
  target?: Value
  annotations?: ChartAnnotation[]
  percent?: Value
  max?: Value
  valueLabel?: Value
  items?: SourceItem[] | StepItem[]
  /** `slider` / `number` bounds. */
  min?: number
  step?: number
  options?: ChoiceOption[] | { label: string; description?: string }[]
  multi?: boolean
  allowCustom?: boolean
  customPlaceholder?: string
  /** `input`: single-line or multiline local text bound to the node id. */
  placeholder?: string
  multiline?: boolean
  readOnly?: boolean
  maxLength?: number
  /** `image`: https URL or workspace-relative path and alt fallback text. */
  src?: string
  alt?: string
  /** Interactive math: point ids expose `<id>X` and `<id>Y` bindings. */
  mathPoints?: MathPoint[]
  curves?: MathCurve[]
  domain?: [number, number]
  range?: [number, number]
  /** `math`: optional pan and zoom, arrows and shaded x intervals. */
  panZoom?: boolean
  vectors?: MathVector[]
  intervals?: MathInterval[]
  /** Node graph: id receives the selected node id. */
  nodes?: FlowNode[]
  edges?: FlowEdge[]
  /** `flow`: the layout direction, and the sub-graph frames the layout clusters. */
  direction?: 'LR' | 'TB'
  groups?: FlowGroup[]
  /** Scatter chart (`chart` with `kind: "scatter"`): id receives selected category values. */
  data?: ScatterDatum[]
  xKey?: string
  yKey?: string
  colorKey?: string
  select?: 'point'
  /** Map: id receives the selected location id. */
  center?: [number, number]
  zoom?: number
  locations?: MapLocation[]
  routes?: MapRoute[]
}
export type ShownView = { title: string; view: ViewNode; interactive: boolean; revision?: number }
export type ViewFailure = { error: string }
/** `source` keeps the deepui-lang statements a card was created from, so an update can patch single statements. */
export type ViewSnapshot = ShownView & { id: string; sessionId: string; callId?: string; revision: number; blocking?: boolean; source?: string }
export type PendingView = ViewSnapshot
export type ViewAnswer = { id: string; action: string; values: Record<string, unknown>; revision?: number }
/** Stored on the same user message as its readable answer, outside model text. */
export type ViewAnswerMetadata = { owner: typeof VIEW_OWNER; version: 1; answer: ViewAnswer }
export type ViewPresentation = {
  owner: typeof VIEW_OWNER
  viewId?: string
  title: string
  view: ViewNode
  interactive: boolean
  awaitReply: boolean
  revision?: number
  blocking?: boolean
  answer?: ViewAnswer
}
export type CanvasSurface = 'inline' | 'sidebar'
export const CANVAS_WIDTH_MIN = 240
export const CANVAS_WIDTH_MAX = 1200

/** Clamp finite positive preferred widths to 240..1200 px; invalid values fall back to stream width. */
export function clampCanvasPreferredWidth(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  return Math.round(Math.min(CANVAS_WIDTH_MAX, Math.max(CANVAS_WIDTH_MIN, value)))
}

/** Persisted `show_canvas` result metadata the client tool card renders. */
export type CanvasPresentation = {
  owner: typeof CANVAS_OWNER
  path: string
  address: string
  title?: string
  surface?: CanvasSurface
  preferredWidth?: number
}
/** Historical `show_widget` result metadata kept for read-only rendering. */
export type WidgetPresentation = {
  owner: typeof WIDGET_OWNER
  title?: string
  html: string
}
/** Active first-paint probe descriptor queried by a live client during `show_canvas`. */
export type CanvasProbeDescriptor = {
  probeId: string
  path: string
  address: string
  title?: string
  byteLength?: number
  surface?: CanvasSurface
  preferredWidth?: number
}
export type CanvasProbeSkipReason = 'coding-view-disabled'
/** Single-turn first-paint health payload reported back through `canvas.report`. */
export type CanvasHealthReport = {
  collapsed: boolean
  errors: readonly string[]
  byteLength?: number
  skipped?: CanvasProbeSkipReason
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
