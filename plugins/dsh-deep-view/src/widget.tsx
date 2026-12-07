// Widget composition adapted from deep-view/src/react/card.js (Apache-2.0).
// DSH migration: html/PNG export/Bot persistence are excluded. Local controls
// remain live; only a supplied onSubmit callback may deliver an answer.
import { Fragment, Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ComponentType, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { asText, choiceValue, hasInputs, inputDefault, inputsSummary, mathDefaults, resolve, viewInputs, viewScope } from './core/index.js'
import { isRankItem, isRecord, isSourceItem, isStepItem, type FlashcardItem, type KanbanColumn, type QuizQuestion, type SourceItem, type StepperItem, type TimelineItem, type TreeNode, type ViewNode } from './contracts.ts'
import { subscribeWorkspaceImageReader } from './workspace-image.ts'
import { PALETTE, WidgetChart, formatNumber, sparkline, type ChartHandle } from './chart.tsx'
import { CheckIcon, CopyIcon, DotsIcon, ImageIcon, InfoIcon, LinkIcon, PinIcon, Segmented, TableIcon, english, keyLetter, type ViewT } from './ui.tsx'
import { cardMarkdown, exportCardPng, exportFileName, hasTabular, sanitizeViewForExport } from './export.ts'
import { RichNode } from './rich-lazy.tsx'
import { AskButton } from './ask.tsx'
import { followupText, type AskHandler, type FollowupElement } from './followup.ts'
import { SKELETON_BARS, SKELETON_MIN_HEIGHT, type LangSkeleton, type SkeletonShape } from './lang/skeleton.ts'

// Structural twin of the official MarkdownLabels: the widget layer stays
// runtime-neutral, and any component accepting this shape (the official
// MarkdownText included) is assignable.
export type MarkdownProps = { text: string; streaming?: boolean; labels: ViewLabels; variant?: 'body' | 'compact' }
export type ViewLabels = {
  code: { copyLabel: string; copiedLabel: string; toolbarLabels?: { codeLabel: string; wrapLabel: string; unwrapLabel: string } }
  footnotes: string
}
export type Answer = { id: string; action: string; values: Record<string, unknown>; revision?: number }
/** Board and export affordances in the card title bar; each one is optional. */
export type WidgetCardActions = {
  /** Pin this card to the session board, or unpin a pinned card. */
  pin?: { pinned: boolean; onToggle(): void }
  /** Offer a PNG export of this card, rendered from its declared view. */
  exportPng?: boolean
  /** Offer a Markdown table copy while the card holds a table or a chart. */
  copyMarkdown?: boolean
}
/** Width of the offscreen card a PNG export renders at. */
const EXPORT_WIDTH = 640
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
  /** The card can no longer be answered here (expired or superseded). Controls render read-only with no action row; `localNote` explains why. */
  closed?: boolean
  /** Host draws the card shell; the view drops its own margin, padding and frame. */
  embedded?: boolean
  /** Browser hosts inject their native button without coupling the shared widget to DSH. */
  ButtonComponent?: ButtonHost
  /**
   * Slots a streaming body has not filled yet, as positions in `view`. They
   * are drawn as skeletons and never become part of the view, an answer or a
   * snapshot.
   */
  skeletons?: readonly LangSkeleton[]
  /** The card is still growing: a node that mounts now fades in without the stagger delay. */
  streaming?: boolean
  /** Resolve a workspace image path to a loadable URL; without it such a path shows its alt fallback. */
  resolveImage?: (src: string) => Promise<string | undefined>
  /** Title-bar affordances for the board and the two exports. */
  actions?: WidgetCardActions
  /** Disable count-up animations (e.g. during offscreen PNG snapshot rendering). */
  noMotion?: boolean
}
type Ctx = {
  values: Record<string, unknown>
  setInput(id: string, value: unknown): void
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
  /** Sends the card's own `submit` control, so Enter in a text field works as it does in a form. */
  submitPrimary?: () => void
  ask?: AskHandler
  ButtonComponent?: ButtonHost
  registerChart(key: string, handle: ChartHandle): (() => void) | void
  refreshCharts(): void
  resolveImage?: (src: string) => Promise<string | undefined>
  noMotion?: boolean
}
// Direct-answer controls (Submit/Confirm/Cancel) stay rendered disabled when a
// card answers nowhere, but a fill-only card hides them: a permanently disabled
// button that looks usable is a fake action, while Fill composer does the work.
const directAnswer = (ctx: Ctx) => ctx.onSubmit !== undefined || ctx.onFillDraft === undefined
const TONES = ['good', 'warn', 'bad', 'accent']
const CALLOUT_TONES = ['info', 'good', 'warn', 'bad']
const optionsOf = (node: ViewNode) => (Array.isArray(node.options) ? node.options : []) as { label: string; value?: string | number | boolean; description?: string }[]
const fieldsOf = (node: ViewNode) => (Array.isArray(node.fields) ? node.fields : [])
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
// The number a numeric-looking cell stands for, or null when it holds none.
const parseNumericCell = (value: unknown) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const leading = /^[-+]?[\d.,]+/.exec(value.trim())
  if (leading === null) return null
  const parsed = Number(leading[0].replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}
