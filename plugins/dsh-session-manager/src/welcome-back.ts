/**
 * Welcome-back recap, idle compaction, and ghost-continuation support.
 *
 * Welcome-back reads persisted post-turn recaps instantaneously (0ms, zero cold
 * LLM calls on return). Ghost continuations reuse persisted post-turn lines or
 * join the in-flight warm-KV-cache post-turn job without firing a second call.
 * All automatic model work is restricted to human top-level sessions
 * (`!isSubagentSession`).
 */
import type { Context } from '@deepseek-ai/cordis'
import { SessionId as brandSessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionQueryEngine } from '@deepseek-ai/dsh-session-query'
import { isSubagentSession } from '@klarkxy/dsh-plugin-kit/contracts'
import {
  type ContinueSuggestRequest,
  type ContinueSuggestValue,
  type ResolvedConfig,
  type WelcomeBackCompactRequest,
  type WelcomeBackCompactValue,
  type WelcomeBackPrepareRequest,
  type WelcomeBackPrepareValue,
} from './contracts.ts'
import type { PostTurnJoinResult } from './post-turn.ts'
import type { GhostSuggestion, StoredRecap } from './storage.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Assistant-side durable activity: the moment the session last responded or worked. */
const RESPONSE_EVENTS = new Set(['assistant/message', 'tool/result', 'turn/end'])

export interface PresenceServices {
  readonly sessionQuery: SessionQueryEngine
  /** Live-agent registry; absence disables the running check (treated as not running). */
  agents?: { get(id: string): { status?: string } | undefined }
  /** Host session controller; required for compaction, forking, and prompting. */
  sessionController?: {
    resolveAgent(id: string): Promise<{ agent: unknown } | { error: { code: string } }>
    fork?(request: { sessionId: string; atSeq?: number }): Promise<{ sessionId?: string }>
    prompt?(request: {
      requestId: string
      sessionId: string
      mode: 'queue' | 'steer'
      content: readonly unknown[]
    }, signal?: AbortSignal): Promise<unknown>
    rename?(request: { sessionId: string; title: string }): Promise<unknown>
    attachment?(request: { sessionId: string; attachmentId: string }): Promise<unknown>
  }
  /** Host compaction implementation; required for compaction. */
  compaction?: {
    compactNow(agent: unknown, signal: AbortSignal): Promise<{ shadowedTokenCount?: number } | null>
  }
  /** Host workspace controller; retry uses it for best-effort sidebar placement, pin, and archive. */
  workspaceController?: {
    follow?(signal: AbortSignal): AsyncIterable<{
      type?: string
      value?: {
        items?: readonly { workspaceId?: string; sessionIds?: readonly string[] }[]
        pinnedSessionIds?: readonly string[]
      }
    }>
    insertSessionBefore?(request: { workspaceId: string; sessionId: string; beforeSessionId?: string }): Promise<unknown>
    pinSession?(request: { sessionId: string }): Promise<unknown>
    archiveSession?(request: { sessionId: string }): Promise<unknown>
  }
  /** Attachment byte reads; required when a resent prompt carries original files. */
  attachments?: {
    readFileStream(ref: { attachmentId: string; name: string; bytes: number }, signal: AbortSignal): AsyncIterable<Uint8Array>
  }
  /** Upload staging bound to the target session; required when a resent prompt carries files. */
  fileUploads?: {
    uploadStream(request: { sessionId: string; data: AsyncIterable<Uint8Array>; name: string; signal: AbortSignal }): Promise<unknown>
  }
}

/** Post-turn state and warm-cache coordination exposed to presence RPC endpoints. */
export interface PresenceModelHost {
  readonly signal: AbortSignal
  /** Persisted or in-memory post-turn recap for this session, if any. */
  readonly recap?: (sessionId: string) => StoredRecap | undefined
  /** Persisted or in-memory post-turn ghost suggestion for this session, if any. */
  readonly suggestion?: (sessionId: string) => GhostSuggestion | undefined
  /** Join an in-flight post-turn job for `(sessionId, seq)` without firing a second LLM call. */
  readonly awaitPending?: (sessionId: string, seq: number, signal: AbortSignal) => Promise<PostTurnJoinResult | undefined>
  /** Run (or join) one warm-cache suggestion side-call on an already-idle live session; returns null if cold. */
  readonly ensureSuggestion?: (sessionId: string, seq: number, signal: AbortSignal) => Promise<string | null>
}

export type PresenceErrorCode =
  | 'session-manager/invalid-request'
  | 'session-manager/not-found'
  | 'session-manager/busy'
  | 'session-manager/unavailable'
  | 'session-manager/compact-failed'
  | 'session-manager/failed'

export class PresenceError extends Error {
  override readonly name = 'PresenceError'
  constructor(readonly code: PresenceErrorCode, message: string) {
    super(message)
  }
}

function requiredSessionId(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new PresenceError('session-manager/invalid-request', 'sessionId must be a non-empty string')
  }
  return value
}

/**
 * The active-branch events of one observation, mirroring query.ts branchView:
 * a branch marker event OR a positive branchRevision both mean branched, and a
 * branched session without an activeEvents projection degrades to undefined
 * (never silently summarized from the full log with its abandoned branches).
 */
