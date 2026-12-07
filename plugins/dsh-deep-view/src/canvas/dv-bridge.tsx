// Host-side half of the sandbox runtime SDK: one hook that listens for the
// nonce-tagged `dvui-dv-request` messages of exactly one frame, routes the
// known methods and answers every request id once. A message from another
// window, with another nonce, with an unknown type or an unknown method is
// dropped without a reply and without any side effect.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useComposerDraftFill, type ComposerDraftFill } from '../draft-fill.tsx'
import type { ComposerActions, InputSnapshot } from '../draft.ts'
import type { CanvasErrorReport } from './capture.ts'
import {
  DV_ASK_MAX_CHARS,
  DV_ERROR_MAX_CHARS,
  dvRequestOf,
  dvResponseMessage,
  dvTextOf,
  type DvReply,
  type DvRequest,
} from './dv-protocol.ts'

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
  readonly resolveDraft: (replace: boolean) => boolean
  readonly cancelDraft: () => void
}

const refuse = (code: string, message: string): DvReply => ({ ok: false, error: { code, message } })

/**
 * Route the sandbox SDK of one frame.
 *
 * `dv.ask` only fills the composer draft and reuses the shared replace/append
 * confirmation; `dv.openSidebar` and `dv.reportError` need a sidebar target
 * and an error sink.
 */
export function useDvBridge(options: DvBridgeOptions): DvBridge {
  const [status, setStatus] = useState<DvStatus | undefined>()
  const draft = useComposerDraftFill(options.input, options.inputActions)
  const optionsRef = useRef(options)
  const draftRef = useRef(draft)
  optionsRef.current = options
  draftRef.current = draft
  const handle = useCallback(async (request: DvRequest): Promise<DvReply> => {
    const options = optionsRef.current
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
    if (!options.openSidebar) {
      setStatus({ copyKey: 'dvSidebarUnavailable', tone: 'alert' })
      return refuse('unavailable', 'This card has no sidebar target')
    }
    options.openSidebar()
    return { ok: true, value: { opened: true } }
  }, [])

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

  const resolveDraft = useCallback((replace: boolean): boolean => {
    const accepted = draftRef.current.resolve(replace)
    setStatus({ copyKey: accepted ? 'filled' : 'fillFailed', tone: accepted ? 'status' : 'alert' })
    return accepted
  }, [])
  const cancelDraft = useCallback(() => {
    draftRef.current.cancel()
    setStatus(undefined)
  }, [])

  return { status, draft, resolveDraft, cancelDraft }
}