// Declared defaults are JSON values (numbers, strings, booleans, lists, point maps).
const sameDefault = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)
const RICH_MARKDOWN_CELL = /[*`\[_~]/
function hasType(node: ViewNode, types: Set<string>): boolean {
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

/** Index a skeleton list by the parent it belongs to, in slot order. */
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

/**
 * A slot a streaming body has not filled yet. It draws the shape of the
 * component it stands for and promises that component's height, so the card
 * does not move when the real node takes the same slot.
 */
function ViewSkeleton({ shape }: { shape: SkeletonShape }) {
  return <div className="dvui-skeleton" data-dvui-skeleton={shape} aria-hidden="true" style={{ minHeight: SKELETON_MIN_HEIGHT[shape] }}>
    {SKELETON_BARS[shape].map((width, index) => <span key={index} className="dvui-skeleton-bar" style={{ width }} />)}
  </div>
}

function findControl(view: ViewNode, id: string): ViewNode | undefined {
  if (['options', 'confirm', 'form', 'submit', 'actions', 'wizard', 'suggestions', 'quiz', 'flashcard', 'stepper'].includes(view.type) && view.id === id) return view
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
  } else if (typeof values.confirmed === 'boolean') {
    controlPart = values.confirmed ? (node?.confirmLabel ?? t('Confirm')) : (node?.cancelLabel ?? t('Cancel'))
  } else if (values.canceled === true) {
    controlPart = node?.cancelLabel ?? t('Cancel')
  } else if (values.fields !== null && typeof values.fields === 'object' && !Array.isArray(values.fields)) {
    const fieldMap = values.fields as Record<string, unknown>
    const pairs = fieldsOf(node ?? { type: 'form' }).map(field => {
      const val = String(fieldMap[field.id] ?? '').replace(/\s+/g, ' ').trim()
      return val !== '' ? `${field.label}: ${val}` : ''
    }).filter(Boolean).join(' · ')
    const submitLabel = node?.submitLabel ?? t('Submit')
    controlPart = pairs !== '' ? `${submitLabel} · ${pairs}` : submitLabel
  } else if (values.chosen !== undefined) {
    const action = actionsOf(node ?? { type: 'actions' }).find(item => choiceValue(item) === values.chosen)
    controlPart = action?.label ?? String(values.chosen)
  } else if (node?.type === 'submit') {
    controlPart = node.label || t('Send')
  } else if (node?.type === 'wizard') {
    controlPart = node.label || t('Submit')
  } else if (node?.type === 'quiz') {
    controlPart = t('{n} answered', { n: isRecord(values.answers) ? Object.keys(values.answers).length : 0 })
  } else if (node?.type === 'flashcard') {
    controlPart = t('{n} of {total} cards', { n: String(values.seen ?? ''), total: (Array.isArray(node.cards) ? node.cards : []).length })
  } else if (node?.type === 'stepper') {
    controlPart = t('step {n} of {total}', { n: String(values.reached ?? ''), total: (Array.isArray(node.items) ? node.items : []).length })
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
  // A card that can fill a draft or accept custom text needs a pick first, so
  // one-tap submit becomes select-then-act; plain cards keep instant single-tap.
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
    if (index >= 0 && index < options.length && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); choose(options[index].label) }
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
function ConfirmInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  return <div className="dvui-actions">
    {ctx.onFillDraft ? <ActionButton host={ctx.ButtonComponent} primary={!directAnswer(ctx)} disabled={ctx.fillLocked} onClick={() => ctx.onFillDraft?.(node.id!, { confirmed: true })}>{t('Fill composer')}</ActionButton> : null}
    {directAnswer(ctx) ? <ActionButton host={ctx.ButtonComponent} disabled={ctx.answerLocked} onClick={() => ctx.onSubmit?.(node.id!, { confirmed: false })}>{node.cancelLabel ?? t('Cancel')}</ActionButton> : null}
    {directAnswer(ctx) ? <ActionButton host={ctx.ButtonComponent} primary disabled={ctx.answerLocked} onClick={() => ctx.onSubmit?.(node.id!, { confirmed: true })}>{node.confirmLabel ?? t('Confirm')}</ActionButton> : null}
  </div>
}
function SettledConfirm({ node, answer, t, closed }: { node: ViewNode; answer?: Answer | null; t: ViewT; closed: boolean }) {
  const confirmed = answerValues(answer, node)?.confirmed
  if (typeof confirmed !== 'boolean') return closed ? null : <ConfirmInput node={node} ctx={{ answerLocked: true } as Ctx} t={t} />
  return <span className="dvui-badge">{confirmed ? node.confirmLabel ?? t('Confirm') : node.cancelLabel ?? t('Cancel')}</span>
}
function FormInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const fields = fieldsOf(node)
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(fields.map(field => [field.id, field.value ?? ''])))
  const values = () => ({ fields: Object.fromEntries(fields.map(field => [field.id, field.readOnly === true ? (field.value ?? '') : (draft[field.id] ?? '')])) })
  // The primary action prefers a direct answer; a fill-only card (no onSubmit)
  // falls back to writing the draft.
  const act = ctx.onSubmit !== undefined ? ctx.onSubmit : ctx.onFillDraft
  const submit = () => { if (ctx.editable) act?.(node.id!, values()) }
  const cancel = () => { if (ctx.editable) ctx.onSubmit?.(node.id!, { canceled: true }) }
  return <form className="dvui-form" onSubmit={event => { event.preventDefault(); submit() }}>
    {fields.map(field => {
      const readOnly = field.readOnly === true
      const val = readOnly ? (field.value ?? '') : (draft[field.id] ?? '')
      const shared = {
        className: 'dvui-input', value: val, autoComplete: 'off', spellCheck: false,
        readOnly: !ctx.editable || readOnly, 'aria-label': field.label, placeholder: field.placeholder,
        onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { if (!readOnly) setDraft(current => ({ ...current, [field.id]: event.target.value })) },
      }
      return <label key={field.id} className="dvui-field"><span className="dvui-field-label">{field.label}</span>
        {field.multiline === true
          ? <textarea {...shared} rows={Math.min(10, Math.max(3, (val.match(/\n/g)?.length ?? 0) + 1))} onKeyDown={event => {
            if (event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey) || event.nativeEvent.isComposing) return
            event.preventDefault(); submit()
          }} />
          : <input {...shared} type="text" onKeyDown={event => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault(); submit()
          }} />}
      </label>
    })}
    <div className="dvui-actions">
      {node.cancelLabel && directAnswer(ctx) ? <ActionButton host={ctx.ButtonComponent} disabled={ctx.answerLocked} onClick={cancel}>{node.cancelLabel}</ActionButton> : null}
      {ctx.onFillDraft && ctx.onSubmit ? <ActionButton host={ctx.ButtonComponent} disabled={ctx.fillLocked} onClick={() => ctx.onFillDraft?.(node.id!, values())}>{t('Fill composer')}</ActionButton> : null}
      {ctx.onSubmit ? <ActionButton host={ctx.ButtonComponent} primary type="submit" disabled={ctx.answerLocked}>{node.submitLabel ?? t('Submit')}</ActionButton>
        : ctx.onFillDraft ? <ActionButton host={ctx.ButtonComponent} primary type="submit" disabled={ctx.fillLocked}>{t('Fill composer')}</ActionButton> : null}
    </div>
  </form>
}
// A settled form keeps a receipt line and read-only field values (when expanded) without editable inputs.
function SettledForm({ node, answer, t }: { node: ViewNode; answer?: Answer | null; t: ViewT }) {
  const sent = answerValues(answer, node)
  if (sent === undefined) return <div className="dvui-form">{fieldsOf(node).map(field => <div className="dvui-field" key={field.id}>
    <span className="dvui-field-label">{field.label}</span><span className="dvui-option-desc">{field.value || field.placeholder || ''}</span>
  </div>)}</div>
  const label = sent.canceled === true ? (node.cancelLabel ?? t('Cancel')) : (node.submitLabel ?? t('Submit'))
  const fieldMap = sent.canceled !== true && sent.fields !== null && typeof sent.fields === 'object' ? sent.fields as Record<string, unknown> : undefined
  const recorded = fieldMap ? fieldsOf(node).filter(field => String(fieldMap[field.id] ?? '') !== '') : []
  return <div className="dvui-form">
    {recorded.map(field => <div className="dvui-field" key={field.id}><span className="dvui-field-label">{field.label}</span><span className="dvui-option-desc">{String(fieldMap![field.id] ?? '')}</span></div>)}
    <div className="dvui-actions"><span className="dvui-badge">{label}</span></div>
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
  // Clicking a header cycles ascending, descending and the model's own order.
  const [sort, setSort] = useState<{ index: number; desc: boolean } | null>(null)
  const sortBy = (index: number) => setSort(current => current === null || current.index !== index ? { index, desc: false } : current.desc ? null : { index, desc: true })
  // The widest absolute value of a column drives its inline bar width.
  const maxima = columns.map((_, index) => Math.max(0, ...rawRows.map(row => {
    const value = Number(row[index])
    return Number.isFinite(value) ? Math.abs(value) : 0
  })))
  const order = rawRows.map((_, index) => index)
  if (sortable && sort !== null && sort.index < columns.length) {
    const direction = sort.desc ? -1 : 1
    order.sort((left, right) => {
      const a = rawRows[left][sort.index]
      const b = rawRows[right][sort.index]
      // A column the header already right-aligns as numeric sorts numerically,
      // so "10" follows "2" and a mixed column keeps a transitive order.
      if (numeric[sort.index]) {
        const left = parseNumericCell(a)
        const right = parseNumericCell(b)
        if (left !== null && right !== null) return (left - right) * direction
        // A cell with no number always sorts last, whichever way the column runs.
        return left === null && right === null ? 0 : left === null ? 1 : -1
      }
      if (typeof a === 'number' && typeof b === 'number') return (a - b) * direction
      return String(cellText(a)).localeCompare(String(cellText(b))) * direction
    })
  }
  const renderCell = (raw: unknown, column: { format?: string; currency?: string }, index: number) => {
    // A cell may hold an inline badge node; the validator only admits that shape.
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && (raw as { type?: unknown }).type === 'badge') return <BadgeNode node={raw as ViewNode} lookup={lookup} />
    const format = column.format
    if (format === 'sparkline' && Array.isArray(raw)) {
      const values = raw.map(item => Number(item)).filter(item => Number.isFinite(item))
      if (values.length >= 2) {
        const parts = sparkline({
          kind: 'sparkline', categories: values.map((_, at) => String(at)),
          series: [{ name: '', color: PALETTE[0], values, type: 'bar' }],
          unit: '', boxes: [], stacked: false, annotations: [], links: [], tasks: [],
        }, 72).parts
        // The series only exists in the curve, so the cell announces it.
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
  // The first column names the row; the remaining columns become its context.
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
      {columns.map((column, index) => <td key={column.key ?? index} className={cellClass(index)}>{renderCell(rawRows[rowIndex][index], column, index)}</td>)}
      {ask ? <td className="dvui-ask-cell"><AskButton ask={ask} element={rowElement(rawRows[rowIndex])} t={t} /></td> : null}
    </tr>)}</tbody></table></div>
    {caption !== '' ? <div className="dvui-caption">{caption}</div> : null}
  </div>
}
function WidgetProgress({ node, lookup, t }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT }) {
  const tone = resolve(node.tone, lookup)
  const toneAttr = TONES.includes(String(tone)) ? String(tone) : undefined
  const right = node.valueLabel !== undefined ? asText(resolve(node.valueLabel, lookup, '')) : undefined
  // A segmented bar: every part is a share of the total it declares.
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
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const canAnimate = enabled && !reduce && typeof requestAnimationFrame === 'function'
  const [shown, setShown] = useState(canAnimate ? 0 : value)
  // The ref tracks the value on screen every frame, so a retarget mid-animation
  // continues from what the user sees rather than the last completed target.
  const displayed = useRef(canAnimate ? 0 : value)
  useEffect(() => {
    if (!canAnimate) { displayed.current = value; setShown(value); return undefined }
    const decimals = Math.min(6, (String(value).split('.')[1] ?? '').length)
    const from = displayed.current
    const started = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const ratio = Math.min(1, (now - started) / 600)
      const eased = 1 - (1 - ratio) ** 3
      if (ratio >= 1) { displayed.current = value; setShown(value); return }
      const next = Number((from + (value - from) * eased).toFixed(decimals))
      displayed.current = next
      setShown(next)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value, canAnimate])
  return shown
}
function WidgetMetric({ node, lookup, t = english, noMotion = false }: { node: ViewNode; lookup: (name: string) => unknown; t?: ViewT; noMotion?: boolean }) {
  const tone = resolve(node.tone, lookup)
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  const resolved = resolve(node.value, lookup, '—')
  const unit = node.unit === undefined ? '' : asText(resolve(node.unit, lookup, ''))
  const numeric = typeof resolved === 'number' && Number.isFinite(resolved)
  const counted = useMetricCountUp(numeric ? resolved : 0, numeric && !noMotion)
  const display = `${numeric ? grouped(counted) : asText(resolved)}${unit ? ` ${unit}` : ''}`
  // Period-over-period change: an arrow plus the size of the move, coloured by
  // direction unless the card names the tone it wants.
  const deltaValue = node.delta === undefined ? undefined : resolve(node.delta, lookup, undefined)
  const delta = typeof deltaValue === 'number' && Number.isFinite(deltaValue) ? deltaValue : undefined
  // A deltaTone may be a formula, so it goes through resolve like tone does;
  // only the three tones the validator allows are used, anything else falls
  // back to the sign of the delta.
  const deltaToneValue = resolve(node.deltaTone, lookup, undefined)
  const deltaTone = deltaToneValue === 'good' || deltaToneValue === 'bad' || deltaToneValue === 'neutral'
    ? deltaToneValue
    : delta === undefined ? undefined : delta > 0 ? 'good' : delta < 0 ? 'bad' : 'neutral'
  const deltaLabel = node.deltaLabel === undefined ? '' : asText(resolve(node.deltaLabel, lookup, ''))
  const trend = Array.isArray(node.trend) ? node.trend.map(item => Number(resolve(item, lookup, 0))).filter(item => Number.isFinite(item)) : []
  const trendParts = trend.length >= 2
    ? sparkline({
      kind: 'sparkline', categories: trend.map((_, index) => String(index)),
      series: [{ name: '', color: PALETTE[0], values: trend, type: 'bar' }],
      unit: '', boxes: [], stacked: false, annotations: [], links: [], tasks: [],
    }, 120).parts
    : null
  const targetValue = node.target === undefined ? undefined : resolve(node.target, lookup, undefined)
  const target = typeof targetValue === 'number' && Number.isFinite(targetValue) ? targetValue : undefined
  const attainment = target !== undefined && numeric && target !== 0 ? Math.round(((resolved as number) / target) * 100) : undefined
  return <div className="dvui-metric" data-tone={TONES.includes(String(tone)) ? String(tone) : undefined}>
    <span className="dvui-metric-label">{node.label}</span>
    <span className="dvui-metric-value">{display}</span>
    {delta !== undefined ? <span className="dvui-metric-delta" data-tone={deltaTone}><span aria-hidden="true">{delta > 0 ? '▲' : delta < 0 ? '▼' : '■'}</span>{formatNumber(Math.abs(delta))}{deltaLabel !== '' ? ` ${deltaLabel}` : ''}</span> : null}
    {trendParts !== null ? <span className="dvui-metric-trend"><svg viewBox="0 0 120 44" role="img" aria-label={t('Trend')}>{trendParts}</svg></span> : null}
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
/** The host a source points at, without a leading `www.`; empty when the URL is unusable. */
export function sourceHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}
function WidgetSources({ node, t }: { node: ViewNode; t: ViewT }) {
  const items = sourcesOf(node)
  // A plain sources card keeps the markup it always had.
  if (node.numbered !== true) {
    return <div className="dvui-sources" role="list" aria-label={t('Sources')}>{items.map((item, index) => <a key={`${item.url}-${index}`} role="listitem" className="dvui-source" href={item.url} target="_blank" rel="noopener noreferrer" title={item.url}><LinkIcon />{item.label}</a>)}</div>
  }
  // A numbered card cites in order: each item carries its number, its domain,
  // a hover/focus preview and the anchor a body citation links to.
  // A body citation links to `#dvui-source-<id>-n`, so an item only carries an
  // anchor when the card declares an id, and the id has to survive as a
  // fragment target: whitespace and `#` would not.
  const anchor = typeof node.id === 'string' ? node.id.replace(/[\s#]/g, '') : ''
  return <div className="dvui-sources dvui-sources-numbered" role="list" aria-label={t('Sources')}>{items.map((item, index) => {
    const host = sourceHost(item.url)
    return <a key={`${item.url}-${index}`} id={anchor !== '' ? `dvui-source-${anchor}-${index + 1}` : undefined} role="listitem" className="dvui-source" href={item.url} target="_blank" rel="noopener noreferrer">
      <span className="dvui-source-number">{index + 1}</span>
      <span className="dvui-source-label">{item.label}</span>
      {host !== '' ? <span className="dvui-source-domain">{host}</span> : null}
      <span className="dvui-source-preview" role="tooltip"><b>{item.label}</b>{host !== '' ? <span>{host}</span> : null}<span>{item.url}</span></span>
    </a>
  })}</div>
}
// A vertical rail of stage dots. Layout styles live inline because the view
// stylesheet is a separate contract; status colours come from the stylesheet's
// data-status rules alone so the palette owns them.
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
  // Validation guarantees numeric min/max; resolve any stray non-numeric bound defensively.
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
  const initialCustom = multi
    ? (Array.isArray(current) ? current.find(item => !declaredValues.has(item as never)) : undefined)
    : (current !== undefined && !declaredValues.has(current as never) ? current : undefined)
  const [customDraft, setCustomDraft] = useState<string>(() => typeof initialCustom === 'string' ? initialCustom : '')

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
const actionsOf = (node: ViewNode) => (Array.isArray(node.actions) ? node.actions : []) as { label: string; value?: string | number | boolean; tone?: string }[]
const rankItemsOf = (node: ViewNode) => (Array.isArray(node.items) ? node.items : []).filter(isRankItem)
const likertScaleOf = (node: ViewNode) => (Array.isArray(node.scale) ? node.scale : []) as { label: string; value?: number }[]
const likertQuestionsOf = (node: ViewNode) => (Array.isArray(node.questions) ? node.questions : []) as { id: string; label: string }[]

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
      // A single-line field sends on Enter; a multiline one keeps Enter for a new
      // line and sends on Ctrl/Cmd+Enter, exactly as a form field does.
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

function ActionsInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const actions = actionsOf(node)
  // A card that can only fill the composer answers nowhere, so the button fills
  // the draft instead of sending; a card that answers nowhere at all stays disabled.
  const act = ctx.onSubmit ?? ctx.onFillDraft
  const locked = ctx.answerLocked && ctx.fillLocked
  return <div className="dvui-actions" role="group" aria-label={t('Actions')}>
    {actions.map(action => {
      const tone = action.tone === 'primary' || action.tone === 'danger' ? action.tone : 'secondary'
      return <ActionButton key={action.label} host={ctx.ButtonComponent} primary={tone === 'primary'} className={tone === 'danger' ? 'dvui-danger' : ''} disabled={locked} onClick={() => act?.(node.id!, { chosen: choiceValue(action) })}>{action.label}</ActionButton>
    })}
  </div>
}
function SettledActions({ node, answer, t, closed }: { node: ViewNode; answer?: Answer | null; t: ViewT; closed: boolean }) {
  const chosen = answerValues(answer, node)?.chosen
  const action = actionsOf(node).find(item => choiceValue(item) === chosen)
  if (action === undefined) return closed ? null : <ActionsInput node={node} ctx={{ answerLocked: true, fillLocked: true } as Ctx} t={t} />
  return <span className="dvui-badge">{action.label}</span>
}

const suggestionsOf = (node: ViewNode) => (Array.isArray(node.items) ? node.items : []) as { label: string; prompt?: string }[]

// Two or three follow-ups at the end of an answer: a chip fills the composer
// draft with its prompt instead of sending it, so the user edits before asking.
function SuggestionsNode({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const items = suggestionsOf(node)
  // A chip only fills the composer, so the reader edits the prompt before it is
  // sent. A card that cannot fill the draft has nothing to offer here, so its
  // chips stay disabled rather than turning into a submit the reader never asked for.
  const fill = ctx.onFillDraft
  const chosen = answerValues(ctx.answer, node)?.chosen
  return <div className="dvui-suggestions" role="group" aria-label={node.label ?? t('Follow-up suggestions')}>
    {items.map(item => {
      const prompt = typeof item.prompt === 'string' ? item.prompt : item.label
      return <button key={item.label} type="button" className="dvui-suggestion" aria-pressed={chosen === prompt}
        disabled={ctx.fillLocked} onClick={() => fill?.(node.id!, { chosen: prompt })}>{item.label}</button>
    })}
  </div>
}

// Drag to reorder, or move a row with its buttons: both write the same ordered
// array of item ids, so the answer and any formula reading it stay in step.
function RankInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const labelId = useId()
  const items = rankItemsOf(node)
  const byId = new Map(items.map(item => [item.id, item]))
  const stored = ctx.values[node.id!]
  const seen = new Set<string>()
  const order: string[] = []
  for (const id of Array.isArray(stored) ? stored : []) {
    if (typeof id === 'string' && byId.has(id) && !seen.has(id)) {
      seen.add(id)
      order.push(id)
    }
  }
  for (const item of items) {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      order.push(item.id)
    }
  }
  const [drag, setDrag] = useState<number | null>(null)
  const move = (from: number, to: number) => {
    if (!ctx.editable || from === to || to < 0 || to >= order.length) return
    const next = [...order]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved!)
    ctx.setInput(node.id!, next)
  }
  return <div className="dvui-input-row">
    <span className="dvui-input-label" id={labelId}>{node.label}</span>
    <ol className="dvui-rank" aria-labelledby={labelId}>
      {order.map((id, index) => {
        const item = byId.get(id)!
        return <li key={id} className="dvui-rank-item" draggable={ctx.editable}
          onDragStart={() => setDrag(index)}
          onDragOver={event => { if (ctx.editable) event.preventDefault() }}
          onDrop={event => { event.preventDefault(); if (drag !== null) move(drag, index); setDrag(null) }}
          onDragEnd={() => setDrag(null)}>
          <span className="dvui-rank-index" aria-hidden="true">{index + 1}</span>
          <span className="dvui-option-body"><span className="dvui-option-label">{item.label}</span>{item.detail ? <span className="dvui-option-desc">{item.detail}</span> : null}</span>
          <span className="dvui-rank-moves">
            <button type="button" className="dvui-rank-move" disabled={!ctx.editable || index === 0} aria-label={t('Move {label} up', { label: item.label })} onClick={() => move(index, index - 1)}><span aria-hidden="true">↑</span></button>
            <button type="button" className="dvui-rank-move" disabled={!ctx.editable || index === order.length - 1} aria-label={t('Move {label} down', { label: item.label })} onClick={() => move(index, index + 1)}><span aria-hidden="true">↓</span></button>
          </span>
        </li>
      })}
    </ol>
  </div>
}

