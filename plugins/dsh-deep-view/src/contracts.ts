import type { RpcResult as SharedRpcResult } from '@klarkxy/dsh-plugin-kit/contracts'
export type RpcResult<T = unknown> = SharedRpcResult<T>
export const PLUGIN_NAME = '@klarkxy/dsh-deep-view'
export const RPC_CHANNEL = '/dsh-deep-view'
export const VIEW_OWNER = 'dsh-deep-view'
export const CANVAS_OWNER = 'deep-view/canvas'
export const WIDGET_OWNER = 'deep-view/widget'
/** Upper bound for one inline HTML card body (a `deepui-html` fence prefix or a `show_widget` argument). */
export const INLINE_HTML_MAX_CHARS = 128 * 1024
export const HOST_SERVICE = 'dshDeepView'
export type DeepViewConfig = {
  /** Restrict native `ask_user_question` in user-facing sessions so questions route through Deep View. */
  replaceNativeAskUser?: boolean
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
export type FormField = { id: string; label: string; placeholder?: string; value?: string; multiline?: boolean; readOnly?: boolean }
export type MathPoint = { id: string; label?: string; x: number; y: number; constrain?: 'free' | 'horizontal' | 'vertical' }
/** One entry of a `rank` list; the answer is the ordered array of these ids. */
export type RankItem = { id: string; label: string; detail?: string }
/** One point of a `likert` scale, shared by every question of that matrix. */
export type LikertPoint = { label: string; value?: number }
export type LikertQuestion = { id: string; label: string }
/** One button of an `actions` group; the answer is the clicked button's value. */
export type ActionItem = { label: string; value?: Scalar; tone?: 'primary' | 'secondary' | 'danger' }
/** One column of a `compare` card. */
export type CompareColumn = { label: string; highlight?: string; pros?: string[]; cons?: string[]; fit?: string; recommended?: boolean }
export type GalleryImage = { src: string; alt: string; caption?: string }
/** One follow-up chip of a `suggestions` row; `prompt` is the text the composer receives, defaulting to the label. */
export type SuggestionItem = { label: string; prompt?: string }
/** One entry of a `timeline`; `time` is the marker shown beside the entry. */
export type TimelineItem = { label: string; time?: string; detail?: string; tone?: ItemTone }
/** One node of a `tree`; `children` nests up to the validator's depth limit. */
export type TreeNode = { label: string; detail?: string; tone?: ItemTone; children?: TreeNode[] }
export type KanbanCard = { label: string; detail?: string; tone?: ItemTone }
/** One column of a read-only `kanban` board. */
export type KanbanColumn = { label: string; tone?: ItemTone; cards?: KanbanCard[] }
export type ItemTone = 'neutral' | 'accent' | 'success' | 'warn' | 'bad'
/** The picture of an `entity` card; it is only ever fetched from an https address. */
export type EntityImage = { src: string; alt: string }
export type EntityRating = { value: number; max?: number }
/** One flow of a `sankey` chart; its nodes are the endpoints the links name. */
export type SankeyLink = { source: string; target: string; value: number }
/** One bar of a `gantt` chart; `start` and `end` are ISO dates. */
export type GanttTask = { label: string; start: string; end: string; detail?: string; tone?: ItemTone }
/** One option of a `quiz` question; the answer is the correct option's value. */
export type QuizOption = { label: string; value?: Scalar }
export type QuizQuestion = { id: string; label: string; options: QuizOption[]; answer: Scalar; explanation?: string }
/** One card of a `flashcard` deck. */
export type FlashcardItem = { front: string; back: string; detail?: string }
/** One step of a `stepper` walkthrough. */
export type StepperItem = { label: string; detail?: string; tone?: ItemTone }
/** One side of a `beforeAfter` slider: a picture with its alt text, or a block of text. */
export type BeforeAfterSide = { src?: string; alt?: string; text?: string; label?: string }
/** One entry of a `calendar` schedule; picking it answers with its id. */
export type CalendarEvent = { id: string; label: string; date: string; time?: string; tone?: 'neutral' | 'accent' | 'success' | 'warn' | 'bad'; detail?: string }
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
export type ExploreDatum = Record<string, Scalar>
/** How a table column renders its cells. */
export type TableFormat = 'number' | 'currency' | 'percent' | 'badge' | 'bar' | 'sparkline'
/** A labelled point on a chart: `category` pins it to a category, `value` to a value. */
export type ChartAnnotation = { label: string; value?: number; category?: string }
export type MapLocation = { id: string; label: string; detail?: string; coordinates: [number, number] }
export type MapRoute = { label?: string; coordinates: [number, number][] }
export type ViewBinding = { id: string; value: unknown; kind?: 'input' | 'math' | 'flow' | 'explore' | 'map'; node?: ViewNode }
// The wire shares `items` between sources ({label,url}) and steps
// ({label,detail?,status?}); the validator enforces the shape per node type.
// Narrow with `isSourceItem`/`isStepItem` before reading `url` or `status`.
export function isSourceItem(item: unknown): item is SourceItem {
  return item !== null && typeof item === 'object' && 'url' in item
}
export function isStepItem(item: unknown): item is StepItem {
  return item !== null && typeof item === 'object' && !('url' in item)
}
/** `rank` shares the `items` key with sources and steps; its entries carry an `id`. */
export function isRankItem(item: unknown): item is RankItem {
  return item !== null && typeof item === 'object' && 'id' in item && 'label' in item
}
export type ViewNode = {
  type: 'stack' | 'row' | 'text' | 'metric' | 'table' | 'chart' | 'progress' | 'callout' | 'sources' | 'steps'
    | 'slider' | 'number' | 'choice' | 'toggle' | 'options' | 'confirm' | 'form' | 'submit'
    | 'input' | 'rank' | 'range' | 'rating' | 'date' | 'likert' | 'actions'
    | 'badge' | 'gauge' | 'compare' | 'decision' | 'image' | 'gallery' | 'beforeAfter'
    | 'wizard' | 'carousel' | 'tabs' | 'accordion' | 'grid' | 'suggestions'
    | 'timeline' | 'tree' | 'kanban' | 'diff' | 'entity' | 'mermaid'
    | 'quiz' | 'flashcard' | 'stepper'
    | 'math' | 'flow' | 'explore' | 'map' | 'calendar'
  id?: string
  children?: ViewNode[]
  let?: Record<string, string>
  text?: Value
  label?: string
  value?: Value | Scalar[] | Record<string, Scalar>
  tone?: Value
  caption?: Value
  columns?: { key: string; label: string; format?: TableFormat; currency?: string }[] | CompareColumn[] | KanbanColumn[]
  rows?: Value[][]
  kind?: 'bar' | 'hbar' | 'line' | 'area' | 'donut' | 'funnel' | 'waterfall' | 'histogram' | 'boxplot' | 'scatter' | 'sparkline' | 'radar' | 'heatmap' | 'sankey' | 'gantt'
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
  items?: SourceItem[] | StepItem[] | RankItem[] | SuggestionItem[] | TimelineItem[] | TreeNode[] | StepperItem[]
  /** `slider`/`number`/`range` bounds are numbers; `date` bounds are ISO date strings. */
  min?: number | string
  step?: number
  options?: ChoiceOption[] | { label: string; description?: string }[]
  multi?: boolean
  allowCustom?: boolean
  customPlaceholder?: string
  confirmLabel?: string
  cancelLabel?: string
  fields?: FormField[]
  submitLabel?: string
  /** `input`: single-line or multiline local text bound to the node id. */
  placeholder?: string
  multiline?: boolean
  readOnly?: boolean
  maxLength?: number
  /** `entity`: the card's own picture, score, tags and source list. */
  subtitle?: string
  summary?: string
  image?: EntityImage
  rating?: EntityRating
  tags?: string[]
  sources?: SourceItem[]
  /** `chart` sankey and gantt: their own data, in place of categories and series. */
  links?: SankeyLink[]
  tasks?: GanttTask[]
  /** `mermaid`: the Mermaid source the card draws. */
  code?: string
  /** `diff`: the two sides of a code comparison, and the language label shown above it. */
  original?: string
  modified?: string
  language?: string
  /** `grid`: the column count; a `stack`/`row` child may take `span` columns of it. */
  cols?: number
  span?: number
  /** `actions`: one button per entry; the clicked value answers the card. */
  actions?: ActionItem[]
  /** `likert`: one shared scale and the questions rated against it. */
  scale?: LikertPoint[]
  questions?: LikertQuestion[] | QuizQuestion[]
  /** `flashcard`: the deck the card steps through. */
  cards?: FlashcardItem[]
  /** `chart` boxplot: the five-number summary of each box, in place of categories and series. */
  boxes?: { label: string; min: number; q1: number; median: number; q3: number; max: number }[]
  /** `calendar`: the week or month view, the first day shown and the declared events. */
  view?: 'week' | 'month'
  start?: string
  events?: CalendarEvent[]
  /** `decision`: the weighted criteria and the option × criterion scores. */
  criteria?: { id: string; label: string; weight?: number }[]
  scores?: Record<string, Record<string, number>>
  /** `gauge`: a full ring or a half ring. */
  shape?: 'ring' | 'arc'
  /** `image` / `gallery` / `beforeAfter`: an https source and the alt text its fallback shows. */
  src?: string
  alt?: string
  images?: GalleryImage[]
  before?: BeforeAfterSide
  after?: BeforeAfterSide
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
  /** Bounded data exploration: id receives selected category values or an x/y interval. */
  data?: ExploreDatum[]
  xKey?: string
  yKey?: string
  colorKey?: string
  select?: 'point' | 'interval'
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
/** Persisted `show_widget` result metadata the client tool card renders. */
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
/** Single-turn first-paint health payload reported back through `canvas.report`. */
export type CanvasHealthReport = {
  collapsed: boolean
  errors: readonly string[]
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