export function activeEventsOf(observation: {
  readonly events: readonly SessionEvent[]
  readonly activeEvents?: unknown
  readonly branchRevision?: unknown
}): readonly SessionEvent[] | undefined {
  // 'session/active-branch' is declared by the thread-management host, not the stock type union.
  const revision = typeof observation.branchRevision === 'number' ? observation.branchRevision : 0
  const branched = revision > 0
    || observation.events.some(event => (event as { type: string }).type === 'session/active-branch')
  if (!branched) return observation.events
  const active = observation.activeEvents
  return Array.isArray(active) ? active as readonly SessionEvent[] : undefined
}

/** Last assistant-side activity time; falls back to the last event, then the creation time. */
export function lastResponseTime(events: readonly SessionEvent[], createdAt: number): number {
  let responded = 0
  let latest = 0
  for (const event of events) {
    if (typeof event.time !== 'number') continue
    latest = Math.max(latest, event.time)
    if (RESPONSE_EVENTS.has(event.type)) responded = Math.max(responded, event.time)
  }
  return responded || latest || createdAt
}

/** Parse model JSON that may arrive fenced; undefined on any invalid shape. */
export function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim().replace(/^```(?:json|JSON)?\s*\n?/, '').replace(/\n?```\s*$/, '').trim()
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    return parsed as Record<string, unknown>
  } catch {
    return undefined
  }
}

/**
 * Prepare the welcome-back card instantaneously from persisted post-turn
 * recaps — zero cold LLM calls on return.
 */
export async function prepareWelcomeBack(
  services: PresenceServices,
  config: ResolvedConfig,
  models: PresenceModelHost | undefined,
  request: WelcomeBackPrepareRequest,
  signal: AbortSignal,
  now: () => number = Date.now,
): Promise<WelcomeBackPrepareValue> {
  const sessionId = requiredSessionId(request?.sessionId)
  const compactAvailable = services.compaction !== undefined && services.sessionController !== undefined
  // This threshold offers optional context choices, not a root-service
  // capability probe: preset-isolated /compact may exist only on the target.
  const compactWanted = config.compactMinutes > 0
  const recapWanted = config.recapMinutes > 0
  if (!compactWanted && !recapWanted) return { show: false }
  // A running session is neither idle nor compactable; never interrupt it with a dialog.
  if (services.agents?.get(sessionId)?.status === 'running') return { show: false }
  const observation = await services.sessionQuery.observeSession(brandSessionId(sessionId), {
    signal,
    projectionMode: 'none',
  })
  try {
    if (isSubagentSession({ header: observation.header })) return { show: false }
    const events = activeEventsOf(observation)
    if (events === undefined || events.length === 0) return { show: false }
    const lastResponseAt = lastResponseTime(events, observation.header.createdAt)
    // The client already answered for this exact activity mark.
    const known = typeof request.knownLastResponseAt === 'number' ? request.knownLastResponseAt : undefined
    if (known !== undefined && known === lastResponseAt) {
      return { show: false }
    }
    const idleMs = now() - lastResponseAt
    const compactSuggested = compactWanted && idleMs >= config.compactMinutes * 60_000
    if (!recapWanted || idleMs < config.recapMinutes * 60_000) {
      if (!compactSuggested) return { show: false }
      return {
        show: true,
        sessionId,
        lastResponseAt,
        idleMinutes: Math.floor(idleMs / 60_000),
        recap: null,
        compactSuggested,
        compactAvailable,
        compactMinutes: config.compactMinutes,
      }
    }
    const latestTurnEnd = [...events].reverse().find(event => event.type === 'turn/end')
    const stored = models?.recap?.(sessionId)
    const recap = latestTurnEnd !== undefined && stored?.seq === latestTurnEnd.seq
      ? stored.recap
      : null
    if (recap === null && !compactSuggested) return { show: false }
    return {
      show: true,
      sessionId,
      lastResponseAt,
      idleMinutes: Math.floor(idleMs / 60_000),
      recap,
      compactSuggested,
      compactAvailable,
      compactMinutes: config.compactMinutes,
    }
  } finally {
    observation[Symbol.dispose]()
  }
}

function isBusyFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const record = error as { name?: unknown; code?: unknown }
  return record.name === 'ManualCompactionError' && record.code === 'busy'
}

