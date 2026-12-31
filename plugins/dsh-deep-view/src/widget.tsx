// Widget composition adapted from deep-view/src/react/card.js (Apache-2.0).
// DSH migration: PNG export and Bot persistence are excluded. Local controls
// remain live; only a supplied onSubmit callback may deliver an answer.
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ComponentType, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { ANSWER_TYPES, FRAMED_TYPES, asText, choiceValue, hasActions, hasInputs, inputDefault, inputsSummary, isNodeVisible, mathDefaults, resolve, viewInputs, viewScope, viewState } from './core/index.js'
import type { Value, ViewNode } from './contracts.ts'
import { WidgetChart } from './chart.tsx'
import { CheckIcon, CopyIcon, Segmented, english, keyLetter, type ViewT } from './ui.tsx'
export { DvuiRoot, DvuiRoot as DeepViewRoot } from './ui.tsx'
export { deepViewStyles } from './host-styles.ts'
import {
  BadgeNode, CodeNode, DiffNode, ImageNode, WidgetCallout, WidgetMetric, WidgetProgress, WidgetSources,
  WidgetSteps, WidgetTable, grouped,
} from './widget-display.tsx'
export { sourceHost } from './widget-display.tsx'
import { cardMarkdown, hasTabular } from './export.ts'
import { RichNode } from './rich-lazy.tsx'
import { followupText, type AskHandler } from './followup.ts'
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
  /** The card is still growing: a node that mounts now fades in immediately. */
  streaming?: boolean
  /** Resolve a workspace image path to a loadable URL; without it such a path shows its alt fallback. */
  resolveImage?: (src: string) => Promise<string | undefined>
  /** Title-bar affordances. */
  actions?: WidgetCardActions
  /** Make the card body keyboard-focusable as a named scroll region (e.g. inside the capped composer dock). */
  scrollableBody?: boolean
  /** @deprecated Numeric values always render immediately. */
  noMotion?: boolean
}
type Ctx = {
  charts: Map<ViewNode, string>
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
  resolveImage?: (src: string) => Promise<string | undefined>
}

const directAnswer = (ctx: Ctx) => ctx.onSubmit !== undefined || ctx.onFillDraft === undefined
const ACTION_TONES = new Set(['neutral', 'primary', 'accent', 'warn', 'bad'])
const MAX_ACTION_TEXT = 2000
const isVisible = (node: ViewNode, lookup: (name: string) => unknown): boolean => isNodeVisible(node, lookup)
// A host-built card can skip validation; a submit without a usable id has no
// action to answer or fill with, so it never reaches a callback.
const submitActionId = (node: ViewNode): string | undefined => typeof node.id === 'string' && node.id !== '' ? node.id : undefined
const optionsOf = (node: ViewNode) => (Array.isArray(node.options) ? node.options : []) as { label: string; value?: string | number | boolean; description?: string }[]
const sameDefault = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)
function hasType(node: ViewNode, types: ReadonlySet<string>): boolean {
  const stack: ViewNode[] = [node]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (types.has(current.type)) return true
    if (Array.isArray(current.children)) for (const child of current.children) stack.push(child)
  }
  return false
}
const answerValues = (answer: Answer | null | undefined, node: ViewNode) => answer != null && answer.action === node.id ? answer.values : undefined
const withUnit = (value: unknown, unit?: string) => `${asText(value)}${unit ? ` ${unit}` : ''}`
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

// `slot` marks a skeleton that stands in for an action-row button: the
// stylesheet sizes it like the button, so it drops the block min-height.
function ViewSkeleton({ shape, slot = false }: { shape: SkeletonShape; slot?: boolean }) {
  return <div className={slot ? 'dvui-skeleton dvui-skeleton-slot' : 'dvui-skeleton'} data-dvui-skeleton={shape} aria-hidden="true" style={slot ? undefined : { minHeight: SKELETON_MIN_HEIGHT[shape] }}>
    {SKELETON_BARS[shape].map((width, index) => <span key={index} className="dvui-skeleton-bar" style={{ width }} />)}
  </div>
}

