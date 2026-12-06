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

export type DvBridge = {
  readonly status: DvStatus | undefined
  readonly draft: ComposerDraftFill
  /** Read the card's stored state once; resolves to `{}` when the card keeps none. */
  readonly loadState: () => Promise<Record<string, unknown>>
  /** Push a state revision into the frame. */
  readonly pushState: (state: Record<string, unknown>) => void
  readonly resolveDraft: (replace: boolean) => boolean
  readonly cancelDraft: () => void
}

const refuse = (code: string, message: string): DvReply => ({ ok: false, error: { code, message } })
const stateKey = (sessionId: string, cardKey: string): string => `${sessionId}\u0000${cardKey}`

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
  const stateRef = useRef<Record<string, unknown> | undefined>(undefined)
  const loadedKeyRef = useRef<string | undefined>(undefined)
  useEffect(() => { optionsRef.current = options })
  useEffect(() => { draftRef.current = draft })

  const pushState = useCallback((state: Record<string, unknown>) => {
    const target = optionsRef.current.iframeRef.current?.contentWindow
    const nonce = optionsRef.current.nonce
    if (!target || nonce === undefined) return
    try {
      target.postMessage(dvStateMessage(nonce, state), '*')
    } catch {
      // Ignore transient detached frame states.
    }
  }, [])

  const loadState = useCallback(async (): Promise<Record<string, unknown>> => {
    const { call, sessionId, cardKey } = optionsRef.current
    if (!call || sessionId === undefined || cardKey === undefined) return {}
    const key = stateKey(sessionId, cardKey)
    if (loadedKeyRef.current === key && stateRef.current !== undefined) return stateRef.current
    try {
      const envelope = await call('dv.state.get', { sessionId, cardKey }) as RpcResult<{ state?: unknown }> | undefined
      const state = envelope?.ok && isRecord(envelope.value?.state) ? envelope.value.state : {}
      stateRef.current = state
      loadedKeyRef.current = key
      return state
    } catch {
      return {}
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
      setStatus({ copyKey: 'fillFailed', tone: 'alert' })
      return refuse('unavailable', 'The composer cannot take a draft right now')
    }
    if (request.method === 'reportError') {
      const message = dvTextOf(request.params.message, DV_ERROR_MAX_CHARS)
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
      const envelope = await call('dv.state.set', { sessionId, cardKey, patch: request.params.patch }) as RpcResult<{ state?: unknown }> | undefined
      if (!envelope?.ok) {
        const code = envelope && !envelope.ok ? envelope.error.code : 'internal'
        if (code === 'too-large') setStatus({ copyKey: 'dvStateTooLarge', tone: 'alert' })
        return refuse(code, envelope && !envelope.ok ? envelope.error.message : 'The card state could not be stored')
      }
      const state = isRecord(envelope.value?.state) ? envelope.value.state : {}
      stateRef.current = state
      loadedKeyRef.current = stateKey(sessionId, cardKey)
      pushState(state)
      return { ok: true, value: { state } }
    }
    if (!call || sessionId === undefined) return refuse('unavailable', 'This card cannot answer')
    const action = dvTextOf(request.params.action, DV_ACTION_MAX_CHARS)
    if (action === undefined || !isRecord(request.params.values)) return refuse('invalid', 'answer: expected an action and a values object')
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
      setStatus({ copyKey: 'dvAnswered', tone: 'status' })
      return { ok: true, value: { answered: true, viewId, revision } }
    }
    const code = reply && !reply.ok ? reply.error.code : 'internal'
    setStatus({ copyKey: code === 'stale' ? 'expired' : 'dvRefused', tone: 'alert' })
    return refuse(code, reply && !reply.ok ? reply.error.message : 'The answer could not be submitted')
  }, [pushState])

  const { live, nonce } = options
  useEffect(() => {
    if (!live || nonce === undefined) return
    const listener = (event: MessageEvent) => {
      const target = optionsRef.current.iframeRef.current?.contentWindow
      if (!target || event.source !== target) return
      const request = dvRequestOf(event.data, nonce)
      if (request === undefined) return
      void handle(request).then(
        reply => {
          try {
            target.postMessage(dvResponseMessage(nonce, request.id, reply), '*')
          } catch {
            // Ignore transient detached frame states.
          }
        },
        error => {
          try {
            target.postMessage(dvResponseMessage(nonce, request.id, refuse('internal', error instanceof Error ? error.message : String(error))), '*')
          } catch {
            // Ignore transient detached frame states.
          }
        },
      )
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [live, nonce, handle])

  const resolveDraft = useCallback((replace: boolean): boolean => {
    const accepted = draftRef.current.resolve(replace)
    setStatus({ copyKey: accepted ? 'filled' : 'fillFailed', tone: accepted ? 'status' : 'alert' })
    return accepted
  }, [])
  const cancelDraft = useCallback(() => {
    draftRef.current.cancel()
    setStatus(undefined)
  }, [])

  return { status, draft, loadState, pushState, resolveDraft, cancelDraft }
}

/** Load one card's stored state without mounting a bridge. */
export async function loadDvCardState(call: DvCall | undefined, sessionId: string | undefined, cardKey: string | undefined): Promise<Record<string, unknown>> {
  if (!call || sessionId === undefined || cardKey === undefined) return {}
  try {
    const envelope = await call('dv.state.get', { sessionId, cardKey }) as RpcResult<{ state?: unknown }> | undefined
    return envelope?.ok && isRecord(envelope.value?.state) ? envelope.value.state : {}
  } catch {
    return {}
  }
}