export async function compactSession(
  services: PresenceServices,
  request: WelcomeBackCompactRequest,
  signal: AbortSignal,
): Promise<WelcomeBackCompactValue> {
  const sessionId = requiredSessionId(request?.sessionId)
  // requestId is the idempotency key reserved for a future replay-safe compact
  // route; compactNow currently owns the durable compaction lock itself.
  if (typeof request?.requestId !== 'string' || !UUID.test(request.requestId)) {
    throw new PresenceError('session-manager/invalid-request', 'requestId must be a UUID')
  }
  // Intentional scope: this endpoint answers a deliberate button click, so the
  // subagent exclusion for automatic work does not apply; a running race is
  // fail-closed through ManualCompactionError('busy') below.
  const controller = services.sessionController
  const compaction = services.compaction
  if (controller === undefined || compaction === undefined) {
    throw new PresenceError('session-manager/unavailable', 'this runtime cannot compact a session')
  }
  const resolved = await controller.resolveAgent(brandSessionId(sessionId))
  if ('error' in resolved) {
    if (resolved.error.code === 'session/agent-busy' || resolved.error.code === 'session/writer-held') {
      return { compacted: false, reason: 'busy' }
    }
    throw new PresenceError('session-manager/not-found', 'the session is not available')
  }
  try {
    const result = await compaction.compactNow(resolved.agent, signal)
    if (result === null) return { compacted: false, reason: 'nothing' }
    return {
      compacted: true,
      shadowedTokens: typeof result.shadowedTokenCount === 'number' ? result.shadowedTokenCount : null,
    }
  } catch (error) {
    if (isBusyFailure(error)) return { compacted: false, reason: 'busy' }
    if (signal.aborted) throw error
    const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'unknown'
    throw new PresenceError('session-manager/compact-failed', code)
  }
}

/**
 * Ghost-continuation text: fixed mode uses the configured text; auto mode reads
 * the persisted post-turn suggestion for `latestTurn.seq`, joins an in-flight
 * post-turn side-call if one is running, or triggers one warm-cache side-call
 * when the live session is warm (returning null if cold).
 */
export async function suggestContinuation(
  services: PresenceServices,
  config: ResolvedConfig,
  models: PresenceModelHost | undefined,
  request: ContinueSuggestRequest,
  signal: AbortSignal,
): Promise<ContinueSuggestValue> {
  signal = models === undefined ? signal : AbortSignal.any([signal, models.signal])
  signal.throwIfAborted()
  const sessionId = requiredSessionId(request?.sessionId)
  const knownSeq = request?.knownSeq
  if (knownSeq !== undefined && (!Number.isSafeInteger(knownSeq) || knownSeq < 0)) {
    throw new PresenceError('session-manager/invalid-request', 'knownSeq must be a non-negative integer')
  }
  const observation = await services.sessionQuery.observeSession(brandSessionId(sessionId), {
    signal,
    projectionMode: 'none',
  })
  try {
    signal.throwIfAborted()
    if (isSubagentSession({ header: observation.header })) return { text: null }
    const events = activeEventsOf(observation)
    if (events === undefined || events.length === 0) return { text: null, pending: true }
    const latestTurn = [...events].reverse().find(event => event.type === 'turn/start' || event.type === 'turn/end')
    // The latest turn must already be closed. A new turn/start after an older
    // turn/end is still in progress, so the previous line stays hidden.
    if (latestTurn?.type !== 'turn/end') return { text: null, pending: true }
    const seq = latestTurn.seq
    if (config.continueMode !== 'auto') {
      return config.continueText === '' ? { text: null, seq, fallback: true } : { text: config.continueText, seq }
    }
    const stored = models?.suggestion?.(sessionId)
    if (stored?.seq === seq) return { text: stored.text, seq }
    let joined: PostTurnJoinResult | undefined
    try {
      joined = await models?.awaitPending?.(sessionId, seq, signal)
    } catch (error) {
      // Request or owner cancellation propagates; a background job replaced by
      // newer session activity degrades cleanly instead of failing the RPC.
      if (signal.aborted) throw error
      return { text: null, pending: true }
    }
    signal.throwIfAborted()
    if (joined !== undefined) {
      if (joined.continued) return { text: null, pending: true }
      if (joined.suggestion !== undefined) return { text: joined.suggestion, seq }
      const refreshed = models?.suggestion?.(sessionId)
      if (refreshed?.seq === seq) return { text: refreshed.text, seq }
    }
    const ensured = await models?.ensureSuggestion?.(sessionId, seq, signal)
    signal.throwIfAborted()
    return { text: ensured ?? null, seq }
  } finally {
    observation[Symbol.dispose]()
  }
}

/** Request-time service resolution keeps optional services soft dependencies. */
export function presenceServices(ctx: Context, sessionQuery: SessionQueryEngine): PresenceServices {
  const get = (ctx as { get?: (name: string) => unknown }).get
  const optional = (key: string) => (typeof get === 'function' ? get.call(ctx, key) : undefined)
  const agents = optional('agents') as PresenceServices['agents']
  const sessionController = optional('sessionController') as PresenceServices['sessionController']
  const compaction = optional('compaction') as PresenceServices['compaction']
  const workspaceController = optional('workspaceController') as PresenceServices['workspaceController']
  const attachments = optional('attachments') as PresenceServices['attachments']
  const fileUploads = optional('fileUploads') as PresenceServices['fileUploads']
  return {
    sessionQuery,
    ...(agents === undefined ? {} : { agents }),
    ...(sessionController === undefined ? {} : { sessionController }),
    ...(compaction === undefined ? {} : { compaction }),
    ...(workspaceController === undefined ? {} : { workspaceController }),
    ...(attachments === undefined ? {} : { attachments }),
    ...(fileUploads === undefined ? {} : { fileUploads }),
  }
}
