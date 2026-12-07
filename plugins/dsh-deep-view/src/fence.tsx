// Inline deepui/deep-view fence renderer for the 'conversation.chat.markdown.fence'
// hoc layer. Streaming keeps a quiet placeholder, a complete body mounts the
// live WidgetCard even mid-stream, and a final invalid body keeps the raw code
// reachable alongside its concrete validation diagnostic.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives'
import { validateViewAnswer } from './core/index.js'
import type { ShownView } from './contracts.ts'
import { compileDeepUi } from './parser.ts'
import type { LangSkeleton } from './lang/skeleton.ts'
import { answerText } from './answer-text.ts'
import { fillComposerDraft, type ComposerActions, type InputSnapshot } from './draft.ts'
import { ComposerDraftChoice, useComposerDraftFill } from './draft-fill.tsx'
import type { DvCall } from './canvas/dv-bridge.tsx'
import { WidgetCard, settledCardSummary, type Answer, type ViewLabels } from './widget.tsx'
import { CheckIcon, type ViewT } from './ui.tsx'
import { BATCH_TWO_VIEW_KEYS } from './view-keys.ts'
import { createWorkspaceImageResolver, getWorkspaceImageReader } from './workspace-image.ts'
import { fenceCardId, useBoard, type BoardClient } from './board-client.tsx'

/** Standard props a session-scoped markdown fence layer receives, plus owner content. */
export type DeepViewFenceProps = {
  /** The fence body text, complete or still streaming. */
  code: string
  /** Matched Markdown fence language tag when supplied by the host slot. */
  language?: string
  /** True while the model is still writing this fence. */
  streaming: boolean
  /** Owner-rendered raw code block; kept for the final invalid fallback. */
  children?: ReactNode
  /** UI-key translator mapped by the registration layer (deep-view locale). */
  t(key: string, params?: Record<string, unknown>): string
  inputActions?: ComposerActions
  useInput?<T>(selector: (snapshot: InputSnapshot) => T, equal?: (left: T, right: T) => boolean): T
  /** Session the fence belongs to; standard session-scope slot prop. */
  sessionId?: string
  /** RPC bridge for sandboxed cards; injected by the registration layer. */
  call?: DvCall
  /** Session board mirror; without it the card offers no pin action. */
  board?: BoardClient
  /** Reveal the sidebar board tab after a successful pin. */
  openBoard?: () => void
}

type FillStatus = { state: 'filled' } | { state: 'fillFailed' } | { state: 'failed'; text: string }
type DraftChoice = { action: string; values: Record<string, unknown> }

