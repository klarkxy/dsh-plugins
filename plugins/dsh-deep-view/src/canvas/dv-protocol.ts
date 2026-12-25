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
export const DV_METHODS = ['ask', 'getState', 'setState', 'openSidebar', 'reportError'] as const
export type DvMethod = (typeof DV_METHODS)[number]

export const DV_ID_MAX_CHARS = 64
export const DV_ASK_MAX_CHARS = 4000
export const DV_ERROR_MAX_CHARS = 1000
/** Serialized UTF-8 byte cap for a card's persisted plain-object state. */
export const DV_STATE_MAX_BYTES = 32 * 1024
/** Serialized UTF-8 byte cap for the optional `state` context passed to `dv.ask(text, state?)`. */
export const DV_ASK_STATE_MAX_BYTES = 4 * 1024
export const DV_STATE_MAX_DEPTH = 16

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const utf8Encoder = new TextEncoder()

export type DvPlainObjectResult =
  | { readonly ok: true; readonly value: Record<string, unknown>; readonly bytes: number }
  | { readonly ok: false; readonly reason: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function sanitizeJsonValue(value: unknown, depth: number, seen: Set<object>): { ok: true; value: unknown } | { ok: false; reason: string } {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return { ok: true, value }
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? { ok: true, value }
      : { ok: false, reason: 'state values must be finite numbers' }
  }
  if (typeof value !== 'object') {
    return { ok: false, reason: `unsupported state value type: ${typeof value}` }
  }
  if (depth > DV_STATE_MAX_DEPTH) {
    return { ok: false, reason: `state nesting exceeds maximum depth of ${DV_STATE_MAX_DEPTH}` }
  }
  if (seen.has(value)) {
    return { ok: false, reason: 'state must not contain circular references' }
  }
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      const out: unknown[] = []
      for (let i = 0; i < value.length; i += 1) {
        const item = sanitizeJsonValue(value[i], depth + 1, seen)
        if (!item.ok) return item
        out.push(item.value)
      }
      return { ok: true, value: out }
    }
    if (!isPlainObject(value)) {
      return { ok: false, reason: 'state objects must be plain objects' }
    }
    const keys = Object.getOwnPropertyNames(value)
    const out: Record<string, unknown> = {}
    for (const key of keys) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        return { ok: false, reason: `forbidden key "${key}" in state object` }
      }
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (!desc || !desc.enumerable) continue
      const child = sanitizeJsonValue(value[key], depth + 1, seen)
      if (!child.ok) return child
      Object.defineProperty(out, key, { value: child.value, enumerable: true, writable: true, configurable: true })
    }
    return { ok: true, value: out }
  } finally {
    seen.delete(value)
  }
}

/** UTF-8 byte length of a JSON-serializable plain object. */
export function dvStateByteLength(value: Record<string, unknown>): number {
  return utf8Encoder.encode(JSON.stringify(value)).byteLength
}

/**
 * Validate and deep-clone a prototype-safe plain object within `maxBytes`.
 * Rejects `__proto__`, `constructor`, `prototype`, non-plain objects, cycles,
 * non-JSON values, and payloads exceeding the serialized UTF-8 byte limit.
 */
export function dvPlainObjectOf(value: unknown, maxBytes = DV_STATE_MAX_BYTES): DvPlainObjectResult {
  if (!isPlainObject(value)) {
    return { ok: false, reason: 'expected a plain object' }
  }
  const sanitized = sanitizeJsonValue(value, 0, new Set())
  if (!sanitized.ok) return sanitized
  const clean = sanitized.value as Record<string, unknown>
  const bytes = dvStateByteLength(clean)
  if (bytes > maxBytes) {
    return { ok: false, reason: `state exceeds ${maxBytes}-byte limit (${bytes} bytes)` }
  }
  return { ok: true, value: clean, bytes }
}

function formatStateEntryValue(value: unknown): string {
  if (typeof value === 'string') {
    return /[\r\n]/u.test(value) ? JSON.stringify(value) : value
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return String(value)
  }
  return JSON.stringify(value)
}

function formatStateEntryKey(key: string): string {
  return /[\r\n]/u.test(key) ? JSON.stringify(key) : key
}

/**
 * Append a compact, human-readable context block to an `ask` prompt when the
 * caller attached state. Empty state objects leave `text` untouched.
 */
export function dvFormatAskWithState(text: string, state: Record<string, unknown>): string {
  const entries = Object.entries(state)
  if (entries.length === 0) return text
  const lines = entries.map(([key, value]) => `- ${formatStateEntryKey(key)}: ${formatStateEntryValue(value)}`)
  return `${text}\n\n[Context]\n${lines.join('\n')}`
}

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
