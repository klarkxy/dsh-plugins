// Single source of truth for active Deep View components, chart kinds, and
// retired historical types. Validation (views.js), DSL lowering (lower.ts),
// answer extraction (answer-text.ts), export (export.ts), and widget chrome
// (widget.tsx) all derive their component lists from this registry.

/**
 * Active Deep View component descriptors (28 types).
 * Each entry declares its category, DSL signature, allowed JSON props,
 * streaming required props, and UI/ID flags.
 */
export const COMPONENT_REGISTRY = {
  stack: {
    category: 'layout',
    dslName: 'Stack',
    dslParams: ['children'],
    props: ['id', 'children', 'let', 'state', 'label', 'when'],
    requiredProps: ['children'],
  },
  row: {
    category: 'layout',
    dslName: 'Row',
    dslParams: ['children'],
    props: ['id', 'children', 'let', 'state', 'label', 'when'],
    requiredProps: ['children'],
  },
  tabs: {
    category: 'container',
    dslName: 'Tabs',
    dslParams: ['label', 'children'],
    props: ['id', 'label', 'children', 'when'],
    requiredProps: ['children'],
  },
  disclosure: {
    category: 'container',
    dslName: 'Disclosure',
    dslParams: ['summary', 'children'],
    props: ['id', 'summary', 'children', 'defaultOpen', 'tone', 'when'],
    requiredProps: ['summary', 'children'],
  },
  'submit-row': {
    category: 'container',
    dslName: 'SubmitRow',
    dslParams: ['children'],
    props: ['id', 'children', 'when'],
    requiredProps: ['children'],
  },
  text: {
    category: 'display',
    dslName: 'Text',
    dslParams: ['text', 'tone'],
    props: ['id', 'text', 'tone', 'when'],
    requiredProps: ['text'],
  },
  callout: {
    category: 'display',
    dslName: 'Callout',
    dslParams: ['text', 'tone', 'live'],
    props: ['id', 'text', 'tone', 'live', 'when'],
    requiredProps: ['text'],
  },
  badge: {
    category: 'display',
    dslName: 'Badge',
    dslParams: ['text', 'tone'],
    props: ['id', 'text', 'tone', 'when'],
    requiredProps: ['text'],
  },
  metric: {
    category: 'display',
    dslName: 'Metric',
    dslParams: ['label', 'value', 'unit', 'tone', 'caption'],
    props: ['id', 'label', 'value', 'unit', 'tone', 'caption', 'delta', 'deltaLabel', 'deltaTone', 'trend', 'target', 'when'],
    requiredProps: ['label', 'value'],
    skeleton: 'metric',
  },
  progress: {
    category: 'display',
    dslName: 'Progress',
    dslParams: ['label', 'percent', 'tone'],
    props: ['id', 'label', 'percent', 'value', 'max', 'valueLabel', 'tone', 'segments', 'variant', 'when'],
    requiredProps: ['percent', 'value', 'max', 'segments'],
  },
  table: {
    category: 'display',
    dslName: 'Table',
    dslParams: ['columns', 'rows', 'caption'],
    props: ['id', 'columns', 'rows', 'caption', 'sortable', 'highlightRows', 'freezeFirstColumn', 'when'],
    requiredProps: ['columns', 'rows'],
    tabular: true,
    skeleton: 'rows',
  },
  chart: {
    category: 'display',
    dslName: 'Chart',
    dslParams: ['kind', 'categories', 'series', 'unit', 'caption'],
    props: ['id', 'kind', 'categories', 'series', 'unit', 'caption', 'stacked', 'target', 'annotations', 'data', 'xKey', 'yKey', 'colorKey', 'select', 'when'],
    requiredProps: ['categories', 'series'],
    tabular: true,
    skeleton: 'chart',
  },
  steps: {
    category: 'display',
    dslName: 'Steps',
    dslParams: ['items'],
    props: ['id', 'items', 'collapsible', 'when'],
    requiredProps: ['items'],
  },
  sources: {
    category: 'display',
    dslName: 'Sources',
    dslParams: ['items'],
    props: ['id', 'items', 'numbered', 'when'],
    requiredProps: ['items'],
  },
  image: {
    category: 'display',
    dslName: 'Image',
    dslParams: ['src', 'alt', 'caption'],
    props: ['id', 'src', 'alt', 'caption', 'when'],
    requiredProps: ['src', 'alt'],
  },
  code: {
    category: 'display',
    dslName: 'Code',
    dslParams: ['code'],
    props: ['id', 'code', 'language', 'title', 'lineNumbers', 'maxLines', 'wrap', 'when'],
    requiredProps: ['code'],
  },
  diff: {
    category: 'display',
    dslName: 'Diff',
    dslParams: ['hunks'],
    props: ['id', 'hunks', 'stat', 'maxLines', 'when'],
    requiredProps: ['hunks'],
  },
  flow: {
    category: 'input',
    dslName: 'Flow',
    dslParams: ['nodes', 'edges', 'caption'],
    props: ['id', 'nodes', 'edges', 'caption', 'direction', 'groups', 'when'],
    requiredProps: ['nodes'],
    autoId: true,
  },
  math: {
    category: 'input',
    dslName: 'Math',
    dslParams: [],
    props: ['id', 'mathPoints', 'curves', 'domain', 'range', 'caption', 'panZoom', 'vectors', 'intervals', 'when'],
    requiredProps: ['mathPoints'],
    autoId: true,
    framed: true,
  },
  map: {
    category: 'input',
    dslName: 'Map',
    dslParams: [],
    props: ['id', 'center', 'zoom', 'locations', 'routes', 'caption', 'when'],
    requiredProps: ['locations'],
    autoId: true,
  },
  slider: {
    category: 'input',
    dslName: 'Slider',
    dslParams: ['label', 'min', 'max', 'value', 'step', 'unit'],
    props: ['id', 'label', 'min', 'max', 'step', 'value', 'unit', 'when'],
    requiredProps: ['min', 'max', 'value'],
    autoId: true,
    framed: true,
  },
  number: {
    category: 'input',
    dslName: 'Number',
    dslParams: ['label', 'value', 'min', 'max', 'step', 'unit'],
    props: ['id', 'label', 'min', 'max', 'step', 'value', 'unit', 'when'],
    requiredProps: ['value'],
    autoId: true,
    framed: true,
  },
  choice: {
    category: 'input',
    dslName: 'Choice',
    dslParams: ['label', 'options', 'value'],
    props: ['id', 'label', 'options', 'value', 'multi', 'allowCustom', 'customPlaceholder', 'when'],
    requiredProps: ['options'],
    autoId: true,
    framed: true,
  },
  toggle: {
    category: 'input',
    dslName: 'Toggle',
    dslParams: ['label', 'value'],
    props: ['id', 'label', 'value', 'when'],
    requiredProps: [],
    autoId: true,
    framed: true,
  },
  input: {
    category: 'input',
    dslName: 'Input',
    dslParams: ['label', 'placeholder', 'value'],
    props: ['id', 'label', 'placeholder', 'value', 'multiline', 'readOnly', 'maxLength', 'when'],
    requiredProps: ['label'],
    autoId: true,
    framed: true,
  },
  action: {
    category: 'action',
    dslName: 'Action',
    dslParams: ['label'],
    props: ['id', 'label', 'set', 'tone', 'when'],
    requiredProps: ['label', 'set'],
    framed: true,
  },
  options: {
    category: 'answer',
    dslName: 'Options',
    dslParams: ['options', 'multi'],
    props: ['id', 'options', 'multi', 'allowCustom', 'customPlaceholder', 'when'],
    requiredProps: ['options'],
    autoId: true,
    framed: true,
  },
  submit: {
    category: 'answer',
    dslName: 'Submit',
    dslParams: ['label'],
    props: ['id', 'label', 'tone', 'busy', 'disabled', 'when'],
    requiredProps: [],
    autoId: true,
    framed: true,
  },
}

