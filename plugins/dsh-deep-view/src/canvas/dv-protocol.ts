// Wire protocol of the sandbox runtime SDK (`window.dv`). One module owns the
// message names and the per-frame nonce checks so the in-sandbox runtime and the
// host-side bridge cannot drift apart. Every `dv.*` message carries the nonce
// the parent minted for that frame: the host drops anything that is not a known
// `dvui-dv-*` message from its own frame, and the sandbox drops anything that is
// not from `parent`.
import { isRecord } from '../contracts.ts'

/** Sandbox → host request envelope. */
export const DV_REQUEST_EVENT = 'dvui-dv-request'
/** Host → sandbox answer to exactly one request id. */
export const DV_RESPONSE_EVENT = 'dvui-dv-response'

/** The complete method table; an unknown method is dropped, never routed. */
export const DV_METHODS = ['ask', 'openSidebar', 'reportError'] as const
export type DvMethod = (typeof DV_METHODS)[number]

export const DV_ID_MAX_CHARS = 64
export const DV_ASK_MAX_CHARS = 4000
export const DV_ERROR_MAX_CHARS = 1000

export type DvRequest = {
  readonly id: string
  readonly method: DvMethod
  readonly params: Record<string, unknown>
}

export type DvReply =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }

/** Read one postMessage payload as a sandbox SDK request; anything else is dropped. */
export function dvRequestOf(data: unknown, nonce: string): DvRequest | undefined {
  if (!isRecord(data) || data.type !== DV_REQUEST_EVENT || data.nonce !== nonce) return undefined
  if (typeof data.id !== 'string' || data.id === '' || data.id.length > DV_ID_MAX_CHARS) return undefined
  const method = data.method
  if (typeof method !== 'string' || !(DV_METHODS as readonly string[]).includes(method)) return undefined
  return { id: data.id, method: method as DvMethod, params: isRecord(data.params) ? data.params : {} }
}

/** Host → sandbox answer for one request id. */
export function dvResponseMessage(nonce: string, id: string, reply: DvReply): Record<string, unknown> {
  return reply.ok
    ? { type: DV_RESPONSE_EVENT, nonce, id, ok: true, value: reply.value }
    : { type: DV_RESPONSE_EVENT, nonce, id, ok: false, error: reply.error }
}

/** A bounded non-empty string parameter, or undefined when the caller sent something else. */
export function dvTextOf(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text !== '' && text.length <= max ? text : undefined
}
