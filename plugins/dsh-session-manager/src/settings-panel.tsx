import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { Input, SegmentedTabs, Switch, IconChevronDownOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { LiveRegion, StatusBanner } from '@klarkxy/dsh-plugin-kit/ui-helpers'
import { DEFAULT_COMPACT_MINUTES, DEFAULT_RECAP_MINUTES, type ConfigPatch, type ConfigView } from './contracts.ts'
import type { PresenceConfigModel, PresenceConfigSnapshot } from './presence-model.ts'
import { FREE_CHAT_ROOT } from './styles.ts'
import { failureText, uiText, type CopyLocale, type UiTextKey } from './ui-copy.ts'

/** Enabled thresholds are whole minutes of at least 1. 0 stays the stored "off" value and is not a valid enabled draft. */
function minutesOf(text: string): number | undefined {
  if (!/^[1-9]\d*$/.test(text.trim())) return undefined
  const value = Number.parseInt(text.trim(), 10)
  return Number.isSafeInteger(value) && value >= 1 ? value : undefined
}

/** Automatic continuations per human message: a whole number from 1 to 10. */
function autoMaxOf(text: string): number | undefined {
  if (!/^\d+$/.test(text.trim())) return undefined
  const value = Number.parseInt(text.trim(), 10)
  return Number.isSafeInteger(value) && value >= 1 && value <= 10 ? value : undefined
}

interface RowProps {
  model: PresenceConfigModel
  locale: CopyLocale
}

function copy(locale: CopyLocale, key: UiTextKey): string {
  return uiText(locale, key)
}

/**
 * Sparse save-on-change writer shared by every row. The single-flight model
 * drops a second save while one is in flight, so edits queue as one merged
 * patch and flush when the current save settles.
 */
interface PatchWriter {
  send(patch: ConfigPatch, row: symbol): void
  /** The row that issued the latest write; only that row shows the save status. */
  lastRow: symbol | undefined
}

// One queue per config model, shared by every row: a per-row queue would leave
// a patch stranded when another row's save holds the single-flight slot.
const writers = new WeakMap<PresenceConfigModel, PatchWriter>()

function writerFor(model: PresenceConfigModel): PatchWriter {
  let writer = writers.get(model)
  if (writer !== undefined) return writer
  let queue: ConfigPatch | undefined
  const flush = () => {
    if (queue === undefined || model.getSnapshot().saving) return
    const patch = queue
    queue = undefined
    void model.save(patch).finally(flush)
  }
  writer = {
    lastRow: undefined,
    send(patch, row) {
      writer!.lastRow = row
      queue = { ...queue, ...patch }
      flush()
    },
  }
  writers.set(model, writer)
  return writer
}

function useConfigPatch(model: PresenceConfigModel): { send: (patch: ConfigPatch) => void; owns: () => boolean } {
  const row = useRef(Symbol('row')).current
  const writer = writerFor(model)
  const send = useCallback((patch: ConfigPatch) => writer.send(patch, row), [writer, row])
  return { send, owns: () => writer.lastRow === row }
}

/**
 * One controlled text/number input bound to a stored string. The draft follows
 * external writes only while untouched — a focused, edited draft is never
 * wiped by a settings reload. The commit runs on blur and Enter: valid input
 * normalizes and saves when it differs; invalid input keeps the draft and its
 * inline error and is never written.
 */
function useTextSetting<T>(props: {
  stored: string
  parse: (draft: string) => { readonly value: T; readonly draft: string } | undefined
  send: (value: T) => void
}): {
  draft: string
  invalid: boolean
  inputProps: {
    value: string
    onChange: (event: { target: { value: string } }) => void
    onBlur: () => void
    onKeyDown: (event: { key: string }) => void
  }
} {
  const [draft, setDraft] = useState(props.stored)
  const seen = useRef(props.stored)
  const touched = useRef(false)
  useEffect(() => {
    if (props.stored === seen.current) return
    seen.current = props.stored
    // Follow the stored value while untouched, or once it caught up with the
    // draft (our own save confirmed); an edited, unsaved draft stays put.
    setDraft(current => {
      if (touched.current && current !== props.stored) return current
      touched.current = false
      return props.stored
    })
  }, [props.stored])
  const commit = useCallback(() => {
    const parsed = props.parse(draft)
    if (parsed === undefined) return
    setDraft(parsed.draft)
    // Normalizing may fold the draft back to the stored value ("015" -> 15);
    // only a real change writes.
    if (parsed.draft === seen.current) {
      touched.current = false
      return
    }
    props.send(parsed.value)
  }, [draft, props.parse, props.send])
  return {
    draft,
    invalid: props.parse(draft) === undefined,
    inputProps: {
      value: draft,
      onChange: event => {
        touched.current = true
        setDraft(event.target.value)
      },
      onBlur: commit,
      onKeyDown: event => { if (event.key === 'Enter') commit() },
    },
  }
}

const emptyLiveRegionStyle = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  margin: 0,
  padding: 0,
} as const

