/**
 * Unified post-turn main-model warm-KV-cache side-call runner.
 *
 * Triggered on `session/event` (`turn/end` with `completed` or `max-tokens`)
 * for human top-level sessions ONLY (`!isSubagentSession`). Computes up to
 * three post-turn outputs — auto-continue judge verdict, empty-composer ghost
 * suggestion, and welcome-back recap — in ONE single `ctx.llm.stream()` call
 * that replays the live session's exact `requestHeader().config` (including
 * `reasoningEffort`), `tools`, `deriveMessages()`, and `toolHistory()` without
 * appending to the session log, reusing the provider's warm KV prefix cache.
 */
import {
  BlockAssembler,
  createUserMessage,
  type GenerateOptions,
  type Message,
  type ReasoningEffortId,
  type StreamChunk,
  type ToolHistory,
  type ToolSchema,
  type UserMessage,
} from '@deepseek-ai/dsh-llm'
import { SessionId as brandSessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import { isSubagentSession } from '@klarkxy/dsh-plugin-kit/contracts'
import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/log-shared'
import type { AutoContinueService } from './auto-continue.ts'
import {
  AUTO_CONTINUE_KIND,
  BOLD_STANCE,
  CAUTIOUS_STANCE,
  composeContinuation,
  lastHumanRequestText,
  parseVerdictRecord,
  preJudge,
  type JudgeVerdict,
} from './auto-judge.ts'
import {
  MAX_RECAP_SECTION_CHARS,
  type AutoContinueMode,
  type RecapPayload,
  type ResolvedConfig,
} from './contracts.ts'
import type { GhostSuggestion, StoredRecap } from './storage.ts'
import { activeEventsOf, parseJsonObject } from './welcome-back.ts'

const MAX_MEMORY_ENTRIES = 200

function abortError(message = 'Post-turn side-call aborted'): Error {
  return Object.assign(new Error(message), { name: 'AbortError' })
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function capPoints(text: string, cap: number): string {
  const points = Array.from(text)
  return points.length <= cap ? text : points.slice(0, cap).join('')
}

function setBounded<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > MAX_MEMORY_ENTRIES) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

export interface PostTurnSessionLike {
  readonly id: string
  readonly header?: unknown
  requestHeader?(): {
    readonly config?: {
      readonly provider?: string
      readonly model?: string
      readonly reasoningEffort?: ReasoningEffortId
      readonly temperature?: number
      readonly maxTokens?: number
      readonly stop?: readonly string[]
    }
    readonly tools?: readonly ToolSchema[]
  } | undefined
  deriveMessages?(): readonly Message[]
  toolHistory?(): ToolHistory
}

export interface PostTurnAgentLike {
  readonly id: string
  readonly session?: PostTurnSessionLike
  followup?(message: UserMessage): void
}

export interface PostTurnObservationLike {
  readonly header?: unknown
  readonly events: readonly SessionEvent[]
  readonly activeEvents?: unknown
  readonly branchRevision?: unknown
  [Symbol.dispose](): void
}

export interface PostTurnLlmLike {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
}

export interface PostTurnStorageLike {
  readonly signal: AbortSignal
  suggestion(sessionId: string): GhostSuggestion | undefined
  recap(sessionId: string): StoredRecap | undefined
  rememberPostTurn(
    sessionId: string,
    seq: number,
    payload: {
      readonly suggestion?: string | null
      readonly recap?: RecapPayload | null
    },
    signal?: AbortSignal,
  ): Promise<void>
}

export interface PostTurnRunnerDeps {
  readonly service: () => AutoContinueService | undefined
  readonly config: () => ResolvedConfig
  readonly llm: () => { readonly service: PostTurnLlmLike; readonly signal: AbortSignal } | undefined
  readonly storage: () => PostTurnStorageLike | undefined
  readonly agents: { get(id: string): PostTurnAgentLike | undefined }
  readonly sessions: { flush(session: unknown): Promise<unknown> }
  readonly sessionQuery: {
    observeSession(id: string, options: { signal?: AbortSignal; projectionMode?: string }): Promise<PostTurnObservationLike>
  }
  readonly isSubagent?: (session: unknown) => boolean
  readonly logger?: PluginLogger
  readonly log?: {
    debug?(message: string): void
    warn?(message: string): void
  }
}

export interface PostTurnPromptRequest {
  readonly wantJudge: boolean
  readonly judgeMode?: Exclude<AutoContinueMode, 'off'>
  readonly judgeCount?: number
  readonly judgeMax?: number
  readonly wantSuggestion: boolean
  readonly wantRecap: boolean
}

export interface PostTurnParsed {
  readonly judge?: JudgeVerdict
  readonly suggestion?: string | null
  readonly recap?: RecapPayload | null
}

export interface PostTurnJoinResult {
  readonly seq: number
  readonly continued: boolean
  readonly suggestion?: string | null
  readonly recap?: RecapPayload | null
}

/**
 * Build the single trailing user instruction appended after the conversation's
 * derived messages. Requests ONLY the enabled fields and instructs the model
 * not to call any tool.
 */
export function buildPostTurnInstruction(request: PostTurnPromptRequest): string {
  const keys: string[] = []
  const sections: string[] = []

  if (request.wantJudge) {
    keys.push('judge')
    const mode = request.judgeMode ?? 'cautious'
    const stance = mode === 'bold' ? BOLD_STANCE : CAUTIOUS_STANCE
    const used = request.judgeCount ?? 0
    const limit = request.judgeMax ?? 3
    sections.push([
      '- "judge": object with keys "verdict", "reason", "prompt" evaluating whether autonomous work remains after the turn that just ended (auto-continues used so far: ' + `${used}/${limit}` + ').',
      '  Verdict choices:',
      '  - "done": the user request is satisfied or answered completely.',
      '  - "needs_user": progress requires human input (choosing between materially different directions, supplying missing facts or credentials, approving a destructive/irreversible/paid/external action, or resolving an environment block).',
      '  - "continue": concrete autonomous steps remain (open todo items, a stated next step left unexecuted, promised verification still unrun, a partial deliverable, or an early pause for length/context).',
      `  ${stance}`,
      '  "reason": one concise clause (<=60 chars, in the user\'s dominant language) naming the specific evidence.',
      '  "prompt": for "continue" or "choose", 1-2 direct sentences (in the user\'s dominant language) instructing the next step; for "done" or "needs_user", "".',
    ].join('\n'))
  }

  if (request.wantSuggestion) {
    keys.push('suggestion')
    sections.push(
      '- "suggestion": one short single-line plain, unquoted user message most natural for the user to send next to continue the task, written in the user\'s dominant language (or "" if no natural follow-up applies).',
    )
  }

  if (request.wantRecap) {
    keys.push('recap')
    sections.push([
      '- "recap": object with exact string keys "summary" (what the conversation is working on), "progress" (completed work so far), and "nextStep" (most likely next step, or "" if unclear).',
      '  Write in the user\'s dominant language, keep each field under 300 characters, and ground every statement strictly in the conversation above.',
    ].join('\n'))
  }

  return [
    '[Internal post-turn side-query — do NOT call any tool and do NOT continue the conversation. Reply with ONE raw JSON object only (no markdown fences, no commentary) containing ONLY the requested top-level key(s) below.]',
    '',
    ...sections,
    '',
    `Output ONLY valid JSON with exact top-level key(s): ${keys.map(key => `"${key}"`).join(', ')}. Do NOT call any tool.`,
  ].join('\n')
}

/** Parse one unified post-turn JSON reply into only the requested fields. */
export function parsePostTurnResponse(text: string, request: PostTurnPromptRequest): PostTurnParsed {
  const record = parseJsonObject(text)
  if (record === undefined) return {}
  let judge: JudgeVerdict | undefined
  if (request.wantJudge) {
    const rawJudge = record.judge
    if (rawJudge && typeof rawJudge === 'object' && !Array.isArray(rawJudge)) {
      judge = parseVerdictRecord(rawJudge as Record<string, unknown>, request.judgeMode ?? 'cautious')
    }
  }
  let suggestion: string | null | undefined
  if (request.wantSuggestion) {
    if (typeof record.suggestion === 'string') {
      const line = record.suggestion.trim().split('\n', 1)[0]?.trim() ?? ''
      suggestion = line === '' ? null : line
    } else {
      suggestion = null
    }
  }
  let recap: RecapPayload | null | undefined
  if (request.wantRecap) {
    const rawRecap = record.recap
    if (rawRecap && typeof rawRecap === 'object' && !Array.isArray(rawRecap)) {
      const obj = rawRecap as Record<string, unknown>
      const summary = typeof obj.summary === 'string' ? obj.summary.trim() : ''
      recap = summary === '' ? null : {
        summary: capPoints(summary, MAX_RECAP_SECTION_CHARS),
        progress: capPoints(typeof obj.progress === 'string' ? obj.progress.trim() : '', MAX_RECAP_SECTION_CHARS),
        nextStep: capPoints(typeof obj.nextStep === 'string' ? obj.nextStep.trim() : '', MAX_RECAP_SECTION_CHARS),
      }
    } else {
      recap = null
    }
  }
  return {
    ...(judge === undefined ? {} : { judge }),
    ...(suggestion === undefined ? {} : { suggestion }),
    ...(recap === undefined ? {} : { recap }),
  }
}

/** Guard against sending a user turn while any prior tool-call lacks a matching tool result. */
function hasUnansweredToolCall(messages: readonly Message[]): boolean {
  const pending = new Set<string>()
  for (const message of messages) {
    if (message.role === 'assistant' && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (block?.type === 'tool-call' && typeof block.id === 'string') pending.add(block.id)
      }
    } else if (message.role === 'tool' && typeof (message as { toolCallId?: unknown }).toolCallId === 'string') {
      pending.delete((message as { toolCallId: string }).toolCallId)
    }
  }
  return pending.size > 0
}

