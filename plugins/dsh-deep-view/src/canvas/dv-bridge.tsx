// Host-side half of the sandbox runtime SDK: one hook that listens for the
// nonce-tagged `dvui-dv-request` messages of exactly one frame, routes the
// known methods and answers every request id once. A message from another
// window, with another nonce, with an unknown type or an unknown method is
// dropped without a reply and without any side effect.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { isRecord, type PendingView, type RpcResult } from '../contracts.ts'
import { useComposerDraftFill, type ComposerDraftFill } from '../draft-fill.tsx'
import type { ComposerActions, InputSnapshot } from '../draft.ts'
import type { CanvasErrorReport } from './capture.ts'
import {
  DV_ACTION_MAX_CHARS,
  DV_ASK_MAX_CHARS,
  DV_ERROR_MAX_CHARS,
  DV_STATE_MAX_CHARS,
  DV_VIEW_ID_MAX_CHARS,
  dvRequestOf,
  dvResponseMessage,
  dvStateMessage,
  dvTextOf,
  type DvReply,
  type DvRequest,
} from './dv-protocol.ts'

export type DvCall = (endpoint: string, payload: unknown) => Promise<unknown>

/** One visible outcome of a sandbox SDK call, rendered under its card. */
export type DvStatus = { readonly copyKey: string; readonly tone: 'status' | 'alert' }

export type DvBridgeOptions = {
  readonly iframeRef: RefObject<HTMLIFrameElement | null>
  /** Per-load token the parent minted; messages with another nonce are dropped. */
  readonly nonce: string | undefined
  /** Distinct host→sandbox token so outgoing host messages never leak `nonce`. */
  readonly hostNonce?: string
  /** True while the frame this bridge owns is mounted and current. */
  readonly live: boolean
  /** Session the card belongs to; state and answers are scoped to it. */
  readonly sessionId?: string
  /** Stable identity of this card inside its session. */
  readonly cardKey?: string
  readonly call?: DvCall
  readonly input: InputSnapshot
  readonly inputActions?: ComposerActions
  /** Opens this card in the right sidebar; absent refuses `dv.openSidebar()`. */
  readonly openSidebar?: () => void
  /** Adds one message to the card's error bar. */
  readonly reportError: (report: CanvasErrorReport) => void
}

/** One read of a card's stored state; a failed read is never an empty state. */
export type DvStateLoad = {
  readonly ok: boolean
  readonly state: Record<string, unknown>
  /** The host or transport code when `ok` is false. */
  readonly code?: string
}

export type DvBridge = {
  readonly status: DvStatus | undefined
  readonly draft: ComposerDraftFill
  /** Ask the host for the card's state; never served from a local cache. */
  readonly loadState: () => Promise<DvStateLoad>
  /** Push a state revision into the frame. */
  readonly pushState: (state: Record<string, unknown>) => void
  /** Tell the card that its state could not be read or written. */
  readonly noteStateFailure: (code: string | undefined) => void
  readonly resolveDraft: (replace: boolean) => boolean
  readonly cancelDraft: () => void
}

/** How long a card waits for its stored state before its document is fed anyway. */
export const DV_STATE_TIMEOUT_MS = 4000

const refuse = (code: string, message: string): DvReply => ({ ok: false, error: { code, message } })
const stateKey = (sessionId: string, cardKey: string): string => `${sessionId}\u0000${cardKey}`

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error('The card state request timed out')
      error.name = 'TimeoutError'
      reject(error)
    }, ms)
  })
  return Promise.race([promise, timeout]).finally(() => { if (timer !== undefined) clearTimeout(timer) })
}

// Every live frame of one card key, so a save made in one frame reaches the
// others instead of leaving them on the snapshot they were fed.
const liveStateTargets = new Map<string, Set<(state: Record<string, unknown>) => void>>()

function registerStateTarget(key: string, push: (state: Record<string, unknown>) => void): () => void {
  const targets = liveStateTargets.get(key) ?? new Set<(state: Record<string, unknown>) => void>()
  targets.add(push)
  liveStateTargets.set(key, targets)
  return () => {
    targets.delete(push)
    if (targets.size === 0) liveStateTargets.delete(key)
  }
}

function broadcastState(key: string, state: Record<string, unknown>): void {
  for (const push of [...(liveStateTargets.get(key) ?? [])]) {
    try {
      push(state)
    } catch {
      // Ignore transient detached frame states.
    }
  }
}

/**
 * Route the sandbox SDK of one frame.
 *
 * `dv.ask` only fills the composer draft and reuses the shared replace/append
 * confirmation; `dv.answer` reads the session's open card and submits through
 * the existing `reply` endpoint, which owns the answer and revision checks;
 * `dv.setState` patches host-side card state under a size cap; `dv.openSidebar`
 * and `dv.reportError` need a sidebar target and an error sink.
 */