/** Per-row write status: persistent LiveRegion for saving/saved notices and StatusBanner for failures. */
function SaveStatus(props: { snapshot: PresenceConfigSnapshot; locale: CopyLocale; owns: () => boolean; className?: string }): React.ReactElement {
  const { snapshot, locale, className } = props
  const owned = props.owns()
  const statusText = owned && snapshot.saving
    ? copy(locale, 'settingsSaving')
    : owned && !snapshot.failure && snapshot.saved
      ? copy(locale, 'settingsSaved')
      : ''
  const noticeClass = statusText
    ? (className ? `dsh-ui-notice ${className}` : 'dsh-ui-notice')
    : undefined
  return (
    <>
      <LiveRegion as="p" tone="status" className={noticeClass} style={statusText ? undefined : emptyLiveRegionStyle}>
        {statusText}
      </LiveRegion>
      {owned && snapshot.failure ? (
        <StatusBanner variant="notice" tone="danger" as="p" className={className}>
          {failureText(locale, snapshot.failure)}
        </StatusBanner>
      ) : null}
    </>
  )
}

/** Shared loading/unavailable body: every row reads the same config snapshot. */
function useRowGate(props: RowProps): { snapshot: PresenceConfigSnapshot; values?: ConfigView; gate?: React.ReactElement } {
  const snapshot = useSyncExternalStore(props.model.subscribe, props.model.getSnapshot, props.model.getSnapshot)
  useEffect(() => {
    if (snapshot.phase === 'loading') void props.model.load()
  }, [props.model, snapshot.phase])
  if (snapshot.phase === 'loading') {
    return {
      snapshot,
      gate: (
        <StatusBanner tone="loading" as="p">
          {copy(props.locale, 'settingsLoading')}
        </StatusBanner>
      ) as React.ReactElement,
    }
  }
  if (snapshot.phase === 'unavailable' || snapshot.values === undefined) {
    return {
      snapshot,
      gate: (
        <StatusBanner variant="unstyled" tone="danger" as="p" className="dsh-ui-error">
          {snapshot.failure ? failureText(props.locale, snapshot.failure) : copy(props.locale, 'settingsUnavailable')}
        </StatusBanner>
      ) as React.ReactElement,
    }
  }
  return { snapshot, values: snapshot.values }
}

/** 输入框建议 / Composer suggestion row. */
export function ComposerSettings(props: RowProps): React.ReactElement {
  const { snapshot, values, gate } = useRowGate(props)
  const { send, owns } = useConfigPatch(props.model)
  const tabsId = useId()
  const field = useTextSetting<string>({
    stored: values?.continueText ?? '',
    parse: draft => ({ value: draft.trim(), draft: draft.trim() }),
    send: useCallback(value => send({ continueText: value }), [send]),
  })
  if (gate !== undefined || values === undefined) return gate ?? <></>
  const fixedPanelId = `${tabsId}-fixed-panel`
  const autoPanelId = `${tabsId}-auto-panel`
  return (
    <div className="dsm-settings">
      <div className="dsm-feature">
        <div className="dsh-ui-field">
          <span className="dsh-ui-label">{copy(props.locale, 'continueSourceLabel')}</span>
          <SegmentedTabs<'fixed' | 'auto'>
            label={copy(props.locale, 'continueSourceLabel')}
            items={[
              { id: `${tabsId}-fixed`, panelId: fixedPanelId, value: 'fixed', label: copy(props.locale, 'modeFixed') },
              { id: `${tabsId}-auto`, panelId: autoPanelId, value: 'auto', label: copy(props.locale, 'modeAuto') },
            ]}
            value={values.continueMode}
            onChange={value => { if (value !== values.continueMode) send({ continueMode: value }) }}
          />
        </div>
        <div
          role="tabpanel"
          id={fixedPanelId}
          aria-labelledby={`${tabsId}-fixed`}
          hidden={values.continueMode !== 'fixed'}
        >
          {values.continueMode === 'fixed' ? (
            <label className="dsh-ui-field">
              <span className="dsh-ui-label">{copy(props.locale, 'continueTextLabel')}</span>
              <Input
                className="dsm-text-input"
                placeholder={copy(props.locale, 'continueTextPlaceholder')}
                {...field.inputProps}
              />
            </label>
          ) : null}
        </div>
        <div
          role="tabpanel"
          id={autoPanelId}
          aria-labelledby={`${tabsId}-auto`}
          hidden={values.continueMode !== 'auto'}
        >
          {values.continueMode === 'auto'
            ? <p className="dsh-ui-hint">{copy(props.locale, 'composerAutoHint')}</p>
            : null}
        </div>
        <p className="dsh-ui-hint">{copy(props.locale, 'composerUsageHint')}</p>
        <SaveStatus snapshot={snapshot} locale={props.locale} owns={owns} />
      </div>
    </div>
  )
}