// Mirrors client.tsx viewT: maps the widget layer's English keys onto the
// plugin locale ids the registration's `t` speaks.
const VIEW_KEYS: Record<string, string> = {
  ...BATCH_TWO_VIEW_KEYS,
  Copy: 'copy', Copied: 'copied', Footnotes: 'footnotes', Chart: 'chart', 'Chart options': 'chartOptions',
  'View as chart': 'viewAsChart', 'View as table': 'viewAsTable', 'Copy data': 'copyData', 'Chart {n}': 'chartNumber',
  Value: 'value', Series: 'series', View: 'view', Sources: 'sources', Progress: 'progress', 'Your answer': 'yourAnswer',
  'Local preview only; this card does not send an answer.': 'local',
  Options: 'options', Submit: 'submit', Cancel: 'cancel', Confirm: 'confirm', Send: 'send', Selected: 'selected',
  'Other…': 'otherPlaceholder', 'Type your own…': 'customOptionPlaceholder', Expand: 'expand', Collapse: 'collapse',
  'Fill composer': 'fillDraft', Steps: 'steps', 'Composing interface…': 'composing', 'Point values': 'pointValues',
  'Node graph': 'nodeGraph', 'Select a node': 'selectNode', 'tone.neutral': 'toneNeutral', 'tone.accent': 'toneAccent', 'tone.success': 'toneSuccess', 'tone.warn': 'toneWarn', 'tone.bad': 'toneBad', 'Nothing to explore': 'nothingToExplore',
  '{n} selected: {values}': 'selectedValues', 'Drag to select a range; double-click to clear': 'exploreIntervalHint',
  'Click points to select; double-click to clear': 'explorePointHint', 'The chart could not be drawn.': 'exploreFailed',
  'Data: {n} rows': 'dataRows', 'Showing {shown} of {n} rows': 'dataTruncated', Map: 'map', 'Map marker': 'mapMarker',
  'Zoom in': 'zoomIn', 'Zoom out': 'zoomOut', 'Reset bearing to north': 'resetBearing',
  'Map is unavailable in this environment.': 'mapUnavailable', 'Map failed to load.': 'mapFailed',
  'You can still pick a location below.': 'mapFallback', Locations: 'locations',
  Details: 'details', Trend: 'trend', 'Segmented bar': 'segmentedBar', '{percent}% of {target}': 'attainment',
  'About {label} in {title} ({detail}):': 'followupTitleDetail', 'About {label} in {title}:': 'followupTitle',
  'About {label} ({detail}):': 'followupDetail', 'About {label}:': 'followupPlain', 'Ask this': 'askThis', 'Ask about {label}': 'askAbout',
  'Pin to board': 'pinToBoard', 'Unpin from board': 'unpinFromBoard', 'Export PNG': 'exportPng', 'Exported': 'exported',
  'Export failed': 'exportFailed', 'Copy as Markdown table': 'copyMarkdown', 'Copy failed': 'copyFailed',
  'This card has no table data to copy.': 'copyEmpty', 'Interactive view is not included in the image.': 'exportNote',
}
export const fenceViewT = (t: DeepViewFenceProps['t']): ViewT => (key, params) => {
  const mapped = VIEW_KEYS[key] ?? key
  return t(mapped, params) === mapped
    ? key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    : t(mapped, params)
}

function FenceMarkdown(props: Parameters<typeof MarkdownText>[0]) {
  return <MarkdownText {...props} />
}

/**
 * Title peek for the quiet streaming placeholder; undefined unless the string
 * is already complete. Reads both fence forms: a JSON `"title"` and a
 * deepui-lang `title = "..."`.
 */
function langTitle(code: string): string | undefined {
  const lang = /^[ \t]*title[ \t]*=[ \t]*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')/m.exec(code)
  if (!lang) return undefined
  if (lang[1] !== undefined) {
    try {
      const title: unknown = JSON.parse(`"${lang[1]}"`)
      return typeof title === 'string' ? title : undefined
    } catch {
      return undefined
    }
  }
  // Single quotes follow the deepui-lang lexer: only \' \\ \n and \t mean something.
  return (lang[2] ?? '').replace(/\\(.)/g, (_, char: string) => (char === 'n' ? '\n' : char === 't' ? '\t' : char))
}

export function streamTitle(code: string): string | undefined {
  // A line-leading deepui-lang `title = "..."` wins: a `"title": "..."` fragment
  // inside a single-quoted string elsewhere in the body must not overtake it.
  const lang = langTitle(code)
  if (lang !== undefined) return lang
  const json = /"title"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(code)
  if (!json) return undefined
  try {
    const title: unknown = JSON.parse(`"${json[1]}"`)
    return typeof title === 'string' ? title : undefined
  } catch {
    // Not a JSON string after all; there is no title to show yet.
    return undefined
  }
}