export function useDvBridge(options: DvBridgeOptions): DvBridge {
  const [status, setStatus] = useState<DvStatus | undefined>()
  const draft = useComposerDraftFill(options.input, options.inputActions)
  const optionsRef = useRef(options)
  const draftRef = useRef(draft)
  const answeringRef = useRef(false)
  const answeredViewIdRef = useRef<string | undefined>(undefined)
  optionsRef.current = options
  draftRef.current = draft

  const pushState = useCallback((state: Record<string, unknown>) => {
    const current = optionsRef.current
    const target = current.iframeRef.current?.contentWindow
    const outNonce = current.hostNonce ?? current.nonce
    if (!target || !current.live || outNonce === undefined) return
    try {
      target.postMessage(dvStateMessage(outNonce, state), '*')
    } catch {
      // Ignore transient detached frame states.
    }
  }, [])

  const noteStateFailure = useCallback((code: string | undefined) => {
    setStatus({ copyKey: code === 'too-large' ? 'dvStateTooLarge' : 'dvStateUnavailable', tone: 'alert' })
  }, [])

  // Always asked of the host: a frame that is fed again must see what another
  // frame of the same card saved in the meantime.
  const loadState = useCallback(async (): Promise<DvStateLoad> => {
    const { call, sessionId, cardKey } = optionsRef.current
    if (!call || sessionId === undefined || cardKey === undefined) return { ok: true, state: {} }
    try {
      const envelope = await withTimeout(call('dv.state.get', { sessionId, cardKey }), DV_STATE_TIMEOUT_MS) as RpcResult<{ state?: unknown }> | undefined
      if (envelope?.ok && isRecord(envelope.value?.state)) return { ok: true, state: envelope.value.state }
      return { ok: false, state: {}, code: envelope && !envelope.ok ? envelope.error.code : 'invalid' }
    } catch (error) {
      return { ok: false, state: {}, code: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'internal' }
    }
  }, [])

  const handle = useCallback(async (request: DvRequest): Promise<DvReply> => {
    const options = optionsRef.current
    const { call, sessionId, cardKey } = options
    if (request.method === 'ask') {
      const text = dvTextOf(request.params.text, DV_ASK_MAX_CHARS)
      if (text === undefined) return refuse('invalid', `ask: expected a non-empty text of at most ${DV_ASK_MAX_CHARS} characters`)
      const outcome = draftRef.current.request(text)
      if (outcome === 'filled') {
        setStatus({ copyKey: 'filled', tone: 'status' })
        return { ok: true, value: { status: 'filled' } }
      }
      if (outcome === 'conflict') {
        // The card now shows the shared replace / append confirmation.
        setStatus(undefined)
        return { ok: true, value: { status: 'conflict' } }
      }
      if (outcome === 'pending') return refuse('busy', 'A draft confirmation is already waiting for the user')
      setStatus({ copyKey: 'fillFailed', tone: 'alert' })
      return refuse('unavailable', 'The composer cannot take a draft right now')
    }
    if (request.method === 'reportError') {
      const raw = typeof request.params.message === 'string' ? request.params.message.trim() : ''
      const message = raw !== '' ? raw.slice(0, DV_ERROR_MAX_CHARS) : undefined
      options.reportError({ kind: 'error', message: message ?? 'Unknown sandbox error' })
      return { ok: true, value: { reported: true } }
    }
    if (request.method === 'openSidebar') {
      if (!options.openSidebar) {
        setStatus({ copyKey: 'dvSidebarUnavailable', tone: 'alert' })
        return refuse('unavailable', 'This card has no sidebar target')
      }
      options.openSidebar()
      return { ok: true, value: { opened: true } }
    }
    if (request.method === 'setState') {
      if (!call || sessionId === undefined || cardKey === undefined) return refuse('unavailable', 'This card keeps no state')
      if (!isRecord(request.params.patch)) {
        noteStateFailure('invalid')
        return refuse('invalid', 'A JSON object patch is required')
      }
      try {
        if (JSON.stringify(request.params.patch).length > DV_STATE_MAX_CHARS) {
          noteStateFailure('too-large')
          return refuse('too-large', `The card state exceeds its ${DV_STATE_MAX_CHARS}-character limit`)
        }
      } catch {
        noteStateFailure('invalid')
        return refuse('invalid', 'A JSON object patch is required')
      }
      const envelope = await call('dv.state.set', { sessionId, cardKey, patch: request.params.patch }) as RpcResult<{ state?: unknown }> | undefined
      if (!envelope?.ok) {
        const code = envelope && !envelope.ok ? envelope.error.code : 'internal'
        noteStateFailure(code)
        return refuse(code, envelope && !envelope.ok ? envelope.error.message : 'The card state could not be stored')
      }
      const state = isRecord(envelope.value?.state) ? envelope.value.state : {}
      setStatus(current => current && (current.copyKey === 'dvStateTooLarge' || current.copyKey === 'dvStateUnavailable') ? undefined : current)
      // Every live frame of this card follows the saved revision, not only the
      // one that wrote it.
      broadcastState(stateKey(sessionId, cardKey), state)
      return { ok: true, value: { state } }
    }
    if (!call || sessionId === undefined) return refuse('unavailable', 'This card cannot answer')
    const action = dvTextOf(request.params.action, DV_ACTION_MAX_CHARS)
    if (action === undefined || !isRecord(request.params.values)) return refuse('invalid', 'answer: expected an action and a values object')
    // One submission at a time: a second answer would race the first one to
    // the Host and come back stale after the first one already settled the card.
    if (answeringRef.current) return refuse('busy', 'An answer is already being submitted')
    answeringRef.current = true
    try {
      setStatus({ copyKey: 'sending', tone: 'status' })
      const pendingEnvelope = await call('pending', { sessionId }) as RpcResult<PendingView | null> | undefined
      const record = pendingEnvelope?.ok ? pendingEnvelope.value : null
      if (!record) {
        setStatus({ copyKey: 'dvRefused', tone: 'alert' })
        return refuse('not-answerable', 'No open answer card in this session')
      }
      const viewId = dvTextOf(request.params.viewId, DV_VIEW_ID_MAX_CHARS) ?? record.id
      const rawRevision = request.params.revision
      const revision = typeof rawRevision === 'number' && Number.isSafeInteger(rawRevision) && rawRevision > 0 ? rawRevision : record.revision
      const reply = await call('reply', { sessionId, viewId, revision, action, values: request.params.values }) as RpcResult | undefined
      if (reply?.ok) {
        answeredViewIdRef.current = viewId
        setStatus({ copyKey: 'dvAnswered', tone: 'status' })
        return { ok: true, value: { answered: true, viewId, revision } }
      }
      const code = reply && !reply.ok ? reply.error.code : 'internal'
      // A late stale or busy answer for the same view after an accepted one must
      // never turn the card from submitted into expired, so the submitted status comes back.
      if (answeredViewIdRef.current === viewId && (code === 'stale' || code === 'busy')) {
        setStatus({ copyKey: 'dvAnswered', tone: 'status' })
      } else {
        setStatus({ copyKey: code === 'stale' ? 'expired' : 'dvRefused', tone: 'alert' })
      }
      return refuse(code, reply && !reply.ok ? reply.error.message : 'The answer could not be submitted')
    } finally {
      answeringRef.current = false
    }
  }, [noteStateFailure])

  const { live, nonce, hostNonce } = options
  const outNonce = hostNonce ?? nonce
  useEffect(() => {
    if (!live || nonce === undefined || outNonce === undefined) return
    const postReply = (target: Window, id: string, reply: DvReply) => {
      const current = optionsRef.current
      if (!current.live || current.nonce !== nonce || current.iframeRef.current?.contentWindow !== target) return
      try {
        target.postMessage(dvResponseMessage(outNonce, id, reply), '*')
      } catch {
        // Ignore transient detached frame states.
      }
    }
    const listener = (event: MessageEvent) => {
      const target = optionsRef.current.iframeRef.current?.contentWindow
      if (!target || event.source !== target) return
      const request = dvRequestOf(event.data, nonce)
      if (request === undefined) return
      void handle(request).then(
        reply => { postReply(target, request.id, reply) },
        error => { postReply(target, request.id, refuse('internal', error instanceof Error ? error.message : String(error))) },
      )
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [live, nonce, outNonce, handle])

  // Join the card's live frames so a save made anywhere reaches every one.
  const stateTargetKey = options.sessionId !== undefined && options.cardKey !== undefined
    ? stateKey(options.sessionId, options.cardKey)
    : undefined
  useEffect(() => {
    if (!live || stateTargetKey === undefined) return
    return registerStateTarget(stateTargetKey, pushState)
  }, [live, stateTargetKey, pushState])

  const resolveDraft = useCallback((replace: boolean): boolean => {
    const accepted = draftRef.current.resolve(replace)
    setStatus({ copyKey: accepted ? 'filled' : 'fillFailed', tone: accepted ? 'status' : 'alert' })
    return accepted
  }, [])
  const cancelDraft = useCallback(() => {
    draftRef.current.cancel()
    setStatus(undefined)
  }, [])

  return { status, draft, loadState, pushState, noteStateFailure, resolveDraft, cancelDraft }
}

/** Load one card's stored state without mounting a bridge. */
export async function loadDvCardState(call: DvCall | undefined, sessionId: string | undefined, cardKey: string | undefined): Promise<DvStateLoad> {
  if (!call || sessionId === undefined || cardKey === undefined) return { ok: true, state: {} }
  try {
    const envelope = await withTimeout(call('dv.state.get', { sessionId, cardKey }), DV_STATE_TIMEOUT_MS) as RpcResult<{ state?: unknown }> | undefined
    if (envelope?.ok && isRecord(envelope.value?.state)) return { ok: true, state: envelope.value.state }
    return { ok: false, state: {}, code: envelope && !envelope.ok ? envelope.error.code : 'invalid' }
  } catch (error) {
    return { ok: false, state: {}, code: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'internal' }
  }
}