/** 自动继续 / Auto-continue row. */
export function AutoContinueSettings(props: RowProps): React.ReactElement {
  const { snapshot, values, gate } = useRowGate(props)
  const { send, owns } = useConfigPatch(props.model)
  const errorId = useId()
  const field = useTextSetting<number>({
    stored: String(values?.autoContinueMax ?? ''),
    parse: draft => {
      const value = autoMaxOf(draft)
      return value === undefined ? undefined : { value, draft: String(value) }
    },
    send: useCallback(value => send({ autoContinueMax: value }), [send]),
  })
  if (gate !== undefined || values === undefined) return gate ?? <></>
  return (
    <div className="dsm-settings">
      <div className="dsm-feature">
        <label className="dsh-ui-field">
          <span className="dsh-ui-label">{copy(props.locale, 'autoContinueMaxLabel')}</span>
          <Input
            className="dsm-minutes"
            inputMode="numeric"
            aria-invalid={field.invalid || undefined}
            aria-describedby={field.invalid ? `${errorId}-max-error` : undefined}
            {...field.inputProps}
          />
        </label>
        <p className="dsh-ui-hint">{copy(props.locale, 'autoContinueMaxHint')}</p>
        {field.invalid ? <p id={`${errorId}-max-error`} className="dsh-ui-error" role="alert">{copy(props.locale, 'autoContinueMaxInvalid')}</p> : null}
        <p className="dsh-ui-hint">{copy(props.locale, 'autoContinueModeHint')}</p>
        <SaveStatus snapshot={snapshot} locale={props.locale} owns={owns} />
      </div>
    </div>
  )
}

/** One return-feature block: a switch row and its gated "away for N minutes" input. */
function ThresholdBlock(props: RowProps & {
  field: 'recapMinutes' | 'compactMinutes'
  titleKey: 'recapEnabledLabel' | 'compactEnabledLabel'
  hintKey: 'recapEnabledHint' | 'compactEnabledHint'
  minutes: number | undefined
  fallback: number
  send: (patch: ConfigPatch) => void
}): React.ReactElement {
  const enabled = (props.minutes ?? 0) > 0
  const errorId = useId()
  const input = useTextSetting<number>({
    stored: String(enabled ? props.minutes : props.fallback),
    parse: draft => {
      const value = minutesOf(draft)
      return value === undefined ? undefined : { value, draft: String(value) }
    },
    send: useCallback(value => props.send({ [props.field]: value }), [props.send, props.field]),
  })
  const toggle = (next: boolean) => {
    if (next === enabled) return
    if (!next) {
      props.send({ [props.field]: 0 })
      return
    }
    // Enabling saves the shown draft when it is valid, else the feature's default.
    props.send({ [props.field]: minutesOf(input.draft) ?? props.fallback })
  }
  return (
    <div className="dsm-feature">
      <div className="dsh-ui-toggle-row">
        <span className="dsh-ui-toggle-text">
          <span className="dsh-ui-toggle-label">{copy(props.locale, props.titleKey)}</span>
          <span className="dsh-ui-hint">{copy(props.locale, props.hintKey)}</span>
        </span>
        <Switch
          label={copy(props.locale, props.titleKey)}
          checked={enabled}
          onChange={toggle}
        />
      </div>
      <div className="dsm-feature-options" data-disabled={enabled ? undefined : 'true'}>
        <label className="dsh-ui-field">
          <span className="dsm-minutes-control">
            <span className="dsh-ui-label">{copy(props.locale, 'awayMinutesLabel')}</span>
            <Input
              className="dsm-minutes"
              inputMode="numeric"
              disabled={!enabled}
              aria-label={`${copy(props.locale, 'awayMinutesLabel')} ${copy(props.locale, 'minutesUnit')}`}
              aria-invalid={enabled && input.invalid ? true : undefined}
              aria-describedby={enabled && input.invalid ? `${errorId}-minutes-error` : undefined}
              {...input.inputProps}
            />
            <span className="dsh-ui-meta">{copy(props.locale, 'minutesUnit')}</span>
          </span>
        </label>
        {enabled && input.invalid ? <p id={`${errorId}-minutes-error`} className="dsh-ui-error" role="alert">{copy(props.locale, 'minutesInvalid')}</p> : null}
      </div>
    </div>
  )
}

