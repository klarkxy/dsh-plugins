// Widget composition adapted from deep-view/src/react/card.js (Apache-2.0).
// DSH migration: PNG export and Bot persistence are excluded. Local controls
// remain live; only a supplied onSubmit callback may deliver an answer.
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ComponentType, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { ANSWER_TYPES, FRAMED_TYPES, asText, choiceValue, hasActions, hasInputs, inputDefault, inputsSummary, isNodeVisible, mathDefaults, resolve, viewInputs, viewScope, viewState } from './core/index.js'
import { isSourceItem, isStepItem, type Value, type ViewNode } from './contracts.ts'
import { subscribeWorkspaceImageReader } from './workspace-image.ts'
import { PALETTE, WidgetChart, formatNumber, sparkline, type ChartHandle } from './chart.tsx'
import { CheckIcon, CopyIcon, DotsIcon, InfoIcon, LinkIcon, Segmented, TableIcon, english, keyLetter, type ViewT } from './ui.tsx'
import { cardMarkdown, hasTabular } from './export.ts'
import { RichNode } from './rich-lazy.tsx'
import { AskButton } from './ask.tsx'
import { followupText, type AskHandler, type FollowupElement } from './followup.ts'
import { HoverFocusTooltip } from './viz-a11y.tsx'
import { SKELETON_BARS, SKELETON_MIN_HEIGHT, type LangSkeleton, type SkeletonShape } from './lang/skeleton.ts'
import type { LegacyViewSummary } from './legacy.ts'

export type MarkdownProps = { text: string; streaming?: boolean; labels: ViewLabels; variant?: 'body' | 'compact' }
export type ViewLabels = {
  code: { copyLabel: string; copiedLabel: string; toolbarLabels?: { codeLabel: string; wrapLabel: string; unwrapLabel: string } }
  footnotes: string
}
export type Answer = { id: string; action: string; values: Record<string, unknown>; revision?: number }
/** Optional affordances in the card title bar. */
export type WidgetCardActions = {
  /** Offer a Markdown table copy while the card holds a table or a chart. */
  copyMarkdown?: boolean
}
export type WidgetCardProps = {
  title?: string
  view: ViewNode
  onSubmit?: (action: string, values: Record<string, unknown>) => void
  /** Write the answer as composer draft instead of answering directly. Never sends. */
  onFillDraft?: (action: string, values: Record<string, unknown>) => void
  /** Fill the composer with a follow-up about one element of this card. Never sends. */
  onAsk?: (text: string) => void
  onDismiss?: () => void
  busy?: boolean
  settled?: boolean
  answer?: Answer | null
  t?: ViewT
  labels?: ViewLabels
  Markdown?: ComponentType<MarkdownProps>
  localOnly?: boolean
  /** Ephemeral local state shared across the dock and settled reply surfaces. */
  values?: Record<string, unknown>
  onValuesChange?: (values: Record<string, unknown>) => void
  /** Optional explanation for an interactive preview answered in another surface. */
  localNote?: string
  /** The card can no longer be answered here (expired or superseded). */
  closed?: boolean
  /** Host draws the card shell; the view drops its own margin, padding and frame. */
  embedded?: boolean
  /** Browser hosts inject their native button without coupling the shared widget to DSH. */
  ButtonComponent?: ButtonHost
  skeletons?: readonly LangSkeleton[]
  /** The card is still growing: a node that mounts now fades in without the stagger delay. */
  streaming?: boolean
  /** Resolve a workspace image path to a loadable URL; without it such a path shows its alt fallback. */
  resolveImage?: (src: string) => Promise<string | undefined>
  /** Title-bar affordances. */
  actions?: WidgetCardActions
  /** Disable count-up animations (e.g. during offscreen PNG snapshot rendering). */
  noMotion?: boolean
}
type Ctx = {
  values: Record<string, unknown>
  setInput(id: string, value: unknown): void
  runAction(set: Record<string, Value>): void
  lookup(name: string): unknown
  locked: boolean
  answerLocked: boolean
  fillLocked: boolean
  editable: boolean
  busy: boolean
  settled: boolean
  closed: boolean
  answer?: Answer | null
  onSubmit?: (action: string, values: Record<string, unknown>) => void
  onFillDraft?: (action: string, values: Record<string, unknown>) => void
  submitPrimary?: () => void
  ask?: AskHandler
  ButtonComponent?: ButtonHost
  registerChart(key: string, handle: ChartHandle): (() => void) | void
  refreshCharts(): void
  resolveImage?: (src: string) => Promise<string | undefined>
  noMotion?: boolean
}

const directAnswer = (ctx: Ctx) => ctx.onSubmit !== undefined || ctx.onFillDraft === undefined
const TONES = ['good', 'warn', 'bad', 'accent']
const CALLOUT_TONES = ['info', 'good', 'warn', 'bad']
const BADGE_TONES = new Set(['neutral', 'good', 'warn', 'bad', 'accent'])
const ACTION_TONES = new Set(['neutral', 'primary', 'accent', 'warn', 'bad'])
const MAX_ACTION_TEXT = 2000
const isVisible = (node: ViewNode, lookup: (name: string) => unknown): boolean => isNodeVisible(node, lookup)
const optionsOf = (node: ViewNode) => (Array.isArray(node.options) ? node.options : []) as { label: string; value?: string | number | boolean; description?: string }[]
const sourcesOf = (node: ViewNode) => (Array.isArray(node.items) ? node.items : []).filter(isSourceItem)
const stepsOf = (node: ViewNode) => (Array.isArray(node.items) ? node.items : []).filter(isStepItem)
const cellText = (value: unknown) => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') {
    if (!Array.isArray(value) && (value as { type?: unknown }).type === 'badge') {
      return asText((value as { text?: unknown }).text ?? '')
    }
    return JSON.stringify(value)
  }
  return asText(value)
}
const NUMERIC_CELL = /^[-+]?[\d.,]+\s?(%|[a-zA-Z]{1,4})?$/
const parseNumericCell = (value: unknown) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const leading = /^[-+]?[\d.,]+/.exec(value.trim())
  if (leading === null) return null
  const parsed = Number(leading[0].replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}