function findControl(view: ViewNode, id: string): ViewNode | undefined {
  const stack: ViewNode[] = [view]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (ANSWER_TYPES.has(current.type) && current.id === id) return current
    if (Array.isArray(current.children)) {
      for (let index = current.children.length - 1; index >= 0; index -= 1) stack.push(current.children[index]!)
    }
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
    {declared.map(option => <div key={option.label} className="dvui-option" data-selected={chosen.includes(option.label) ? '' : undefined}><span className="dvui-option-body"><span className="dvui-option-label">{option.label}</span>{option.description ? <span className="dvui-option-desc">{option.description}</span> : null}</span>{chosen.includes(option.label) ? <span className="dvui-check" role="img" aria-label={t('Selected')}><CheckIcon /></span> : null}</div>)}
    {customChosen.map(label => <div key={`custom-${label}`} className="dvui-option" data-selected=""><span className="dvui-option-body"><span className="dvui-option-label">{label}</span></span><span className="dvui-check" role="img" aria-label={t('Selected')}><CheckIcon /></span></div>)}
  </div>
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
    ? <Segmented label={node.label ?? ''} className="dvui-choice-seg">{options.map(option => <button key={option.label} type="button" aria-pressed={choiceValue(option) === current} disabled={ctx.locked} onClick={() => ctx.setInput(node.id!, choiceValue(option))}>{option.label}</button>)}</Segmented>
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

// Mount on first visit so unopened maps, plots and image readers do no work.
// Preserve an edited form (including unfinished text) on later tab switches.
function TabBody({ active, children }: { active: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(active)
  useEffect(() => { if (active) setVisited(true) }, [active])
  return active || visited ? children : null
}

// One panel at a time, chosen from a tab row. A streaming slot keeps its place
// in the row so a panel that has not arrived yet does not shift the others.
function TabsNode({ node, ctx, Markdown, labels, t, path, skeletons }: ChildProps) {
  const children = node.children ?? []
  const slots = skeletons(path)
  const total = children.length + slots.length
  const base = useId()
  const list = useRef<HTMLDivElement>(null)
  const panels: { slot: number; title: string; identity?: string; skeleton?: boolean; body: ReactNode }[] = []
  for (let position = 0, cursor = 0; position < total; position += 1) {
    if (cursor < slots.length && slots[cursor]!.index === position) {
      panels.push({ slot: position, title: '', skeleton: true, body: <ViewSkeleton shape={slots[cursor]!.shape} /> })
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
      identity: child.id ?? JSON.stringify([child.type, position]),
      title: child.label ?? String(position + 1),
      body: <WidgetNode key={child.id ?? `${child.type}-${position}`} node={child} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={[...path, index]} skeletons={skeletons} />,
    })
  }
  const realPanels = panels.filter(panel => !panel.skeleton)
  const [pickedSlot, setPickedSlot] = useState<number | null>(() => realPanels[0]?.slot ?? panels[0]?.slot ?? null)
  const visibleTotal = panels.length
  if (visibleTotal === 0) return null
  const pickedRealIndex = pickedSlot === null ? -1 : realPanels.findIndex(panel => panel.slot === pickedSlot)
  const activeReal = pickedRealIndex >= 0 ? realPanels[pickedRealIndex] : realPanels[0]
  const activeSlot = activeReal?.slot ?? panels[0]!.slot
  const move = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (realPanels.length === 0) return
    const currentReal = realPanels.findIndex(panel => panel.slot === activeSlot)
    const baseIndex = currentReal >= 0 ? currentReal : 0
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 }
    const at = event.key === 'Home' ? 0
      : event.key === 'End' ? realPanels.length - 1
        : step[event.key] === undefined ? undefined
          : (baseIndex + step[event.key]! + realPanels.length) % realPanels.length
    if (at === undefined) return
    event.preventDefault()
    setPickedSlot(realPanels[at]!.slot)
    list.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[at]?.focus()
  }
  return <div className="dvui-tabs">
    <div className="dvui-tablist" role={realPanels.length > 0 ? 'tablist' : undefined} aria-label={realPanels.length > 0 ? (node.label ?? t('Tabs')) : undefined} ref={list} onKeyDown={move}>
      {panels.map(panel => panel.skeleton
        ? <span key={panel.slot} className="dvui-tab dvui-tab-skeleton" aria-hidden="true" />
        : <button key={panel.slot} type="button" role="tab" className="dvui-tab" id={`${base}-tab-${panel.slot}`}
          aria-selected={panel.slot === activeSlot} aria-controls={`${base}-panel-${panel.slot}`} tabIndex={panel.slot === activeSlot ? 0 : -1}
          onClick={() => setPickedSlot(panel.slot)}>{panel.title}</button>)}
    </div>
    {panels.map(panel => panel.skeleton
      ? <div key={panel.slot} className="dvui-tabpanel" hidden={panel.slot !== activeSlot}>{panel.body}</div>
      : <div key={panel.slot} className="dvui-tabpanel" role="tabpanel" id={`${base}-panel-${panel.slot}`}
        aria-labelledby={`${base}-tab-${panel.slot}`} tabIndex={0} hidden={panel.slot !== activeSlot}><TabBody key={panel.identity} active={panel.slot === activeSlot}>{panel.body}</TabBody></div>)}
  </div>
}

