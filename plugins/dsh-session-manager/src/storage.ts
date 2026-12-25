import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import {
  MAX_AUTO_CONTINUE_MAX,
  MIN_AUTO_CONTINUE_MAX,
  type AutoContinueMode,
  type RecapPayload,
} from './contracts.ts'

export const SETTINGS_KEY = 'current'

const modelRouteSchema = z.object({
  provider: z.string(),
  model: z.string(),
  reasoningEffort: z.string().optional(),
}).strict()

const suggestionSchema = z.object({
  seq: z.number().int().nonnegative(),
  text: z.string().nullable(),
  /**
   * Fingerprint of the generation inputs (resolved model route + stable
   * material). Rows written before the fingerprint existed carry no key and
   * never match, so an old line regenerates once instead of being served
   * against a different model or material.
   */
  key: z.string().optional(),
}).strict()

const recapPayloadSchema = z.object({
  summary: z.string(),
  progress: z.string(),
  nextStep: z.string(),
}).strict()

const storedRecapSchema = z.object({
  seq: z.number().int().nonnegative(),
  recap: recapPayloadSchema.nullable(),
}).strict()

/**
 * Legacy per-feature model route columns (`model`, `ghostModel`, `judgeModel`,
 * `handoffModel`) remain optional and nullable so existing user storage domains
 * open cleanly without schema validation errors after model pickers are removed.
 */
export const presenceSettingsSchema = z.object({
  revision: z.number().int().nonnegative(),
  model: modelRouteSchema.nullable().optional(),
  ghostModel: modelRouteSchema.nullable().optional(),
  judgeModel: modelRouteSchema.nullable().optional(),
  handoffModel: modelRouteSchema.nullable().optional(),
  suggestions: z.record(z.string(), suggestionSchema).optional(),
  recaps: z.record(z.string(), storedRecapSchema).optional(),
}).strict()

export interface GhostSuggestion {
  readonly seq: number
  /** Null is a settled failure or empty result for this cut. */
  readonly text: string | null
  /** Optional legacy fingerprint retained for backwards compatibility. */
  readonly key?: string
}

export interface StoredRecap {
  readonly seq: number
  /** Null is a settled empty/failed recap for this cut. */
  readonly recap: RecapPayload | null
}

export interface PresenceSettings {
  readonly revision: number
  /** One generated ghost line per human session, keyed by session id. */
  readonly suggestions: Readonly<Record<string, GhostSuggestion>>
  /** One post-turn welcome-back recap per human session, keyed by session id. */
  readonly recaps: Readonly<Record<string, StoredRecap>>
}

const autoContinueSchema = z.object({
  mode: z.enum(['off', 'cautious', 'bold']),
  max: z.number().int().min(MIN_AUTO_CONTINUE_MAX).max(MAX_AUTO_CONTINUE_MAX),
  revision: z.number().int().min(1),
}).strict()

/** The locked per-session auto-continue choice; keyed by session id. */
export interface SessionAutoContinue {
  readonly mode: AutoContinueMode
  readonly max: number
  readonly revision: number
}

/** Key of the single remembered new-session auto-continue choice. */
export const AUTO_CONTINUE_RECENT_KEY = 'global'

const autoContinueRecentSchema = z.object({
  mode: z.enum(['off', 'cautious', 'bold']),
}).strict()

/**
 * The last successful creation-page mode, kept separate from the configured
 * `autoContinueMode` default so the chip remembers the user's latest pick
 * without rewriting the setting. `max` is never remembered: the configured
 * limit is per-run policy, not part of the per-session choice.
 */
export interface AutoContinueRecent {
  readonly mode: AutoContinueMode
}

export const presenceDomain = defineDomain({
  name: 'dsh_editor_session_manager',
  version: 1,
  tables: {
    settings: domainTable<string, {
      revision: number
      model?: { provider: string; model: string; reasoningEffort?: string } | null
      ghostModel?: { provider: string; model: string; reasoningEffort?: string } | null
      judgeModel?: { provider: string; model: string; reasoningEffort?: string } | null
      handoffModel?: { provider: string; model: string; reasoningEffort?: string } | null
      suggestions?: Record<string, { seq: number; text: string | null; key?: string }>
      recaps?: Record<string, { seq: number; recap: { summary: string; progress: string; nextStep: string } | null }>
    }>(presenceSettingsSchema),
    auto_continue: domainTable<string, SessionAutoContinue>(autoContinueSchema),
    auto_continue_recent: domainTable<string, AutoContinueRecent>(autoContinueRecentSchema),
  },
})

/** A missing or unreadable session row reads as "no record": off, revision 0. */
export function parseAutoContinue(value: unknown): SessionAutoContinue | undefined {
  const parsed = autoContinueSchema.safeParse(value)
  if (!parsed.success) return undefined
  return { mode: parsed.data.mode, max: parsed.data.max, revision: parsed.data.revision }
}

/** A missing or unreadable recent row reads as "no remembered choice". */
export function parseAutoContinueRecent(value: unknown): AutoContinueRecent | undefined {
  const parsed = autoContinueRecentSchema.safeParse(value)
  return parsed.success ? { mode: parsed.data.mode } : undefined
}

/** Malformed rows collapse to a fresh default instead of blocking the settings page. */
export function parsePresenceSettings(value: unknown): PresenceSettings | undefined {
  const parsed = presenceSettingsSchema.safeParse(value)
  if (!parsed.success) return undefined
  const suggestions: Record<string, GhostSuggestion> = {}
  for (const [sessionId, suggestion] of Object.entries(parsed.data.suggestions ?? {})) {
    if (sessionId.trim() === '') continue
    suggestions[sessionId] = {
      seq: suggestion.seq,
      text: suggestion.text,
      ...suggestion.key === undefined ? {} : { key: suggestion.key },
    }
  }
  const recaps: Record<string, StoredRecap> = {}
  for (const [sessionId, stored] of Object.entries(parsed.data.recaps ?? {})) {
    if (sessionId.trim() === '') continue
    recaps[sessionId] = {
      seq: stored.seq,
      recap: stored.recap === null ? null : {
        summary: stored.recap.summary,
        progress: stored.recap.progress,
        nextStep: stored.recap.nextStep,
      },
    }
  }
  return {
    revision: parsed.data.revision,
    suggestions,
    recaps,
  }
}
