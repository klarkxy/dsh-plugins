import type { Context } from '@deepseek-ai/cordis'
import type { NativeSurfaceClient } from '@klarkxy/dsh-plugin-kit/client-utils'
import { createPluginReadGate, registerSessionSettingsItem, useFeatureRefresh, useNativeSeat } from '@klarkxy/dsh-plugin-kit/client-utils'
import { Button, IconChevronDownOutlineRegular, SegmentedTabs, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { installClientPluginLogger } from '@klarkxy/dsh-plugin-kit/client-logger'
import { modelSettingsChangesIdentity } from '@klarkxy/dsh-plugin-kit/contracts'
import { createModelSettingsSubscriber, mountModelSettingsChanges } from '@klarkxy/dsh-plugin-kit/model-settings-client'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { RPC_CHANNEL, TITLE_CLIENT_SERVICE, type RpcResult, type TitleCadence, type TitleStatus } from './contracts.ts'
import {
  createTitleClientWork, isPromptCustomized, promptFieldValue, promptToSave, runTitleRegenerateFlow, runTitleSettingsSave, runTitleStatusLoad,
  shouldSkipTitleRefresh, titleCopy, titleMessage, type TitleClientCall, type TitleClientWork,
} from './client-work.ts'
import { applyMarkerFromStatus, createTitleClientMarker, disposeTitleClientMarker } from './marker.ts'

export const name = 'dsh-current-title-client'
export const inject = ['slots', 'connection', 'sessions', 'locale', 'uiWorkspace', 'uiSession', 'remote'] as const
export { createTitleClientMarker, disposeTitleClientMarker, applyMarkerFromStatus }

type Client = NativeSurfaceClient & {
  connection: NonNullable<NativeSurfaceClient['connection']> & {
    rpc: { call(channel: string, endpoint: string, payload: unknown): Promise<unknown> }
  }
}

export function TitleSettings(props: {
  client: Client
  marker: { active: boolean }
  subscribeSettings?: (change: () => void, error?: (message: string) => void) => () => void
}) {
  const seat = useNativeSeat(props.client)
  const sessionId = seat.sessionId
  const text = titleCopy[seat.locale]
  // Async work stores canonical defaults; translation belongs to the current render.
  const messages = titleCopy.en
  const controlId = useId()
  const [status, setStatus] = useState<TitleStatus>()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  // undefined = not edited; string = live draft in the textarea.
  const [prompt, setPrompt] = useState<string | undefined>(undefined)
  const [externalChange, setExternalChange] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [loadingSettings, setLoadingSettings] = useState(true)
  const dirty = useRef(false)
  const external = useRef(false)
  const reading = useRef(false)
  const pending = useRef(false)
  const syncRef = useRef<() => void>(() => {})
  const workRef = useRef<TitleClientWork>(undefined)
  if (!workRef.current) workRef.current = createTitleClientWork()
  const work = workRef.current
  const readGateRef = useRef<ReturnType<typeof createPluginReadGate>>(undefined)
  if (!readGateRef.current) readGateRef.current = createPluginReadGate()
  const readGate = readGateRef.current
  const busyRef = useRef(busy)
  busyRef.current = busy
  const changeBusy = (value: boolean) => {
    busyRef.current = value; setBusy(value)
    if (!value && pending.current) syncRef.current()
  }

  const call: TitleClientCall = (endpoint, payload = {}) => (
    props.client.connection.rpc.call(RPC_CHANNEL, endpoint, payload)
  )
  const readCall: TitleClientCall = (endpoint, payload) => readGate.run(() => call(endpoint, payload))

  function commitMarker(next: TitleStatus | undefined) {
    applyMarkerFromStatus(props.marker, next, true)
  }

  useEffect(() => () => { readGate.reset(); work.dispose() }, [work, readGate])
  useEffect(() => props.client.connection.generation?.subscribe(() => {
    readGate.reset()
    work.beginLoad()
    reading.current = false
    setLoadingSettings(false)
    busyRef.current = false
    setBusy(false)
  }), [props.client, work, readGate])

  useEffect(() => {
    const generation = work.beginLoad()
    reading.current = true; pending.current = false
    setLoadingSettings(true)
    readGate.reset()
    const isCurrent = () => work.isLoad(generation)
    setBusy(false)
    setError('')
    setNote('')
    void runTitleStatusLoad({
      call: readCall,
      sessionId: sessionId || undefined,
      isCurrent,
      failedMessage: messages.failed,
      onStatus: next => { if (!pending.current) setStatus(current => current && external.current ? { ...next, settings: current.settings } : next) },
      onError: message => { if (!pending.current) setError(message) },
      onMarker: commitMarker,
    }).finally(() => {
      if (!work.isLoad(generation)) return
      reading.current = false
      setLoadingSettings(false)
      if (pending.current) syncRef.current()
    })
    return () => { if (work.isLoad(generation)) work.beginLoad() }
  }, [props.client, props.marker, sessionId, work])

  const refreshStatus = useCallback(() => {
    if (!readGate.canRead() || shouldSkipTitleRefresh({ busy: busyRef.current }) || work.disposed) return
    if (reading.current) return
    reading.current = true
    setLoadingSettings(true)
    readGate.reset()
    const token = work.beginRequest()
    void runTitleStatusLoad({
      call: readCall,
      sessionId: sessionId || undefined,
      isCurrent: () => work.isRequest(token) && !shouldSkipTitleRefresh({ busy: busyRef.current }),
      failedMessage: messages.failed,
      onStatus: next => {
        if (pending.current || shouldSkipTitleRefresh({ busy: busyRef.current })) return
        setStatus(current => current && external.current ? { ...next, settings: current.settings } : next)
        setError('')
      },
      onError: message => { if (!pending.current) setError(message) },
      onMarker: next => {
        if (!next || shouldSkipTitleRefresh({ busy: busyRef.current })) return
        commitMarker(next)
      },
    }).finally(() => {
      if (!work.isRequest(token)) return
      reading.current = false
      setLoadingSettings(false)
      if (pending.current) syncRef.current()
    })
  }, [props.client, props.marker, sessionId, work])

  useFeatureRefresh(
    props.client,
    sessionId,
    refreshStatus,
    status?.session?.generating === true && !busy,
    Boolean(sessionId),
  )
  syncRef.current = () => {
    if (work.disposed) return
    if (reading.current || busyRef.current) { pending.current = true; return }
    pending.current = false
    if (dirty.current) { external.current = true; setExternalChange(true); return }
    readGate.reset(); refreshStatus()
  }
  useEffect(() => {
    setSyncError('')
    let live = true
    const stop = props.subscribeSettings?.(() => {
      if (!live) return
      setSyncError('')
      if (dirty.current && !busyRef.current) { external.current = true; setExternalChange(true) }
      syncRef.current()
    }, message => { if (live) setSyncError(message) })
    return () => { live = false; stop?.() }
  }, [props.subscribeSettings, props.client])

  const savedPrompt = status?.settings?.prompt ?? ''
  const cadence: TitleCadence = status?.settings?.cadence === 'first-prompt' ? 'first-prompt' : 'all-prompts'
  const displayedPrompt = status ? promptFieldValue(prompt, savedPrompt, seat.locale) : ''
  const customized = status ? isPromptCustomized(prompt, savedPrompt, seat.locale) : false
  const title = status?.session?.title
  const pinned = status?.session?.pinned === true
  const weOwn = status?.support?.weOwn === true
  const canRegenerate = Boolean(sessionId) && weOwn && !busy && !loadingSettings
  const promptId = `${controlId}-prompt`
  const cadencePanelId = `${controlId}-cadence-hint`

  function saveCadence(next: TitleCadence) {
    if (!status || busyRef.current || reading.current || external.current) return
    if (next === cadence) return
    readGate.reset()
    const token = work.beginRequest()
    setError('')
    setNote('')
    void runTitleSettingsSave({
      call,
      cadence: next,
      expectedRevision: status.settings.revision,
      isCurrent: () => work.isRequest(token),
      savedMessage: messages.saved,
      failedMessage: messages.failed,
      onBusy: changeBusy,
      onSettings: settings => setStatus(current => current ? { ...current, settings } : current),
      onNote: setNote,
      onError: setError,
    })
  }

  function savePrompt(next: string) {
    if (!status || busyRef.current || reading.current || external.current) return
    readGate.reset()
    const token = work.beginRequest()
    setError('')
    void runTitleSettingsSave({
      call,
      prompt: next,
      expectedRevision: status.settings.revision,
      isCurrent: () => work.isRequest(token),
      savedMessage: messages.saved,
      failedMessage: messages.failed,
      onBusy: changeBusy,
      onSettings: settings => {
        setStatus(current => current ? { ...current, settings } : current)
        dirty.current = false
        setPrompt(undefined)
      },
      onNote: setNote,
      onError: setError,
    })
  }

  function resetPrompt() {
    if (!status || busyRef.current || reading.current || external.current) return
    setNote('')
    setError('')
    if (savedPrompt === '') {
      dirty.current = false
      setPrompt(undefined)
      return
    }
    savePrompt('')
  }

  function reloadFromConflict() {
    setPrompt(undefined)
    dirty.current = false
    external.current = false
    setExternalChange(false)
    readGate.reset()
    syncRef.current()
  }

  return <section className="current-title-settings ct-root ct-body" lang={seat.locale} data-testid="current-title-settings">
    {!status && !error ? <p role="status" className="dsh-ui-hint">{text.loading}</p> : null}
    {status && !weOwn ? (
      <p role="status" className="dsh-ui-hint">
        {text.inactive}{status.support?.limitation ? ` ${titleMessage(status.support.limitation, seat.locale)}` : ''}
      </p>
    ) : null}

    <div className="dsh-ui-field" data-testid="current-title-cadence">
      <span className="dsh-ui-label">{text.cadence}</span>
      <SegmentedTabs<'all-prompts' | 'first-prompt'>
        size="sm"
        label={text.cadence}
        items={[
          { id: `${controlId}-all`, panelId: cadencePanelId, value: 'all-prompts', label: text.cadenceAll },
          { id: `${controlId}-first`, panelId: cadencePanelId, value: 'first-prompt', label: text.cadenceFirst },
        ]}
        value={cadence}
        onChange={saveCadence}
      />
      <p className="dsh-ui-help" id={cadencePanelId}>{text.cadenceHint}</p>
    </div>

    <div className="dsh-ui-field" data-testid="current-title-prompt">
      <div className="ct-prompt-head">
        <label className="dsh-ui-label" htmlFor={promptId}>{text.prompt}</label>
        {customized ? (
          <Button
            variant="ghost"
            size="sm"
            className="ct-reset"
            disabled={busy || loadingSettings || !status || externalChange}
            onMouseDown={event => event.preventDefault()}
            onClick={resetPrompt}
          >
            {text.resetPrompt}
          </Button>
        ) : null}
      </div>
      <textarea
        id={promptId}
        className="dsh-ui-textarea ct-prompt"
        value={displayedPrompt}
        maxLength={4000}
        rows={9}
        disabled={busy || loadingSettings || !status}
        onChange={event => { dirty.current = true; setPrompt(event.target.value); setNote('') }}
        onBlur={() => {
          if (!status || busyRef.current || reading.current || external.current) return
          const next = promptToSave(prompt, savedPrompt)
          if (next === undefined) { dirty.current = false; setPrompt(undefined); return }
          savePrompt(next)
        }}
      />
      <p className="dsh-ui-help">{text.promptHint}</p>
    </div>

    {note ? <p role="status" className="dsh-ui-notice">{titleMessage(note, seat.locale)}</p> : null}
    {error ? (
      <div className="dsh-ui-row ct-feedback">
        <p role="alert" className="dsh-ui-error dsh-ui-wrap">{titleMessage(error, seat.locale)}</p>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => { readGate.reset(); refreshStatus() }}>
          {text.retry}
        </Button>
      </div>
    ) : null}
    {externalChange ? (
      <div className="dsh-ui-row ct-feedback" data-testid="current-title-conflict">
        <p role="alert" className="dsh-ui-error dsh-ui-wrap">{text.externalChange}</p>
        <Button variant="outline" size="sm" disabled={busy || loadingSettings} onClick={reloadFromConflict}>
          {text.reload}
        </Button>
      </div>
    ) : null}
    {syncError ? (
      <div className="dsh-ui-row ct-feedback">
        <p role="status" className="dsh-ui-hint dsh-ui-wrap">{text.syncUnavailable}</p>
        <Button variant="ghost" size="sm" disabled={busy || loadingSettings} onClick={reloadFromConflict}>
          {text.reload}
        </Button>
      </div>
    ) : null}

    {sessionId ? (
      <footer className="ct-session-footer" data-testid="current-title-session">
        <div className="ct-session-info">
          <span
            translate="no"
            className={`ct-session-title dsh-ui-truncate${title ? '' : ' dsh-ui-muted'}`}
            title={title || undefined}
          >
            {title || text.untitled}
          </span>
          {pinned ? <Tag tone="quiet">{text.pinned}</Tag> : null}
          {status?.session?.generating ? <span role="status" className="dsh-ui-hint">{text.generating}</span> : null}
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!canRegenerate}
          onClick={() => {
            if (!sessionId) return
            readGate.reset()
            const token = work.beginRequest()
            setError('')
            setNote('')
            void runTitleRegenerateFlow({
              call,
              sessionId,
              isCurrent: () => work.isRequest(token),
              failedMessage: messages.failed,
              onBusy: changeBusy,
              onStatus: setStatus,
              onError: setError,
              onMarker: commitMarker,
            })
          }}
        >
          {text.regenerate}
        </Button>
      </footer>
    ) : null}
  </section>
}