// Collapsible group rendered around child views. Children mount on first open
// and stay mounted while collapsed, so child-local drafts survive a collapse.
function DisclosureNode({ node, ctx, Markdown, labels, t, path, skeletons }: ChildProps) {
  const [open, setOpen] = useState(node.defaultOpen === true)
  const [visited, setVisited] = useState(node.defaultOpen === true)
  useEffect(() => { if (open) setVisited(true) }, [open])
  const summary = asText(resolve(node.summary, ctx.lookup, ''))
  const toneRaw = resolve(node.tone, ctx.lookup)
  const tone = toneRaw === 'info' || toneRaw === 'warn' || toneRaw === 'bad' ? toneRaw : 'neutral'
  return <details
    className="dvui-disclosure"
    data-tone={tone}
    open={open}
    onToggle={event => setOpen(event.currentTarget.open)}
  >
    <summary className="dvui-disclosure-summary">{summary}</summary>
    {open || visited ? <div className="dvui-disclosure-body">
      <ChildSlots node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} />
    </div> : null}
  </details>
}

function SubmitButtons({ node, ctx, t }: { node: ViewNode; ctx: Ctx; t: ViewT }) {
  const { lookup } = ctx
  const actionId = submitActionId(node)
  if (actionId === undefined) return null
  const toneValue = resolve(node.tone, lookup)
  const tone = toneValue === 'neutral' || toneValue === 'danger' ? toneValue : 'primary'
  const busy = node.busy === true
  const blocked = busy || node.disabled === true
  return <>
    {ctx.onFillDraft ? <ActionButton host={ctx.ButtonComponent} primary={!directAnswer(ctx) && tone !== 'neutral'} disabled={ctx.fillLocked || blocked} aria-busy={busy || undefined} data-tone={!directAnswer(ctx) ? tone : undefined} onClick={() => ctx.onFillDraft?.(actionId, {})}>{directAnswer(ctx) ? t('Fill composer') : node.label || t('Fill composer')}</ActionButton> : null}
    {directAnswer(ctx) ? <ActionButton host={ctx.ButtonComponent} primary={tone !== 'neutral'} disabled={ctx.answerLocked || blocked} aria-busy={busy || undefined} data-tone={tone} onClick={() => ctx.onSubmit?.(actionId, {})}>{node.label || t('Send')}</ActionButton> : null}
  </>
}