/** 回到会话时 / When you return row. */
export function ReturnSettings(props: RowProps): React.ReactElement {
  const { snapshot, values, gate } = useRowGate(props)
  const { send, owns } = useConfigPatch(props.model)
  if (gate !== undefined || values === undefined) return gate ?? <></>
  return (
    <div className="dsm-settings">
      <ThresholdBlock
        {...props}
        field="recapMinutes"
        titleKey="recapEnabledLabel"
        hintKey="recapEnabledHint"
        minutes={values.recapMinutes}
        fallback={DEFAULT_RECAP_MINUTES}
        send={send}
      />
      <ThresholdBlock
        {...props}
        field="compactMinutes"
        titleKey="compactEnabledLabel"
        hintKey="compactEnabledHint"
        minutes={values.compactMinutes}
        fallback={DEFAULT_COMPACT_MINUTES}
        send={send}
      />
      <SaveStatus snapshot={snapshot} locale={props.locale} owns={owns} />
    </div>
  )
}

/**
 * Direct toggle row for self-fork (`允许自我 fork` / `Allow self-fork`).
 * Rendered directly in the Session Management list matching native row styling
 * instead of wrapping a single switch inside a collapsible accordion.
 */
export function AgentActionsSettings(props: RowProps): React.ReactElement {
  const snapshot = useSyncExternalStore(props.model.subscribe, props.model.getSnapshot, props.model.getSnapshot)
  const { send, owns } = useConfigPatch(props.model)
  useEffect(() => {
    if (snapshot.phase === 'loading') void props.model.load()
  }, [props.model, snapshot.phase])
  const values = snapshot.phase === 'ready' ? snapshot.values : undefined
  return (
    <div
      className={`${FREE_CHAT_ROOT} dsm-item dsm-toggle-item`}
      data-testid="session-manager-agent-actions-settings-item"
    >
      <div className="dsm-toggle-item-row">
        <span className="dsm-toggle-item-text">
          <span className="dsm-item-title">{copy(props.locale, 'allowSelfForkLabel')}</span>
          <span className="dsm-item-desc">{copy(props.locale, 'allowSelfForkHint')}</span>
        </span>
        <Switch
          label={copy(props.locale, 'allowSelfForkLabel')}
          checked={values?.allowSelfFork === true}
          disabled={values === undefined}
          onChange={next => { send({ allowSelfFork: next }) }}
        />
      </div>
      {snapshot.phase === 'unavailable' ? (
        <StatusBanner variant="unstyled" tone="danger" as="p" className="dsh-ui-error dsm-toggle-item-status">
          {snapshot.failure ? failureText(props.locale, snapshot.failure) : copy(props.locale, 'settingsUnavailable')}
        </StatusBanner>
      ) : (
        <SaveStatus snapshot={snapshot} locale={props.locale} owns={owns} className="dsm-toggle-item-status" />
      )}
    </div>
  )
}

/**
 * One collapsible row in the shared Session Management section: a named
 * details group. The body mounts on the first expand only — opening the page
 * must not fire every feature's config reads — and stays mounted afterwards
 * so collapsing never drops an in-progress text draft.
 */
export function SessionSettingsDetails(props: {
  testId: string
  titleKey: UiTextKey
  descKey: UiTextKey
  locale: CopyLocale
  children?: React.ReactNode
}): React.ReactElement {
  const [visited, setVisited] = useState(false)
  return (
    <details
      className={`${FREE_CHAT_ROOT} dsm-item`}
      data-testid={props.testId}
      onToggle={event => { if ((event.currentTarget as HTMLDetailsElement).open) setVisited(true) }}
    >
      <summary className="dsm-item-summary">
        <span>
          <span className="dsm-item-title">{copy(props.locale, props.titleKey)}</span>
          <span className="dsm-item-desc">{copy(props.locale, props.descKey)}</span>
        </span>
        <IconChevronDownOutlineRegular className="dsm-item-chevron" aria-hidden="true" />
      </summary>
      {visited ? <div className="dsm-item-body">{props.children}</div> : null}
    </details>
  )
}