// Two native sliders over one band: the low handle can never pass the high one.
function RangeInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const id = useId()
  const min = numericBound(resolve(node.min, ctx.lookup, undefined)) ?? 0
  const max = numericBound(resolve(node.max, ctx.lookup, undefined)) ?? 100
  const stored = ctx.values[node.id!]
  const low = Number(Array.isArray(stored) ? stored[0] : min)
  const high = Number(Array.isArray(stored) ? stored[1] : max)
  const span = max > min ? max - min : 1
  const at = (value: number) => Math.max(0, Math.min(100, ((value - min) / span) * 100))
  const set = (which: 0 | 1, raw: number) => {
    if (!ctx.editable) return
    const next = Number.isFinite(raw) ? Math.min(Math.max(raw, min), max) : which === 0 ? low : high
    ctx.setInput(node.id!, which === 0 ? [Math.min(next, high), high] : [low, Math.max(next, low)])
  }
  return <div className="dvui-input-row">
    <InputHead id={id} label={node.label} value={`${withUnit(grouped(low), node.unit)} – ${withUnit(grouped(high), node.unit)}`} />
    <div className="dvui-range-pair">
      <div className="dvui-range-band" aria-hidden="true"><span style={{ left: `${at(low)}%`, width: `${Math.max(0, at(high) - at(low))}%` }} /></div>
      <input id={id} type="range" className="dvui-range" aria-label={t('{label} minimum', { label: node.label ?? '' })} min={min} max={max} step={node.step ?? 'any'} value={low} disabled={ctx.locked} style={{ '--_dvui-fill': `${at(low)}%` } as React.CSSProperties} onChange={event => set(0, Number(event.target.value))} />
      <input type="range" className="dvui-range" aria-label={t('{label} maximum', { label: node.label ?? '' })} min={min} max={max} step={node.step ?? 'any'} value={high} disabled={ctx.locked} style={{ '--_dvui-fill': `${at(high)}%` } as React.CSSProperties} onChange={event => set(1, Number(event.target.value))} />
    </div>
  </div>
}

function RatingInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const labelId = useId()
  const max = typeof node.max === 'number' && Number.isInteger(node.max) ? node.max : 5
  const current = Number(ctx.values[node.id!])
  // Up to five points read as stars; a longer scale is a numbered row from 0.
  const stars = max <= 5
  const points = stars ? Array.from({ length: max }, (_, index) => index + 1) : Array.from({ length: max + 1 }, (_, index) => index)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  // The group takes one tab stop: the checked point, or the first one.
  const focused = Math.max(0, points.indexOf(current))
  const move = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
    const step = keys[event.key]
    if (step === undefined || ctx.locked) return
    event.preventDefault()
    const at = (focused + step + points.length) % points.length
    ctx.setInput(node.id!, points[at]!)
    buttons.current[at]?.focus()
  }
  return <div className="dvui-input-row">
    <span className="dvui-input-label" id={labelId}>{node.label}</span>
    <div className={stars ? 'dvui-rating dvui-rating-stars' : 'dvui-rating'} role="radiogroup" aria-labelledby={labelId} onKeyDown={move}>
      {points.map((point, index) => <button key={point} ref={element => { buttons.current[index] = element }} type="button" role="radio" aria-checked={current === point} data-lit={stars && point <= current ? '' : undefined} className={stars ? 'dvui-star' : 'dvui-rating-point'} aria-label={t('{point} of {max}', { point, max })} tabIndex={index === focused ? 0 : -1} disabled={ctx.locked} onClick={() => ctx.setInput(node.id!, point)}>{stars ? <span aria-hidden="true">★</span> : point}</button>)}
    </div>
  </div>
}

function DateInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const id = useId()
  const range = Array.isArray(node.value)
  const stored = ctx.values[node.id!]
  const start = asText(range ? (Array.isArray(stored) ? stored[0] : '') : stored)
  const end = asText(range && Array.isArray(stored) ? stored[1] : '')
  const bounds = { min: typeof node.min === 'string' ? node.min : undefined, max: typeof node.max === 'string' ? node.max : undefined }
  const iso = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
  const earlier = (left?: string, right?: string) => left === undefined ? right : right === undefined ? left : left < right ? left : right
  const later = (left?: string, right?: string) => left === undefined ? right : right === undefined ? left : left > right ? left : right
  const set = (which: 0 | 1, raw: string) => {
    if (!ctx.editable) return
    // A native date field can be emptied, and an empty value is not a date, so
    // the last legal date stays.
    if (!iso(raw)) return
    if (!range) { ctx.setInput(node.id!, raw); return }
    const pair: [string, string] = which === 0 ? [raw, end] : [start, raw]
    // The two fields can cross; move the other end, as a range slider does.
    if (pair[0] > pair[1]) { if (which === 0) pair[1] = pair[0]; else pair[0] = pair[1] }
    ctx.setInput(node.id!, pair)
  }
  return <div className="dvui-input-row">
    <InputHead id={id} label={node.label} />
    <div className="dvui-date-pair">
      <input id={id} type="date" className="dvui-input" aria-label={range ? t('{label} start', { label: node.label ?? '' }) : node.label} value={start} min={bounds.min} max={earlier(bounds.max, range && iso(end) ? end : undefined)} disabled={ctx.locked} onChange={event => set(0, event.target.value)} />
      {range ? <input type="date" className="dvui-input" aria-label={t('{label} end', { label: node.label ?? '' })} value={end} min={later(bounds.min, iso(start) ? start : undefined)} max={bounds.max} disabled={ctx.locked} onChange={event => set(1, event.target.value)} /> : null}
    </div>
  </div>
}