function WidgetNode({ node, ctx, Markdown, labels, t, path, skeletons }: { node: ViewNode; ctx: Ctx; Markdown: ComponentType<MarkdownProps>; labels: ViewLabels; t: ViewT; path: readonly number[]; skeletons: SkeletonAt }) {
  const { lookup } = ctx
  if (!isVisible(node, lookup)) return null
  switch (node.type) {
    case 'stack': case 'row': return <div className={node.type === 'row' ? 'dvui-row' : 'dvui-stack'}><ChildSlots node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} /></div>
    case 'tabs': return <TabsNode node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} />
    case 'disclosure': return <DisclosureNode node={node} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={path} skeletons={skeletons} />
    case 'code': return <CodeNode node={node} lookup={lookup} />
    case 'diff': return <DiffNode node={node} />
    case 'text': {
      const text = <Markdown text={asText(resolve(node.text, lookup, ''))} labels={labels} variant="compact" />
      return node.tone === 'muted' ? <div className="dvui-muted">{text}</div> : text
    }
    case 'metric': return <WidgetMetric node={node} lookup={lookup} t={t} />
    case 'badge': return <BadgeNode node={node} lookup={lookup} />
    case 'image': return <ImageNode node={node} lookup={lookup} t={t} resolveImage={ctx.resolveImage} />
    case 'table': return <WidgetTable node={node} lookup={lookup} Markdown={Markdown} labels={labels} ask={ctx.ask} t={t} />
    case 'chart': return <WidgetChart node={node} chartNumber={ctx.charts.size > 1 ? ctx.charts.get(node) : undefined} lookup={lookup} selected={node.kind === 'scatter' && node.id ? ctx.values[node.id] : undefined} setInput={ctx.setInput} editable={ctx.editable} t={t} ask={ctx.ask} />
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
    case 'submit': {
      if (ctx.settled || ctx.closed || submitActionId(node) === undefined) return null
      return <div className="dvui-actions"><SubmitButtons node={node} ctx={ctx} t={t} /></div>
    }
    case 'submit-row': {
      if (ctx.settled || ctx.closed) return null
      const children = node.children ?? []
      const slots = skeletons(path)
      // A button the body has not written yet keeps its slot as a skeleton, as
      // in ChildSlots, shaped like a button so the row keeps its height and a
      // predictable width until the label arrives and sets the final width.
      const drawn: ReactNode[] = []
      for (let position = 0, cursor = 0; position < children.length + slots.length; position += 1) {
        if (cursor < slots.length && slots[cursor]!.index === position) {
          drawn.push(<ViewSkeleton key={`skeleton-${position}`} shape={slots[cursor]!.shape} slot />)
          cursor += 1
          continue
        }
        const child = children[position - cursor]
        if (child === undefined || !isVisible(child, lookup) || child.type !== 'submit' || submitActionId(child) === undefined) continue
        drawn.push(<SubmitButtons key={child.id ?? `${child.type}-${position}`} node={child} ctx={ctx} t={t} />)
      }
      if (drawn.length === 0) return null
      return <div className="dvui-actions">{drawn}</div>
    }
    case 'options': return ctx.settled || !ctx.onSubmit && !ctx.onFillDraft ? <SettledOptions node={node} answer={ctx.answer} t={t} /> : <OptionsInput node={node} ctx={ctx} t={t} />
    case 'math': case 'flow': case 'map': return <RichNode node={node} lookup={lookup} setInput={ctx.setInput} editable={ctx.editable} t={t} ask={ctx.ask} />
    default: return null
  }
}
export function WidgetView({ view, onSubmit, onFillDraft, settled = false, closed = false, answer = null, busy = false, ButtonComponent, t = english, labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }, Markdown = FallbackMarkdown, values: controlled, onValuesChange, skeletons, resolveImage, ask, scopeRef }: Omit<WidgetCardProps, 'title' | 'onAsk'> & {
  /** @deprecated Charts now own their menus. */
  registerChart?: unknown
  /** @deprecated Charts refresh themselves. */
  refreshCharts?: () => void
  ask?: AskHandler; /** Receives the live value scope, so a card-level copy reads current values. */ scopeRef?: { current: ((name: string) => unknown) | undefined } }) {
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
    const stack: ViewNode[] = [view]
    while (stack.length > 0) {
      const current = stack.pop()!
      if (!isVisible(current, lookup)) continue
      if (current.type === 'submit' && current.disabled !== true && current.busy !== true) {
        const actionId = submitActionId(current)
        if (actionId !== undefined) return actionId
      }
      if (Array.isArray(current.children)) {
        for (let index = current.children.length - 1; index >= 0; index -= 1) stack.push(current.children[index]!)
      }
    }
    return undefined
  })()
  const submitPrimary = primaryId === undefined || (submit === undefined && fill === undefined)
    ? undefined
    : () => { (submit ?? fill)!(primaryId, {}) }
  const charts = useMemo(() => {
    const numbers = new Map<ViewNode, string>()
    const stack: ViewNode[] = [view]
    while (stack.length > 0) {
      const current = stack.pop()!
      if (current.type === 'chart') numbers.set(current, String(numbers.size + 1))
      if (Array.isArray(current.children)) {
        for (let index = current.children.length - 1; index >= 0; index -= 1) stack.push(current.children[index]!)
      }
    }
    return numbers
  }, [view])
  const ctx: Ctx = {
    charts,
    onSubmit: submit, onFillDraft: fill, submitPrimary, settled, closed, answer, busy, editable, lookup, values: current, ButtonComponent,
    locked: settled || closed || busy, answerLocked: settled || busy || submit === undefined, fillLocked: settled || busy || fill === undefined,
    setInput, runAction, resolveImage, ask,
  }
  if (scopeRef !== undefined) scopeRef.current = ctx.lookup
  return <WidgetNode node={view} ctx={ctx} Markdown={Markdown} labels={labels} t={t} path={ROOT_PATH} skeletons={skeletonAt} />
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

