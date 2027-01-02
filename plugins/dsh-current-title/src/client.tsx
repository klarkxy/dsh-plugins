import type { Context } from '@deepseek-ai/cordis'
import type { NativeSurfaceClient } from '@klarkxy/dsh-plugin-kit/client-utils'
import { createPluginReadGate, registerPluginPageSettings, useFeatureRefresh, useNativeSeat } from '@klarkxy/dsh-plugin-kit/client-utils'
import { Button, SegmentedControl, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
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
  const saving = useRef(false)
  const saveSeq = useRef(0)
  const queuedCadence = useRef<TitleCadence | undefined>(undefined)
  // A cadence the server refused: the choice survives until the user retries.
  const failedCadence = useRef<TitleCadence | undefined>(undefined)
  const pending = useRef(false)
  const syncRef = useRef<() => void>(() => {})
  const flushCadenceRef = useRef<() => void>(() => {})
  const workRef = useRef<TitleClientWork>(undefined)
  if (!workRef.current) workRef.current = createTitleClientWork()
  const work = workRef.current
  const readGateRef = useRef<ReturnType<typeof createPluginReadGate>>(undefined)
  if (!readGateRef.current) readGateRef.current = createPluginReadGate()
  const readGate = readGateRef.current
  const busyRef = useRef(busy)
  /* The settings the last store put into `status`. A queued cadence flush runs
   * in the same microtask as the `setStatus` of the save before it, before React
   * re-renders, so it must read the revision and the saved prompt from here: the
   * render closure still holds the pre-save values, and the server would refuse
   * the user's own change as stale. */
  const settingsRef = useRef<TitleStatus['settings'] | undefined>(undefined)
  const changeBusy = (value: boolean) => {
    busyRef.current = value; setBusy(value)
    if (!value) {
      if (queuedCadence.current !== undefined) flushCadenceRef.current()
      else if (pending.current) syncRef.current()
    }
  }

  const call: TitleClientCall = (endpoint, payload = {}) => (
    props.client.connection.rpc.call(RPC_CHANNEL, endpoint, payload)
  )
  const readCall: TitleClientCall = (endpoint, payload) => readGate.run(() => call(endpoint, payload))

  function commitMarker(next: TitleStatus | undefined) {
    applyMarkerFromStatus(props.marker, next, true)
  }

  useEffect(() => () => { saveSeq.current += 1; readGate.reset(); work.dispose() }, [work, readGate])

  /** Store a status read. A draft or a save in flight owns the settings, so the
   * read refreshes everything else and the settings ref follows what is stored. */
  function storeStatus(next: TitleStatus, keepSettings: boolean) {
    settingsRef.current = keepSettings ? settingsRef.current ?? next.settings : next.settings
    setStatus(current => current && keepSettings ? { ...next, settings: current.settings } : next)
  }

  useEffect(() => {
    const generation = work.beginLoad()
    reading.current = true; pending.current = false
    // Same rule as a background read: a draft keeps the prompt editable.
    if (!dirty.current) setLoadingSettings(true)
    readGate.reset()
    const isCurrent = () => work.isLoad(generation)
    // Clear stale session info immediately so switching sessions never flashes
    // the previous session's title/pinned badge while loading the new one.
    setStatus(current => current ? { ...current, session: undefined } : current)
    if (!saving.current) {
      busyRef.current = false
      setBusy(false)
    }
    setError('')
    setNote('')
    void runTitleStatusLoad({
      call: readCall,
      sessionId: sessionId || undefined,
      isCurrent,
      failedMessage: messages.failed,
      onStatus: next => {
        if (pending.current) return
        storeStatus(next, external.current || saving.current)
      },
      onError: message => { if (!pending.current) setError(message) },
      onMarker: commitMarker,
    }).finally(() => {
      if (!work.isLoad(generation)) return
      reading.current = false
      setLoadingSettings(false)
      if (queuedCadence.current !== undefined && !busyRef.current) flushCadenceRef.current()
      else if (pending.current) syncRef.current()
    })
    return () => { if (work.isLoad(generation)) work.beginLoad() }
  }, [props.client, props.marker, sessionId, work])

  const refreshStatus = useCallback(() => {
    if (!readGate.canRead() || shouldSkipTitleRefresh({ busy: busyRef.current }) || work.disposed) return
    if (reading.current) return
    reading.current = true
    // A background read must never take the textarea away mid-edit: the flag
    // disables the prompt, so a focus or session event would drop the caret.
    const markLoading = !dirty.current
    if (markLoading) setLoadingSettings(true)
    // The saved note describes the write that just landed; a newer read makes it stale.
    setNote('')
    readGate.reset()
    const token = work.beginRequest()
    void runTitleStatusLoad({
      call: readCall,
      sessionId: sessionId || undefined,
      isCurrent: () => work.isRequest(token) && !shouldSkipTitleRefresh({ busy: busyRef.current }),
      failedMessage: messages.failed,
      onStatus: next => {
        if (pending.current || shouldSkipTitleRefresh({ busy: busyRef.current })) return
        storeStatus(next, external.current || saving.current)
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
      if (markLoading) setLoadingSettings(false)
      if (queuedCadence.current !== undefined && !busyRef.current) flushCadenceRef.current()
      else if (pending.current) syncRef.current()
    })
  }, [props.client, props.marker, sessionId, work])

  // A reconnect invalidates whatever the last read returned. With no session
  // selected the feature refresh below is disabled, so this callback is the
  // only place a read can start again: without it the settings would stay stale
  // until the settings stream happened to fire.
  useEffect(() => props.client.connection.generation?.subscribe(() => {
    readGate.reset()
    work.beginLoad()
    reading.current = false
    setLoadingSettings(false)
    if (saving.current) {
      // A save in flight owns the settings; read once it lands.
      pending.current = true
      return
    }
    busyRef.current = false
    setBusy(false)
    refreshStatus()
  }), [props.client, work, readGate, refreshStatus])

  useFeatureRefresh(
    props.client,
    sessionId,
    refreshStatus,
    status?.session?.sessionId === sessionId && status?.session?.generating === true && !busy,
    Boolean(sessionId),
  )
  // The callbacks the async work reaches through refs, refreshed after every
  // commit: assigning them during render would let a discarded render's
  // closures run with that render's settings and draft.
  useEffect(() => {
    busyRef.current = busy
    syncRef.current = () => {
      if (work.disposed) return
      if (reading.current || busyRef.current) { pending.current = true; return }
      pending.current = false
      if (dirty.current) { external.current = true; setExternalChange(true); return }
      readGate.reset(); refreshStatus()
    }
    flushCadenceRef.current = () => {
      const next = queuedCadence.current
      queuedCadence.current = undefined
      if (next !== undefined) saveCadence(next)
    }
  })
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
  const sessionMatches = Boolean(sessionId) && status?.session?.sessionId === sessionId
  const title = sessionMatches ? status?.session?.title : undefined
  const pinned = sessionMatches && status?.session?.pinned === true
  const generating = sessionMatches && status?.session?.generating === true
  const weOwn = status?.support?.weOwn === true
  const canRegenerate = sessionMatches && weOwn && !busy && !loadingSettings && !externalChange
  const promptId = `${controlId}-prompt`
  const cadenceHintId = `${controlId}-cadence-hint`

  function commitSettingsSave(patch: { prompt?: string; cadence?: TitleCadence }, clearPrompt: boolean, failed?: () => void) {
    const settings = settingsRef.current
    if (!settings || busyRef.current || reading.current || external.current) return
    readGate.reset()
    const token = ++saveSeq.current
    saving.current = true
    setError('')
    setNote('')
    void runTitleSettingsSave({
      call,
      ...patch,
      expectedRevision: settings.revision,
      isCurrent: () => !work.disposed && saveSeq.current === token,
      savedMessage: messages.saved,
      failedMessage: messages.failed,
      onBusy: value => {
        saving.current = value
        changeBusy(value)
      },
      onSettings: next => {
        settingsRef.current = next
        setStatus(current => current ? { ...current, settings: next } : current)
        if (clearPrompt) {
          dirty.current = false
          setPrompt(undefined)
        }
      },
      onNote: setNote,
      onError: message => { setError(message); failed?.() },
    })
  }

  function saveCadence(next: TitleCadence) {
    const settings = settingsRef.current
    if (!settings || external.current) return
    if (busyRef.current || reading.current) {
      queuedCadence.current = next
      return
    }
    queuedCadence.current = undefined
    failedCadence.current = undefined
    const pendingPrompt = promptToSave(prompt, settings.prompt, seat.locale)
    if (next === settings.cadence && pendingPrompt === undefined) return
    commitSettingsSave(
      {
        cadence: next,
        ...(pendingPrompt !== undefined ? { prompt: pendingPrompt } : {}),
      },
      pendingPrompt !== undefined,
      () => { failedCadence.current = next },
    )
  }

  function savePrompt(next: string) {
    commitSettingsSave({ prompt: next }, true)
  }

  function resetPrompt() {
    const settings = settingsRef.current
    if (!settings || busyRef.current || reading.current || external.current) return
    setNote('')
    setError('')
    if (settings.prompt === '') {
      dirty.current = false
      setPrompt(undefined)
      return
    }
    savePrompt('')
  }

  function refreshKeepingDraft() {
    readGate.reset()
    refreshStatus()
  }

  /** Retry after a failed read or save. A cadence the server refused is not
   * lost: it is queued again and re-sent once the fresh read lands, so the
   * retry also picks up a revision a conflict check refused. */
  function retryKeepingCadence() {
    const failed = failedCadence.current
    if (failed !== undefined) {
      failedCadence.current = undefined
      queuedCadence.current = failed
    }
    refreshKeepingDraft()
  }

  function reloadFromConflict() {
    queuedCadence.current = undefined
    failedCadence.current = undefined
    setPrompt(undefined)
    dirty.current = false
    external.current = false
    setExternalChange(false)
    readGate.reset()
    syncRef.current()
  }

  async function handleRegenerate() {
    const settings = settingsRef.current
    if (!sessionId || !settings || busyRef.current || reading.current || external.current) return
    readGate.reset()
    const pendingPrompt = promptToSave(prompt, settings.prompt, seat.locale)
    setError('')
    setNote('')
    if (pendingPrompt !== undefined) {
      const saveToken = ++saveSeq.current
      let saved = false
      saving.current = true
      await runTitleSettingsSave({
        call,
        prompt: pendingPrompt,
        expectedRevision: settings.revision,
        isCurrent: () => !work.disposed && saveSeq.current === saveToken,
        savedMessage: messages.saved,
        failedMessage: messages.failed,
        onBusy: value => {
          saving.current = value
          changeBusy(value)
        },
        onSettings: next => {
          saved = true
          settingsRef.current = next
          setStatus(current => current ? { ...current, settings: next } : current)
          dirty.current = false
          setPrompt(undefined)
        },
        onNote: setNote,
        onError: setError,
      })
      if (!saved || work.disposed || saveSeq.current !== saveToken) return
    }
    const token = work.beginRequest()
    await runTitleRegenerateFlow({
      call,
      sessionId,
      isCurrent: () => work.isRequest(token),
      failedMessage: messages.failed,
      onBusy: changeBusy,
      onStatus: next => storeStatus(next, external.current),
      onError: setError,
      onMarker: commitMarker,
    })
  }

  return <div className="ct-root dsh-ui-panel" lang={seat.locale} data-testid="current-title-settings">
    {!status && !error ? <p role="status" className="dsh-ui-hint">{text.loading}</p> : null}
    {status && !weOwn ? (
      <p role="status" className="dsh-ui-hint">
        {text.inactive}{status.support?.limitation ? ` ${titleMessage(status.support.limitation, seat.locale)}` : ''}
      </p>
    ) : null}

    <div className="dsh-ui-field" data-testid="current-title-cadence">
      <span className="dsh-ui-label">{text.cadence}</span>
      <div
        aria-describedby={cadenceHintId}
        onMouseDown={event => { if (dirty.current && !external.current) event.preventDefault() }}
      >
        <SegmentedControl<TitleCadence>
          id={`${controlId}-cadence`}
          label={text.cadence}
          options={[
            { value: 'all-prompts', label: text.cadenceAll },
            { value: 'first-prompt', label: text.cadenceFirst },
          ]}
          value={cadence}
          // Nothing is known to save against until the status arrives.
          disabled={!status}
          onChange={saveCadence}
        />
      </div>
      <p className="dsh-ui-help" id={cadenceHintId}>{text.cadenceHint}</p>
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
          const settings = settingsRef.current
          if (!settings || busyRef.current || reading.current || external.current) return
          const next = promptToSave(prompt, settings.prompt, seat.locale)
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
        <Button variant="outline" size="sm" disabled={busy} onClick={retryKeepingCadence}>
          {text.retry}
        </Button>
      </div>
    ) : null}
    {externalChange ? (
      <div className="dsh-ui-row ct-feedback" data-testid="current-title-conflict">
        <p role="alert" className="dsh-ui-error dsh-ui-wrap">{text.externalChange}</p>
        <Button variant="outline" size="sm" disabled={busy || loadingSettings} onClick={reloadFromConflict}>
          {text.discardAndReload}
        </Button>
      </div>
    ) : null}
    {syncError ? (
      <div className="dsh-ui-row ct-feedback">
        <p role="status" className="dsh-ui-hint dsh-ui-wrap">{text.syncUnavailable}</p>
        <Button variant="ghost" size="sm" disabled={busy || loadingSettings} onClick={refreshKeepingDraft}>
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
            {sessionMatches ? (title || text.untitled) : text.loading}
          </span>
          {pinned ? <Tag tone="quiet">{text.pinned}</Tag> : null}
          {generating ? <span role="status" className="dsh-ui-hint">{text.generating}</span> : null}
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!canRegenerate}
          onMouseDown={event => { if (dirty.current && !external.current) event.preventDefault() }}
          onClick={() => { void handleRegenerate() }}
        >
          {text.regenerate}
        </Button>
      </footer>
    ) : null}
  </div>
}