// Native radios in a table: one group per question, so arrow keys move along
// the shared scale without any script of our own.
function LikertInput({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const labelId = useId()
  const group = useId()
  const scale = likertScaleOf(node)
  const questions = likertQuestionsOf(node)
  const current = (ctx.values[node.id!] ?? {}) as Record<string, unknown>
  const pick = (questionId: string, value: number) => { if (ctx.editable) ctx.setInput(node.id!, { ...current, [questionId]: value }) }
  return <div className="dvui-input-row">
    <span className="dvui-input-label" id={labelId}>{node.label}</span>
    <div className="dvui-likert"><table aria-labelledby={labelId}>
      <thead><tr><th scope="col">{t('Question')}</th>{scale.map(point => <th key={point.label} scope="col" className="dvui-num">{point.label}</th>)}</tr></thead>
      <tbody>{questions.map(question => <tr key={question.id}>
        <th scope="row">{question.label}</th>
        {scale.map(point => <td key={point.label} className="dvui-num">
          <input type="radio" className="dvui-likert-radio" name={`${group}-${question.id}`} checked={current[question.id] === Number(point.value)} disabled={ctx.locked} aria-label={`${question.label}: ${point.label}`} onChange={() => pick(question.id, Number(point.value))} />
        </td>)}
      </tr>)}</tbody>
    </table></div>
  </div>
}

const BADGE_TONES = new Set(['neutral', 'good', 'warn', 'bad', 'accent'])
function BadgeNode({ node, lookup }: { node: ViewNode; lookup: (name: string) => unknown }) {
  const tone = resolve(node.tone, lookup)
  return <span className="dvui-badge" data-tone={typeof tone === 'string' && BADGE_TONES.has(tone) ? tone : undefined}>{asText(resolve(node.text, lookup, ''))}</span>
}

// A ring or half ring drawn from one stroked circle: no chart runtime, and the
// centre text is the same number the aria-label announces.
function GaugeNode({ node, lookup, t }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT }) {
  const max = Number(resolve(node.max ?? 100, lookup, 100))
  const raw = Number(resolve(node.value, lookup, 0))
  const percent = max > 0 ? Math.max(0, Math.min(100, (raw / max) * 100)) : 0
  const tone = resolve(node.tone, lookup)
  const arc = node.shape === 'arc'
  const radius = 42
  const circumference = 2 * Math.PI * radius
  const span = arc ? circumference / 2 : circumference
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  const unit = node.unit === undefined ? '' : asText(resolve(node.unit, lookup, ''))
  const shown = unit !== '' ? `${grouped(raw)} ${unit}` : `${Math.round(percent)}%`
  const rotate = arc ? 'rotate(180 50 50)' : 'rotate(-90 50 50)'
  return <div className="dvui-gauge" data-tone={TONES.includes(String(tone)) ? String(tone) : undefined} data-shape={arc ? 'arc' : 'ring'}>
    <svg className="dvui-gauge-svg" viewBox={arc ? '0 0 100 58' : '0 0 100 100'} role="img" aria-label={`${node.label ?? t('Gauge')} ${shown}`}>
      <circle className="dvui-gauge-track" cx="50" cy="50" r={radius} fill="none" strokeWidth="10" strokeDasharray={arc ? `${span} ${circumference}` : undefined} transform={rotate} />
      <circle className="dvui-gauge-fill" cx="50" cy="50" r={radius} fill="none" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(percent / 100) * span} ${circumference}`} transform={rotate} />
      <text className="dvui-gauge-text" x="50" y={arc ? 54 : 55} textAnchor="middle">{shown}</text>
    </svg>
    {node.label ? <span className="dvui-input-label">{node.label}</span> : null}
    {caption !== '' ? <span className="dvui-caption">{caption}</span> : null}
  </div>
}

type CompareColumn = { label: string; highlight?: string; pros?: string[]; cons?: string[]; fit?: string; recommended?: boolean }
const compareColumnsOf = (node: ViewNode) => (Array.isArray(node.columns) ? node.columns : []) as CompareColumn[]
function CompareNode({ node, lookup, t }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT }) {
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  return <div className="dvui-compare-wrap">
    <div className="dvui-compare">
      {compareColumnsOf(node).map(column => <section key={column.label} className="dvui-compare-col" data-recommended={column.recommended === true ? '' : undefined}>
        <header className="dvui-compare-head">
          <span className="dvui-compare-title">{column.label}</span>
          {column.recommended === true ? <BadgeNode node={{ type: 'badge', text: t('Recommended'), tone: 'good' }} lookup={lookup} /> : null}
        </header>
        {column.highlight ? <p className="dvui-compare-highlight">{column.highlight}</p> : null}
        {column.pros?.length ? <ul className="dvui-compare-list" data-kind="pro">{column.pros.map((point, index) => <li key={`${index}-${point}`}>{point}</li>)}</ul> : null}
        {column.cons?.length ? <ul className="dvui-compare-list" data-kind="con">{column.cons.map((point, index) => <li key={`${index}-${point}`}>{point}</li>)}</ul> : null}
        {column.fit ? <p className="dvui-compare-fit"><span className="dvui-field-label">{t('Best for')}</span>{column.fit}</p> : null}
      </section>)}
    </div>
    {caption !== '' ? <div className="dvui-caption">{caption}</div> : null}
  </div>
}

// A picture that could not load keeps its place and shows its alt text instead.
// An https source loads directly; a workspace path is resolved to an object URL
// first, and a path that cannot be resolved falls back to the same placeholder.
function CardImage({ src, alt, caption, t, resolveImage }: { src: string; alt: string; caption?: string; t: ViewT; resolveImage?: (src: string) => Promise<string | undefined> }) {
  const remote = /^https:\/\//i.test(src)
  const [url, setUrl] = useState<string | undefined>(remote ? src : undefined)
  const [failed, setFailed] = useState(false)
  // The Host reader can arrive after this card mounted, so a path that could not
  // be read yet is resolved again as soon as it does.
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
    // A resolver that appears or goes away must drop the URL it produced.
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
function GalleryNode({ node, lookup, t, resolveImage }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT; resolveImage?: (src: string) => Promise<string | undefined> }) {
  const images = (Array.isArray(node.images) ? node.images : []) as { src: string; alt: string; caption?: string }[]
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  return <div className="dvui-gallery-wrap">
    <div className="dvui-gallery">{images.map((image, index) => <CardImage key={`${image.src}-${index}`} src={image.src} alt={image.alt} caption={image.caption} t={t} resolveImage={resolveImage} />)}</div>
    {caption !== '' ? <div className="dvui-caption">{caption}</div> : null}
  </div>
}

type BeforeAfterSide = { src?: string; alt?: string; text?: string; label?: string }
function BeforeAfterNode({ node, lookup, t }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT }) {
  const [split, setSplit] = useState(50)
  const before = (node.before ?? {}) as BeforeAfterSide
  const after = (node.after ?? {}) as BeforeAfterSide
  const [brokenBefore, setBrokenBefore] = useState(false)
  const [brokenAfter, setBrokenAfter] = useState(false)
  useEffect(() => { setBrokenBefore(false) }, [before.src])
  useEffect(() => { setBrokenAfter(false) }, [after.src])
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  const side = (part: BeforeAfterSide, broken: boolean, onBroken: () => void) => part.src !== undefined
    ? (broken
      ? <div className="dvui-ba-text">{part.alt || t('Image could not be loaded.')}</div>
      : <img className="dvui-ba-img" src={part.src} alt={part.alt ?? ''} loading="lazy" onError={onBroken} />)
    : <div className="dvui-ba-text">{part.text}</div>
  return <figure className="dvui-ba">
    <div className="dvui-ba-stage">
      <div className="dvui-ba-layer" data-side="after">{side(after, brokenAfter, () => setBrokenAfter(true))}</div>
      <div className="dvui-ba-layer" data-side="before" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>{side(before, brokenBefore, () => setBrokenBefore(true))}</div>
      <span className="dvui-ba-divider" aria-hidden="true" style={{ left: `${split}%` }} />
    </div>
    <input type="range" className="dvui-range" min={0} max={100} step={1} value={split} style={{ '--_dvui-fill': `${split}%` } as React.CSSProperties} aria-label={t('Comparison')} onChange={event => setSplit(Number(event.target.value))} />
    <div className="dvui-ba-labels"><span>{before.label ?? t('Before')}</span><span>{after.label ?? t('After')}</span></div>
    {caption !== '' ? <figcaption className="dvui-caption">{caption}</figcaption> : null}
  </figure>
}

type DecisionOption = { id: string; label: string }
type DecisionCriterion = { id: string; label: string; weight: number }
const decisionOptionsOf = (node: ViewNode) => (Array.isArray(node.options) ? node.options : []) as unknown as DecisionOption[]
const decisionCriteriaOf = (node: ViewNode) => (Array.isArray(node.criteria) ? node.criteria : []) as DecisionCriterion[]
const decisionScoresOf = (node: ViewNode) => (node.scores !== null && typeof node.scores === 'object' && !Array.isArray(node.scores) ? node.scores : {}) as Record<string, Record<string, number>>

// A weighted matrix: the declared scores stay fixed while each criterion weight
// is a slider, so the totals re-rank as the weights move.
function DecisionNode({ node, lookup, t }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT }) {
  const options = decisionOptionsOf(node)
  const criteria = decisionCriteriaOf(node)
  const scores = decisionScoresOf(node)
  const [weights, setWeights] = useState<Record<string, number>>(() => Object.fromEntries(criteria.map(criterion => [criterion.id, Number(criterion.weight) || 0])))
  // The card can change under a mounted matrix: an in-place show_view update or a
  // streaming body may add a criterion or move a declared default. A weight the
  // reader dragged stays theirs; everything else follows the card.
  const dragged = useRef(new Set<string>())
  const declared = criteria.map(criterion => `${criterion.id}=${Number(criterion.weight) || 0}`).join('|')
  const [seen, setSeen] = useState(declared)
  if (seen !== declared) {
    setSeen(declared)
    setWeights(current => Object.fromEntries(criteria.map(criterion => [criterion.id, dragged.current.has(criterion.id) && Object.hasOwn(current, criterion.id) ? current[criterion.id]! : Number(criterion.weight) || 0])))
  }
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  const weightSum = criteria.reduce((sum, criterion) => sum + (weights[criterion.id] ?? 0), 0)
  const rows = options.map((option, index) => {
    const weighted = criteria.reduce((sum, criterion) => sum + (Number(scores[option.id]?.[criterion.id]) || 0) * (weights[criterion.id] ?? 0), 0)
    return { option, index, score: weightSum > 0 ? weighted / weightSum : 0 }
  }).sort((left, right) => right.score - left.score || left.index - right.index)
  const best = weightSum > 0 ? rows[0]?.score : undefined
  const span = Math.max(...rows.map(row => Math.abs(row.score)), 1)
  return <div className="dvui-decision">
    {node.label ? <span className="dvui-input-label">{node.label}</span> : null}
    <div className="dvui-table"><table>
      <thead><tr><th scope="col">{t('Option')}</th>{criteria.map(criterion => <th key={criterion.id} scope="col">
        <span className="dvui-decision-criterion">{criterion.label}</span>
        <input type="range" className="dvui-range" min={0} max={100} step={1} value={weights[criterion.id] ?? 0} style={{ '--_dvui-fill': `${Math.max(0, Math.min(100, weights[criterion.id] ?? 0))}%` } as React.CSSProperties} aria-label={t('{label} weight', { label: criterion.label })} onChange={event => { dragged.current.add(criterion.id); setWeights(current => ({ ...current, [criterion.id]: Number(event.target.value) })) }} />
        <span className="dvui-decision-weight">{weights[criterion.id] ?? 0}</span>
      </th>)}<th scope="col" className="dvui-num">{t('Score')}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.option.id} data-best={best !== undefined && row.score === best ? '' : undefined}>
        <th scope="row">{row.option.label}{best !== undefined && row.score === best ? <BadgeNode node={{ type: 'badge', text: t('Best'), tone: 'good' }} lookup={lookup} /> : null}</th>
        {criteria.map(criterion => <td key={criterion.id} className="dvui-num">{grouped(Number(scores[row.option.id]?.[criterion.id]) || 0)}</td>)}
        <td className="dvui-num"><span className="dvui-decision-total">{grouped(row.score)}</span><span className="dvui-decision-bar" aria-hidden="true" style={{ width: `${Math.round((Math.abs(row.score) / span) * 100)}%` }} /></td>
      </tr>)}</tbody>
    </table></div>
    {caption !== '' ? <div className="dvui-caption">{caption}</div> : null}
  </div>
}

type CalendarEvent = { id: string; label: string; date: string; time?: string; tone?: string; detail?: string }
const calendarEventsOf = (node: ViewNode) => (Array.isArray(node.events) ? node.events : []) as CalendarEvent[]
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const DAY_MS = 86400000
// Dates are ISO days, so the arithmetic stays in UTC and never drifts with the timezone.
const isoMs = (iso: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (match === null) return Number.NaN
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const ms = Date.UTC(year, month - 1, day)
  const check = new Date(ms)
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? ms : Number.NaN
}
const msIso = (ms: number) => Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : ''
/** The Monday-based week that holds `iso`. */
const weekDays = (iso: string) => {
  const at = isoMs(iso)
  if (!Number.isFinite(at)) return []
  const offset = (new Date(at).getUTCDay() + 6) % 7
  return Array.from({ length: 7 }, (_, index) => msIso(at - offset * DAY_MS + index * DAY_MS))
}
/** Whole weeks covering the month `iso` falls in, so the grid never starts mid-week. */
const monthDays = (iso: string) => {
  const at = isoMs(iso)
  if (!Number.isFinite(at)) return []
  const date = new Date(at)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth()
  const first = Date.UTC(year, month, 1)
  const last = Date.UTC(year, month + 1, 0)
  const start = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY_MS
  const end = last + (6 - ((new Date(last).getUTCDay() + 6) % 7)) * DAY_MS
  return Array.from({ length: Math.round((end - start) / DAY_MS) + 1 }, (_, index) => msIso(start + index * DAY_MS))
}

// A read-only schedule: the declared range is fixed, and picking an event is the
// only interaction, so the selection can feed a formula on the same card.
function CalendarNode({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const events = calendarEventsOf(node)
  const month = node.view === 'month'
  const anchor = typeof node.start === 'string' ? node.start : [...events.map(event => event.date)].sort()[0] ?? ''
  const days = anchor === '' ? [] : month ? monthDays(anchor) : weekDays(anchor)
  const weeks: string[][] = []
  for (let index = 0; index < days.length; index += 7) weeks.push(days.slice(index, index + 7))
  const selected = asText(ctx.values[node.id!] ?? '')
  const picked = events.find(event => event.id === selected) ?? null
  const range = days.length === 0 ? '' : month ? anchor.slice(0, 7) : days.length === 7 ? `${days[0]} – ${days[6]}` : ''
  return <div className="dvui-calendar" data-view={month ? 'month' : 'week'}>
    {node.label ? <span className="dvui-input-label">{node.label}</span> : null}
    {range !== '' ? <span className="dvui-calendar-range">{range}</span> : null}
    <div className="dvui-table"><table>
      <thead><tr>{WEEKDAYS.map(day => <th key={day} scope="col">{t(day)}</th>)}</tr></thead>
      <tbody>{weeks.map(week => <tr key={week[0]!}>{week.map(iso => <td key={iso} data-outside={month && iso.slice(0, 7) !== anchor.slice(0, 7) ? '' : undefined}>
        <span className="dvui-calendar-day">{Number(iso.slice(8, 10))}</span>
        {events.filter(event => event.date === iso).map(event => <button key={event.id} type="button" className="dvui-calendar-event" data-tone={event.tone} aria-pressed={selected === event.id} disabled={ctx.locked} aria-label={`${event.label} ${event.date}${event.time ? ` ${event.time}` : ''}`} onClick={() => ctx.setInput(node.id!, selected === event.id ? '' : event.id)}>
          {event.time ? <span className="dvui-calendar-time">{event.time}</span> : null}{event.label}
        </button>)}
      </td>)}</tr>)}</tbody>
    </table></div>
    {picked !== null && typeof picked.detail === 'string' && picked.detail !== '' ? <div className="dvui-calendar-detail" role="status"><span>{picked.label}</span><span>{picked.detail}</span></div> : null}
    {typeof node.caption === 'string' ? <div className="dvui-caption">{node.caption}</div> : null}
  </div>
}

type ChildProps = { node: ViewNode; ctx: Ctx; Markdown: ComponentType<MarkdownProps>; labels: ViewLabels; t: ViewT; path: readonly number[]; skeletons: SkeletonAt }

/** A container's children, with a streaming skeleton's slot kept in place. */
function ChildSlots({ node, ctx, Markdown, labels, t, path, skeletons }: ChildProps) {
  const children = node.children ?? []
  const slots = skeletons(path)
  const drawn: ReactNode[] = []
  // Skeletons and resolved children share one slot order, so a skeleton
  // holds the place its component will take and nothing shifts when the
  // definition arrives.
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

// One page at a time: the progress row moves between pages, and the last page
// carries the submit that answers the card with every input on it.
function WizardNode({ node, ctx, Markdown, labels, t, path, skeletons }: ChildProps) {
  const children = node.children ?? []
  const slots = skeletons(path)
  const total = children.length + slots.length
  const [page, setPage] = useState(0)
  if (total === 0) return null
  const current = Math.min(page, Math.max(0, total - 1))
  const before = slots.filter(item => item.index < current).length
  const slot = slots.find(item => item.index === current)
  const child = slot ? undefined : children[current - before]
  const last = current >= total - 1
  const act = ctx.onSubmit ?? ctx.onFillDraft
  const locked = ctx.answerLocked && ctx.fillLocked
  const count = t('Page {n} of {total}', { n: current + 1, total })
  return <div className="dvui-wizard">
    <div className="dvui-wizard-progress" role="group" aria-label={count}>
      {Array.from({ length: total }, (_, index) => <button key={index} type="button" className="dvui-wizard-step" aria-current={index === current ? 'step' : undefined} aria-label={t('Page {n}', { n: index + 1 })} onClick={() => setPage(index)}>{index + 1}</button>)}
      <span className="dvui-wizard-count">{count}</span>
    </div>
    <div className="dvui-wizard-page">
      {slot ? <ViewSkeleton shape={slot.shape} /> : child ? <WidgetNode key={child.id ?? `${child.type}-${current}`} node={child} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={[...path, current - before]} skeletons={skeletons} /> : null}
    </div>
    <div className="dvui-actions">
      <ActionButton host={ctx.ButtonComponent} disabled={current === 0} onClick={() => setPage(Math.max(0, current - 1))}>{t('Previous')}</ActionButton>
      {last
        ? (!ctx.closed ? <ActionButton host={ctx.ButtonComponent} primary disabled={locked} onClick={() => act?.(node.id!, {})}>{node.label ?? t('Submit')}</ActionButton> : null)
        : <ActionButton host={ctx.ButtonComponent} primary onClick={() => setPage(Math.min(total - 1, current + 1))}>{t('Next')}</ActionButton>}
    </div>
  </div>
}

// One panel at a time, chosen from a tab row. A streaming slot keeps its place
// in the row so a panel that has not arrived yet does not shift the others.
function TabsNode({ node, ctx, Markdown, labels, t, path, skeletons }: ChildProps) {
  const children = node.children ?? []
  const slots = skeletons(path)
  const total = children.length + slots.length
  const [picked, setPicked] = useState(0)
  const current = Math.min(picked, Math.max(0, total - 1))
  const base = useId()
  const list = useRef<HTMLDivElement>(null)
  const panels: { title: string; body: ReactNode }[] = []
  for (let position = 0, cursor = 0; position < total; position += 1) {
    if (cursor < slots.length && slots[cursor]!.index === position) {
      panels.push({ title: '', body: <ViewSkeleton shape={slots[cursor]!.shape} /> })
      cursor += 1
      continue
    }
    const index = position - cursor
    const child = children[index]
    if (child === undefined) continue
    // The key follows the slot, not the index among the resolved children: a
    // skeleton ahead of it that a later line fills would otherwise move the
    // index and remount a panel whose inputs are still half written.
    panels.push({
      title: child.label ?? String(position + 1),
      body: <WidgetNode key={child.id ?? `${child.type}-${position}`} node={child} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={[...path, index]} skeletons={skeletons} />,
    })
  }
  // Only the selected tab is in the Tab order, so the arrow keys and Home/End
  // are what move between tabs; focus follows the selection with it.
  const move = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 }
    const at = event.key === 'Home' ? 0
      : event.key === 'End' ? total - 1
        : step[event.key] === undefined ? undefined
          : (current + step[event.key]! + total) % total
    if (at === undefined) return
    event.preventDefault()
    setPicked(at)
    list.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[at]?.focus()
  }
  return <div className="dvui-tabs">
    <div className="dvui-tablist" role="tablist" aria-label={node.label ?? t('Tabs')} ref={list} onKeyDown={move}>
      {panels.map((panel, index) => <button key={index} type="button" role="tab" className="dvui-tab" id={`${base}-tab-${index}`}
        aria-selected={index === current} aria-controls={`${base}-panel-${index}`} tabIndex={index === current ? 0 : -1}
        onClick={() => setPicked(index)}>{panel.title}</button>)}
    </div>
    {panels.map((panel, index) => <div key={index} className="dvui-tabpanel" role="tabpanel" id={`${base}-panel-${index}`}
      aria-labelledby={`${base}-tab-${index}`} tabIndex={0} hidden={index !== current}>{panel.body}</div>)}
  </div>
}

// Every panel stays mounted in the tree order but only an open one is drawn, so
// a long answer collapses into headers the reader expands at will.
function AccordionNode({ node, ctx, Markdown, labels, t, path, skeletons }: ChildProps) {
  const children = node.children ?? []
  const slots = skeletons(path)
  const total = children.length + slots.length
  const [open, setOpen] = useState<number[]>([0])
  const base = useId()
  const rows: { key: string; title?: string; body: ReactNode }[] = []
  for (let position = 0, cursor = 0; position < total; position += 1) {
    if (cursor < slots.length && slots[cursor]!.index === position) {
      rows.push({ key: `skeleton-${position}`, body: <ViewSkeleton shape={slots[cursor]!.shape} /> })
      cursor += 1
      continue
    }
    const index = position - cursor
    const child = children[index]
    if (child === undefined) continue
    rows.push({
      key: child.id ?? `${child.type}-${position}`,
      title: child.label ?? String(index + 1),
      body: <WidgetNode node={child} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={[...path, index]} skeletons={skeletons} />,
    })
  }
  return <div className="dvui-accordion">
    {rows.map((row, index) => row.title === undefined
      ? <div key={row.key} className="dvui-accordion-item">{row.body}</div>
      : <div key={row.key} className="dvui-accordion-item" data-open={open.includes(index) ? '' : undefined}>
        <button type="button" className="dvui-accordion-head" id={`${base}-head-${index}`} aria-expanded={open.includes(index)} aria-controls={`${base}-body-${index}`}
          onClick={() => setOpen(current => current.includes(index) ? current.filter(item => item !== index) : [...current, index])}>
          <span className="dvui-accordion-title">{row.title}</span>
          <span className="dvui-accordion-mark" aria-hidden="true">{open.includes(index) ? '−' : '+'}</span>
        </button>
        <div className="dvui-accordion-body" id={`${base}-body-${index}`} role="region" aria-labelledby={`${base}-head-${index}`} hidden={!open.includes(index)}>{row.body}</div>
      </div>)}
  </div>
}

// A column grid: each child is one cell, and a layout child may span columns.
// A cell wrapper carries the span because the node it holds may render a
// fragment rather than an element of its own.
function GridNode({ node, ctx, Markdown, labels, t, path, skeletons }: ChildProps) {
  const children = node.children ?? []
  const slots = skeletons(path)
  const cols = typeof node.cols === 'number' ? node.cols : 2
  const drawn: ReactNode[] = []
  for (let position = 0, cursor = 0; position < children.length + slots.length; position += 1) {
    if (cursor < slots.length && slots[cursor]!.index === position) {
      drawn.push(<div key={`skeleton-${position}`} className="dvui-grid-cell"><ViewSkeleton shape={slots[cursor]!.shape} /></div>)
      cursor += 1
      continue
    }
    const index = position - cursor
    const child = children[index]
    if (child === undefined) continue
    const span = typeof child.span === 'number' ? Math.min(cols, Math.max(1, child.span)) : 1
    drawn.push(<div key={child.id ?? `${child.type}-${position}`} className="dvui-grid-cell" style={span > 1 ? { gridColumn: `span ${span}` } : undefined}>
      <WidgetNode node={child} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={[...path, index]} skeletons={skeletons} />
    </div>)
  }
  return <div className="dvui-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>{drawn}</div>
}

const timelineItemsOf = (node: ViewNode) => (Array.isArray(node.items) ? node.items : []) as TimelineItem[]
const treeNodesOf = (node: ViewNode) => (Array.isArray(node.items) ? node.items : []) as TreeNode[]
const kanbanColumnsOf = (node: ViewNode) => (Array.isArray(node.columns) ? node.columns : []) as KanbanColumn[]
// A caption may be a formula, so it is resolved the way a table's or a
// metric's caption is rather than only shown when it arrives as plain text.
const Caption = ({ node, lookup }: { node: ViewNode; lookup: (name: string) => unknown }) => {
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  return caption === '' ? null : <p className="dvui-caption">{caption}</p>
}

// A chronological list: each entry keeps its own marker, label, time and detail.
function TimelineNode({ node, lookup }: { node: ViewNode; lookup: (name: string) => unknown }) {
  return <div className="dvui-timeline">
    {timelineItemsOf(node).map((item, index) => <div key={`${index}-${item.label}`} className="dvui-timeline-item" data-tone={item.tone}>
      <span className="dvui-timeline-rail" aria-hidden="true"><span className="dvui-timeline-dot" /></span>
      <div className="dvui-timeline-body">
        <div className="dvui-timeline-head">
          <span className="dvui-timeline-label">{item.label}</span>
          {item.time ? <span className="dvui-timeline-time">{item.time}</span> : null}
        </div>
        {item.detail ? <p className="dvui-timeline-detail">{item.detail}</p> : null}
      </div>
    </div>)}
    <Caption node={node} lookup={lookup} />
  </div>
}

function TreeBranch({ item }: { item: TreeNode }) {
  const children = Array.isArray(item.children) ? item.children : []
  return <li className="dvui-tree-item" data-tone={item.tone}>
    <div className="dvui-tree-head">
      <span className="dvui-tree-label">{item.label}</span>
      {item.detail ? <span className="dvui-tree-detail">{item.detail}</span> : null}
    </div>
    {children.length > 0 ? <ul className="dvui-tree-children">{children.map((child, index) => <TreeBranch key={`${index}-${child.label}`} item={child} />)}</ul> : null}
  </li>
}

function TreeView({ node, lookup }: { node: ViewNode; lookup: (name: string) => unknown }) {
  return <div className="dvui-tree">
    <ul className="dvui-tree-roots">{treeNodesOf(node).map((item, index) => <TreeBranch key={`${index}-${item.label}`} item={item} />)}</ul>
    <Caption node={node} lookup={lookup} />
  </div>
}

// A read-only board: the columns and their cards are shown as declared.
function KanbanView({ node, lookup }: { node: ViewNode; lookup: (name: string) => unknown }) {
  return <div className="dvui-kanban">
    {kanbanColumnsOf(node).map((column, index) => {
      const cards = Array.isArray(column.cards) ? column.cards : []
      return <div key={`${index}-${column.label}`} className="dvui-kanban-column" data-tone={column.tone}>
        <div className="dvui-kanban-head">
          <span className="dvui-kanban-title">{column.label}</span>
          <span className="dvui-kanban-count">{cards.length}</span>
        </div>
        <div className="dvui-kanban-cards">
          {cards.map((card, at) => <div key={`${at}-${card.label}`} className="dvui-kanban-card" data-tone={card.tone}>
            <span className="dvui-kanban-card-label">{card.label}</span>
            {card.detail ? <span className="dvui-kanban-card-detail">{card.detail}</span> : null}
          </div>)}
          {cards.length === 0 ? <p className="dvui-kanban-empty">—</p> : null}
        </div>
      </div>
    })}
    <Caption node={node} lookup={lookup} />
  </div>
}

type DiffRow = { kind: 'same' | 'add' | 'del'; text: string }

// Longest common subsequence over lines, so an insertion in the middle keeps
// the lines around it aligned instead of marking the rest as changed.
function diffLines(before: string[], after: string[]): DiffRow[] {
  const n = before.length
  const m = after.length
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i]![j] = before[i] === after[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
    }
  }
  const rows: DiffRow[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (before[i] === after[j]) { rows.push({ kind: 'same', text: before[i]! }); i += 1; j += 1 }
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) { rows.push({ kind: 'del', text: before[i]! }); i += 1 }
    else { rows.push({ kind: 'add', text: after[j]! }); j += 1 }
  }
  while (i < n) { rows.push({ kind: 'del', text: before[i]! }); i += 1 }
  while (j < m) { rows.push({ kind: 'add', text: after[j]! }); j += 1 }
  return rows
}

function DiffView({ node, lookup }: { node: ViewNode; lookup: (name: string) => unknown }) {
  const original = asText(resolve(node.original, lookup, ''))
  const modified = asText(resolve(node.modified, lookup, ''))
  const rows = useMemo(() => diffLines(original.split('\n'), modified.split('\n')), [original, modified])
  const added = rows.filter(row => row.kind === 'add').length
  const removed = rows.filter(row => row.kind === 'del').length
  return <div className="dvui-diff">
    <div className="dvui-diff-head">
      <span className="dvui-diff-stat" data-kind="add">{`+${added}`}</span>
      <span className="dvui-diff-stat" data-kind="del">{`−${removed}`}</span>
      {typeof node.language === 'string' && node.language !== '' ? <span className="dvui-diff-lang">{node.language}</span> : null}
    </div>
    <div className="dvui-diff-body">
      {rows.map((row, index) => <div key={index} className="dvui-diff-row" data-kind={row.kind}>
        <span className="dvui-diff-mark" aria-hidden="true">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}</span>
        <span className="dvui-diff-text">{row.text}</span>
      </div>)}
    </div>
    <Caption node={node} lookup={lookup} />
  </div>
}

// Mermaid and its runtime load only when a card draws a diagram.
const MermaidView = lazy(() => import('./mermaid.tsx').then(module => ({ default: module.MermaidView })))

const entitySourcesOf = (node: ViewNode) => (Array.isArray(node.sources) ? node.sources : []) as SourceItem[]

// A person, place, product or paper card. A picture is fetched only from the
// declared https address; without one, or after a failed load, the card shows
// its own placeholder rather than a broken image.
function EntityView({ node, lookup }: { node: ViewNode; lookup: (name: string) => unknown }) {
  const [failed, setFailed] = useState(false)
  const image = node.image
  const src = typeof image?.src === 'string' ? image.src : undefined
  // A revised card may name another picture, so a source that failed earlier
  // has to be tried again instead of leaving the placeholder in place for good.
  useEffect(() => { setFailed(false) }, [src])
  const rating = node.rating
  const tags = Array.isArray(node.tags) ? node.tags : []
  const sources = entitySourcesOf(node)
  const max = typeof rating?.max === 'number' ? rating.max : 5
  const value = typeof rating?.value === 'number' ? rating.value : 0
  const filled = max > 0 ? Math.round((value / max) * 5) : 0
  return <div className="dvui-entity">
    <div className="dvui-entity-head">
      {image && !failed
        ? <img className="dvui-entity-img" src={src ?? image.src} alt={image.alt} onError={() => setFailed(true)} />
        : <span className="dvui-entity-placeholder" aria-hidden="true">{[...(node.label ?? '')].slice(0, 2).join('')}</span>}
      <div className="dvui-entity-title">
        <span className="dvui-entity-label">{node.label}</span>
        {node.subtitle ? <span className="dvui-entity-subtitle">{node.subtitle}</span> : null}
        {rating ? <span className="dvui-entity-rating" role="img" aria-label={`${value} / ${max}`}>
          {Array.from({ length: 5 }, (_, index) => <span key={index} className="dvui-entity-star" data-on={index < filled ? '' : undefined} aria-hidden="true">★</span>)}
          <span className="dvui-entity-score">{`${value} / ${max}`}</span>
        </span> : null}
      </div>
    </div>
    {node.summary ? <p className="dvui-entity-summary">{node.summary}</p> : null}
    {tags.length > 0 ? <div className="dvui-entity-tags">{tags.map((tag, index) => <span key={`${index}-${tag}`} className="dvui-badge">{tag}</span>)}</div> : null}
    {sources.length > 0 ? <div className="dvui-sources">{sources.map((source, index) => <a key={`${index}-${source.url}`} className="dvui-source" href={source.url} target="_blank" rel="noreferrer noopener">{source.label}</a>)}</div> : null}
    <Caption node={node} lookup={lookup} />
  </div>
}

const quizQuestionsOf = (node: ViewNode) => (Array.isArray(node.questions) ? node.questions : []) as QuizQuestion[]
const flashcardsOf = (node: ViewNode) => (Array.isArray(node.cards) ? node.cards : []) as FlashcardItem[]
const stepperItemsOf = (node: ViewNode) => (Array.isArray(node.items) ? node.items : []) as StepperItem[]
const recordedAnswers = (node: ViewNode, ctx: Ctx) => (answerValues(ctx.answer, node)?.answers ?? {}) as Record<string, unknown>

// A graded question set: one question at a time, and once the card is settled
// each pick is marked against the answer the card itself declared.
function QuizNode({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const questions = quizQuestionsOf(node)
  const [page, setPage] = useState(0)
  const [picks, setPicks] = useState<Record<string, unknown>>({})
  const current = Math.min(page, Math.max(0, questions.length - 1))
  const question = questions[current]
  const act = ctx.onSubmit ?? ctx.onFillDraft
  const locked = ctx.answerLocked && ctx.fillLocked
  // Only this quiz's own recorded answer marks a pick and opens the
  // explanation. A card that merely cannot be answered — a fence still
  // streaming, an inline surface, a closed card — must not reveal the answer
  // before the reader has had a chance to pick one.
  const answered = answerValues(ctx.answer, node) !== undefined
  const canAnswer = ctx.onSubmit !== undefined || ctx.onFillDraft !== undefined
  const recorded = recordedAnswers(node, ctx)
  if (question === undefined) return null
  const validIds = new Set(questions.map(item => item.id))
  const activePicks = Object.fromEntries(Object.entries(picks).filter(([id]) => validIds.has(id)))
  const picked = answered ? recorded[question.id] : activePicks[question.id]
  const last = current >= questions.length - 1
  return <div className="dvui-quiz">
    <div className="dvui-wizard-progress" role="group" aria-label={t('Question {n} of {total}', { n: current + 1, total: questions.length })}>
      {questions.map((item, index) => <button key={item.id} type="button" className="dvui-wizard-step" aria-current={index === current ? 'step' : undefined} aria-label={t('Question {n}', { n: index + 1 })} onClick={() => setPage(index)}>{index + 1}</button>)}
    </div>
    <p className="dvui-quiz-question">{question.label}</p>
    <div className="dvui-options">
      {(question.options ?? []).map(option => {
        const value = choiceValue(option)
        const chosen = picked === value
        return <button key={String(value)} type="button" className="dvui-option" aria-pressed={chosen} disabled={locked || answered}
          data-right={answered && value === question.answer ? '' : undefined}
          data-wrong={answered && chosen && value !== question.answer ? '' : undefined}
          onClick={() => setPicks(before => ({ ...before, [question.id]: value }))}>
          <span className="dvui-option-body"><span className="dvui-option-label">{option.label}</span></span>
        </button>
      })}
    </div>
    {answered && question.explanation ? <p className="dvui-quiz-explanation">{question.explanation}</p> : null}
    <div className="dvui-actions">
      <ActionButton host={ctx.ButtonComponent} disabled={current === 0} onClick={() => setPage(Math.max(0, current - 1))}>{t('Previous')}</ActionButton>
      {!last ? <ActionButton host={ctx.ButtonComponent} primary onClick={() => setPage(Math.min(questions.length - 1, current + 1))}>{t('Next')}</ActionButton> : null}
      {last && !answered && canAnswer ? <ActionButton host={ctx.ButtonComponent} primary disabled={locked || Object.keys(activePicks).length === 0} onClick={() => act?.(node.id!, { answers: activePicks })}>{node.label ?? t('Submit')}</ActionButton> : null}
    </div>
    <Caption node={node} lookup={ctx.lookup} />
  </div>
}

// A deck: flip a card to see its back, step through, and submit from the last card.
function FlashcardNode({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const cards = flashcardsOf(node)
  const [page, setPage] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const current = Math.min(page, Math.max(0, cards.length - 1))
  const card = cards[current]
  useEffect(() => { setFlipped(false) }, [current, card?.front])
  const act = ctx.onSubmit ?? ctx.onFillDraft
  const locked = ctx.answerLocked && ctx.fillLocked
  const settled = ctx.settled || !ctx.onSubmit && !ctx.onFillDraft
  if (card === undefined) return null
  const last = current >= cards.length - 1
  const move = (next: number) => { setPage(next); setFlipped(false) }
  return <div className="dvui-flashcard">
    <div className="dvui-wizard-progress" role="group" aria-label={t('Card {n} of {total}', { n: current + 1, total: cards.length })}>
      {cards.map((_, index) => <button key={index} type="button" className="dvui-wizard-step" aria-current={index === current ? 'step' : undefined} aria-label={t('Card {n}', { n: index + 1 })} onClick={() => move(index)}>{index + 1}</button>)}
    </div>
    <button type="button" className="dvui-flashcard-face" aria-pressed={flipped} onClick={() => setFlipped(value => !value)}>
      <span className="dvui-flashcard-side">{flipped ? t('Back') : t('Front')}</span>
      <span className="dvui-flashcard-text">{flipped ? card.back : card.front}</span>
      {flipped && card.detail ? <span className="dvui-flashcard-detail">{card.detail}</span> : null}
    </button>
    <div className="dvui-actions">
      <ActionButton host={ctx.ButtonComponent} disabled={current === 0} onClick={() => move(Math.max(0, current - 1))}>{t('Previous')}</ActionButton>
      {!last ? <ActionButton host={ctx.ButtonComponent} primary onClick={() => move(Math.min(cards.length - 1, current + 1))}>{t('Next')}</ActionButton> : null}
      {last && !settled ? <ActionButton host={ctx.ButtonComponent} primary disabled={locked} onClick={() => act?.(node.id!, { seen: current + 1 })}>{node.label ?? t('Submit')}</ActionButton> : null}
    </div>
    <Caption node={node} lookup={ctx.lookup} />
  </div>
}

// A walkthrough: one stage at a time, and the answer is the stage the reader
// stopped on.
function StepperNode({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const items = stepperItemsOf(node)
  const [page, setPage] = useState(0)
  const current = Math.min(page, Math.max(0, items.length - 1))
  const item = items[current]
  const act = ctx.onSubmit ?? ctx.onFillDraft
  const locked = ctx.answerLocked && ctx.fillLocked
  const settled = ctx.settled || !ctx.onSubmit && !ctx.onFillDraft
  if (item === undefined) return null
  const last = current >= items.length - 1
  return <div className="dvui-stepper">
    <div className="dvui-wizard-progress" role="group" aria-label={t('Step {n} of {total}', { n: current + 1, total: items.length })}>
      {items.map((_, index) => <button key={index} type="button" className="dvui-wizard-step" aria-current={index === current ? 'step' : undefined} aria-label={t('Step {n}', { n: index + 1 })} onClick={() => setPage(index)}>{index + 1}</button>)}
    </div>
    <div className="dvui-stepper-stage" data-tone={item.tone}>
      <span className="dvui-stepper-label">{item.label}</span>
      {item.detail ? <p className="dvui-stepper-detail">{item.detail}</p> : null}
    </div>
    <div className="dvui-actions">
      <ActionButton host={ctx.ButtonComponent} disabled={current === 0} onClick={() => setPage(Math.max(0, current - 1))}>{t('Previous')}</ActionButton>
      {!last ? <ActionButton host={ctx.ButtonComponent} primary onClick={() => setPage(Math.min(items.length - 1, current + 1))}>{t('Next')}</ActionButton> : null}
      {last && !settled ? <ActionButton host={ctx.ButtonComponent} primary disabled={locked} onClick={() => act?.(node.id!, { reached: current + 1 })}>{node.label ?? t('Submit')}</ActionButton> : null}
    </div>
    <Caption node={node} lookup={ctx.lookup} />
  </div>
}

function WidgetNode({ node, ctx, Markdown, labels, t, path, skeletons }: { node: ViewNode; ctx: Ctx; Markdown: ComponentType<MarkdownProps>; labels: ViewLabels; t: ViewT; path: readonly number[]; skeletons: SkeletonAt }) {
  const { lookup } = ctx
  switch (node.type) {
    case 'stack': case 'row': return <div className={node.type === 'row' ? 'dvui-row' : 'dvui-stack'}><ChildSlots node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} /></div>
    case 'carousel': return <div className="dvui-carousel" role="group" aria-label={node.label ?? t('Carousel')} tabIndex={0}><ChildSlots node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} /></div>
    case 'wizard': return <WizardNode node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} />
    case 'tabs': return <TabsNode node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} />
    case 'accordion': return <AccordionNode node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} />
    case 'grid': return <GridNode node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} />
    case 'suggestions': return <SuggestionsNode node={node} ctx={ctx} t={t} />
    case 'timeline': return <TimelineNode node={node} lookup={lookup} />
    case 'tree': return <TreeView node={node} lookup={lookup} />
    case 'kanban': return <KanbanView node={node} lookup={lookup} />
    case 'diff': return <DiffView node={node} lookup={lookup} />
    case 'entity': return <EntityView node={node} lookup={lookup} />
    case 'quiz': return <QuizNode node={node} ctx={ctx} t={t} />
    case 'flashcard': return <FlashcardNode node={node} ctx={ctx} t={t} />
    case 'stepper': return <StepperNode node={node} ctx={ctx} t={t} />
    case 'mermaid': return <>
      <Suspense fallback={<div className="dvui-mermaid-loading" role="status">{t('Drawing the diagram…')}</div>}>
        <MermaidView node={node} t={t} />
      </Suspense>
      <Caption node={node} lookup={lookup} />
    </>
    case 'text': {
      const text = <Markdown text={asText(resolve(node.text, lookup, ''))} labels={labels} variant="compact" />
      return node.tone === 'muted' ? <div className="dvui-muted">{text}</div> : text
    }
    case 'metric': return <WidgetMetric node={node} lookup={lookup} t={t} noMotion={ctx.noMotion} />
    case 'badge': return <BadgeNode node={node} lookup={lookup} />
    case 'gauge': return <GaugeNode node={node} lookup={lookup} t={t} />
    case 'compare': return <CompareNode node={node} lookup={lookup} t={t} />
    case 'decision': return <DecisionNode node={node} lookup={lookup} t={t} />
    case 'image': return <ImageNode node={node} lookup={lookup} t={t} resolveImage={ctx.resolveImage} />
    case 'gallery': return <GalleryNode node={node} lookup={lookup} t={t} resolveImage={ctx.resolveImage} />
    case 'beforeAfter': return <BeforeAfterNode node={node} lookup={lookup} t={t} />
    case 'table': return <WidgetTable node={node} lookup={lookup} Markdown={Markdown} labels={labels} ask={ctx.ask} t={t} />
    case 'chart': return (node.kind as string | undefined) === 'scatter'
      ? <RichNode node={node} lookup={lookup} setInput={ctx.setInput} editable={ctx.editable} t={t} ask={ctx.ask} />
      : <WidgetChart node={node} lookup={lookup} registerChart={ctx.registerChart} refreshCharts={ctx.refreshCharts} t={t} ask={ctx.ask} />
    case 'progress': return <WidgetProgress node={node} lookup={lookup} t={t} />
    case 'callout': return <WidgetCallout node={node} lookup={lookup} Markdown={Markdown} labels={labels} />
    case 'sources': return <WidgetSources node={node} t={t} />
    case 'steps': return <WidgetSteps node={node} lookup={lookup} t={t} />
    case 'slider': return <SliderInput node={node} ctx={ctx} />
    case 'number': return <NumberInput node={node} ctx={ctx} />
    case 'choice': return <ChoiceInput node={node} ctx={ctx} t={t} />
    case 'toggle': return <ToggleInput node={node} ctx={ctx} />
    case 'input': return <TextInput node={node} ctx={ctx} />
    case 'rank': return <RankInput node={node} ctx={ctx} t={t} />
    case 'range': return <RangeInput node={node} ctx={ctx} t={t} />
    case 'rating': return <RatingInput node={node} ctx={ctx} t={t} />
    case 'date': return <DateInput node={node} ctx={ctx} t={t} />
    case 'likert': return <LikertInput node={node} ctx={ctx} t={t} />
    case 'actions': return ctx.settled || !ctx.onSubmit && !ctx.onFillDraft ? <SettledActions node={node} answer={ctx.answer} t={t} closed={ctx.closed} /> : <ActionsInput node={node} ctx={ctx} t={t} />
    case 'submit': return ctx.settled || ctx.closed ? null : <div className="dvui-actions">
      {ctx.onFillDraft ? <ActionButton host={ctx.ButtonComponent} primary={!directAnswer(ctx)} disabled={ctx.fillLocked} onClick={() => ctx.onFillDraft?.(node.id!, {})}>{directAnswer(ctx) ? t('Fill composer') : node.label || t('Fill composer')}</ActionButton> : null}
      {directAnswer(ctx) ? <ActionButton host={ctx.ButtonComponent} primary disabled={ctx.answerLocked} onClick={() => ctx.onSubmit?.(node.id!, {})}>{node.label || t('Send')}</ActionButton> : null}
    </div>
    case 'options': return ctx.settled || !ctx.onSubmit && !ctx.onFillDraft ? <SettledOptions node={node} answer={ctx.answer} t={t} /> : <OptionsInput node={node} ctx={ctx} t={t} />
    case 'confirm': return ctx.settled || !ctx.onSubmit && !ctx.onFillDraft ? <SettledConfirm node={node} answer={ctx.answer} t={t} closed={ctx.closed} /> : <ConfirmInput node={node} ctx={ctx} t={t} />
    case 'form': return ctx.settled || !ctx.onSubmit && !ctx.onFillDraft ? <SettledForm node={node} answer={ctx.answer} t={t} /> : <FormInput node={node} ctx={ctx} t={t} />
    case 'math': case 'flow': case 'explore': case 'map': return <RichNode node={node} lookup={lookup} setInput={ctx.setInput} editable={ctx.editable} t={t} ask={ctx.ask} />
    case 'calendar': return <CalendarNode node={node} ctx={ctx} t={t} />
    default: return null
  }
}
export function WidgetView({ view, onSubmit, onFillDraft, settled = false, closed = false, answer = null, busy = false, ButtonComponent, registerChart, refreshCharts, t = english, labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }, Markdown = FallbackMarkdown, values: controlled, onValuesChange, skeletons, resolveImage, ask, scopeRef, noMotion = false }: Omit<WidgetCardProps, 'title' | 'onAsk'> & { registerChart: Ctx['registerChart']; refreshCharts: () => void; ask?: AskHandler; /** Receives the live value scope, so a card-level copy reads current values. */ scopeRef?: { current: ((name: string) => unknown) | undefined } }) {
  const skeletonAt = useMemo(() => skeletonLookup(skeletons), [skeletons])
  const inputs = useMemo(() => viewInputs(view) as ViewNode[], [view])
  const [localValues, setLocalValues] = useState<Record<string, unknown>>(() => Object.fromEntries(inputs.map(node => [node.id, inputDefault(node)])))
  // Ids the user has moved, and the declared default each stored value came from.
  // A later statement that rewrites an input's default updates an id the user
  // never touched, without remounting the card or discarding a real drag.
  const touched = useRef(new Set<string>())
  const declared = useRef(new Map<string, unknown>(inputs.map(node => [node.id!, inputDefault(node)])))
  const supplied = controlled ?? localValues
  const values = useMemo(() => Object.fromEntries(inputs.map(node => [node.id,
    supplied && Object.hasOwn(supplied, node.id!) ? supplied[node.id!] : inputDefault(node)])), [inputs, supplied])
  const valueRef = useRef(values)
  valueRef.current = values
  useEffect(() => {
    const next: Record<string, unknown> = { ...valueRef.current }
    let changed = false
    for (const node of inputs) {
      const id = node.id!
      const fresh = inputDefault(node)
      const known = declared.current.has(id)
      const seen = declared.current.get(id)
      declared.current.set(id, fresh)
      if (known && (touched.current.has(id) || sameDefault(seen, fresh))) continue
      next[id] = fresh
      changed = true
    }
    if (!changed) return
    valueRef.current = next
    setLocalValues(next)
  }, [inputs])
  const changeRef = useRef(onValuesChange)
  changeRef.current = onValuesChange
  const setInput = useCallback((id: string, value: unknown) => {
    const next = { ...valueRef.current }
    // Coordinates are formula bindings, not extra answer fields. Persist only
    // the math node's declared nested point map.
    const math = inputs.find(node => node.type === 'math' && node.mathPoints?.some(point => `${point.id}X` === id || `${point.id}Y` === id))
    const point = math?.mathPoints?.find(item => `${item.id}X` === id || `${item.id}Y` === id)
    if (math?.id && point) {
      const previous = next[math.id] !== null && typeof next[math.id] === 'object' && !Array.isArray(next[math.id])
        ? next[math.id] as Record<string, unknown> : mathDefaults(math)
      const prevPair: unknown[] = Array.isArray(previous[point.id]) ? previous[point.id] as unknown[] : [point.x, point.y]
      const axis = `${point.id}X` === id ? 0 : 1
      if (Object.is(prevPair[axis], value)) return
      const pair = [...prevPair]
      pair[axis] = value
      next[math.id] = { ...previous, [point.id]: pair }
      touched.current.add(math.id)
    } else {
      next[id] = value
      touched.current.add(id)
    }
    valueRef.current = next
    setLocalValues(next)
    changeRef.current?.(next)
  }, [inputs])
  const sent = answer?.values?.inputs
  const current = (settled || closed) && sent !== null && typeof sent === 'object' ? { ...values, ...sent } : values
  const withInputs = (extra: Record<string, unknown>) => inputs.length > 0 ? { ...extra, inputs: current } : extra
  // Closed owns the rule in one place: the view answers nowhere, whatever the caller passed.
  const direct = closed ? undefined : onSubmit
  const draft = closed ? undefined : onFillDraft
  const submit = direct === undefined ? undefined : (action: string, extra: Record<string, unknown>) => direct(action, withInputs(extra))
  const fill = draft === undefined ? undefined : (action: string, extra: Record<string, unknown>) => draft(action, withInputs(extra))
  const editable = !settled && !closed && !busy && (submit !== undefined || fill !== undefined || hasInputs(view))
  // The card's own submit control, so Enter in a text field answers the card.
  const primaryId = useMemo(() => {
    const found: string[] = []
    const visit = (node: ViewNode) => {
      if (found.length > 0) return
      if (node.type === 'submit' && node.id) { found.push(node.id); return }
      for (const child of node.children ?? []) visit(child)
    }
    visit(view)
    return found[0]
  }, [view])
  const submitPrimary = primaryId === undefined || (submit === undefined && fill === undefined)
    ? undefined
    : () => { (submit ?? fill)!(primaryId, {}) }
  const ctx: Ctx = {
    onSubmit: submit, onFillDraft: fill, submitPrimary, settled, closed, answer, busy, editable, lookup: viewScope(view, current), values: current, ButtonComponent,
    locked: settled || closed || busy, answerLocked: settled || busy || submit === undefined, fillLocked: settled || busy || fill === undefined,
    setInput, registerChart, refreshCharts, resolveImage, ask, noMotion,
  }
  // Written during render, like the value ref above: the card's own actions read
  // it later, and a state update here would re-render on every keystroke.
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
export function WidgetCard({ title = '', view, onSubmit, onFillDraft, onAsk, onDismiss, busy = false, settled = false, closed = false, embedded = false, answer = null, t = english, labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }, Markdown = FallbackMarkdown, localOnly = false, localNote, ButtonComponent, values, onValuesChange, skeletons, streaming = false, resolveImage, actions, noMotion = false }: WidgetCardProps) {
  const titleId = useId()
  const { charts, registerChart, refreshCharts } = useChartHandles()
  const scopeRef = useRef<((name: string) => unknown) | undefined>(undefined)
  const [note, setNote] = useState<string | undefined>()
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [exporting, setExporting] = useState(false)
  const exportHost = useRef<HTMLDivElement>(null)
  // The export effect must not re-run when a caller passes a fresh translator.
  const tRef = useRef(t)
  tRef.current = t
  const pin = actions?.pin
  const exportable = actions?.exportPng === true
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
  useEffect(() => {
    if (!exporting) return undefined
    const host = exportHost.current
    if (host === null) { setExporting(false); return undefined }
    const controller = new AbortController()
    void exportCardPng(host, { fileName: exportFileName(title), note: tRef.current('Interactive view is not included in the image.'), signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setExporting(false); flash(tRef.current(result === 'exported' ? 'Exported' : 'Export failed')) } })
    return () => { controller.abort() }
  }, [exporting, title])
  // The title lives on the card, so the element-level follow-up text is built here.
  const ask = useMemo<AskHandler | undefined>(() => onAsk === undefined ? undefined : element => {
    const text = followupText(title, element, t)
    if (text !== undefined) onAsk(text)
  }, [onAsk, title, t])
  const collapsible = settled && !closed && answer !== null
  const [expanded, setExpanded] = useState(false)
  useEffect(() => { setExpanded(false) }, [answer?.id, answer?.revision])
  const framed = hasType(view, new Set(['slider', 'number', 'choice', 'toggle', 'input', 'rank', 'range', 'rating', 'date', 'likert', 'options', 'confirm', 'form', 'submit', 'actions', 'wizard', 'carousel', 'math']))
  // Single standalone callouts or source strips already draw their own shell, so
  // they omit a redundant outer card box when untitled.
  const selfFramed = !title && !onDismiss && (view.type === 'callout' || view.type === 'sources')
  const showHead = Boolean(title || onDismiss || charts.length > 0 || pin || exportable || copyable)
  const toolsOnlyHead = !title && !onDismiss && (charts.length > 0 || Boolean(pin) || exportable || copyable)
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
    {showHead ? <div className={`dvui-head${toolsOnlyHead ? ' dvui-head-tools-only' : ''}`}>{title ? <p className="dvui-title" id={titleId}>{title}</p> : null}{pin ? <button type="button" className="dvui-icon-action" aria-pressed={pin.pinned} aria-label={t(pin.pinned ? 'Unpin from board' : 'Pin to board')} onClick={pin.onToggle}><PinIcon /></button> : null}{exportable ? <button type="button" className="dvui-icon-action" aria-label={t('Export PNG')} disabled={exporting} onClick={() => { setExporting(true) }}><ImageIcon /></button> : null}{copyable ? <button type="button" className="dvui-icon-action" aria-label={t('Copy as Markdown table')} onClick={copyMarkdown}><CopyIcon /></button> : null}{charts.length > 0 ? <ViewMenu charts={charts} t={t} /> : null}{onDismiss ? <button type="button" className="dvui-dismiss" aria-label={t('Dismiss view')} onClick={onDismiss} disabled={busy}>×</button> : null}</div> : null}
    <div className="dvui-body"><WidgetView view={view} onSubmit={onSubmit} onFillDraft={onFillDraft} ask={ask} settled={settled} closed={closed} answer={answer} busy={busy} ButtonComponent={ButtonComponent} registerChart={registerChart} refreshCharts={refreshCharts} t={t} labels={labels} Markdown={Markdown} values={values} onValuesChange={onValuesChange} skeletons={skeletons} resolveImage={resolveImage} scopeRef={scopeRef} noMotion={noMotion} /></div>
    {exporting ? <div ref={exportHost} className="dvui-root dvui-export-host" aria-hidden="true" style={{ position: 'fixed', left: '-10000px', top: 0, width: EXPORT_WIDTH, opacity: 0, pointerEvents: 'none' }}>
      <WidgetCard title={title} view={sanitizeViewForExport(view)} t={t} labels={labels} Markdown={Markdown} localOnly noMotion resolveImage={resolveImage} />
    </div> : null}
    {note ? <p className="dvui-card-note" role="status">{note}</p> : null}
    {(localOnly || closed) && hasType(view, new Set(['options', 'confirm', 'form', 'submit', 'actions', 'wizard', 'suggestions', 'quiz', 'flashcard', 'stepper'])) ? <p className="dvui-local-note" role="note">{localNote ?? t('Local preview only; this card does not send an answer.')}</p> : null}
  </div>
}