export function DeepViewFence(props: DeepViewFenceProps) {
  const compiled = useMemo(() => compileDeepUi(props.code, !props.streaming), [props.code, props.streaming])
  const current: ShownView | undefined = compiled.state === 'complete' ? compiled.shown : compiled.state === 'partial' ? compiled.shown : undefined
  const currentSkeletons: readonly LangSkeleton[] = compiled.state === 'partial' ? compiled.skeletons ?? [] : []
  // A streaming body can fail to compile for a moment — a half-written line, a
  // name that has not arrived yet — so the last tree that worked stays on
  // screen instead of flickering back to the placeholder, skeletons included.
  const lastGood = useRef<{ shown: ShownView; skeletons: readonly LangSkeleton[]; code: string } | undefined>(undefined)
  if (current !== undefined) lastGood.current = { shown: current, skeletons: currentSkeletons, code: props.code }
  // The kept card only stands in while the body still extends the text that
  // produced it; a replaced body falls back to the placeholder instead of
  // showing a card that is no longer in the fence.
  if (lastGood.current !== undefined && !props.code.startsWith(lastGood.current.code)) lastGood.current = undefined
  const shown: ShownView | undefined = current ?? (props.streaming ? lastGood.current?.shown : undefined)
  const skeletons = current !== undefined ? currentSkeletons : props.streaming ? lastGood.current?.skeletons ?? [] : []
  const t = props.t
  const viewT = useMemo(() => fenceViewT(t), [t])
  // A fence that carries its session resolves a workspace image path as well;
  // without one the card keeps its alt fallback.
  const resolveImage = useMemo(() => props.sessionId === undefined ? undefined : createWorkspaceImageResolver(getWorkspaceImageReader, props.sessionId), [props.sessionId])
  useEffect(() => () => resolveImage?.dispose(), [resolveImage])
  const labels = useMemo<ViewLabels>(() => ({
    code: { copyLabel: t('copy'), copiedLabel: t('copied') },
    footnotes: t('footnotes'),
  }), [t])
  const input = props.useInput?.(value => value) ?? { draft: '', phase: 'plain' as const }
  // Element-level follow-ups share the sandbox SDK's draft state machine.
  const askFill = useComposerDraftFill(input, props.inputActions)
  const [askStatus, setAskStatus] = useState<'filled' | 'fillFailed' | undefined>()
  const onAsk = useCallback((text: string) => {
    const outcome = askFill.request(text)
    setAskStatus(outcome === 'filled' ? 'filled' : outcome === 'rejected' ? 'fillFailed' : undefined)
  }, [askFill])
  const settleAsk = (replace: boolean) => { setAskStatus(askFill.resolve(replace) ? 'filled' : 'fillFailed') }
  const [status, setStatus] = useState<FillStatus | null>(null)
  const [draftChoice, setDraftChoice] = useState<DraftChoice | null>(null)
  const [filledAnswer, setFilledAnswer] = useState<Answer | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  // A fence card has no host id, so its board entry is keyed by the body it shows.
  const cardId = useMemo(() => fenceCardId(props.code), [props.code])
  const boardCards = useBoard(props.board, props.sessionId)
  const pinned = boardCards?.some(card => card.id === cardId) ?? false
  const [boardStatus, setBoardStatus] = useState<string | undefined>()
  const togglePin = useCallback(() => {
    const board = props.board
    const sessionId = props.sessionId
    if (board === undefined || sessionId === undefined || !shown) return
    const request = pinned
      ? board.unpin(sessionId, cardId)
      : board.pin(sessionId, { id: cardId, title: shown.title, view: shown.view, interactive: shown.interactive })
    void request.then(result => {
      setBoardStatus(result.ok ? undefined : result.message)
      if (result.ok && !pinned) props.openBoard?.()
    })
  }, [props.board, props.sessionId, props.openBoard, cardId, pinned, shown])
  const canFill = props.inputActions !== undefined
  const fill = useCallback((choice: DraftChoice, replace = false) => {
    if (!shown) return
    const checked = validateViewAnswer(shown.view, choice.action, choice.values)
    if (checked.error !== undefined) {
      setStatus({ state: 'failed', text: String(checked.error) })
      setDraftChoice(null)
      return
    }
    const text = answerText(shown, choice.action, checked)
    const accepted = fillComposerDraft(input, props.inputActions, text, replace)
    setStatus(accepted ? { state: 'filled' } : { state: 'fillFailed' })
    if (accepted) {
      setFilledAnswer({ id: 'fence', action: choice.action, values: checked })
      setCollapsed(true)
    }
    setDraftChoice(null)
  }, [shown, input, props.inputActions])
  const onFillDraft = useCallback((action: string, values: Record<string, unknown>) => {
    if (input.draft.trim() !== '') setDraftChoice({ action, values })
    else fill({ action, values })
  }, [input.draft, fill])

  // Final invalid bodies fall back: never blank, surface the concrete field reason,
  // and keep the raw code reachable inside a collapsible disclosure.
  if (compiled.state !== 'complete' && !props.streaming) {
    const detail = compiled.state === 'invalid' && compiled.error ? `${t('invalid')} — ${compiled.error}` : t('invalid')
    return <div className="dvui-fence dvui-fence-failed" role="group" aria-label={t('invalid')}>
      <p className="dvui-tool-error" role="status">{detail}</p>
      {props.children ? <details className="dvui-fence-source"><summary>{t('code')}</summary><div className="dvui-fence-code">{props.children}</div></details> : null}
    </div>
  }
  // Still streaming: a complete body, or the part of a deepui-lang body that
  // already validates, mounts the card immediately; anything else waits behind
  // one static placeholder, so a mid-stream parse miss never flickers.
  if (!shown) {
    // The compiled title is the one the card will carry; streamTitle only stands
    // in while nothing has compiled yet.
    const title = (compiled.state === 'partial' ? compiled.title : undefined) ?? streamTitle(props.code)
    return <div className="dvui-fence dvui-fence-pending" role="status" aria-label={title ?? t('preparing')}>
      {title ? <p className="dvui-fence-title">{title}</p> : null}
      <span className="dvui-fence-hint">{t('preparing')}</span>
    </div>
  }
  return <div className={`dvui-fence dvui-fence-card${filledAnswer && collapsed ? ' dvui-fence-collapsed' : ''}`}>
    {filledAnswer ? <button type="button" className="dvui-settled-bar" aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}>
      <span className="dvui-settled-check" aria-hidden="true"><CheckIcon /></span>
      <span className="dvui-settled-text">{`${settledCardSummary(shown.title, shown.view, filledAnswer, viewT)} · ${t('filled')}`}</span>
      <span className="dvui-settled-toggle">{collapsed ? viewT('Expand') : viewT('Collapse')}</span>
    </button> : null}
    <WidgetCard title={shown.title} view={shown.view} ButtonComponent={Button}
      onFillDraft={canFill && !props.streaming ? onFillDraft : undefined}
      onAsk={canFill ? onAsk : undefined}
      localOnly={!canFill || props.streaming}
      skeletons={skeletons} streaming={props.streaming}
      t={viewT} labels={labels} Markdown={FenceMarkdown} resolveImage={resolveImage}
      actions={{ ...(!props.streaming && props.board && props.sessionId ? { pin: { pinned, onToggle: togglePin } } : {}), exportPng: true, copyMarkdown: true }} />
    {boardStatus ? <p className="dvui-tool-error" role="alert">{boardStatus}</p> : null}
    {status ? <p className={status.state === 'filled' ? 'dvui-status' : 'dvui-tool-error'} role={status.state === 'filled' ? 'status' : 'alert'}>
      {status.state === 'filled' ? t('filled') : status.state === 'fillFailed' ? t('fillFailed') : status.text}
    </p> : null}
    {askStatus ? <p className={askStatus === 'filled' ? 'dvui-status' : 'dvui-tool-error'} role={askStatus === 'filled' ? 'status' : 'alert'}>{t(askStatus)}</p> : null}
    {askFill.pending !== undefined ? <ComposerDraftChoice t={t} onReplace={() => { settleAsk(true) }} onAppend={() => { settleAsk(false) }} onCancel={() => { askFill.cancel(); setAskStatus(undefined) }} /> : null}
    {draftChoice ? <div className="dvui-draft-choice" role="group" aria-label={t('draftConflict')}>
      <p>{t('draftConflict')}</p><div className="dvui-actions">
        <Button variant="primary" onClick={() => void fill(draftChoice, true)}>{t('replaceDraft')}</Button>
        <Button onClick={() => void fill(draftChoice)}>{t('appendDraft')}</Button>
        <Button onClick={() => setDraftChoice(null)}>{t('cancel')}</Button>
      </div>
    </div> : null}
  </div>
}