/**
 * The settings row: a named native details group. The content mounts
 * on the first expand only — the shared page must not fire every plugin's
 * status requests — and stays mounted afterwards so a collapsed group
 * never drops an unsaved prompt draft or an in-flight write.
 */
export function TitleSettingsItem(props: {
  client: Client
  marker: { active: boolean }
  subscribeSettings?: (change: () => void, error?: (message: string) => void) => () => void
}) {
  const seat = useNativeSeat(props.client)
  const text = titleCopy[seat.locale]
  const [visited, setVisited] = useState(false)
  return (
    <details
      className="ct-root ct-item"
      lang={seat.locale}
      data-testid="current-title-settings-item"
      onToggle={event => { if ((event.currentTarget as HTMLDetailsElement).open) setVisited(true) }}
    >
      <summary className="ct-item-summary">
        <span>
          <span className="ct-item-title">{text.label}</span>
          <span className="ct-item-desc">{text.groupHint}</span>
        </span>
        <IconChevronDownOutlineRegular className="ct-item-chevron" aria-hidden="true" />
      </summary>
      {visited ? (
        <div className="ct-item-body">
          <TitleSettings client={props.client} marker={props.marker} subscribeSettings={props.subscribeSettings} />
        </div>
      ) : null}
    </details>
  )
}