function readWarmPrefix(session: PostTurnSessionLike): {
  readonly config: {
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: ReasoningEffortId
    readonly temperature?: number
    readonly maxTokens?: number
    readonly stop?: readonly string[]
  }
  readonly tools?: readonly ToolSchema[]
  readonly messages: readonly Message[]
  readonly toolHistory?: ToolHistory
} | undefined {
  const header = session.requestHeader?.()
  const config = header?.config
  if (typeof config?.provider !== 'string' || config.provider.trim() === ''
    || typeof config?.model !== 'string' || config.model.trim() === '') {
    return undefined
  }
  const messages = session.deriveMessages?.()
  if (!Array.isArray(messages) || messages.length === 0) return undefined
  if (hasUnansweredToolCall(messages)) return undefined
  const toolHistory = session.toolHistory?.()
  return {
    config: {
      provider: config.provider,
      model: config.model,
      ...(config.reasoningEffort !== undefined ? { reasoningEffort: config.reasoningEffort } : {}),
      ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
      ...(config.maxTokens !== undefined ? { maxTokens: config.maxTokens } : {}),
      ...(config.stop !== undefined ? { stop: config.stop } : {}),
    },
    ...(header?.tools !== undefined ? { tools: header.tools } : {}),
    messages,
    ...(toolHistory !== undefined ? { toolHistory } : {}),
  }
}

