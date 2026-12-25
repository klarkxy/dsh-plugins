/**
 * Presence feature configuration over the host configEditor: the cordis plugin
 * config stays the single source of truth (YAML edits keep working), and the
 * settings page edits it through the normal Loader reconcile path.
 */
import type { Context } from '@deepseek-ai/cordis'
import {
  AUTO_CONTINUE_MODES,
  CONTINUE_MODES,
  MAX_AUTO_CONTINUE_MAX,
  MAX_CONTINUE_TEXT_CHARS,
  MAX_IDLE_MINUTES,
  MIN_AUTO_CONTINUE_MAX,
  PLUGIN_NAME,
  type AutoContinueMode,
  type ConfigPatch,
  type ConfigView,
  type ContinueMode,
  type ResolvedConfig,
} from './contracts.ts'
import { PresenceError } from './welcome-back.ts'

/** Narrow face of the host configEditor service (optional, browser hosts have it). */
export interface ConfigEditorLike {
  entries(): { options?: { name?: unknown } }[]
  edit(
    entry: unknown,
    change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<void>
}

export function readPresenceConfig(config: ResolvedConfig): ConfigView {
  return {
    recapMinutes: config.recapMinutes,
    compactMinutes: config.compactMinutes,
    continueText: config.continueText,
    continueMode: config.continueMode,
    autoContinueMode: config.autoContinueMode,
    autoContinueMax: config.autoContinueMax,
    allowSelfFork: config.allowSelfFork,
  }
}

function flag(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') {
    throw new PresenceError('session-manager/invalid-request', `${name} must be a boolean`)
  }
  return value
}

function minutes(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_IDLE_MINUTES) {
    throw new PresenceError('session-manager/invalid-request', `${name} must be an integer from 0 to ${MAX_IDLE_MINUTES}`)
  }
  return value
}

function continueText(value: unknown): string {
  if (typeof value !== 'string') throw new PresenceError('session-manager/invalid-request', 'continueText must be a string')
  const trimmed = value.trim()
  if (Array.from(trimmed).length > MAX_CONTINUE_TEXT_CHARS) {
    throw new PresenceError('session-manager/invalid-request', `continueText must be at most ${MAX_CONTINUE_TEXT_CHARS} characters`)
  }
  return trimmed
}

function continueMode(value: unknown): ContinueMode {
  if (typeof value !== 'string' || !CONTINUE_MODES.includes(value as ContinueMode)) {
    throw new PresenceError('session-manager/invalid-request', `continueMode must be one of ${CONTINUE_MODES.join(', ')}`)
  }
  return value as ContinueMode
}

function autoContinueMode(value: unknown): AutoContinueMode {
  if (typeof value !== 'string' || !AUTO_CONTINUE_MODES.includes(value as AutoContinueMode)) {
    throw new PresenceError('session-manager/invalid-request', `autoContinueMode must be one of ${AUTO_CONTINUE_MODES.join(', ')}`)
  }
  return value as AutoContinueMode
}

function autoContinueMax(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < MIN_AUTO_CONTINUE_MAX || value > MAX_AUTO_CONTINUE_MAX) {
    throw new PresenceError('session-manager/invalid-request', `autoContinueMax must be an integer from ${MIN_AUTO_CONTINUE_MAX} to ${MAX_AUTO_CONTINUE_MAX}`)
  }
  return value
}

/** Validate a raw patch into the exact override keys allowed to persist. */
export function sanitizeConfigPatch(patch: unknown): ConfigPatch {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new PresenceError('session-manager/invalid-request', 'config patch must be an object')
  }
  const record = patch as Record<string, unknown>
  const next: { -readonly [K in keyof ConfigPatch]: ConfigPatch[K] } = {}
  for (const key of Object.keys(record)) {
    if (key === 'recapMinutes' || key === 'compactMinutes') next[key] = minutes(record[key], key)
    else if (key === 'continueText') next.continueText = continueText(record[key])
    else if (key === 'continueMode') next.continueMode = continueMode(record[key])
    else if (key === 'autoContinueMode') next.autoContinueMode = autoContinueMode(record[key])
    else if (key === 'autoContinueMax') next.autoContinueMax = autoContinueMax(record[key])
    else if (key === 'allowSelfFork') next.allowSelfFork = flag(record[key], key)
    else throw new PresenceError('session-manager/invalid-request', `unknown config key: ${key}`)
  }
  return next
}

/**
 * Persist a validated patch through the host config editor, which restarts this
 * plugin with the new config — the in-flight RPC response may fall away with
 * the old fiber, and the client confirms the write by re-reading.
 */
export async function writePresenceConfig(
  root: Context,
  config: ResolvedConfig,
  patch: unknown,
  signal?: AbortSignal,
): Promise<ConfigView> {
  // Validate before capability checks: a malformed patch is rejected either way.
  const next = sanitizeConfigPatch(patch)
  signal?.throwIfAborted()
  if (Object.keys(next).length > 0) {
    const editor = root.get('configEditor') as ConfigEditorLike | undefined
    if (editor === undefined) throw new PresenceError('session-manager/unavailable', 'this runtime cannot edit plugin configuration')
    const entry = editor.entries().find(row => row?.options?.name === PLUGIN_NAME)
    if (entry === undefined) throw new PresenceError('session-manager/unavailable', 'the session manager entry is not editable')
    await editor.edit(entry, current => ({ ...current, ...next }))
  }
  return readPresenceConfig({ ...config, ...next })
}