/* The contract owns every type tier, the field rhythm, the focus ring, the
 * textarea shell and the entry's own column (dsh-ui-panel). What is left here
 * is this entry's own geometry: the hairline between its rows, prompt box
 * height, prompt header alignment and the compact active-session footer row. */
export const currentTitleOwnCss = `
.ct-root > * { padding-bottom: 16px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
/* The kit's field recipe already separates two adjacent fields with a top
 * rule and 12px of padding; the entry's own row hairline replaces it, so the
 * pair shows one rule and one rhythm instead of both. */
.ct-root > .dsh-ui-field + .dsh-ui-field { padding-top: 0; border-top: 0; }
/* The last row ends the entry: the host draws its own top rule above the
 * component list below it, so a second hairline here would read as a seam. */
.ct-root > :last-child { padding-bottom: 0; border-bottom: none; }
.ct-root .ct-prompt-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 24px; }
.ct-root .ct-prompt { min-height: 186px; line-height: 1.55; }
.ct-root .ct-reset { flex-shrink: 0; }
.ct-root .ct-feedback { justify-content: space-between; flex-wrap: wrap; }
.ct-root .ct-session-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; }
.ct-root .ct-session-info { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; }
.ct-root .ct-session-title { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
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
  // The settings live on this plugin's own Plugins page (the bundle page's
  // Settings tab); the kit helper renders the entry only while this bundle's
  // page is the open one and the bundle is enabled.
  // A slot component never receives `ctx`: the host composes its own props, and a
  // Cordis context throws on any undeclared property read (so feeding one back
  // through `useNativeSeat` crashed the entry and abdicated its keyed cell).
  // The client and marker stay in the apply closure instead.
  ctx.effect(() => registerPluginPageSettings(ctx, { bundle: packageName }, () => (
    <TitleSettings client={client} marker={marker} subscribeSettings={subscribeSettings} />
  )), 'current-title.settings')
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