async function readStreamText(
  stream: AsyncIterable<StreamChunk>,
  signal: AbortSignal,
): Promise<{ readonly text: string | undefined; readonly usage?: { readonly inputTokens: number; readonly outputTokens: number; readonly cacheReadTokens?: number; readonly cacheWriteTokens?: number } }> {
  const assembler = new BlockAssembler()
  const iterator = stream[Symbol.asyncIterator]()
  try {
    while (!signal.aborted) {
      const next = await iterator.next()
      if (next.done) break
      assembler.push(next.value)
    }
  } finally {
    await iterator.return?.()
  }
  if (signal.aborted || assembler.finish.kind === 'aborted') {
    throw abortError()
  }
  if (assembler.finish.kind === 'error') {
    throw new Error(assembler.finish.failure.message || 'post-turn LLM call failed')
  }
  if (assembler.finish.kind === 'tool-calls' || assembler.blocks().some(block => block.type === 'tool-call')) {
    return { text: undefined, ...(assembler.usage === undefined ? {} : { usage: assembler.usage }) }
  }
  if (assembler.finish.kind !== 'stop' && assembler.finish.kind !== 'max-tokens') {
    return { text: undefined, ...(assembler.usage === undefined ? {} : { usage: assembler.usage }) }
  }
  const text = assembler.blocks()
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map(block => block.text)
    .join('')
  return { text, ...(assembler.usage === undefined ? {} : { usage: assembler.usage }) }
}