const DOCK_SCROLL_PADDING_CLEARANCE = 10

function findStickyActions(body: HTMLElement): HTMLElement | null {
  const last = body.lastElementChild
  if (!last) return null
  if (last.classList.contains('dvui-actions')) return last as HTMLElement
  if (last.classList.contains('dvui-stack')) {
    const stackLast = last.lastElementChild
    if (stackLast && stackLast.classList.contains('dvui-actions')) return stackLast as HTMLElement
  }
  return null
}

function useDockScrollPadding(bodyRef: React.RefObject<HTMLDivElement | null>, active: boolean) {
  useEffect(() => {
    const body = bodyRef.current
    if (!active || !body) return undefined
    let observedSticky: HTMLElement | null = null
    let resizeObserver: ResizeObserver | undefined
    const sync = () => {
      const sticky = findStickyActions(body)
      if (sticky !== observedSticky) {
        if (observedSticky) resizeObserver?.unobserve(observedSticky)
        observedSticky = sticky
        if (observedSticky) resizeObserver?.observe(observedSticky)
      }
      if (!sticky) {
        if (body.style.getPropertyValue('--_dvui-dock-scroll-pad-bottom') !== '0px') {
          body.style.setProperty('--_dvui-dock-scroll-pad-bottom', '0px')
        }
        return
      }
      const height = Math.ceil(sticky.getBoundingClientRect().height || sticky.offsetHeight)
      if (height > 0) {
        const next = `${height + DOCK_SCROLL_PADDING_CLEARANCE}px`
        if (body.style.getPropertyValue('--_dvui-dock-scroll-pad-bottom') !== next) {
          body.style.setProperty('--_dvui-dock-scroll-pad-bottom', next)
        }
      } else if (body.style.getPropertyValue('--_dvui-dock-scroll-pad-bottom') !== '') {
        body.style.removeProperty('--_dvui-dock-scroll-pad-bottom')
      }
    }
    const win = body.ownerDocument.defaultView
    const ResizeObs = typeof ResizeObserver === 'function' ? ResizeObserver : win?.ResizeObserver
    if (typeof ResizeObs === 'function') {
      resizeObserver = new ResizeObs(sync)
      resizeObserver.observe(body)
    }
    const MutationObs = typeof MutationObserver === 'function' ? MutationObserver : win?.MutationObserver
    const mutationObserver = typeof MutationObs === 'function' ? new MutationObs(sync) : undefined
    mutationObserver?.observe(body, { childList: true, subtree: true })
    sync()
    return () => {
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      body.style.removeProperty('--_dvui-dock-scroll-pad-bottom')
    }
  }, [bodyRef, active])
}

