import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import {
  DEFAULT_COMPACT_MINUTES,
  DEFAULT_PROGRESS_NOTE_MIN_STEPS,
  DEFAULT_PROGRESS_NOTE_MINUTES,
  DEFAULT_RECAP_MINUTES,
  DEFAULT_STREAM_FIRST_CONTENT_SECONDS,
  DEFAULT_STREAM_STALL_SECONDS,
  PLUGIN_NAME,
  resolveConfig,
  type Config as PluginConfig,
} from './contracts.ts'
import { installRuntimeTuning } from './runtime-tuning.ts'
import {
  AutoContinueService,
  type AutoContinueRecentTableLike,
  type AutoContinueTableLike,
} from './auto-continue.ts'
import { PostTurnRunner, type PostTurnLlmLike } from './post-turn.ts'
import { CreationDefaultsMirror, type CreationDefaultsDeps } from './creation-defaults.ts'
import { createCursorKey } from './cursor.ts'
import { registerSessionTools } from './tools.ts'
import { registerSessionManagerRpc } from './rpc.ts'
import type { PresenceModelHost } from './welcome-back.ts'
import type { HostRpcContext } from '@klarkxy/dsh-plugin-kit/host-rpc'
import { openCompatibleDomain } from '@klarkxy/dsh-plugin-kit/domain'
import { installPluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import { presenceDomain } from './storage.ts'
import { PresenceSettingsStore, type PresenceDomainHandle } from './presence-settings.ts'

export const name = PLUGIN_NAME
export const inject = ['tools', 'sessionQuery'] as const

export interface Config {
  pageChars?: number | undefined
  listLimit?: number | undefined
  searchLimit?: number | undefined
  recapMinutes?: number | undefined
  compactMinutes?: number | undefined
  continueText?: string | undefined
  continueMode?: 'fixed' | 'auto'
  autoContinueMode?: 'off' | 'cautious' | 'bold'
  autoContinueMax?: number | undefined
  allowSelfFork?: boolean | undefined
  compactionReasoningEffort?: string | undefined
  progressNoteMinutes?: number | undefined
  progressNoteMinSteps?: number | undefined
  streamStallSeconds?: number | undefined
  streamFirstContentSeconds?: number | undefined
}

export const Config: Schema<Config> = Schema.object({
  pageChars: Schema.number().default(4_000),
  listLimit: Schema.number().default(20),
  searchLimit: Schema.number().default(20),
  recapMinutes: Schema.number().default(DEFAULT_RECAP_MINUTES),
  compactMinutes: Schema.number().default(DEFAULT_COMPACT_MINUTES),
  continueText: Schema.string().default(''),
  continueMode: Schema.union([Schema.const('fixed' as const), Schema.const('auto' as const)]).default('fixed'),
  autoContinueMode: Schema.union([Schema.const('off' as const), Schema.const('cautious' as const), Schema.const('bold' as const)]).default('off'),
  autoContinueMax: Schema.number().default(3),
  allowSelfFork: Schema.boolean().default(false),
  compactionReasoningEffort: Schema.string().default(''),
  progressNoteMinutes: Schema.number().default(DEFAULT_PROGRESS_NOTE_MINUTES),
  progressNoteMinSteps: Schema.number().default(DEFAULT_PROGRESS_NOTE_MIN_STEPS),
  streamStallSeconds: Schema.number().default(DEFAULT_STREAM_STALL_SECONDS),
  streamFirstContentSeconds: Schema.number().default(DEFAULT_STREAM_FIRST_CONTENT_SECONDS),
}).i18n({
  zh: {
    pageChars: '明细与交接模式每页内容的输出上限（UTF-8 字节）；对话预览按轮数分页，不受此限',
    listLimit: '每页会话列表的数量上限',
    searchLimit: '每页搜索结果的数量上限',
    recapMinutes: '距离上次响应超过该分钟数后，回到会话时在对话末尾（最后一轮回复之后）显示“欢迎回来”摘要卡片；0 为关闭',
    compactMinutes: '距离上次响应超过该分钟数后，“欢迎回来”卡片附带缓存失效提示及压缩上下文、在新会话中继续两个可选操作；0 为关闭',
    continueText: '输入框为空时灰影补全使用的固定文本；留空使用默认“继续”',
    continueMode: 'fixed 使用固定文本；auto 在上一轮结束后复用当前会话模型生成一次灰影文本，并缓存在这个会话中',
    autoContinueMode: '新会话默认的自动继续形态：off 关闭；cautious 仅在回复有明确未完成依据时自动发送继续；bold 没完成就继续，低风险选择按推荐方案走。会话开始后锁定',
    autoContinueMax: '自动继续会话中，你每发一条消息之后最多自动继续的次数（1–10）',
    allowSelfFork: '向 agent 开放 fork_session 工具：可由 agent 自行决定分叉当前会话为新会话分支，不再逐次确认',
    compactionReasoningEffort: '上下文压缩摘要调用显式指定的思考强度（可选，覆盖宿主默认或继承的思考强度；目标模型不支持时自动忽略）',
    progressNoteMinutes: '顶层会话单轮持续运行超过该分钟数仍无可见正文（且达到最少工具步数）时，在工具结果后附带进展播报提醒；0 为关闭',
    progressNoteMinSteps: '触发进展播报提醒前至少经过的无正文工具调用步数',
    streamStallSeconds: '模型 Messages 事件流开始输出内容后，连续多少秒只有心跳而无新内容时主动断开交由宿主重试；0 为关闭',
    streamFirstContentSeconds: '模型 Messages 事件流首个内容事件到达前最多等待的秒数；0 为保持宿主默认排队等待',
  },
  en: {
    pageChars: 'Maximum content per details/handoff page (UTF-8 bytes); conversation previews page by turn count instead',
    listLimit: 'Maximum sessions per list page',
    searchLimit: 'Maximum search results per page',
    recapMinutes: 'Show the welcome-back recap card at the end of the conversation, after the last turn, when the last response is older than this many minutes; 0 disables it',
    compactMinutes: 'Add the cache-expiry note and optional compact-context / continue-in-new-session actions past this many idle minutes; 0 disables it',
    continueText: 'Fixed ghost-completion text for an empty composer; empty uses the localized default ("Continue")',
    continueMode: 'fixed sends the configured text; auto generates the ghost once after the previous turn ends using the current conversation model and caches it in the session',
    autoContinueMode: 'Default Auto-continue mode for new sessions: off disables it; cautious continues only on clear evidence; bold continues unless done, taking the recommended option on low-risk choices. Locked once a session starts',
    autoContinueMax: 'How many times it may continue automatically after each message you send (1-10)',
    allowSelfFork: 'Expose the fork_session tool: the agent may fork this session into a new branch at its own discretion, without per-call confirmation',
    compactionReasoningEffort: 'Optional explicit reasoningEffort override for compaction summarization calls, overriding the host default or inherited effort (dropped if unsupported by the target model)',
    progressNoteMinutes: 'Minutes without visible assistant text in an active top-level turn before queuing a progress-note reminder; 0 disables it',
    progressNoteMinSteps: 'Minimum tool-only assistant steps before a progress-note reminder can fire',
    streamStallSeconds: 'Abort POST .../messages SSE streams after this many seconds of heartbeat-only silence once content has started so host retry recovers; 0 disables it',
    streamFirstContentSeconds: 'Optional maximum seconds before the first non-heartbeat SSE event arrives on POST .../messages streams; 0 keeps stock queue behavior',
  },
})

export function apply(ctx: Context, config: PluginConfig = {}): void {
  const logger = installPluginLogger(ctx, PLUGIN_NAME, { forwardHostWarnError: false })
  const resolved = resolveConfig(config)
  const rawFiberConfig = (ctx as { fiber?: { config?: unknown } }).fiber?.config
  const hasLegacyCompactionInheritEffortFalse = (
    (config !== null && typeof config === 'object' && (config as Record<string, unknown>).compactionInheritEffort === false)
    || (rawFiberConfig !== null && typeof rawFiberConfig === 'object' && (rawFiberConfig as Record<string, unknown>).compactionInheritEffort === false)
  )
  if (hasLegacyCompactionInheritEffortFalse && resolved.compactionReasoningEffort === '') {
    const message = 'Legacy config "compactionInheritEffort: false" is ignored on DSH 0.4 because the host now inherits session reasoningEffort during compaction natively; set "compactionReasoningEffort" explicitly if you need a fixed effort.'
    logger.warn('config.legacy-compaction-inherit-effort', message)
    ;(ctx as { logger?: { warn?: (...args: unknown[]) => void } }).logger?.warn?.(message)
  }
  const cursors = createCursorKey()

  // Plugin-owned state (post-turn suggestions/recaps and per-session auto-continue)
  // lives in a dedicated storage domain; without storageDomain it degrades to in-memory state.
  let settings: PresenceSettingsStore | undefined
  let autoContinueTable: AutoContinueTableLike | undefined
  let autoContinueRecentTable: AutoContinueRecentTableLike | undefined
  let autoContinueService: AutoContinueService | undefined
  let postTurnRunner: PostTurnRunner | undefined
  let storageGeneration: object | undefined
  let storageReady: Promise<void> = Promise.resolve()

  ctx.inject(['storageDomain'], injected => {
    const generation = {}
    storageGeneration = generation
    const host = injected as { storageDomain: { open: (spec: typeof presenceDomain) => Promise<PresenceDomainHandle> } }
    let disposed = false
    let store: PresenceSettingsStore | undefined
    const opening = (async () => {
      const domain = await openCompatibleDomain(
        spec => host.storageDomain.open(spec),
        presenceDomain,
        { logger, domainName: 'dsh_session_manager' },
      )
      if (disposed || storageGeneration !== generation) {
        await domain.close()
        return
      }
      try {
        const opened = new PresenceSettingsStore(domain)
        store = opened
        settings = opened
        autoContinueTable = domain.table('auto_continue') as AutoContinueTableLike
        autoContinueRecentTable = domain.table('auto_continue_recent') as AutoContinueRecentTableLike
        logger.info('storage.mounted', 'Session Manager storage domain mounted.')
      } catch (error) {
        if (store !== undefined) await store.close()
        else await domain.close()
        throw error
      }
    })().catch(error => {
      logger.warn('storage.unavailable', 'Session Manager storage domain unavailable; degrading to stateless mode.', error)
    })
    storageReady = opening
    injected.effect(() => async () => {
      disposed = true
      if (storageGeneration === generation) {
        autoContinueTable = undefined
        autoContinueRecentTable = undefined
      }
      if (settings === store) settings = undefined
      // Close immediately to reject queued work, then wait for a late open too.
      await store?.close()
      await opening
    })
  })

  // Optional LLM capability for warm-cache post-turn side-calls.
  let liveLlm: { readonly service: PostTurnLlmLike; readonly signal: AbortSignal } | undefined
  ctx.inject(['llm'], inner => {
    const lifetime = new AbortController()
    const llm = (inner as unknown as { llm?: PostTurnLlmLike }).llm
    if (typeof llm?.stream === 'function') {
      const bound = { service: llm, signal: lifetime.signal }
      liveLlm = bound
      inner.effect(() => () => {
        lifetime.abort()
        if (liveLlm === bound) liveLlm = undefined
      })
    }
  })

  ctx.effect(() => registerSessionTools(ctx, resolved, cursors))

  // Per-session auto-continue & unified post-turn warm-cache fan-out.
  ctx.inject(['agents', 'sessions', 'sessionProjections'], inner => {
    const scoped = inner as unknown as {
      agents: { get(id: string): { id: string; session?: unknown } | undefined }
      sessions: { get(id: string): { id: string; header?: unknown } | undefined; flush(session: unknown): Promise<unknown> }
      sessionProjections: { stateOf(session: unknown, key: string): { openTurnStartSeq: unknown; lastTurn: number } | undefined }
    }
    const service = new AutoContinueService({
      records: () => autoContinueTable,
      recent: () => autoContinueRecentTable,
      sessionStore: scoped.sessions as never,
      agents: scoped.agents as never,
      sessionQuery: ctx.sessionQuery as never,
      hasStarted: session => {
        const boundary = scoped.sessionProjections.stateOf(session, 'turnBoundary')
        return boundary === undefined || boundary.openTurnStartSeq !== null || boundary.lastTurn > 0
      },
      config: () => resolved,
    })
    autoContinueService = service
    const runner = new PostTurnRunner({
      service: () => autoContinueService,
      config: () => resolved,
      llm: () => liveLlm,
      storage: () => settings,
      agents: scoped.agents as never,
      sessions: scoped.sessions as never,
      sessionQuery: ctx.sessionQuery as never,
      logger,
      log: {
        debug: message => {
          logger.debug('post-turn.trace', message)
          ;(ctx as { logger?: { debug?(m: string): void } }).logger?.debug?.(message)
        },
        warn: message => {
          logger.warn('post-turn.warn', message)
          ;(ctx as { logger?: { warn?(m: string): void } }).logger?.warn?.(message)
        },
      },
    })
    postTurnRunner = runner
    // Seeding listens on agent/created: serial and awaited before the agent's
    // queued work, so the row exists before the first prompt assembly. A throw
    // here would fail agent creation, so the listener never propagates one.
    inner.effect(() => ctx.on('agent/created', async ({ agent, source }: { agent: { id: string; session?: { id: string; header?: unknown } }; source: string }) => {
      try {
        // The first draft after a restart may arrive while storage is opening.
        // Do not seed it with an empty table before its remembered mode loads.
        await storageReady
        await service.seed(agent as never, source)
        logger.debug('auto-continue.seeded', 'Seeded session auto-continue state.', {
          sessionId: agent.session?.id ?? agent.id, source,
        })
      } catch (error) {
        logger.warn('auto-continue.seed-failed', 'Could not seed session auto-continue state.', error, {
          sessionId: agent.session?.id ?? agent.id, source,
        })
        ctx.logger.warn('dsh-session-manager: could not seed auto-continue state: %s', error instanceof Error ? error.message : String(error))
      }
    }), 'session-manager.autocontinue.seed')
    inner.effect(() => {
      const offEvent = ctx.on('session/event', (session: { id: string }, event: never) => runner.onSessionEvent(session, event))
      const offDisposed = ctx.on('agent/disposed', (payload: never) => runner.onAgentDisposed(payload))
      return async () => {
        offEvent()
        offDisposed()
        if (postTurnRunner === runner) postTurnRunner = undefined
        await runner.dispose()
      }
    }, 'session-manager.post-turn.runner')
  })

  const newerEntry = <T extends { readonly seq: number }>(
    durable: T | undefined,
    memory: T | undefined,
  ): T | undefined => {
    if (durable === undefined) return memory
    if (memory === undefined) return durable
    return memory.seq > durable.seq ? memory : durable
  }

  const captureModels = (): PresenceModelHost | undefined => {
    const owned = settings
    const runner = postTurnRunner
    const llm = liveLlm
    if (owned === undefined && runner === undefined) return undefined
    const signals: AbortSignal[] = []
    if (owned !== undefined) signals.push(owned.signal)
    if (runner !== undefined) signals.push(runner.signal)
    if (llm !== undefined) signals.push(llm.signal)
    const signal = signals.length === 1 ? signals[0]! : AbortSignal.any(signals)
    return {
      signal,
      recap: sessionId => newerEntry(owned?.recap(sessionId), runner?.cachedRecap(sessionId)),
      suggestion: sessionId => newerEntry(owned?.suggestion(sessionId), runner?.cachedSuggestion(sessionId)),
      awaitPending: runner === undefined
        ? undefined
        : (sessionId, seq, reqSignal) => runner.awaitPending(sessionId, seq, reqSignal),
      ensureSuggestion: runner === undefined
        ? undefined
        : (sessionId, seq, reqSignal) => runner.ensureSuggestion(sessionId, seq, reqSignal),
    }
  }

  // Native creation chips keep using the host's own defaults and refresh
  // notifications. This optional bridge remembers only pre-first-turn picks.
  ctx.inject(['settings', 'sessions', 'sessionProjections', 'permissionPresets', 'agentPresets'], inner => {
    const host = inner as unknown as CreationDefaultsDeps
    const mirror = new CreationDefaultsMirror({
      settings: host.settings,
      sessions: host.sessions,
      sessionProjections: host.sessionProjections,
      permissionPresets: host.permissionPresets,
      agentPresets: host.agentPresets,
      log: { warn: message => { logger.warn('creation-defaults.warn', message); ctx.logger.warn(message) } },
    })
    inner.effect(() => {
      const off = ctx.on('session/event', mirror.onSessionEvent)
      return () => { off(); mirror.dispose() }
    }, 'session-manager.creation-defaults')
  })

  installRuntimeTuning(ctx, resolved, logger)

  // CLI-only hosts still load the query tools; the browser RPC follows its own services.
  ctx.inject(['connection', 'webServer'], inner => {
    inner.effect(() => registerSessionManagerRpc(
      ctx,
      inner as Context & HostRpcContext,
      resolved,
      captureModels,
      () => autoContinueService,
      logger,
    ))
  })
}