/* The contract owns every type tier, the field rhythm, the focus ring, and the
 * textarea shell. The only geometry left here is this panel's own: vertical
 * spacing, prompt box height, prompt header alignment, compact active-session
 * footer row, and the settings group's row geometry (mirroring the native item
 * rows: 16px padding, a 0.5px l2 rule, 24px label-control gutter). */
export const currentTitleOwnCss = `
.ct-root.ct-body { display: flex; flex-direction: column; gap: 12px; }
.ct-root .ct-prompt-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 24px; }
.ct-root .ct-prompt { min-height: 186px; line-height: 1.55; }
.ct-root .ct-reset { flex-shrink: 0; }
.ct-root .ct-feedback { justify-content: space-between; flex-wrap: wrap; }
.ct-root .ct-session-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 12px; border-top: 0.5px solid var(--dsw-alias-border-l2); min-width: 0; }
.ct-root .ct-session-info { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; }
.ct-root .ct-session-title { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.ct-root.ct-item { padding: 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.ct-root .ct-item-summary { display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 16px 0; list-style: none; cursor: pointer; }
.ct-root .ct-item-summary::-webkit-details-marker { display: none; }
.ct-root .ct-item-summary > span:first-child { min-width: 0; }
.ct-root .ct-item-title { display: block; font-size: 14px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.ct-root .ct-item-desc { display: block; margin-top: 4px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.ct-root .ct-item-chevron { width: 14px; height: 14px; color: var(--dsw-alias-label-secondary); transition: transform 0.15s ease; }
.ct-root.ct-item[open] > .ct-item-summary .ct-item-chevron { transform: rotate(180deg); }
.ct-root .ct-item-body { padding: 0 0 16px; }
`
export const currentTitleStyles = `${officialUiCss('ct-root')}${currentTitleOwnCss}`
const styles = currentTitleStyles