const sameDefault = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)
const RICH_MARKDOWN_CELL = /[*`\[_~]/
function hasType(node: ViewNode, types: ReadonlySet<string>): boolean {
  return types.has(node.type) || (Array.isArray(node.children) && node.children.some(child => hasType(child, types)))
}
const answerValues = (answer: Answer | null | undefined, node: ViewNode) => answer != null && answer.action === node.id ? answer.values : undefined
const withUnit = (value: unknown, unit?: string) => `${asText(value)}${unit ? ` ${unit}` : ''}`
const grouped = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-US', { maximumFractionDigits: 6 }) : asText(value)
export type ButtonHost = ComponentType<React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'outline' | 'toolbar'; size?: 'sm' | 'md' }>
function ActionButton({ primary = false, className = '', children, host: Host, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; host?: ButtonHost }) {
  const classes = `${primary ? 'dvui-submit' : 'dvui-button'} ${className}`
  return Host ? <Host variant={primary ? 'primary' : 'ghost'} size="sm" className={classes} {...props}>{children}</Host>
    : <button type={props.type ?? 'button'} className={classes} {...props}>{children}</button>
}
function FallbackMarkdown({ text }: MarkdownProps) { return <span>{text}</span> }

const NO_SKELETONS: readonly LangSkeleton[] = []
const ROOT_PATH: readonly number[] = []
type SkeletonAt = (path: readonly number[]) => readonly LangSkeleton[]

function skeletonLookup(list: readonly LangSkeleton[] | undefined): SkeletonAt {
  if (list === undefined || list.length === 0) return () => NO_SKELETONS
  const byPath = new Map<string, LangSkeleton[]>()
  for (const item of list) {
    const key = item.path.join('.')
    const bucket = byPath.get(key)
    if (bucket === undefined) byPath.set(key, [item])
    else bucket.push(item)
  }
  for (const bucket of byPath.values()) bucket.sort((left, right) => left.index - right.index)
  return path => byPath.get(path.join('.')) ?? NO_SKELETONS
}

function ViewSkeleton({ shape }: { shape: SkeletonShape }) {
  return <div className="dvui-skeleton" data-dvui-skeleton={shape} aria-hidden="true" style={{ minHeight: SKELETON_MIN_HEIGHT[shape] }}>
    {SKELETON_BARS[shape].map((width, index) => <span key={index} className="dvui-skeleton-bar" style={{ width }} />)}
  </div>
}

function findControl(view: ViewNode, id: string): ViewNode | undefined {
  if (ANSWER_TYPES.has(view.type) && view.id === id) return view
  for (const child of view.children ?? []) {
    const found = findControl(child, id)
    if (found) return found
  }
  return undefined
}

export function settledCardSummary(title: string, view: ViewNode, answer: Answer, t: ViewT): string {
  const node = findControl(view, answer.action)
  const values = answer.values
  let controlPart = ''
  if (Array.isArray(values.selected)) {
    controlPart = values.selected.map(String).join(', ')
  } else if (node?.type === 'submit') {
    controlPart = node.label || t('Send')
  }
  const inputPart = values.inputs !== null && typeof values.inputs === 'object' && !Array.isArray(values.inputs)
    ? inputsSummary(view, values.inputs)
    : ''
  return [title.trim(), controlPart, inputPart].filter(Boolean).join(' · ') || t('Your answer')
}

function OptionsInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const [picked, setPicked] = useState<string[]>([])
  const [customText, setCustomText] = useState('')
  const [customSelected, setCustomSelected] = useState(false)
  const options = optionsOf(node)
  const multi = node.multi === true
  const allowCustom = node.allowCustom === true
  const staged = multi || ctx.onFillDraft !== undefined || allowCustom
  const choose = (label: string) => {
    if (!ctx.editable) return
    if (multi) setPicked(current => current.includes(label) ? current.filter(item => item !== label) : [...current, label])
    else if (staged) { setPicked([label]); setCustomSelected(false) }
    else ctx.onSubmit?.(node.id!, { selected: [label] })
  }
  const customTrimmed = customText.trim()
  const activeCustom = allowCustom && customSelected && customTrimmed !== '' ? [customTrimmed] : []
  const effectivePicked = multi
    ? [...picked, ...activeCustom.filter(item => !picked.includes(item))]
    : (activeCustom.length > 0 ? activeCustom : picked)
  const values = () => ({ selected: effectivePicked })
  const onKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const tag = (event.target as { tagName?: string } | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    if (event.key.length !== 1) return
    const index = event.key.toUpperCase().charCodeAt(0) - 65
    if (index >= 0 && index < options.length && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); choose(options[index]!.label) }
  }
  const customPlaceholder = node.customPlaceholder ?? t('Type your own…')
  return <Fragment>
    <div className="dvui-options" role="group" aria-label={t('Options')} onKeyDown={onKey}>
      {options.map((option, index) => {
        const selected = staged && (multi ? picked.includes(option.label) : !customSelected && picked.includes(option.label))
        return <button key={option.label} type="button" className="dvui-option" disabled={!ctx.editable} aria-pressed={staged ? selected : undefined} aria-keyshortcuts={keyLetter(index).toLowerCase()} onClick={() => choose(option.label)}>
          <span className="dvui-key" aria-hidden="true">{keyLetter(index)}</span>
          <span className="dvui-option-body"><span className="dvui-option-label">{option.label}</span>{option.description ? <span className="dvui-option-desc">{option.description}</span> : null}</span>
          {selected ? <span className="dvui-check"><CheckIcon /></span> : null}
        </button>
      })}
      {allowCustom ? <div className="dvui-option dvui-option-custom" data-selected={activeCustom.length > 0 ? '' : undefined}>
        <span className="dvui-key" aria-hidden="true">{keyLetter(options.length)}</span>
        <input
          type="text"
          className="dvui-input dvui-custom-input"
          value={customText}
          readOnly={!ctx.editable}
          placeholder={customPlaceholder}
          aria-label={customPlaceholder}
          onFocus={() => { if (ctx.editable && customText.trim() !== '') { setCustomSelected(true); if (!multi) setPicked([]) } }}
          onChange={event => {
            const raw = event.target.value
            setCustomText(raw)
            const hasText = raw.trim() !== ''
            setCustomSelected(hasText)
            if (!multi && hasText) setPicked([])
          }}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || !ctx.editable || effectivePicked.length === 0) return
            event.preventDefault()
            const act = ctx.onSubmit ?? ctx.onFillDraft
            act?.(node.id!, values())
          }}
        />
        {activeCustom.length > 0 ? <span className="dvui-check"><CheckIcon /></span> : null}
      </div> : null}
    </div>
    {staged ? <div className="dvui-actions">
      {ctx.onFillDraft ? <ActionButton host={ctx.ButtonComponent} primary={!directAnswer(ctx)} disabled={ctx.fillLocked || effectivePicked.length === 0} onClick={() => ctx.onFillDraft?.(node.id!, values())}>{t('Fill composer')}</ActionButton> : null}
      {directAnswer(ctx) ? <ActionButton host={ctx.ButtonComponent} primary disabled={ctx.answerLocked || effectivePicked.length === 0} onClick={() => ctx.onSubmit?.(node.id!, values())}>{t('Submit')}</ActionButton> : null}
    </div> : null}
  </Fragment>
}

function SettledOptions({ node, answer, t }: { node: ViewNode; answer?: Answer | null; t: ViewT }) {
  const selected = answerValues(answer, node)?.selected
  const chosen = Array.isArray(selected) ? selected.map(String) : []
  const declared = optionsOf(node)
  const declaredLabels = new Set(declared.map(option => option.label))
  const customChosen = chosen.filter(label => !declaredLabels.has(label))
  return <div className="dvui-options" role="group" aria-label={t('Your answer')}>
    {declared.map(option => <div key={option.label} className="dvui-option" aria-pressed={chosen.includes(option.label) || undefined}><span className="dvui-option-body"><span className="dvui-option-label">{option.label}</span>{option.description ? <span className="dvui-option-desc">{option.description}</span> : null}</span>{chosen.includes(option.label) ? <span className="dvui-check" role="img" aria-label={t('Selected')}><CheckIcon /></span> : null}</div>)}
    {customChosen.map(label => <div key={`custom-${label}`} className="dvui-option" aria-pressed><span className="dvui-option-body"><span className="dvui-option-label">{label}</span></span><span className="dvui-check" role="img" aria-label={t('Selected')}><CheckIcon /></span></div>)}
  </div>
}

function WidgetTable({ node, lookup, Markdown, labels, ask, t }: { node: ViewNode; lookup: (name: string) => unknown; Markdown: ComponentType<MarkdownProps>; labels: ViewLabels; ask?: AskHandler; t: ViewT }) {
  const columns = (Array.isArray(node.columns) ? node.columns : []) as { key?: string; label: string; format?: string; currency?: string }[]
  const rawRows = (Array.isArray(node.rows) ? node.rows : []).map(row => (Array.isArray(row) ? row : []).map(cell => resolve(cell, lookup, '')))
  const numeric = columns.map((_, index) => {
    const cells = rawRows.map(row => row[index]).filter(cell => cell !== undefined && cell !== '')
    return cells.length > 0 && cells.every(cell => typeof cell === 'number' || (typeof cell === 'string' && NUMERIC_CELL.test(cell.trim())))
  })
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  const sortable = node.sortable === true
  const frozen = node.freezeFirstColumn === true
  const highlight = new Set(Array.isArray(node.highlightRows) ? node.highlightRows : [])
  const [sort, setSort] = useState<{ index: number; desc: boolean } | null>(null)
  const sortBy = (index: number) => setSort(current => current === null || current.index !== index ? { index, desc: false } : current.desc ? null : { index, desc: true })
  const maxima = columns.map((_, index) => Math.max(0, ...rawRows.map(row => {
    const value = Number(row[index])
    return Number.isFinite(value) ? Math.abs(value) : 0
  })))
  const order = rawRows.map((_, index) => index)
  if (sortable && sort !== null && sort.index < columns.length) {
    const direction = sort.desc ? -1 : 1
    order.sort((left, right) => {
      const a = rawRows[left]![sort.index]
      const b = rawRows[right]![sort.index]
      if (numeric[sort.index]) {
        const leftNum = parseNumericCell(a)
        const rightNum = parseNumericCell(b)
        if (leftNum !== null && rightNum !== null) return (leftNum - rightNum) * direction
        return leftNum === null && rightNum === null ? 0 : leftNum === null ? 1 : -1
      }
      if (typeof a === 'number' && typeof b === 'number') return (a - b) * direction
      return String(cellText(a)).localeCompare(String(cellText(b))) * direction
    })
  }
  const renderCell = (raw: unknown, column: { format?: string; currency?: string }, index: number) => {
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && (raw as { type?: unknown }).type === 'badge') {
      return isVisible(raw as ViewNode, lookup) ? <BadgeNode node={raw as ViewNode} lookup={lookup} /> : null
    }
    const format = column.format
    if (format === 'sparkline' && Array.isArray(raw)) {
      const values = raw.map(item => Number(item)).filter(item => Number.isFinite(item))
      if (values.length >= 2) {
        const parts = sparkline({
          kind: 'sparkline', categories: values.map((_, at) => String(at)),
          series: [{ name: '', color: PALETTE[0]!, values, type: 'bar' }],
          unit: '', stacked: false, annotations: [],
        }, 72).parts
        return <svg className="dvui-table-spark" viewBox="0 0 72 44" role="img" aria-label={values.map(item => formatNumber(item)).join(', ')}>{parts}</svg>
      }
    }
    if (format === 'bar' && typeof raw === 'number' && Number.isFinite(raw)) {
      const max = maxima[index] || 1
      return <span className="dvui-table-bar" role="img" aria-label={formatNumber(raw)}><i style={{ width: `${Math.max(0, Math.min(100, (Math.abs(raw) / max) * 100))}%` }} /></span>
    }
    if (format === 'badge') return <span className="dvui-badge" data-tone="neutral">{cellText(raw)}</span>
    if ((format === 'number' || format === 'currency' || format === 'percent') && typeof raw === 'number' && Number.isFinite(raw)) {
      if (format === 'currency') {
        try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: column.currency ?? 'USD' }).format(raw) } catch { return formatNumber(raw) }
      }
      return format === 'percent' ? `${formatNumber(raw)}%` : formatNumber(raw)
    }
    const text = cellText(raw)
    if (text !== '' && RICH_MARKDOWN_CELL.test(text)) return <Markdown text={text} labels={labels} variant="compact" />
    return text
  }
  const rowElement = (row: unknown[]): FollowupElement => ({
    label: cellText(row[0]),
    detail: columns.slice(1).map((column, index) => {
      const text = cellText(row[index + 1])
      return text === '' ? '' : `${column.label} ${text}`
    }).filter(Boolean).join(' · '),
  })
  const cellClass = (index: number) => `${numeric[index] ? 'dvui-num' : ''}${frozen && index === 0 ? ' dvui-table-sticky' : ''}`.trim() || undefined
  return <div className={`dvui-table-wrap${frozen ? ' dvui-table-frozen' : ''}`}>
    <div className="dvui-table"><table><thead><tr>{columns.map((column, index) => {
      const sorted = sort?.index === index ? (sort.desc ? 'descending' : 'ascending') : 'none'
      return <th key={column.key ?? index} scope="col" aria-sort={sortable ? sorted : undefined} className={cellClass(index)}>
        {sortable
          ? <button type="button" className="dvui-table-sort" onClick={() => sortBy(index)}>{column.label}<span aria-hidden="true">{sort?.index === index ? (sort.desc ? '↓' : '↑') : '↕'}</span></button>
          : column.label}
      </th>
    })}{ask ? <th scope="col" className="dvui-ask-cell" /> : null}</tr></thead><tbody>{order.map(rowIndex => <tr key={rowIndex} data-highlight={highlight.has(rowIndex) ? '' : undefined}>
      {columns.map((column, index) => <td key={column.key ?? index} className={cellClass(index)}>{renderCell(rawRows[rowIndex]![index], column, index)}</td>)}
      {ask ? <td className="dvui-ask-cell"><AskButton ask={ask} element={rowElement(rawRows[rowIndex]!)} t={t} /></td> : null}
    </tr>)}</tbody></table></div>
    {caption !== '' ? <div className="dvui-caption">{caption}</div> : null}
  </div>
}

function WidgetProgress({ node, lookup, t }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT }) {
  const tone = resolve(node.tone, lookup)
  const toneAttr = TONES.includes(String(tone)) ? String(tone) : undefined
  const right = node.valueLabel !== undefined ? asText(resolve(node.valueLabel, lookup, '')) : undefined
  if (Array.isArray(node.segments) && node.segments.length > 0) {
    const parts = node.segments.map(segment => ({
      label: typeof segment?.label === 'string' ? segment.label : '',
      tone: typeof segment?.tone === 'string' ? segment.tone : undefined,
      value: Math.max(0, Number(resolve(segment?.value, lookup, 0)) || 0),
    }))
    const total = parts.reduce((sum, part) => sum + part.value, 0) || 1
    const summary = parts.map(part => `${part.label !== '' ? `${part.label} ` : ''}${Math.round((part.value / total) * 100)}%`).join(', ')
    return <div className="dvui-progress dvui-progress-segmented" data-tone={toneAttr}>
      {node.label !== undefined || right !== undefined ? <span className="dvui-progress-label"><span>{node.label}</span>{right !== undefined ? <span>{right}</span> : null}</span> : null}
      <div className="dvui-progress-track dvui-progress-segments" role="img" aria-label={`${node.label ?? t('Progress')}: ${summary}`} aria-roledescription={t('Segmented bar')}>
        {parts.map((part, index) => <div key={index} className="dvui-progress-fill" data-tone={part.tone} style={{ flexGrow: part.value, flexBasis: 0 }} />)}
      </div>
      {parts.some(part => part.label !== '') ? <div className="dvui-progress-legend">{parts.filter(part => part.label !== '').map((part, index) => <span key={index}><i data-tone={part.tone} />{part.label} {Math.round((part.value / total) * 100)}%</span>)}</div> : null}
    </div>
  }
  let percent: number
  if (node.percent !== undefined) percent = Number(resolve(node.percent, lookup, 0))
  else {
    const max = Number(resolve(node.max, lookup, 0))
    percent = max > 0 ? (Number(resolve(node.value, lookup, 0)) / max) * 100 : 0
  }
  percent = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
  const text = right ?? `${Math.round(percent)}%`
  if (node.variant === 'ring') {
    const size = 96
    const stroke = 10
    const radius = (size - stroke) / 2
    const circumference = 2 * Math.PI * radius
    return <div className="dvui-progress dvui-progress-ring" data-tone={toneAttr}>
      <div className="dvui-progress-ring-figure">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} aria-label={node.label ?? t('Progress')} aria-valuetext={text}>
          <circle className="dvui-progress-ring-track" cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} />
          <circle className="dvui-progress-ring-fill" cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(circumference * percent) / 100} ${circumference}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        </svg>
        <span className="dvui-progress-ring-value">{text}</span>
      </div>
      {node.label !== undefined ? <span className="dvui-progress-label"><span>{node.label}</span></span> : null}
    </div>
  }
  return <div className="dvui-progress" data-tone={toneAttr}><span className="dvui-progress-label"><span>{node.label}</span><span>{text}</span></span><div className="dvui-progress-track" role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} aria-label={node.label ?? t('Progress')} aria-valuetext={text}><div className="dvui-progress-fill" data-incomplete={Math.round(percent) < 100 ? '' : undefined} style={{ width: `${percent}%` }} /></div></div>
}

function useMetricCountUp(value: number, enabled: boolean) {
  const canAnimate = enabled
    && typeof requestAnimationFrame === 'function'
    && !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [shown, setShown] = useState(canAnimate ? 0 : value)
  const renderedValue = useRef(canAnimate ? 0 : value)
  useEffect(() => {
    if (!canAnimate) {
      if (renderedValue.current !== value) {
        renderedValue.current = value
        setShown(value)
      }
      return undefined
    }
    const from = renderedValue.current
    if (from === value) return undefined
    const decimals = Math.min(6, (String(value).split('.')[1] ?? '').length)
    const factor = decimals === 0 ? 1 : 10 ** decimals
    const started = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const ratio = Math.min(1, (now - started) / 600)
      if (ratio >= 1) {
        if (renderedValue.current !== value) {
          renderedValue.current = value
          setShown(value)
        }
        return
      }
      const eased = 1 - (1 - ratio) ** 3
      const raw = from + (value - from) * eased
      const rounded = decimals === 0 ? Math.round(raw) : Math.round(raw * factor) / factor
      const next = rounded === 0 ? 0 : rounded
      if (next !== renderedValue.current) {
        renderedValue.current = next
        setShown(next)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, canAnimate])
  return shown
}
export function metricTrendSummary(trend: readonly number[], unit: string, t: ViewT = english): string {
  if (trend.length < 2) return t('Trend')
  const start = trend[0]!
  const end = trend[trend.length - 1]!
  const min = Math.min(...trend)
  const max = Math.max(...trend)
  const startNum = formatNumber(start)
  const endNum = formatNumber(end)
  const direction = startNum === endNum ? t('flat') : end > start ? t('rising') : t('falling')
  const fmt = (value: number) => unit ? `${formatNumber(value)} ${unit}` : formatNumber(value)
  return t('Trend: {direction}, from {start} to {end}, range {min} to {max}', {
    direction,
    start: unit ? `${startNum} ${unit}` : startNum,
    end: unit ? `${endNum} ${unit}` : endNum,
    min: fmt(min),
    max: fmt(max),
  })
}

function WidgetMetric({ node, lookup, t = english, noMotion = false }: { node: ViewNode; lookup: (name: string) => unknown; t?: ViewT; noMotion?: boolean }) {
  const tone = resolve(node.tone, lookup)
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  const resolved = resolve(node.value, lookup, '—')
  const unit = node.unit === undefined ? '' : asText(resolve(node.unit, lookup, ''))
  const numeric = typeof resolved === 'number' && Number.isFinite(resolved)
  const counted = useMetricCountUp(numeric ? resolved : 0, numeric && !noMotion)
  const display = `${numeric ? grouped(counted) : asText(resolved)}${unit ? ` ${unit}` : ''}`
  const deltaValue = node.delta === undefined ? undefined : resolve(node.delta, lookup, undefined)
  const delta = typeof deltaValue === 'number' && Number.isFinite(deltaValue) ? deltaValue : undefined
  const deltaToneValue = resolve(node.deltaTone, lookup, undefined)
  const deltaTone = deltaToneValue === 'good' || deltaToneValue === 'bad' || deltaToneValue === 'neutral'
    ? deltaToneValue
    : delta === undefined ? undefined : delta > 0 ? 'good' : delta < 0 ? 'bad' : 'neutral'
  const deltaLabel = node.deltaLabel === undefined ? '' : asText(resolve(node.deltaLabel, lookup, ''))
  const trend = Array.isArray(node.trend) ? node.trend.map(item => Number(resolve(item, lookup, 0))).filter(item => Number.isFinite(item)) : []
  const trendParts = trend.length >= 2
    ? sparkline({
      kind: 'sparkline', categories: trend.map((_, index) => String(index)),
      series: [{ name: '', color: PALETTE[0]!, values: trend, type: 'bar' }],
      unit: '', stacked: false, annotations: [],
    }, 120).parts
    : null
  const targetValue = node.target === undefined ? undefined : resolve(node.target, lookup, undefined)
  const target = typeof targetValue === 'number' && Number.isFinite(targetValue) ? targetValue : undefined
  const attainment = target !== undefined && numeric && target !== 0 ? Math.round(((resolved as number) / target) * 100) : undefined
  return <div className="dvui-metric" data-tone={TONES.includes(String(tone)) ? String(tone) : undefined}>
    <span className="dvui-metric-label">{node.label}</span>
    <span className="dvui-metric-value">{display}</span>
    {delta !== undefined ? <span className="dvui-metric-delta" data-tone={deltaTone}><span aria-hidden="true">{delta > 0 ? '▲' : delta < 0 ? '▼' : '■'}</span>{formatNumber(Math.abs(delta))}{deltaLabel !== '' ? ` ${deltaLabel}` : ''}</span> : null}
    {trendParts !== null ? <span className="dvui-metric-trend"><svg viewBox="0 0 120 44" role="img" aria-label={metricTrendSummary(trend, unit, t)}>{trendParts}</svg></span> : null}
    {target !== undefined ? <span className="dvui-metric-target">
      <span className="dvui-metric-target-bar"><i style={{ width: `${Math.max(0, Math.min(100, attainment ?? 0))}%` }} /></span>
      <span>{attainment === undefined ? `${formatNumber(target)}${unit ? ` ${unit}` : ''}` : t('{percent}% of {target}', { percent: attainment, target: `${formatNumber(target)}${unit ? ` ${unit}` : ''}` })}</span>
    </span> : null}
    {caption !== '' ? <span className="dvui-caption">{caption}</span> : null}
  </div>
}

function WidgetCallout({ node, lookup, Markdown, labels }: { node: ViewNode; lookup: (name: string) => unknown; Markdown: ComponentType<MarkdownProps>; labels: ViewLabels }) {
  const tone = resolve(node.tone, lookup)
  return <div className="dvui-callout" data-tone={CALLOUT_TONES.includes(String(tone)) ? String(tone) : 'info'}><span className="dvui-callout-icon" aria-hidden="true"><InfoIcon /></span><div><Markdown text={asText(resolve(node.text, lookup, ''))} labels={labels} variant="compact" /></div></div>
}

export function sourceHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

function WidgetSources({ node, t }: { node: ViewNode; t: ViewT }) {
  const items = sourcesOf(node)
  if (node.numbered !== true) {
    return <div className="dvui-sources" role="list" aria-label={t('Sources')}>{items.map((item, index) => <a key={`${item.url}-${index}`} role="listitem" className="dvui-source" href={item.url} target="_blank" rel="noopener noreferrer" title={item.url}><LinkIcon />{item.label}</a>)}</div>
  }
  const anchor = typeof node.id === 'string' ? node.id.replace(/[\s#]/g, '') : ''
  return <div className="dvui-sources dvui-sources-numbered" role="list" aria-label={t('Sources')}>{items.map((item, index) => {
    const host = sourceHost(item.url)
    return <HoverFocusTooltip
      key={`${item.url}-${index}`}
      className="dvui-source-item"
      role="listitem"
      tooltipClassName="dvui-source-preview"
      content={<><b aria-hidden="true">{item.label}</b>{host !== '' ? <span aria-hidden="true">{host}</span> : null}<span>{item.url}</span></>}
    >
      {triggerProps => (
        <a
          id={anchor !== '' ? `dvui-source-${anchor}-${index + 1}` : undefined}
          className="dvui-source"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          {...triggerProps}
        >
          <span className="dvui-source-number">{index + 1}</span>
          <span className="dvui-source-label">{item.label}</span>
          {host !== '' ? <span className="dvui-source-domain">{host}</span> : null}
        </a>
      )}
    </HoverFocusTooltip>
  })}</div>
}

const STEP_STATUSES = new Set(['done', 'active', 'blocked', 'pending'])
const STEP_LABEL: Record<string, React.CSSProperties> = {
  active: { color: 'var(--dsw-alias-label-primary)', fontWeight: 600 },
  blocked: { color: 'var(--dsw-alias-state-error-primary)' },
  pending: { color: 'var(--dsw-alias-label-secondary)' },
  done: { color: 'var(--dsw-alias-label-primary)' },
}

function WidgetSteps({ node, lookup, t }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT }) {
  const items = stepsOf(node)
  return <ol className="dvui-steps" role="list" aria-label={t('Steps')} aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 2, margin: 0, padding: 0, listStyle: 'none' }}>{items.map((item, index) => {
    const status = resolve(item.status, lookup, 'pending')
    const state = typeof status === 'string' && STEP_STATUSES.has(status) ? status : 'pending'
    const detail = item.detail === undefined ? '' : asText(resolve(item.detail, lookup, ''))
    const time = item.time === undefined ? '' : asText(resolve(item.time, lookup, ''))
    const last = index === items.length - 1
    return <li key={`${item.label}-${index}`} className="dvui-step" data-status={state} aria-current={state === 'active' ? 'step' : undefined}
      style={{ display: 'flex', gap: 10, minWidth: 0 }}>
      <span aria-hidden="true" style={{ flex: 'none', width: 12, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <span className="dvui-step-dot" style={{ flex: 'none', width: 9, height: 9, marginTop: 6, borderRadius: '50%' }} />
        {last ? null : <span className="dvui-step-line" style={{ flex: '1 1 auto', minHeight: 8, margin: '2px 0 -2px' }} />}
      </span>
      <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1, paddingBottom: last ? 0 : 10 }}>
        <span style={{ fontSize: 13, lineHeight: '20px', fontWeight: 500, overflowWrap: 'anywhere', ...STEP_LABEL[state] }}>{item.label}{time !== '' ? <span className="dvui-step-time">{time}</span> : null}</span>
        {detail === '' ? null : node.collapsible === true
          ? <details className="dvui-step-detail"><summary>{t('Details')}</summary><span className="dvui-option-desc">{detail}</span></details>
          : <span className="dvui-option-desc">{detail}</span>}
      </span>
    </li>
  })}</ol>
}

function InputHead({ id, label, value }: { id: string; label?: string; value?: string }) {
  return <div className="dvui-input-head"><label htmlFor={id} className="dvui-input-label">{label}</label>{value !== undefined ? <output htmlFor={id} className="dvui-input-value">{value}</output> : null}</div>
}
const numericBound = (bound: unknown) => typeof bound === 'number' && Number.isFinite(bound) ? bound : typeof bound === 'string' && bound.trim() !== '' && Number.isFinite(Number(bound)) ? Number(bound) : undefined

function SliderInput({ node, ctx }: { node: ViewNode; ctx: Ctx }) {
  const id = useId()
  const value = Number(ctx.values[node.id!])
  const min = numericBound(resolve(node.min, ctx.lookup, undefined))
  const max = numericBound(resolve(node.max, ctx.lookup, undefined))
  const rawPercent = min !== undefined && max !== undefined && max > min && Number.isFinite(value) ? ((value - min) / (max - min)) * 100 : 0
  const percent = Math.max(0, Math.min(100, rawPercent))
  return <div className="dvui-input-row"><InputHead id={id} label={node.label} value={withUnit(grouped(value), node.unit)} /><input id={id} type="range" className="dvui-range" min={min} max={max} step={node.step ?? 'any'} value={value} disabled={ctx.locked} style={{ '--_dvui-fill': `${percent}%` } as React.CSSProperties} onChange={event => ctx.setInput(node.id!, Number(event.target.value))} /></div>
}

function NumberInput({ node, ctx }: { node: ViewNode; ctx: Ctx }) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const value = ctx.values[node.id!]
  const min = numericBound(resolve(node.min, ctx.lookup, undefined))
  const max = numericBound(resolve(node.max, ctx.lookup, undefined))
  return <div className="dvui-input-row"><InputHead id={id} label={node.label} /><span className="dvui-number"><input id={id} className="dvui-input" type="number" inputMode="decimal" value={draft ?? asText(value)} min={min} max={max} step={node.step ?? 'any'} disabled={ctx.locked} onChange={event => {
    const raw = event.target.value
    setDraft(raw)
    const next = Number(raw)
    if (raw.trim() === '' || !Number.isFinite(next) || (min !== undefined && next < min) || (max !== undefined && next > max)) return
    ctx.setInput(node.id!, next)
  }} onBlur={() => setDraft(null)} />{node.unit ? <span className="dvui-unit">{node.unit}</span> : null}</span></div>
}

function ChoiceInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const labelId = useId()
  const options = optionsOf(node)
  const declaredValues = useMemo(() => new Set(options.map(choiceValue)), [options])
  const current = ctx.values[node.id!]
  const multi = node.multi === true
  const allowCustom = node.allowCustom === true
  const customPlaceholder = node.customPlaceholder ?? t('Other…')
  const activeCustom = multi
    ? (Array.isArray(current) ? current.find(item => typeof item === 'string' && !declaredValues.has(item)) : undefined)
    : (typeof current === 'string' && !declaredValues.has(current) ? current : undefined)
  const [customDraft, setCustomDraft] = useState<string>(() => typeof activeCustom === 'string' ? activeCustom : '')
  useEffect(() => {
    if (typeof activeCustom === 'string') {
      setCustomDraft(prev => prev.trim() === activeCustom ? prev : activeCustom)
    }
  }, [activeCustom])

  if (multi) {
    const list = Array.isArray(current) ? current : []
    const committedCustom = list.find(item => !declaredValues.has(item as never))
    const customChecked = committedCustom !== undefined
    const toggleDeclared = (val: unknown) => {
      const next = list.includes(val) ? list.filter(item => item !== val) : [...list, val]
      ctx.setInput(node.id!, next)
    }
    const updateCustom = (raw: string) => {
      setCustomDraft(raw)
      const base = list.filter(item => declaredValues.has(item as never))
      const trimmed = raw.trim()
      if (trimmed === '') ctx.setInput(node.id!, base)
      else if (declaredValues.has(trimmed)) ctx.setInput(node.id!, base.includes(trimmed) ? base : [...base, trimmed])
      else ctx.setInput(node.id!, [...base, trimmed])
    }
    return <div className="dvui-input-row">
      <span className="dvui-input-label" id={labelId}>{node.label}</span>
      <div className="dvui-checks" role="group" aria-labelledby={labelId}>
        {options.map(option => {
          const val = choiceValue(option)
          const checked = list.includes(val)
          return <button key={option.label} type="button" role="checkbox" className="dvui-check-option" aria-checked={checked} disabled={ctx.locked} onClick={() => toggleDeclared(val)}>
            <span className="dvui-check-box" aria-hidden="true">{checked ? <CheckIcon /> : null}</span>
            <span>{option.label}</span>
          </button>
        })}
        {allowCustom ? <div className="dvui-custom-row">
          <button
            type="button"
            role="checkbox"
            className="dvui-check-option"
            aria-checked={customChecked}
            aria-label={customPlaceholder}
            disabled={ctx.locked}
            onClick={() => {
              const base = list.filter(item => declaredValues.has(item as never))
              if (customChecked) ctx.setInput(node.id!, base)
              else if (customDraft.trim() !== '') ctx.setInput(node.id!, [...base, customDraft.trim()])
            }}
          >
            <span className="dvui-check-box" aria-hidden="true">{customChecked ? <CheckIcon /> : null}</span>
          </button>
          <input
            type="text"
            className="dvui-input dvui-custom-input"
            value={customDraft}
            disabled={ctx.locked}
            placeholder={customPlaceholder}
            aria-label={customPlaceholder}
            onChange={event => updateCustom(event.target.value)}
          />
        </div> : null}
      </div>
    </div>
  }

  const onRadioKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const tag = (event.target as { tagName?: string } | null)?.tagName
    if (ctx.locked || tag === 'INPUT' || tag === 'TEXTAREA') return
    const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
    if (delta === 0) return
    const radios = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')]
    if (radios.length === 0) return
    const currentIndex = radios.indexOf(event.target as HTMLButtonElement)
    const nextIndex = ((currentIndex === -1 ? 0 : currentIndex) + delta + radios.length) % radios.length
    event.preventDefault()
    radios[nextIndex]?.focus()
    if (nextIndex < options.length) ctx.setInput(node.id!, choiceValue(options[nextIndex]!))
    else if (customDraft.trim() !== '') ctx.setInput(node.id!, customDraft.trim())
  }

  if (allowCustom) {
    const isCustom = current !== undefined && !declaredValues.has(current as never)
    const activeDeclared = options.findIndex(option => choiceValue(option) === current)
    const focusIndex = isCustom ? options.length : (activeDeclared >= 0 ? activeDeclared : 0)
    return <div className="dvui-input-row">
      <span className="dvui-input-label" id={labelId}>{node.label}</span>
      <div className="dvui-radios" role="radiogroup" aria-labelledby={labelId} onKeyDown={onRadioKey}>
        {options.map((option, index) => <button key={option.label} type="button" role="radio" className="dvui-radio" tabIndex={index === focusIndex ? 0 : -1} aria-checked={choiceValue(option) === current} disabled={ctx.locked} onClick={() => ctx.setInput(node.id!, choiceValue(option))}><span className="dvui-radio-dot" aria-hidden="true" />{option.label}</button>)}
        <div className="dvui-custom-row">
          <button
            type="button"
            role="radio"
            className="dvui-radio"
            tabIndex={options.length === focusIndex ? 0 : -1}
            aria-checked={isCustom}
            aria-label={customPlaceholder}
            disabled={ctx.locked}
            onClick={() => { if (customDraft.trim() !== '') ctx.setInput(node.id!, customDraft.trim()) }}
          >
            <span className="dvui-radio-dot" aria-hidden="true" />
          </button>
          <input
            type="text"
            className="dvui-input dvui-custom-input"
            value={customDraft}
            disabled={ctx.locked}
            placeholder={customPlaceholder}
            aria-label={customPlaceholder}
            onFocus={() => { if (!ctx.locked && customDraft.trim() !== '') ctx.setInput(node.id!, customDraft.trim()) }}
            onChange={event => {
              const raw = event.target.value
              setCustomDraft(raw)
              if (raw.trim() !== '') ctx.setInput(node.id!, raw.trim())
            }}
          />
        </div>
      </div>
    </div>
  }

  const side = options.length <= 5 && options.every(option => [...option.label].length <= 16)
  const activeRadio = Math.max(0, options.findIndex(option => choiceValue(option) === current))
  return <div className="dvui-input-row"><span className="dvui-input-label" id={labelId}>{node.label}</span>{side
    ? <Segmented label={node.label ?? ''} value={options.findIndex(option => choiceValue(option) === current)} className="dvui-choice-seg">{options.map(option => <button key={option.label} type="button" aria-pressed={choiceValue(option) === current} disabled={ctx.locked} onClick={() => ctx.setInput(node.id!, choiceValue(option))}>{option.label}</button>)}</Segmented>
    : <div className="dvui-radios" role="radiogroup" aria-labelledby={labelId} onKeyDown={onRadioKey}>{options.map((option, index) => <button key={option.label} type="button" role="radio" className="dvui-radio" tabIndex={index === activeRadio ? 0 : -1} aria-checked={choiceValue(option) === current} disabled={ctx.locked} onClick={() => ctx.setInput(node.id!, choiceValue(option))}><span className="dvui-radio-dot" aria-hidden="true" />{option.label}</button>)}</div>}</div>
}

function ToggleInput({ node, ctx }: { node: ViewNode; ctx: Ctx }) {
  const on = ctx.values[node.id!] === true
  return <div className="dvui-toggle"><span className="dvui-input-label">{node.label}</span><button type="button" role="switch" className="dvui-switch" aria-checked={on} aria-label={node.label} disabled={ctx.locked} onClick={() => ctx.setInput(node.id!, !on)}><span className="dvui-switch-knob" aria-hidden="true" /></button></div>
}

function TextInput({ node, ctx }: { node: ViewNode; ctx: Ctx }) {
  const id = useId()
  const readOnly = node.readOnly === true
  const value = asText(ctx.values[node.id!] ?? '')
  const shared = {
    id, className: 'dvui-input', value, autoComplete: 'off' as const, spellCheck: false,
    placeholder: node.placeholder, maxLength: typeof node.maxLength === 'number' ? node.maxLength : undefined,
    readOnly: ctx.locked || readOnly, 'aria-label': node.label,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { if (!readOnly) ctx.setInput(node.id!, event.target.value) },
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const send = node.multiline === true ? event.metaKey || event.ctrlKey : true
      if (event.key !== 'Enter' || !send || event.nativeEvent.isComposing || ctx.submitPrimary === undefined) return
      event.preventDefault()
      ctx.submitPrimary()
    },
  }
  return <div className="dvui-input-row">
    <InputHead id={id} label={node.label} />
    {node.multiline === true
      ? <textarea {...shared} rows={Math.min(10, Math.max(3, (value.match(/\n/g)?.length ?? 0) + 1))} />
      : <input {...shared} type="text" />}
  </div>
}

function BadgeNode({ node, lookup }: { node: ViewNode; lookup: (name: string) => unknown }) {
  const tone = resolve(node.tone, lookup)
  return <span className="dvui-badge" data-tone={typeof tone === 'string' && BADGE_TONES.has(tone) ? tone : undefined}>{asText(resolve(node.text, lookup, ''))}</span>
}

function ActionNode({ node, ctx }: { node: ViewNode; ctx: Ctx }) {
  const toneRaw = resolve(node.tone, ctx.lookup)
  const tone = typeof toneRaw === 'string' && ACTION_TONES.has(toneRaw) ? toneRaw : 'neutral'
  return <button
    type="button"
    className="dvui-action"
    data-tone={tone}
    disabled={!ctx.editable}
    onClick={() => { if (node.set !== undefined) ctx.runAction(node.set) }}
  >
    {node.label}
  </button>
}

function CardImage({ src, alt, caption, t, resolveImage }: { src: string; alt: string; caption?: string; t: ViewT; resolveImage?: (src: string) => Promise<string | undefined> }) {
  const remote = /^https:\/\//i.test(src)
  const [url, setUrl] = useState<string | undefined>(remote ? src : undefined)
  const [failed, setFailed] = useState(false)
  const [readerTick, setReaderTick] = useState(0)
  useEffect(() => subscribeWorkspaceImageReader(() => setReaderTick(tick => tick + 1)), [])
  useEffect(() => {
    setFailed(false)
    if (remote) { setUrl(src); return undefined }
    setUrl(undefined)
    if (resolveImage === undefined) { setFailed(true); return undefined }
    let live = true
    void Promise.resolve(resolveImage(src)).then(
      next => { if (live) { setUrl(next); setFailed(next === undefined) } },
      () => { if (live) setFailed(true) },
    )
    return () => { live = false }
  }, [src, remote, resolveImage, readerTick])
  return <figure className="dvui-image">
    {failed
      ? <div className="dvui-image-fallback" role="img" aria-label={alt}>{alt || t('Image unavailable')}</div>
      : url === undefined ? null
        : <img className="dvui-image-img" src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} />}
    {caption ? <figcaption className="dvui-caption">{caption}</figcaption> : null}
  </figure>
}

function ImageNode({ node, lookup, t, resolveImage }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT; resolveImage?: (src: string) => Promise<string | undefined> }) {
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  return <CardImage src={String(node.src ?? '')} alt={typeof node.alt === 'string' ? node.alt : ''} caption={caption} t={t} resolveImage={resolveImage} />
}

type ChildProps = { node: ViewNode; ctx: Ctx; Markdown: ComponentType<MarkdownProps>; labels: ViewLabels; t: ViewT; path: readonly number[]; skeletons: SkeletonAt }

function ChildSlots({ node, ctx, Markdown, labels, t, path, skeletons }: ChildProps) {
  const children = node.children ?? []
  const slots = skeletons(path)
  const drawn: ReactNode[] = []
  for (let position = 0, cursor = 0; position < children.length + slots.length; position += 1) {
    if (cursor < slots.length && slots[cursor]!.index === position) {
      drawn.push(<ViewSkeleton key={`skeleton-${position}`} shape={slots[cursor]!.shape} />)
      cursor += 1
      continue
    }
    const index = position - cursor
    const child = children[index]
    if (child === undefined) continue
    // The key follows the slot the node is drawn in, not its index among
    // the validated children: a skeleton ahead of it that a later line
    // fills would move that index, and a node already on screen would
    // change key, keep the old fiber's state and replay its entrance.
    drawn.push(<WidgetNode key={child.id ?? `${child.type}-${position}`} node={child} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={[...path, index]} skeletons={skeletons} />)
  }
  return <>{drawn}</>
}

// One panel at a time, chosen from a tab row. A streaming slot keeps its place
// in the row so a panel that has not arrived yet does not shift the others.
function TabsNode({ node, ctx, Markdown, labels, t, path, skeletons }: ChildProps) {
  const children = node.children ?? []
  const slots = skeletons(path)
  const total = children.length + slots.length
  const base = useId()
  const list = useRef<HTMLDivElement>(null)
  const panels: { slot: number; title: string; body: ReactNode }[] = []
  for (let position = 0, cursor = 0; position < total; position += 1) {
    if (cursor < slots.length && slots[cursor]!.index === position) {
      panels.push({ slot: position, title: '', body: <ViewSkeleton shape={slots[cursor]!.shape} /> })
      cursor += 1
      continue
    }
    const index = position - cursor
    const child = children[index]
    if (child === undefined || !isVisible(child, ctx.lookup)) continue
    // The key follows the slot, not the index among the resolved children: a
    // skeleton ahead of it that a later line fills would otherwise move the
    // index and remount a panel whose inputs are still half written.
    panels.push({
      slot: position,
      title: child.label ?? String(position + 1),
      body: <WidgetNode key={child.id ?? `${child.type}-${position}`} node={child} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={[...path, index]} skeletons={skeletons} />,
    })
  }
  const [pickedSlot, setPickedSlot] = useState<number | null>(() => panels[0]?.slot ?? null)
  const visibleTotal = panels.length
  if (visibleTotal === 0) return null
  const pickedIndex = pickedSlot === null ? -1 : panels.findIndex(panel => panel.slot === pickedSlot)
  const current = pickedIndex >= 0 ? pickedIndex : 0
  const move = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 }
    const at = event.key === 'Home' ? 0
      : event.key === 'End' ? visibleTotal - 1
        : step[event.key] === undefined ? undefined
          : (current + step[event.key]! + visibleTotal) % visibleTotal
    if (at === undefined) return
    event.preventDefault()
    setPickedSlot(panels[at]!.slot)
    list.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[at]?.focus()
  }
  return <div className="dvui-tabs">
    <div className="dvui-tablist" role="tablist" aria-label={node.label ?? t('Tabs')} ref={list} onKeyDown={move}>
      {panels.map((panel, index) => <button key={panel.slot} type="button" role="tab" className="dvui-tab" id={`${base}-tab-${panel.slot}`}
        aria-selected={index === current} aria-controls={`${base}-panel-${panel.slot}`} tabIndex={index === current ? 0 : -1}
        onClick={() => setPickedSlot(panel.slot)}>{panel.title}</button>)}
    </div>
    {panels.map((panel, index) => <div key={panel.slot} className="dvui-tabpanel" role="tabpanel" id={`${base}-panel-${panel.slot}`}
      aria-labelledby={`${base}-tab-${panel.slot}`} tabIndex={0} hidden={index !== current}>{panel.body}</div>)}
  </div>
}

function WidgetNode({ node, ctx, Markdown, labels, t, path, skeletons }: { node: ViewNode; ctx: Ctx; Markdown: ComponentType<MarkdownProps>; labels: ViewLabels; t: ViewT; path: readonly number[]; skeletons: SkeletonAt }) {
  const { lookup } = ctx
  if (!isVisible(node, lookup)) return null
  switch (node.type) {
    case 'stack': case 'row': return <div className={node.type === 'row' ? 'dvui-row' : 'dvui-stack'}><ChildSlots node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} /></div>
    case 'tabs': return <TabsNode node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} />
    case 'text': {
      const text = <Markdown text={asText(resolve(node.text, lookup, ''))} labels={labels} variant="compact" />
      return node.tone === 'muted' ? <div className="dvui-muted">{text}</div> : text
    }
    case 'metric': return <WidgetMetric node={node} lookup={lookup} t={t} noMotion={ctx.noMotion} />
    case 'badge': return <BadgeNode node={node} lookup={lookup} />
    case 'image': return <ImageNode node={node} lookup={lookup} t={t} resolveImage={ctx.resolveImage} />
    case 'table': return <WidgetTable node={node} lookup={lookup} Markdown={Markdown} labels={labels} ask={ctx.ask} t={t} />
    case 'chart': return <WidgetChart node={node} lookup={lookup} selected={node.kind === 'scatter' && node.id ? ctx.values[node.id] : undefined} setInput={ctx.setInput} editable={ctx.editable} registerChart={ctx.registerChart} refreshCharts={ctx.refreshCharts} t={t} ask={ctx.ask} />
    case 'progress': return <WidgetProgress node={node} lookup={lookup} t={t} />
    case 'callout': return <WidgetCallout node={node} lookup={lookup} Markdown={Markdown} labels={labels} />
    case 'sources': return <WidgetSources node={node} t={t} />
    case 'steps': return <WidgetSteps node={node} lookup={lookup} t={t} />
    case 'slider': return <SliderInput node={node} ctx={ctx} />
    case 'number': return <NumberInput node={node} ctx={ctx} />
    case 'choice': return <ChoiceInput node={node} ctx={ctx} t={t} />
    case 'toggle': return <ToggleInput node={node} ctx={ctx} />
    case 'input': return <TextInput node={node} ctx={ctx} />
    case 'action': return <ActionNode node={node} ctx={ctx} />
    case 'submit': return ctx.settled || ctx.closed ? null : <div className="dvui-actions">
      {ctx.onFillDraft ? <ActionButton host={ctx.ButtonComponent} primary={!directAnswer(ctx)} disabled={ctx.fillLocked} onClick={() => ctx.onFillDraft?.(node.id!, {})}>{directAnswer(ctx) ? t('Fill composer') : node.label || t('Fill composer')}</ActionButton> : null}
      {directAnswer(ctx) ? <ActionButton host={ctx.ButtonComponent} primary disabled={ctx.answerLocked} onClick={() => ctx.onSubmit?.(node.id!, {})}>{node.label || t('Send')}</ActionButton> : null}
    </div>
    case 'options': return ctx.settled || !ctx.onSubmit && !ctx.onFillDraft ? <SettledOptions node={node} answer={ctx.answer} t={t} /> : <OptionsInput node={node} ctx={ctx} t={t} />
    case 'math': case 'flow': case 'map': return <RichNode node={node} lookup={lookup} setInput={ctx.setInput} editable={ctx.editable} t={t} ask={ctx.ask} />
    default: return null
  }
}
export function WidgetView({ view, onSubmit, onFillDraft, settled = false, closed = false, answer = null, busy = false, ButtonComponent, registerChart, refreshCharts, t = english, labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }, Markdown = FallbackMarkdown, values: controlled, onValuesChange, skeletons, resolveImage, ask, scopeRef, noMotion = false }: Omit<WidgetCardProps, 'title' | 'onAsk'> & { registerChart: Ctx['registerChart']; refreshCharts: () => void; ask?: AskHandler; /** Receives the live value scope, so a card-level copy reads current values. */ scopeRef?: { current: ((name: string) => unknown) | undefined } }) {
  const skeletonAt = useMemo(() => skeletonLookup(skeletons), [skeletons])
  const stateDefaults = useMemo(() => viewState(view), [view])
  const inputs = useMemo(() => viewInputs(view) as ViewNode[], [view])
  const defaultValues = useMemo(() => {
    const out: Record<string, unknown> = { ...stateDefaults }
    for (const node of inputs) out[node.id!] = inputDefault(node)
    return out
  }, [stateDefaults, inputs])
  const [localValues, setLocalValues] = useState<Record<string, unknown>>(() => ({ ...defaultValues }))
  const touched = useRef(new Set<string>())
  const declared = useRef(new Map<string, unknown>(Object.entries(defaultValues)))
  // Keys whose controlled value still equals a prior revision's untouched default
  // are ignored until controlled changes or the user edits that key.
  const staleControlled = useRef(new Map<string, unknown>())
  const controlledRef = useRef(controlled)
  controlledRef.current = controlled
  const values = useMemo(() => {
    const out: Record<string, unknown> = {}
    for (const [id, fresh] of Object.entries(defaultValues)) {
      const known = declared.current.has(id)
      const seen = declared.current.get(id)
      const defaultChanged = known && !touched.current.has(id) && !sameDefault(seen, fresh)
      if (controlled !== undefined) {
        if (!Object.hasOwn(controlled, id)) {
          out[id] = fresh
          continue
        }
        const suppliedValue = controlled[id]
        if (touched.current.has(id)) {
          out[id] = suppliedValue
        } else if (defaultChanged && sameDefault(suppliedValue, seen)) {
          out[id] = fresh
        } else if (staleControlled.current.has(id) && sameDefault(suppliedValue, staleControlled.current.get(id))) {
          out[id] = fresh
        } else {
          out[id] = suppliedValue
        }
      } else {
        if (defaultChanged) out[id] = fresh
        else out[id] = Object.hasOwn(localValues, id) ? localValues[id] : fresh
      }
    }
    return out
  }, [defaultValues, controlled, localValues])
  const valueRef = useRef(values)
  valueRef.current = values
  const changeRef = useRef(onValuesChange)
  changeRef.current = onValuesChange
  useEffect(() => {
    const nextLocal: Record<string, unknown> = { ...valueRef.current }
    let localChanged = false
    let pruneControlled = false
    for (const [id, fresh] of Object.entries(defaultValues)) {
      const known = declared.current.has(id)
      const seen = declared.current.get(id)
      declared.current.set(id, fresh)
      if (controlled !== undefined && Object.hasOwn(controlled, id)) {
        if (staleControlled.current.has(id) && !sameDefault(controlled[id], staleControlled.current.get(id))) {
          staleControlled.current.delete(id)
        }
        if (known && !touched.current.has(id) && !sameDefault(seen, fresh) && sameDefault(controlled[id], seen)) {
          staleControlled.current.set(id, seen)
          pruneControlled = true
        }
      }
      if (known && (touched.current.has(id) || sameDefault(seen, fresh))) continue
      nextLocal[id] = fresh
      localChanged = true
    }
    if (localChanged) {
      valueRef.current = nextLocal
      setLocalValues(nextLocal)
    }
    if (pruneControlled && controlled !== undefined && changeRef.current !== undefined) {
      const cleaned: Record<string, unknown> = {}
      for (const [id, val] of Object.entries(controlled)) {
        if (staleControlled.current.has(id) && sameDefault(val, staleControlled.current.get(id))) continue
        cleaned[id] = val
      }
      changeRef.current(cleaned)
    }
  }, [defaultValues, controlled])
  const publishControlled = useCallback((next: Record<string, unknown>, changedKeys: readonly string[]) => {
    if (changeRef.current === undefined) return
    const prevControlled = controlledRef.current
    const payload: Record<string, unknown> = {}
    if (prevControlled !== undefined) {
      for (const [id, val] of Object.entries(prevControlled)) {
        if (staleControlled.current.has(id) && sameDefault(val, staleControlled.current.get(id))) continue
        payload[id] = val
      }
    }
    for (const id of touched.current) {
      if (Object.hasOwn(next, id)) payload[id] = next[id]
    }
    for (const id of changedKeys) {
      if (Object.hasOwn(next, id)) payload[id] = next[id]
    }
    changeRef.current(payload)
  }, [])
  const setInput = useCallback((id: string, value: unknown) => {
    const next = { ...valueRef.current }
    const math = inputs.find(node => node.type === 'math' && node.mathPoints?.some(point => `${point.id}X` === id || `${point.id}Y` === id))
    const point = math?.mathPoints?.find(item => `${item.id}X` === id || `${item.id}Y` === id)
    let modifiedKey: string
    if (math?.id && point) {
      const previous = next[math.id] !== null && typeof next[math.id] === 'object' && !Array.isArray(next[math.id])
        ? next[math.id] as Record<string, unknown> : mathDefaults(math)
      const prevPair: unknown[] = Array.isArray(previous[point.id]) ? previous[point.id] as unknown[] : [point.x, point.y]
      const axis = `${point.id}X` === id ? 0 : 1
      if (Object.is(prevPair[axis], value)) return
      const pair = [...prevPair]
      pair[axis] = value
      next[math.id] = { ...previous, [point.id]: pair }
      modifiedKey = math.id
    } else {
      next[id] = value
      modifiedKey = id
    }
    touched.current.add(modifiedKey)
    staleControlled.current.delete(modifiedKey)
    valueRef.current = next
    setLocalValues(next)
    publishControlled(next, [modifiedKey])
  }, [inputs, publishControlled])
  const sent = answer?.values?.inputs
  const current = (settled || closed) && sent !== null && typeof sent === 'object' ? { ...values, ...sent } : values
  const answerInputs = Object.fromEntries(inputs.map(node => [node.id!, current[node.id!]]))
  const withInputs = (extra: Record<string, unknown>) => inputs.length > 0 ? { ...extra, inputs: answerInputs } : extra
  const direct = closed ? undefined : onSubmit
  const draft = closed ? undefined : onFillDraft
  const submit = direct === undefined ? undefined : (action: string, extra: Record<string, unknown>) => direct(action, withInputs(extra))
  const fill = draft === undefined ? undefined : (action: string, extra: Record<string, unknown>) => draft(action, withInputs(extra))
  const hasLocalState = Object.keys(stateDefaults).length > 0 || hasActions(view)
  const editable = !settled && !closed && !busy && (submit !== undefined || fill !== undefined || hasInputs(view) || hasLocalState)
  const editableRef = useRef(editable)
  editableRef.current = editable
  const runAction = useCallback((set: Record<string, Value>) => {
    if (!editableRef.current) return
    const snapshotValues = valueRef.current
    const snapshotLookup = viewScope(view, snapshotValues)
    const evaluated: Array<[string, unknown]> = []
    for (const [target, expr] of Object.entries(set)) {
      if (target === '__proto__' || target === 'constructor' || target === 'prototype') continue
      const resolved = resolve(expr, snapshotLookup, undefined)
      if (resolved !== undefined) evaluated.push([target, resolved])
    }
    if (evaluated.length === 0) return
    const next: Record<string, unknown> = { ...snapshotValues }
    const modifiedKeys: string[] = []
    const markChanged = (key: string) => {
      touched.current.add(key)
      staleControlled.current.delete(key)
      modifiedKeys.push(key)
    }
    for (const [target, resolved] of evaluated) {
      const inputNode = inputs.find(node => node.id === target)
      if (inputNode !== undefined) {
        if (inputNode.type === 'slider' || inputNode.type === 'number') {
          if (typeof resolved !== 'number' || !Number.isFinite(resolved)) continue
          const min = numericBound(resolve(inputNode.min, snapshotLookup, undefined))
          const max = numericBound(resolve(inputNode.max, snapshotLookup, undefined))
          let clamped = resolved
          if (min !== undefined) clamped = Math.max(min, clamped)
          if (max !== undefined) clamped = Math.min(max, clamped)
          next[target] = clamped
          markChanged(target)
        } else if (inputNode.type === 'toggle') {
          if (typeof resolved !== 'boolean') continue
          next[target] = resolved
          markChanged(target)
        } else if (inputNode.type === 'input') {
          if (inputNode.readOnly === true || typeof resolved !== 'string') continue
          const limit = typeof inputNode.maxLength === 'number' ? Math.min(inputNode.maxLength, MAX_ACTION_TEXT) : MAX_ACTION_TEXT
          next[target] = resolved.slice(0, limit)
          markChanged(target)
        } else if (inputNode.type === 'choice' && inputNode.multi !== true) {
          const validScalar = typeof resolved === 'string' || typeof resolved === 'boolean' || (typeof resolved === 'number' && Number.isFinite(resolved))
          if (!validScalar) continue
          const declaredOpts = new Set(optionsOf(inputNode).map(choiceValue))
          if (declaredOpts.has(resolved)) {
            next[target] = resolved
            markChanged(target)
          } else if (inputNode.allowCustom === true && typeof resolved === 'string' && resolved.trim() !== '') {
            next[target] = resolved.trim().slice(0, MAX_ACTION_TEXT)
            markChanged(target)
          }
        } else if (inputNode.type === 'flow') {
          if (resolved === '' || (inputNode.nodes ?? []).some(item => item.id === resolved)) {
            next[target] = resolved
            markChanged(target)
          }
        } else if (inputNode.type === 'map') {
          if (resolved === '' || (inputNode.locations ?? []).some(item => item.id === resolved)) {
            next[target] = resolved
            markChanged(target)
          }
        }
        continue
      }
      const math = inputs.find(node => node.type === 'math' && node.mathPoints?.some(point => `${point.id}X` === target || `${point.id}Y` === target))
      const point = math?.mathPoints?.find(item => `${item.id}X` === target || `${item.id}Y` === target)
      if (math?.id && point) {
        if (typeof resolved !== 'number' || !Number.isFinite(resolved) || Math.abs(resolved) > 1e6) continue
        const previous = next[math.id] !== null && typeof next[math.id] === 'object' && !Array.isArray(next[math.id])
          ? next[math.id] as Record<string, unknown> : mathDefaults(math)
        const prevPair: unknown[] = Array.isArray(previous[point.id]) ? previous[point.id] as unknown[] : [point.x, point.y]
        const axis = `${point.id}X` === target ? 0 : 1
        const pair = [...prevPair]
        pair[axis] = resolved
        next[math.id] = { ...previous, [point.id]: pair }
        markChanged(math.id)
        continue
      }
      if (Object.hasOwn(stateDefaults, target)) {
        const validScalar = typeof resolved === 'string' || typeof resolved === 'boolean' || (typeof resolved === 'number' && Number.isFinite(resolved))
        if (!validScalar) continue
        next[target] = typeof resolved === 'string' ? resolved.slice(0, MAX_ACTION_TEXT) : resolved
        markChanged(target)
      }
    }
    if (modifiedKeys.length === 0) return
    valueRef.current = next
    setLocalValues(next)
    publishControlled(next, modifiedKeys)
  }, [view, inputs, stateDefaults, publishControlled])
  const lookup = viewScope(view, current)
  const primaryId = (() => {
    const visit = (node: ViewNode): string | undefined => {
      if (!isVisible(node, lookup)) return undefined
      if (node.type === 'submit' && node.id) return node.id
      for (const child of node.children ?? []) {
        const found = visit(child)
        if (found !== undefined) return found
      }
      return undefined
    }
    return visit(view)
  })()
  const submitPrimary = primaryId === undefined || (submit === undefined && fill === undefined)
    ? undefined
    : () => { (submit ?? fill)!(primaryId, {}) }
  const ctx: Ctx = {
    onSubmit: submit, onFillDraft: fill, submitPrimary, settled, closed, answer, busy, editable, lookup, values: current, ButtonComponent,
    locked: settled || closed || busy, answerLocked: settled || busy || submit === undefined, fillLocked: settled || busy || fill === undefined,
    setInput, runAction, registerChart, refreshCharts, resolveImage, ask, noMotion,
  }
  if (scopeRef !== undefined) scopeRef.current = ctx.lookup
  return <WidgetNode node={view} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={ROOT_PATH} skeletons={skeletonAt} />
}

function useChartHandles() {
  const [, bump] = useState(0)
  const charts = useRef(new Map<string, ChartHandle>())
  const refreshCharts = useCallback(() => bump(value => value + 1), [])
  const registerChart = useCallback((key: string, handle: ChartHandle) => {
    charts.current.set(key, handle)
    refreshCharts()
    return () => { charts.current.delete(key); refreshCharts() }
  }, [refreshCharts])
  return { charts: [...charts.current.values()], registerChart, refreshCharts }
}

function ViewMenu({ charts, t }: { charts: ChartHandle[]; t: ViewT }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return undefined
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key) }
  }, [open])
  return <div ref={root} className="dvui-tools" data-open={open ? '' : undefined}><button type="button" className="dvui-more" aria-label={t('Chart options')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}><DotsIcon /></button>{open ? <div className="dvui-menu" role="menu">{charts.map((chart, index) => <Fragment key={`${chart.label}-${index}`}>{charts.length > 1 ? <div className="dvui-menu-label">{chart.label ?? t('Chart {n}', { n: index + 1 })}</div> : null}<button type="button" role="menuitem" onClick={() => { setOpen(false); chart.toggleTable() }}><TableIcon />{chart.asTable ? t('View as chart') : t('View as table')}</button><button type="button" role="menuitem" onClick={() => { setOpen(false); chart.copy() }}><CopyIcon />{t('Copy data')}</button></Fragment>)}</div> : null}</div>
}
/** Calm read-only card rendered for historical transcripts that contain retired component types. */
export function LegacyViewCard({ legacy, t = english, children }: { legacy: LegacyViewSummary; t?: ViewT; children?: ReactNode }) {
  const heading = legacy.title || t('Legacy component card')
  return <div className="dvui-view dvui-legacy" role="group" aria-label={heading}>
    <div className="dvui-head">
      <p className="dvui-title">{heading}</p>
      <div className="dvui-legacy-badges">
        {legacy.types.map(kind => <span key={kind} className="dvui-badge" data-tone="neutral">{kind}</span>)}
      </div>
    </div>
    <p className="dvui-local-note" role="note">{t('This card uses a retired component and is shown as a read-only summary.')}</p>
    {legacy.summaryLines.length > 0 ? <ul className="dvui-legacy-summary">
      {legacy.summaryLines.map((line, index) => <li key={index}>{line}</li>)}
    </ul> : null}
    {children ?? (legacy.raw !== '' ? <details className="dvui-fence-source"><summary>{t('View original source')}</summary><pre className="dvui-unknown">{legacy.raw}</pre></details> : null)}
  </div>
}

export function WidgetCard({ title = '', view, onSubmit, onFillDraft, onAsk, onDismiss, busy = false, settled = false, closed = false, embedded = false, answer = null, t = english, labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }, Markdown = FallbackMarkdown, localOnly = false, localNote, ButtonComponent, values, onValuesChange, skeletons, streaming = false, resolveImage, actions, noMotion = false }: WidgetCardProps) {
  const titleId = useId()
  const { charts, registerChart, refreshCharts } = useChartHandles()
  const scopeRef = useRef<((name: string) => unknown) | undefined>(undefined)
  const [note, setNote] = useState<string | undefined>()
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const copyable = actions?.copyMarkdown === true && hasTabular(view)
  const flash = (text: string) => {
    if (flashTimer.current !== undefined) clearTimeout(flashTimer.current)
    setNote(text)
    flashTimer.current = setTimeout(() => { flashTimer.current = undefined; setNote(undefined) }, 1600)
  }
  useEffect(() => () => { if (flashTimer.current !== undefined) clearTimeout(flashTimer.current) }, [])
  const copyMarkdown = () => {
    const text = cardMarkdown(view, t, scopeRef.current ?? viewScope(view))
    if (text === '') { flash(t('This card has no table data to copy.')); return }
    const written = navigator.clipboard?.writeText(text)
    if (written === undefined) { flash(t('Copy failed')); return }
    void written.then(() => { flash(t('Copied')) }).catch(() => { flash(t('Copy failed')) })
  }
  const ask = useMemo<AskHandler | undefined>(() => onAsk === undefined ? undefined : element => {
    const text = followupText(title, element, t)
    if (text !== undefined) onAsk(text)
  }, [onAsk, title, t])
  const collapsible = settled && !closed && answer !== null
  const [expanded, setExpanded] = useState(false)
  useEffect(() => { setExpanded(false) }, [answer?.id, answer?.revision])
  const framed = hasType(view, FRAMED_TYPES)
  const selfFramed = !title && !onDismiss && (view.type === 'callout' || view.type === 'sources')
  const showHead = Boolean(title || onDismiss || charts.length > 0 || copyable)
  const toolsOnlyHead = !title && !onDismiss && (charts.length > 0 || copyable)
  // A latch, not a prop: the stagger stays cancelled after the fence finishes,
  // so no child ever sees its animation-delay go from 0 back to a positive
  // value. A card that never streamed keeps the ordinary staggered entrance.
  const streamed = useRef(false)
  if (streaming) streamed.current = true
  return <div className={`dvui-view ${framed ? 'dvui-framed' : 'dvui-bare'}${selfFramed ? ' dvui-bare-inline' : ''}${settled ? ' dvui-settled' : ''}${closed ? ' dvui-closed' : ''}${embedded ? ' dvui-embedded' : ''}${collapsible && !expanded ? ' dvui-collapsed' : ''}`} data-dvui-streaming={streaming ? '' : undefined} data-dvui-instant={streamed.current ? '' : undefined} role="group" aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : t('View')} aria-busy={busy || undefined}>
    {collapsible && answer ? <button type="button" className="dvui-settled-bar" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      <span className="dvui-settled-check" aria-hidden="true"><CheckIcon /></span>
      <span className="dvui-settled-text">{settledCardSummary(title, view, answer, t)}</span>
      <span className="dvui-settled-toggle">{expanded ? t('Collapse') : t('Expand')}</span>
    </button> : null}
    {showHead ? <div className={`dvui-head${toolsOnlyHead ? ' dvui-head-tools-only' : ''}`}>{title ? <p className="dvui-title" id={titleId}>{title}</p> : null}{copyable ? <button type="button" className="dvui-icon-action" aria-label={t('Copy as Markdown table')} onClick={copyMarkdown}><CopyIcon /></button> : null}{charts.length > 0 ? <ViewMenu charts={charts} t={t} /> : null}{onDismiss ? <button type="button" className="dvui-dismiss" aria-label={t('Dismiss view')} onClick={onDismiss} disabled={busy}>×</button> : null}</div> : null}
    <div className="dvui-body"><WidgetView view={view} onSubmit={onSubmit} onFillDraft={onFillDraft} ask={ask} settled={settled} closed={closed} answer={answer} busy={busy} ButtonComponent={ButtonComponent} registerChart={registerChart} refreshCharts={refreshCharts} t={t} labels={labels} Markdown={Markdown} values={values} onValuesChange={onValuesChange} skeletons={skeletons} resolveImage={resolveImage} scopeRef={scopeRef} noMotion={noMotion} /></div>
    {note ? <p className="dvui-card-note" role="status">{note}</p> : null}
    {(localOnly || closed) && hasType(view, ANSWER_TYPES) ? <p className="dvui-local-note" role="note">{localNote ?? t('Local preview only; this card does not send an answer.')}</p> : null}
  </div>
}