interface InflightJob {
  readonly seq: number
  readonly controller: AbortController
  readonly done: Promise<PostTurnJoinResult>
  readonly onDemand: boolean
  waiters: number
}

export class PostTurnRunner {
  private readonly deps: PostTurnRunnerDeps
  private readonly inflight = new Map<string, InflightJob>()
  private readonly memorySuggestions = new Map<string, GhostSuggestion>()
  private readonly memoryRecaps = new Map<string, StoredRecap>()
  private readonly lifetime = new AbortController()
  private disposed = false

  constructor(deps: PostTurnRunnerDeps) {
    this.deps = deps
  }

  get signal(): AbortSignal {
    return this.lifetime.signal
  }

  cachedSuggestion(sessionId: string): GhostSuggestion | undefined {
    return this.memorySuggestions.get(sessionId)
  }

  cachedRecap(sessionId: string): StoredRecap | undefined {
    return this.memoryRecaps.get(sessionId)
  }

  /** `session/event` listener: runs post-turn fan-out on completed/max-tokens turns, aborts on newer input. */
  readonly onSessionEvent = (session: { id: string }, event: SessionEvent): void => {
    if (event.type === 'turn/end') {
      const kind = (event.data as { reason?: { kind?: unknown } } | undefined)?.reason?.kind
      if (kind === 'completed' || kind === 'max-tokens') {
        this.startTurnEnd(session.id, event)
      } else {
        this.abort(session.id)
      }
    } else if (event.type === 'turn/start' || event.type === 'user/message') {
      this.abort(session.id)
    }
  }

  /** `agent/disposed` listener payload. */
  readonly onAgentDisposed = (payload: { agent?: { id?: string; session?: { id?: string } } }): void => {
    const id = payload.agent?.id ?? payload.agent?.session?.id
    if (typeof id === 'string') this.abort(id)
  }

  /** Join an in-flight post-turn job for `(sessionId, seq)` without firing a second LLM call. */
  async awaitPending(
    sessionId: string,
    seq: number,
    signal: AbortSignal,
  ): Promise<PostTurnJoinResult | undefined> {
    signal.throwIfAborted()
    const entry = this.inflight.get(sessionId)
    if (entry === undefined || entry.seq !== seq) return undefined
    return await this.joinEntry(sessionId, entry, signal)
  }