export function WidgetCard({ title = '', view, onSubmit, onFillDraft, onAsk, onDismiss, busy = false, settled = false, closed = false, embedded = false, answer = null, t = english, labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }, Markdown = FallbackMarkdown, localOnly = false, localNote, ButtonComponent, values, onValuesChange, skeletons, streaming = false, resolveImage, actions, scrollableBody = false }: WidgetCardProps) {
  const titleId = useId()
  const bodyRef = useRef<HTMLDivElement | null>(null)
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
  const showHead = Boolean(title || onDismiss || copyable)
  const showBody = !collapsible || expanded
  const [visited, setVisited] = useState(showBody)
  useEffect(() => { if (showBody) setVisited(true) }, [showBody])
  useDockScrollPadding(bodyRef, scrollableBody && (showBody || visited))
  const toolsOnlyHead = !title && !onDismiss && copyable
  return <div className={`dvui-view ${framed ? 'dvui-framed' : 'dvui-bare'}${selfFramed ? ' dvui-bare-inline' : ''}${settled ? ' dvui-settled' : ''}${closed ? ' dvui-closed' : ''}${embedded ? ' dvui-embedded' : ''}${collapsible && !expanded ? ' dvui-collapsed' : ''}`} data-dvui-streaming={streaming ? '' : undefined} role="group" aria-labelledby={title && showBody ? titleId : undefined} aria-label={title && showBody ? undefined : title || t('View')} aria-busy={busy || undefined}>
    {collapsible && answer ? <button type="button" className="dvui-settled-bar" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      <span className="dvui-settled-check" aria-hidden="true"><CheckIcon /></span>
      <span className="dvui-settled-text">{settledCardSummary(title, view, answer, t)}</span>
      <span className="dvui-settled-toggle">{expanded ? t('Collapse') : t('Expand')}</span>
    </button> : null}
    {(showBody || visited) && <>
      {showHead ? <div className={`dvui-head${toolsOnlyHead ? ' dvui-head-tools-only' : ''}`}>{title ? <p className="dvui-title" id={titleId}>{title}</p> : null}{copyable ? <button type="button" className="dvui-icon-action" aria-label={t('Copy as Markdown table')} onClick={copyMarkdown}><CopyIcon /></button> : null}{onDismiss ? <button type="button" className="dvui-dismiss" aria-label={t('Dismiss view')} onClick={onDismiss} disabled={busy}>×</button> : null}</div> : null}
      <div ref={bodyRef} className="dvui-body" tabIndex={scrollableBody ? 0 : undefined} role={scrollableBody ? 'region' : undefined} aria-labelledby={scrollableBody && title ? titleId : undefined} aria-label={scrollableBody && !title ? t('View') : undefined}><WidgetView view={view} onSubmit={onSubmit} onFillDraft={onFillDraft} ask={ask} settled={settled} closed={closed} answer={answer} busy={busy} ButtonComponent={ButtonComponent} t={t} labels={labels} Markdown={Markdown} values={values} onValuesChange={onValuesChange} skeletons={skeletons} resolveImage={resolveImage} scopeRef={scopeRef} /></div>
      {note ? <p className="dvui-card-note" role="status">{note}</p> : null}
      {(localOnly || closed) && hasType(view, ANSWER_TYPES) ? <p className="dvui-local-note" role="note">{localNote ?? t('Local preview only; this card does not send an answer.')}</p> : null}
    </>}
  </div>
}
