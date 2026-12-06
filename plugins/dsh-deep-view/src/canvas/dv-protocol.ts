// Wire protocol of the sandbox runtime SDK (`window.dv`). One module owns the
// message names, the per-frame nonce checks and the card-state rules so the
// in-sandbox runtime, the host-side bridge and the Host RPC endpoints cannot
// drift apart. Every `dv.*` message carries the nonce the parent minted for
// that frame: the host drops anything that is not a known `dvui-dv-*` message
// from its own frame, and the sandbox drops anything that is not from `parent`.
import { isRecord } from '../contracts.ts'

/** Sandbox → host request envelope. */
export const DV_REQUEST_EVENT = 'dvui-dv-request'
/** Host → sandbox answer to exactly one request id. */
export const DV_RESPONSE_EVENT = 'dvui-dv-response'
/** Host → sandbox card-state push, sent before the card's scripts run. */
export const DV_STATE_EVENT = 'dvui-dv-state'

/** The complete method table; an unknown method is dropped, never routed. */
export const DV_METHODS = ['ask', 'answer', 'setState', 'openSidebar', 'reportError'] as const
export type DvMethod = (typeof DV_METHODS)[number]

export const DV_ID_MAX_CHARS = 64
export const DV_ASK_MAX_CHARS = 4000
export const DV_ACTION_MAX_CHARS = 160
export const DV_VIEW_ID_MAX_CHARS = 80
export const DV_ERROR_MAX_CHARS = 1000
export const DV_CARD_KEY_MAX_CHARS = 200
/** Serialized size ceiling of one card's state; a larger merge is refused. */
export const DV_STATE_MAX_CHARS = 8 * 1024

export type DvRequest = {
  readonly id: string
  readonly method: DvMethod
  readonly params: Record<string, unknown>
}

export type DvReply =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }

export type DvStateMerge =
  | { readonly state: Record<string, unknown> }
  | { readonly error: 'invalid' | 'too-large' }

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

/** Host → sandbox card-state push. */
export function dvStateMessage(nonce: string, state: Record<string, unknown>): Record<string, unknown> {
  return { type: DV_STATE_EVENT, nonce, state }
}

/** A bounded non-empty string parameter, or undefined when the caller sent something else. */
export function dvTextOf(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text !== '' && text.length <= max ? text : undefined
}

/** A JSON object that survives a stringify/parse round trip; anything else is refused. */
export function dvJsonRecordOf(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined
  try {
    const parsed: unknown = JSON.parse(JSON.stringify(value))
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** JSON text safe to inline inside a `<script>` element. */
export function dvScriptJson(value: unknown): string {
  return JSON.stringify(value ?? {}).replace(/</gu, '\\u003c')
}

/**
 * Merge one patch into a card's state. The merge is shallow, the result must
 * stay JSON-serializable and within {@link DV_STATE_MAX_CHARS}; a refused
 * patch leaves the stored state untouched.
 */
export function mergeDvState(current: Record<string, unknown>, patch: unknown): DvStateMerge {
  const safe = dvJsonRecordOf(patch)
  if (safe === undefined) return { error: 'invalid' }
  const next = { ...current, ...safe }
  let text: string
  try {
    text = JSON.stringify(next)
  } catch {
    return { error: 'invalid' }
  }
  if (text.length > DV_STATE_MAX_CHARS) return { error: 'too-large' }
  const parsed: unknown = JSON.parse(text)
  return isRecord(parsed) ? { state: parsed } : { error: 'invalid' }
}

/**
 * Stable key for a card that has no id of its own: an inline fence card is
 * identified by its body, which the session keeps verbatim. FNV-1a over UTF-16
 * code units plus the length, so a reload of the same message resolves the
 * same state slot.
 */
export function dvContentKey(prefix: string, body: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < body.length; index += 1) {
    hash ^= body.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${prefix}:${body.length.toString(36)}:${hash.toString(36)}`
}

/** A bounded card key, or undefined when the caller sent something else. */
export function dvCardKeyOf(value: unknown): string | undefined {
  return dvTextOf(value, DV_CARD_KEY_MAX_CHARS)
}