  /**
   * Ensure a suggestion exists for an already-idle session (for example when
   * switching `continueMode` from `fixed` to `auto`). Joins any in-flight job
   * for `(sessionId, seq)`; otherwise runs ONE warm-cache side-call if the live
   * agent is warm, or returns `null` if the session is cold.
   */
  async ensureSuggestion(
    sessionId: string,
    seq: number,
    signal: AbortSignal,
  ): Promise<string | null> {
    signal.throwIfAborted()
    if (this.disposed) throw abortError('Post-turn runner disposed')
    const existing = this.inflight.get(sessionId)
    if (existing !== undefined) {
      if (existing.seq === seq) {
        const joined = await this.joinEntry(sessionId, existing, signal)
        return joined.continued ? null : (joined.suggestion ?? null)
      }
      // Never abort a newer turn's in-flight job on behalf of an older snapshot.
      if (existing.seq > seq) return null
    }
    const subagent = this.deps.isSubagent ?? isSubagentSession
    const live = this.deps.agents.get(sessionId)
    if (live?.session === undefined || subagent(live.session)) return null
    const llmRef = this.deps.llm()
    if (llmRef === undefined) return null
    // Re-confirm the active branch is still idle at this exact cut before starting on-demand work.
    const observed = await this.observe(sessionId, signal)
    if (observed === undefined || subagent({ header: observed.header })) return null
    const latestTurn = [...observed.events].reverse().find(event => event.type === 'turn/start' || event.type === 'turn/end')
    if (latestTurn?.type !== 'turn/end' || latestTurn.seq !== seq) return null
    // Re-check in-flight after the async observation yield.
    const afterObserve = this.inflight.get(sessionId)
    if (afterObserve !== undefined) {
      if (afterObserve.seq === seq) {
        const joined = await this.joinEntry(sessionId, afterObserve, signal)
        return joined.continued ? null : (joined.suggestion ?? null)
      }
      if (afterObserve.seq > seq) return null
    }
    const prefix = readWarmPrefix(live.session)
    if (prefix === undefined) return null
    const config = this.deps.config()
    const storage = this.deps.storage()
    const existingRecap = storage?.recap(sessionId) ?? this.memoryRecaps.get(sessionId)
    const wantRecap = config.recapMinutes > 0 && existingRecap?.seq !== seq

    this.abort(sessionId)
    const controller = new AbortController()
    const entry: InflightJob = {
      seq,
      controller,
      onDemand: true,
      waiters: 0,
      done: Promise.resolve({ seq, continued: false }),
    }
    const work = this.runOnDemand(sessionId, seq, live.session, prefix, llmRef, storage, wantRecap, controller.signal)
      .finally(() => {
        if (this.inflight.get(sessionId) === entry) this.inflight.delete(sessionId)
      })
    // Prevent unhandled rejections if every waiter detaches before work settles.
    work.catch(() => {})
    ;(entry as { done: Promise<PostTurnJoinResult> }).done = work
    this.inflight.set(sessionId, entry)
    const joined = await this.joinEntry(sessionId, entry, signal)
    return joined.suggestion ?? null
  }