/** Active chart kinds (9). */
export const CHART_KINDS = ['bar', 'hbar', 'line', 'area', 'donut', 'scatter', 'sparkline', 'histogram', 'waterfall']

/** Retired component types (28) handled by the read-only legacy fallback card. */
export const REMOVED_COMPONENT_TYPES = [
  'grid', 'accordion', 'wizard', 'carousel', 'gauge', 'compare', 'decision',
  'timeline', 'tree', 'kanban', 'entity', 'gallery', 'beforeAfter',
  'calendar', 'mermaid', 'explore', 'rank', 'range', 'rating', 'date',
  'likert', 'actions', 'confirm', 'form', 'suggestions', 'quiz', 'flashcard',
  'stepper',
]

/** Retired chart kinds (6) handled by the read-only legacy fallback card. */
export const REMOVED_CHART_KINDS = ['funnel', 'boxplot', 'radar', 'heatmap', 'sankey', 'gantt']

export const REMOVED_COMPONENT_SET = new Set(REMOVED_COMPONENT_TYPES.map(name => name.toLowerCase()))
export const REMOVED_CHART_KIND_SET = new Set(REMOVED_CHART_KINDS)

const entries = Object.entries(COMPONENT_REGISTRY)

export const COMPONENTS = entries.map(([type]) => type)
export const LAYOUT_TYPES = entries.filter(([, desc]) => desc.category === 'layout').map(([type]) => type)
export const CONTAINER_TYPES = new Set(entries.filter(([, desc]) => desc.category === 'layout' || desc.category === 'container').map(([type]) => type))
export const INPUT_TYPES = entries.filter(([, desc]) => desc.category === 'input').map(([type]) => type)
export const INPUT_SET = new Set(INPUT_TYPES)
export const ACTION_TYPES = new Set(entries.filter(([, desc]) => desc.category === 'action').map(([type]) => type))
export const ANSWER_TYPES = new Set(entries.filter(([, desc]) => desc.category === 'answer').map(([type]) => type))
export const TABULAR_TYPES = new Set(entries.filter(([, desc]) => desc.tabular === true).map(([type]) => type))
export const FRAMED_TYPES = new Set(entries.filter(([, desc]) => desc.framed === true).map(([type]) => type))
export const NEEDS_AUTO_ID = new Set(entries.filter(([, desc]) => desc.autoId === true).map(([type]) => type))
export const CANONICAL_TYPE = new Map(COMPONENTS.map(name => [name.toLowerCase(), name]))

export const PROPS = Object.fromEntries(entries.map(([type, desc]) => [type, desc.props]))
export const DSL_COMPONENTS = Object.fromEntries(entries.map(([type, desc]) => [desc.dslName, { type, params: desc.dslParams }]))
export const REQUIRED_PROPS = Object.fromEntries(entries.filter(([, desc]) => desc.requiredProps.length > 0).map(([type, desc]) => [type, desc.requiredProps]))
export const SKELETON_SHAPES = Object.fromEntries(entries.filter(([, desc]) => desc.skeleton !== undefined).map(([type, desc]) => [type, desc.skeleton]))

/** True for declared input components and scatter charts (`chart` with `kind: "scatter"`). */
export function isInputNode(node) {
  return node !== null && typeof node === 'object' && !Array.isArray(node)
    && (INPUT_SET.has(node.type) || (node.type === 'chart' && node.kind === 'scatter'))
}