declare module '@deepseek-ai/cordis' {
  interface Context { dshCurrentTitleClient: { active: boolean } }
}

export function apply(ctx: Context): void {
  const client = ctx as unknown as Client
  const packageName = '@klarkxy/dsh-current-title'
  const logger = installClientPluginLogger(ctx, packageName)
  mountModelSettingsChanges(ctx, packageName)
  const settingsSubscriber = createModelSettingsSubscriber(ctx, packageName, modelSettingsChangesIdentity(packageName))
  const subscribeSettings = (change: () => void, error?: (message: string) => void) => settingsSubscriber.subscribe(change, message => {
    logger.warn('settings.subscription-error', 'Title settings subscription reported an error.', undefined, { detail: message })
    error?.(message)
  })
  const marker = createTitleClientMarker()
  ctx.provide(TITLE_CLIENT_SERVICE, marker)
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const style = document.createElement('style')
    style.setAttribute('data-plugin', name)
    style.textContent = styles
    document.head.appendChild(style)
    return () => style.remove()
  }, 'current-title.styles')
  // The settings group is one row on the shared Session Management page; the
  // page is root-owned shared infrastructure, so this plugin contributes only
  // its row and never depends on another plugin.
  ctx.effect(() => registerSessionSettingsItem(
    ctx,
    { id: 'current-title', order: 70 },
    // A slot component never receives `ctx`: the host composes its own props, and a
    // Cordis context throws on any undeclared property read (so feeding one back
    // through `useNativeSeat` crashed the entry and abdicated its keyed cell).
    // The client and marker stay in the apply closure instead.
    () => <TitleSettingsItem client={client} marker={marker} subscribeSettings={subscribeSettings} />,
  ), 'current-title.settings')
  ctx.effect(() => {
    let live = true
    void client.connection.rpc.call(RPC_CHANNEL, 'status', {}).then(result => {
      const row = result as RpcResult<TitleStatus>
      if (!live) return
      applyMarkerFromStatus(marker, row?.ok ? row.value : undefined, live)
    }).catch(error => {
      logger.debug('marker.status-failed', 'Initial title status RPC failed.', {
        reason: error instanceof Error ? error.message : String(error),
      })
      if (live) applyMarkerFromStatus(marker, undefined, live)
    })
    return () => { live = false; disposeTitleClientMarker(marker) }
  }, 'current-title.marker')
}