  private async joinEntry(
    sessionId: string,
    entry: InflightJob,
    signal: AbortSignal,
  ): Promise<PostTurnJoinResult> {
    signal.throwIfAborted()
    entry.waiters += 1
    let onAbort: (() => void) | undefined
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(abortError())
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      return await Promise.race([entry.done, cancelled])
    } finally {
      if (onAbort !== undefined) signal.removeEventListener('abort', onAbort)
      entry.waiters -= 1
      if (entry.onDemand && entry.waiters === 0) {
        if (this.inflight.get(sessionId) === entry) this.inflight.delete(sessionId)
        entry.controller.abort()
      }
    }
  }

  private abort(sessionId: string): void {
    const entry = this.inflight.get(sessionId)
    if (entry !== undefined) {
      this.inflight.delete(sessionId)
      entry.controller.abort()
    }
  }

  private startTurnEnd(sessionId: string, turnEnd: SessionEvent): void {
    if (this.disposed) return
    this.abort(sessionId)
    const controller = new AbortController()
    const entry: InflightJob = {
      seq: turnEnd.seq,
      controller,
      onDemand: false,
      waiters: 0,
      done: Promise.resolve({ seq: turnEnd.seq, continued: false }),
    }
    const work = this.evaluateTurnEnd(sessionId, turnEnd, controller.signal)
      .finally(() => {
        if (this.inflight.get(sessionId) === entry) this.inflight.delete(sessionId)
      })
    work.catch(error => {
      if (!controller.signal.aborted && !isAbortError(error)) {
        this.deps.log?.warn?.(`session-manager: post-turn failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
    ;(entry as { done: Promise<PostTurnJoinResult> }).done = work
    this.inflight.set(sessionId, entry)
  }

  private async evaluateTurnEnd(
    sessionId: string,
    turnEnd: SessionEvent,
    jobSignal: AbortSignal,
  ): Promise<PostTurnJoinResult> {
    const seq = turnEnd.seq
    const subagent = this.deps.isSubagent ?? isSubagentSession
    const live = this.deps.agents.get(sessionId)
    if (live?.session === undefined || subagent(live.session)) {
      return { seq, continued: false }
    }

    const config = this.deps.config()
    const service = this.deps.service()
    const record = service?.record(sessionId)
    const autoEnabled = record !== undefined && record.mode !== 'off'
    const wantSuggestion = config.continueMode === 'auto'
    const wantRecap = config.recapMinutes > 0

    // Short-circuit: if no post-turn feature is active, perform 0 observations and 0 LLM calls.
    if (!autoEnabled && !wantSuggestion && !wantRecap) {
      return { seq, continued: false }
    }

    let wantJudge = false
    let judgeCount = 0
    let lastHumanRequest = ''
    if (autoEnabled && record !== undefined) {
      const observed = await this.observe(sessionId, jobSignal)
      if (observed === undefined) return { seq, continued: false }
      if (subagent({ header: observed.header })) return { seq, continued: false }
      const decision = preJudge(observed.events, turnEnd, record)
      if (decision.action === 'judge') {
        wantJudge = true
        judgeCount = decision.count
        lastHumanRequest = lastHumanRequestText(observed.events)
      } else {
        this.deps.log?.debug?.(`session-manager: auto-continue skipped (${decision.reason})`)
      }
    }

    if (!wantJudge && !wantSuggestion && !wantRecap) {
      return { seq, continued: false }
    }

    const llmRef = this.deps.llm()
    if (llmRef === undefined) return { seq, continued: false }

    const prefix = readWarmPrefix(live.session)
    if (prefix === undefined) {
      this.deps.logger?.debug('post-turn.skipped-cold', 'Skipped post-turn side-call because warm session prefix is unavailable.', {
        sessionId, seq,
      })
      return { seq, continued: false }
    }

    const storage = this.deps.storage()
    const signals: AbortSignal[] = [jobSignal, this.lifetime.signal, llmRef.signal]
    if (storage !== undefined) signals.push(storage.signal)
    const signal = AbortSignal.any(signals)

    const promptRequest: PostTurnPromptRequest = {
      wantJudge,
      ...(wantJudge && record !== undefined && record.mode !== 'off' ? {
        judgeMode: record.mode,
        judgeCount,
        judgeMax: record.max,
      } : {}),
      wantSuggestion,
      wantRecap,
    }

    const parsed = await this.invokeSideCall(sessionId, seq, live.session.id, prefix, llmRef.service, promptRequest, signal)
    signal.throwIfAborted()

    // 1. Auto-continue dispatch (if judge requested continue/choose and all safety invariants still hold).
    if (wantJudge && record !== undefined && record.mode !== 'off' && service !== undefined
      && parsed.judge !== undefined && (parsed.judge.verdict === 'continue' || parsed.judge.verdict === 'choose')) {
      const latest = service.record(sessionId)
      if (latest !== undefined && latest.revision === record.revision && latest.mode === record.mode) {
        const currentLive = this.deps.agents.get(sessionId)
        if (currentLive?.session !== undefined && currentLive.followup !== undefined) {
          const fresh = await this.observe(sessionId, signal)
          if (fresh !== undefined && !fresh.events.some(event =>
            event.seq > turnEnd.seq && (event.type === 'turn/start' || event.type === 'user/message'))) {
            const composed = composeContinuation({
              verdict: parsed.judge.verdict,
              mode: record.mode,
              continueMode: config.continueMode,
              continueText: config.continueText,
              judgePrompt: parsed.judge.prompt,
              request: lastHumanRequest,
              count: judgeCount,
              max: record.max,
              reason: parsed.judge.reason,
            })
            currentLive.followup(createUserMessage({
              content: [{ type: 'text', text: composed.text }],
              source: { kind: AUTO_CONTINUE_KIND, form: 'notice', summary: composed.summary },
            }))
            await this.deps.sessions.flush(currentLive.session)
            this.deps.logger?.info('auto-continue.dispatched', 'Sent automatic continuation message.', {
              sessionId, mode: record.mode, verdict: parsed.judge.verdict, count: judgeCount + 1, max: record.max,
            })
            return { seq, continued: true }
          }
          // Newer turn or user message arrived during the side-call: do not persist stale outputs.
          return { seq, continued: false }
        }
      }
    }

    // 2. Not continuing: persist suggestion and/or recap keyed by (sessionId, turnEnd.seq).
    const suggestion = wantSuggestion ? (parsed.suggestion ?? null) : undefined
    const recap = wantRecap ? (parsed.recap ?? null) : undefined
    await this.persistOutputs(sessionId, seq, storage, { suggestion, recap }, signal)
    return {
      seq,
      continued: false,
      ...(suggestion === undefined ? {} : { suggestion }),
      ...(recap === undefined ? {} : { recap }),
    }
  }

  private async runOnDemand(
    sessionId: string,
    seq: number,
    session: PostTurnSessionLike,
    prefix: NonNullable<ReturnType<typeof readWarmPrefix>>,
    llmRef: { readonly service: PostTurnLlmLike; readonly signal: AbortSignal },
    storage: PostTurnStorageLike | undefined,
    wantRecap: boolean,
    jobSignal: AbortSignal,
  ): Promise<PostTurnJoinResult> {
    const signals: AbortSignal[] = [jobSignal, this.lifetime.signal, llmRef.signal]
    if (storage !== undefined) signals.push(storage.signal)
    const signal = AbortSignal.any(signals)

    const promptRequest: PostTurnPromptRequest = {
      wantJudge: false,
      wantSuggestion: true,
      wantRecap,
    }
    const parsed = await this.invokeSideCall(sessionId, seq, session.id, prefix, llmRef.service, promptRequest, signal)
    signal.throwIfAborted()
    const suggestion = parsed.suggestion ?? null
    const recap = wantRecap ? (parsed.recap ?? null) : undefined
    await this.persistOutputs(sessionId, seq, storage, { suggestion, recap }, signal)
    return {
      seq,
      continued: false,
      suggestion,
      ...(recap === undefined ? {} : { recap }),
    }
  }

  private async invokeSideCall(
    sessionId: string,
    seq: number,
    liveSessionId: string,
    prefix: NonNullable<ReturnType<typeof readWarmPrefix>>,
    llm: PostTurnLlmLike,
    request: PostTurnPromptRequest,
    signal: AbortSignal,
  ): Promise<PostTurnParsed> {
    const started = Date.now()
    const instruction = buildPostTurnInstruction(request)
    const options: GenerateOptions = {
      provider: prefix.config.provider,
      model: prefix.config.model,
      ...(prefix.config.reasoningEffort !== undefined ? { reasoningEffort: prefix.config.reasoningEffort } : {}),
      ...(prefix.config.temperature !== undefined ? { temperature: prefix.config.temperature } : {}),
      ...(prefix.config.maxTokens !== undefined ? { maxTokens: prefix.config.maxTokens } : {}),
      ...(prefix.config.stop !== undefined ? { stop: [...prefix.config.stop] } : {}),
      messages: [
        ...prefix.messages,
        { role: 'user', content: [{ type: 'text', text: instruction }] },
      ],
      ...(prefix.tools !== undefined ? { tools: [...prefix.tools] } : {}),
      ...(prefix.toolHistory !== undefined ? { toolHistory: prefix.toolHistory } : {}),
      sessionId: brandSessionId(liveSessionId),
      signal,
    }
    try {
      const { text, usage } = await readStreamText(llm.stream(options), signal)
      signal.throwIfAborted()
      const parsed = text === undefined ? {} : parsePostTurnResponse(text, request)
      this.deps.logger?.debug('post-turn.completed', 'Completed warm-cache post-turn side-call.', {
        sessionId,
        seq,
        provider: prefix.config.provider,
        model: prefix.config.model,
        wantJudge: request.wantJudge,
        wantSuggestion: request.wantSuggestion,
        wantRecap: request.wantRecap,
        durationMs: Date.now() - started,
        ...(usage?.inputTokens !== undefined ? { inputTokens: usage.inputTokens } : {}),
        ...(usage?.outputTokens !== undefined ? { outputTokens: usage.outputTokens } : {}),
        ...(usage?.cacheReadTokens !== undefined ? { cacheReadTokens: usage.cacheReadTokens } : {}),
        ...(usage?.cacheWriteTokens !== undefined ? { cacheWriteTokens: usage.cacheWriteTokens } : {}),
      })
      return parsed
    } catch (error) {
      if (signal.aborted || isAbortError(error)) throw abortError()
      this.deps.log?.debug?.(`session-manager: post-turn side-call failed: ${error instanceof Error ? error.message : String(error)}`)
      this.deps.logger?.warn('post-turn.failed', 'Warm-cache post-turn side-call failed.', error, {
        sessionId, seq, durationMs: Date.now() - started,
      })
      return {}
    }
  }

  private async persistOutputs(
    sessionId: string,
    seq: number,
    storage: PostTurnStorageLike | undefined,
    payload: { readonly suggestion?: string | null; readonly recap?: RecapPayload | null },
    signal: AbortSignal,
  ): Promise<void> {
    if (payload.suggestion === undefined && payload.recap === undefined) return
    signal.throwIfAborted()
    if (storage !== undefined) {
      try {
        await storage.rememberPostTurn(sessionId, seq, payload, signal)
      } catch (error) {
        // Cancellation (owner/storage unload or newer turn) must still abort cleanly;
        // ordinary disk write failures degrade to the in-memory cache without losing the result.
        if (signal.aborted || storage.signal.aborted || isAbortError(error)) throw error
        this.deps.logger?.warn('post-turn.persist-failed', 'Could not persist post-turn outputs; retaining in memory.', error, {
          sessionId, seq,
        })
      }
      signal.throwIfAborted()
    }
    if (payload.suggestion !== undefined) {
      const current = this.memorySuggestions.get(sessionId)
      if (current === undefined || seq >= current.seq) {
        setBounded(this.memorySuggestions, sessionId, { seq, text: payload.suggestion })
      }
    }
    if (payload.recap !== undefined) {
      const current = this.memoryRecaps.get(sessionId)
      if (current === undefined || seq >= current.seq) {
        setBounded(this.memoryRecaps, sessionId, { seq, recap: payload.recap })
      }
    }
  }

  private async observe(
    sessionId: string,
    signal: AbortSignal,
  ): Promise<{ readonly header?: unknown; readonly events: readonly SessionEvent[] } | undefined> {
    const observation = await this.deps.sessionQuery.observeSession(brandSessionId(sessionId) as unknown as string, {
      signal,
      projectionMode: 'none',
    })
    try {
      signal.throwIfAborted()
      const events = activeEventsOf(observation)
      if (events === undefined) return undefined
      return { header: observation.header, events }
    } finally {
      observation[Symbol.dispose]()
    }
  }

  /** Abort every pending post-turn job and wait for all started work to settle. */
  async dispose(): Promise<void> {
    this.disposed = true
    this.lifetime.abort()
    const pending = [...this.inflight.values()]
    this.inflight.clear()
    for (const entry of pending) entry.controller.abort()
    await Promise.allSettled(pending.map(entry => entry.done))
  }
}
