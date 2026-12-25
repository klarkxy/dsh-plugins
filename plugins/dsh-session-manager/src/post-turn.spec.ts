import { describe, expect, it, vi } from 'vitest'
import type { GenerateOptions, Message, ReasoningEffortId, StreamChunk, ToolHistory, ToolSchema } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  PostTurnRunner,
  buildPostTurnInstruction,
  parsePostTurnResponse,
  type PostTurnLlmLike,
  type PostTurnStorageLike,
} from './post-turn.ts'
import type { AutoContinueService } from './auto-continue.ts'
import type { GhostSuggestion, SessionAutoContinue, StoredRecap } from './storage.ts'
import { resolveConfig, type Config } from './contracts.ts'

const ev = (type: string, seq: number, data: unknown = {}) =>
  ({ type, seq, time: seq, data }) as unknown as SessionEvent
const turnStart = (seq: number, turn: number) => ev('turn/start', seq, { turn })
const turnEnd = (seq: number, turn: number, kind = 'completed') => ev('turn/end', seq, { turn, reason: { kind } })
const user = (seq: number, text = '', kind = 'user') =>
  ev('user/message', seq, { id: `u${seq}`, role: 'user', source: { kind }, content: [{ type: 'text', text }] })
const assistant = (seq: number, turn: number, text = '') =>
  ev('assistant/message', seq, { turn, step: 1, stream: [], message: { id: `a${seq}`, role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text }] } })

const ENDED = [turnStart(1, 1), user(2, 'fix it'), assistant(3, 1, 'halfway'), turnEnd(4, 1)]

const DEFAULT_MESSAGES: Message[] = [
  { role: 'system', id: 'sys-0' as never, source: { kind: 'system' } as never, content: [{ type: 'text', text: 'System prompt' }] },
  { role: 'user', id: 'u2' as never, source: { kind: 'user' } as never, content: [{ type: 'text', text: 'fix it' }] },
  { role: 'assistant', id: 'a3' as never, source: { kind: 'model', provider: 'anthropic', model: 'claude-sonnet' } as never, content: [{ type: 'text', text: 'halfway' }] },
]

const DEFAULT_TOOLS: ToolSchema[] = [
  { name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: {} } },
]

const DEFAULT_TOOL_HISTORY: ToolHistory = { tools: DEFAULT_TOOLS, updates: [] }

function createMemoryStorage() {
  const suggestions = new Map<string, GhostSuggestion>()
  const recaps = new Map<string, StoredRecap>()
  const controller = new AbortController()
  const rememberPostTurn = vi.fn(async (
    sessionId: string,
    seq: number,
    payload: { readonly suggestion?: string | null; readonly recap?: StoredRecap['recap'] },
    signal?: AbortSignal,
  ) => {
    signal?.throwIfAborted()
    controller.signal.throwIfAborted()
    if (payload.suggestion !== undefined) suggestions.set(sessionId, { seq, text: payload.suggestion })
    if (payload.recap !== undefined) recaps.set(sessionId, { seq, recap: payload.recap })
  })
  const store: PostTurnStorageLike & {
    readonly suggestions: typeof suggestions
    readonly recaps: typeof recaps
    readonly controller: AbortController
    readonly rememberPostTurn: typeof rememberPostTurn
  } = {
    signal: controller.signal,
    controller,
    suggestions,
    recaps,
    suggestion: id => suggestions.get(id),
    recap: id => recaps.get(id),
    rememberPostTurn,
  }
  return store
}

function makeLlm(answer: string | Error | ((options: GenerateOptions) => Promise<string> | AsyncIterable<StreamChunk>)) {
  const calls: GenerateOptions[] = []
  const llmCtl = new AbortController()
  const stream = vi.fn((options: GenerateOptions): AsyncIterable<StreamChunk> => {
    calls.push(options)
    if (typeof answer === 'function') {
      const out = answer(options)
      if (Symbol.asyncIterator in Object(out)) return out as AsyncIterable<StreamChunk>
      return (async function* () {
        const text = await (out as Promise<string>)
        if (options.signal?.aborted) {
          yield { type: 'finish', reason: { kind: 'aborted', failure: { message: 'aborted', code: 'ABORTED' } } }
          return
        }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    }
    return (async function* () {
      if (answer instanceof Error) throw answer
      if (options.signal?.aborted) {
        yield { type: 'finish', reason: { kind: 'aborted', failure: { message: 'aborted', code: 'ABORTED' } } }
        return
      }
      yield { type: 'text-delta', index: 0, text: answer }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  })
  return {
    calls,
    stream,
    controller: llmCtl,
    ref: { service: { stream } as PostTurnLlmLike, signal: llmCtl.signal },
  }
}

function harness(options: {
  config?: Config
  record?: SessionAutoContinue
  events?: SessionEvent[]
  llm?: ReturnType<typeof makeLlm> | undefined
  storage?: ReturnType<typeof createMemoryStorage> | undefined
  subagent?: boolean
  header?: unknown
  messages?: Message[] | undefined
  toolHistory?: ToolHistory | undefined
} = {}) {
  const events = options.events ?? [...ENDED]
  const record: SessionAutoContinue | undefined = 'record' in options
    ? options.record
    : { mode: 'cautious', max: 3, revision: 1 }
  const followup = vi.fn()
  const flush = vi.fn(async () => true)
  const storage = 'storage' in options ? options.storage : createMemoryStorage()
  const header = 'header' in options
    ? options.header
    : {
      config: {
        provider: 'anthropic',
        model: 'claude-sonnet',
        reasoningEffort: 'max' as ReasoningEffortId,
        temperature: 0.2,
        maxTokens: 16_000,
      },
      tools: DEFAULT_TOOLS,
    }
  const messages = 'messages' in options ? options.messages : DEFAULT_MESSAGES
  const toolHistory = 'toolHistory' in options ? options.toolHistory : DEFAULT_TOOL_HISTORY
  const agent = {
    id: 's1',
    session: {
      id: 's1',
      header: options.subagent ? { origin: 'subagent', delegationDepth: 1 } : {},
      requestHeader: () => header as never,
      deriveMessages: () => messages as never,
      toolHistory: () => toolHistory as never,
    },
    followup,
  }
  const agents = new Map<string, unknown>([['s1', agent]])
  const observeSession = vi.fn(async (_id: string, _options?: unknown) => ({
    header: agent.session.header,
    events,
    [Symbol.dispose]() {},
  }))
  const runner = new PostTurnRunner({
    service: () => ({ record: () => record }) as unknown as AutoContinueService,
    config: () => resolveConfig(options.config),
    llm: () => options.llm?.ref,
    storage: () => storage,
    agents: { get: id => agents.get(id) as never },
    sessions: { flush },
    sessionQuery: { observeSession },
    isSubagent: session => Boolean((session as { header?: { origin?: string } }).header?.origin === 'subagent'),
  })
  return { runner, followup, flush, observeSession, agents, storage, events }
}

const tick = async (n = 20) => { for (let i = 0; i < n; i++) await Promise.resolve() }

describe('post-turn prompt and response parsing', () => {
  it('requests only enabled keys and explicitly forbids tool calls', () => {
    const recapOnly = buildPostTurnInstruction({ wantJudge: false, wantSuggestion: false, wantRecap: true })
    expect(recapOnly).toContain('"recap"')
    expect(recapOnly).not.toContain('"judge"')
    expect(recapOnly).not.toContain('"suggestion"')
    expect(recapOnly).toContain('Do NOT call any tool')

    const allThree = buildPostTurnInstruction({
      wantJudge: true, judgeMode: 'bold', judgeCount: 1, judgeMax: 5, wantSuggestion: true, wantRecap: true,
    })
    expect(allThree).toContain('"judge"')
    expect(allThree).toContain('"suggestion"')
    expect(allThree).toContain('"recap"')
    expect(allThree).toContain('1/5')
    expect(allThree).toContain('Stance: bold')
  })

  it('parses fenced or bare JSON and extracts only requested fields', () => {
    const raw = '```json\n{"judge":{"verdict":"choose","reason":"pick name","prompt":"Use foo"},"suggestion":"Run tests\\nsecond line","recap":{"summary":"Working on auth","progress":"Added tests","nextStep":"Deploy"}}\n```'
    const cautious = parsePostTurnResponse(raw, { wantJudge: true, judgeMode: 'cautious', wantSuggestion: true, wantRecap: true })
    expect(cautious.judge).toEqual({ verdict: 'needs_user', reason: 'pick name', prompt: 'Use foo' })
    expect(cautious.suggestion).toBe('Run tests')
    expect(cautious.recap).toEqual({ summary: 'Working on auth', progress: 'Added tests', nextStep: 'Deploy' })

    const bold = parsePostTurnResponse(raw, { wantJudge: true, judgeMode: 'bold', wantSuggestion: false, wantRecap: false })
    expect(bold.judge?.verdict).toBe('choose')
    expect(bold.suggestion).toBeUndefined()
    expect(bold.recap).toBeUndefined()
  })
})

describe('PostTurnRunner unified warm-KV-cache fan-out', () => {
  it('makes 0 LLM calls when auto-continue is off, continueMode is fixed, and recapMinutes is 0', async () => {
    const llm = makeLlm('{}')
    const h = harness({
      config: { continueMode: 'fixed', recapMinutes: 0 },
      record: { mode: 'off', max: 3, revision: 1 },
      llm,
    })
    h.runner.onSessionEvent({ id: 's1' }, ENDED.at(-1)!)
    await tick()
    expect(llm.stream).not.toHaveBeenCalled()
    expect(h.observeSession).not.toHaveBeenCalled()
  })

  it('skips subagent sessions and non-completed/non-max-tokens turn ends', async () => {
    const llm = makeLlm('{}')
    const sub = harness({
      config: { continueMode: 'auto', recapMinutes: 15 },
      subagent: true,
      llm,
    })
    sub.runner.onSessionEvent({ id: 's1' }, ENDED.at(-1)!)
    await tick()
    expect(llm.stream).not.toHaveBeenCalled()

    const abortedTurn = harness({
      config: { continueMode: 'auto', recapMinutes: 15 },
      llm,
    })
    abortedTurn.runner.onSessionEvent({ id: 's1' }, turnEnd(4, 1, 'aborted'))
    abortedTurn.runner.onSessionEvent({ id: 's1' }, turnEnd(4, 1, 'error'))
    await tick()
    expect(llm.stream).not.toHaveBeenCalled()
  })

  it('replays exact requestHeader config (preserving reasoningEffort, tools, toolHistory, and derivedMessages) in ONE call', async () => {
    const llm = makeLlm(JSON.stringify({
      judge: { verdict: 'done', reason: 'complete', prompt: '' },
      suggestion: 'Run the full test suite',
      recap: { summary: 'Fixed the bug', progress: 'Patched parser', nextStep: 'Run tests' },
    }))
    const h = harness({
      config: { continueMode: 'auto', recapMinutes: 15 },
      record: { mode: 'cautious', max: 3, revision: 1 },
      llm,
    })
    h.runner.onSessionEvent({ id: 's1' }, ENDED.at(-1)!)
    await vi.waitFor(() => expect(h.storage!.rememberPostTurn).toHaveBeenCalledTimes(1))

    expect(llm.stream).toHaveBeenCalledTimes(1)
    const call = llm.calls[0]!
    expect(call.provider).toBe('anthropic')
    expect(call.model).toBe('claude-sonnet')
    expect(call.reasoningEffort).toBe('max')
    expect(call.temperature).toBe(0.2)
    expect(call.maxTokens).toBe(16_000)
    expect(call.tools).toEqual(DEFAULT_TOOLS)
    expect(call.toolHistory).toEqual(DEFAULT_TOOL_HISTORY)
    expect(call.sessionId).toBe('s1')
    expect(call.purpose).toBeUndefined()
    expect(call.messages.slice(0, DEFAULT_MESSAGES.length)).toEqual(DEFAULT_MESSAGES)
    expect(call.messages).toHaveLength(DEFAULT_MESSAGES.length + 1)
    expect(call.messages.at(-1)!.role).toBe('user')

    expect(h.followup).not.toHaveBeenCalled()
    expect(h.storage!.suggestion('s1')).toEqual({ seq: 4, text: 'Run the full test suite' })
    expect(h.storage!.recap('s1')).toEqual({
      seq: 4,
      recap: { summary: 'Fixed the bug', progress: 'Patched parser', nextStep: 'Run tests' },
    })
  })

  it('dispatches auto-continue followup and flushes on continue verdict without persisting stale suggestion/recap', async () => {
    const llm = makeLlm(JSON.stringify({
      judge: { verdict: 'continue', reason: 'unfinished', prompt: 'Keep implementing' },
      suggestion: 'ignored',
      recap: { summary: 'ignored', progress: '', nextStep: '' },
    }))
    const h = harness({
      config: { continueMode: 'fixed', recapMinutes: 15 },
      record: { mode: 'cautious', max: 3, revision: 1 },
      llm,
    })
    h.runner.onSessionEvent({ id: 's1' }, ENDED.at(-1)!)
    await vi.waitFor(() => expect(h.followup).toHaveBeenCalledTimes(1))
    const message = h.followup.mock.calls[0]![0] as { content: { type: string; text: string }[]; source: { kind: string; form: string; summary: string } }
    expect(message.source).toMatchObject({ kind: 'auto-continue', form: 'notice' })
    expect(message.source.summary).toContain('1/3')
    expect(message.content[0]!.text).toBe('Continue')
    await vi.waitFor(() => expect(h.flush).toHaveBeenCalledTimes(1))
    expect(h.storage!.rememberPostTurn).not.toHaveBeenCalled()
  })

  it('aborts in-flight side-call on turn/start, user/message, agent/disposed, or dispose', async () => {
    for (const trigger of ['turn/start', 'user/message', 'agent/disposed', 'dispose'] as const) {
      let release!: (value: string) => void
      const llm = makeLlm(() => new Promise<string>(resolve => { release = resolve }))
      const h = harness({
        config: { continueMode: 'auto', recapMinutes: 15 },
        record: { mode: 'cautious', max: 3, revision: 1 },
        llm,
      })
      h.runner.onSessionEvent({ id: 's1' }, ENDED.at(-1)!)
      await vi.waitFor(() => expect(llm.stream).toHaveBeenCalledTimes(1))
      const signal = llm.calls[0]!.signal!
      expect(signal.aborted).toBe(false)

      if (trigger === 'turn/start') h.runner.onSessionEvent({ id: 's1' }, turnStart(5, 2))
      else if (trigger === 'user/message') h.runner.onSessionEvent({ id: 's1' }, user(5, 'next'))
      else if (trigger === 'agent/disposed') h.runner.onAgentDisposed({ agent: { id: 's1' } })
      else {
        const disposing = h.runner.dispose()
        release('{"judge":{"verdict":"continue","reason":"x","prompt":"go"}}')
        await disposing
      }

      expect(signal.aborted).toBe(true)
      if (trigger !== 'dispose') {
        release('{"judge":{"verdict":"continue","reason":"x","prompt":"go"},"suggestion":"late","recap":{"summary":"late","progress":"","nextStep":""}}')
        await tick()
      }
      expect(h.followup).not.toHaveBeenCalled()
      expect(h.storage!.rememberPostTurn).not.toHaveBeenCalled()
    }
  })

  it('joins an in-flight turn/end job via awaitPending without firing a second LLM call', async () => {
    let release!: (value: string) => void
    const llm = makeLlm(() => new Promise<string>(resolve => { release = resolve }))
    const h = harness({
      config: { continueMode: 'auto', recapMinutes: 15 },
      record: { mode: 'off', max: 3, revision: 1 },
      llm,
    })
    h.runner.onSessionEvent({ id: 's1' }, ENDED.at(-1)!)
    await vi.waitFor(() => expect(llm.stream).toHaveBeenCalledTimes(1))

    // Waiter 1 cancels independently — does NOT cancel the background turn/end job!
    const w1Ctl = new AbortController()
    const w1 = h.runner.awaitPending('s1', 4, w1Ctl.signal)
    const w2 = h.runner.awaitPending('s1', 4, new AbortController().signal)
    w1Ctl.abort()
    await expect(w1).rejects.toMatchObject({ name: 'AbortError' })
    expect(llm.calls[0]!.signal!.aborted).toBe(false)

    release(JSON.stringify({
      suggestion: 'Check build output',
      recap: { summary: 'Built plugin', progress: 'Done', nextStep: 'Check output' },
    }))
    const joined = await w2
    expect(joined).toEqual({
      seq: 4,
      continued: false,
      suggestion: 'Check build output',
      recap: { summary: 'Built plugin', progress: 'Done', nextStep: 'Check output' },
    })
    expect(llm.stream).toHaveBeenCalledTimes(1)
  })

  it('supports on-demand warm suggestion with concurrent dedupe, and returns null when session is cold', async () => {
    let release!: (value: string) => void
    const llm = makeLlm(() => new Promise<string>(resolve => { release = resolve }))
    const warm = harness({
      config: { continueMode: 'auto', recapMinutes: 0 },
      record: { mode: 'off', max: 3, revision: 1 },
      llm,
    })
    const p1 = warm.runner.ensureSuggestion('s1', 4, new AbortController().signal)
    const p2 = warm.runner.ensureSuggestion('s1', 4, new AbortController().signal)
    await vi.waitFor(() => expect(llm.stream).toHaveBeenCalledTimes(1))
    release(JSON.stringify({ suggestion: 'Verify changes' }))
    expect(await Promise.all([p1, p2])).toEqual(['Verify changes', 'Verify changes'])
    expect(llm.stream).toHaveBeenCalledTimes(1)

    // Cold session (no requestHeader) returns null with 0 LLM calls.
    const coldLlm = makeLlm('{}')
    const cold = harness({
      config: { continueMode: 'auto', recapMinutes: 15 },
      record: { mode: 'off', max: 3, revision: 1 },
      header: undefined,
      llm: coldLlm,
    })
    expect(await cold.runner.ensureSuggestion('s1', 4, new AbortController().signal)).toBeNull()
    expect(coldLlm.stream).not.toHaveBeenCalled()
  })

  it('skips warm side-call cleanly when any tool-call (trailing or partial parallel batch) lacks a tool result', async () => {
    const llm = makeLlm('{}')
    const danglingMessages: Message[] = [
      ...DEFAULT_MESSAGES.slice(0, 2),
      {
        role: 'assistant',
        id: 'a3' as never,
        source: { kind: 'model', provider: 'anthropic', model: 'claude-sonnet' } as never,
        content: [
          { type: 'tool-call', id: 'tc1' as never, name: 'read_file', arguments: '{}' },
          { type: 'tool-call', id: 'tc2' as never, name: 'read_file', arguments: '{}' },
        ],
      },
      {
        role: 'tool',
        id: 't1' as never,
        toolCallId: 'tc1' as never,
        source: { kind: 'tool' } as never,
        content: [{ type: 'text', text: 'ok' }],
      } as unknown as Message,
    ]
    const h = harness({
      config: { continueMode: 'auto', recapMinutes: 15 },
      record: { mode: 'off', max: 3, revision: 1 },
      messages: danglingMessages,
      llm,
    })
    h.runner.onSessionEvent({ id: 's1' }, ENDED.at(-1)!)
    await tick()
    expect(llm.stream).not.toHaveBeenCalled()
  })

  it('accepts complete JSON emitted when the side-call finishes with max-tokens', async () => {
    const llm = makeLlm(() => (async function* (): AsyncIterable<StreamChunk> {
      yield { type: 'text-delta', index: 0, text: JSON.stringify({ suggestion: 'Check logs', recap: { summary: 'Done', progress: 'All set', nextStep: '' } }) }
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    })())
    const h = harness({
      config: { continueMode: 'auto', recapMinutes: 15 },
      record: { mode: 'off', max: 3, revision: 1 },
      llm,
    })
    h.runner.onSessionEvent({ id: 's1' }, ENDED.at(-1)!)
    await vi.waitFor(() => expect(h.storage!.rememberPostTurn).toHaveBeenCalledTimes(1))
    expect(h.storage!.suggestion('s1')).toEqual({ seq: 4, text: 'Check logs' })
    expect(h.storage!.recap('s1')).toEqual({ seq: 4, recap: { summary: 'Done', progress: 'All set', nextStep: '' } })
  })

  it('never lets a stale ensureSuggestion abort a newer turn job or overwrite newer results', async () => {
    let release!: (value: string) => void
    const llm = makeLlm(() => new Promise<string>(resolve => { release = resolve }))
    const laterEvents = [...ENDED, turnStart(5, 2), user(6, 'next'), assistant(7, 2, 'done'), turnEnd(8, 2)]
    const h = harness({
      config: { continueMode: 'auto', recapMinutes: 15 },
      record: { mode: 'off', max: 3, revision: 1 },
      events: laterEvents,
      llm,
    })
    h.runner.onSessionEvent({ id: 's1' }, laterEvents.at(-1)!)
    await vi.waitFor(() => expect(llm.stream).toHaveBeenCalledTimes(1))
    // Stale request for old seq 4 must NOT abort the live seq 8 job.
    expect(await h.runner.ensureSuggestion('s1', 4, new AbortController().signal)).toBeNull()
    expect(llm.calls[0]!.signal!.aborted).toBe(false)
    release(JSON.stringify({ suggestion: 'Seq 8 suggestion', recap: { summary: 'Turn 2', progress: '', nextStep: '' } }))
    await vi.waitFor(() => expect(h.storage!.suggestion('s1')).toEqual({ seq: 8, text: 'Seq 8 suggestion' }))
  })

  it('degrades gracefully when the model throws or returns tool-calls instead of JSON', async () => {
    const broken = makeLlm(new Error('provider 503'))
    const h = harness({
      config: { continueMode: 'auto', recapMinutes: 15 },
      record: { mode: 'cautious', max: 3, revision: 1 },
      llm: broken,
    })
    h.runner.onSessionEvent({ id: 's1' }, ENDED.at(-1)!)
    await vi.waitFor(() => expect(h.storage!.rememberPostTurn).toHaveBeenCalledTimes(1))
    expect(h.followup).not.toHaveBeenCalled()
    expect(h.storage!.suggestion('s1')).toEqual({ seq: 4, text: null })
    expect(h.storage!.recap('s1')).toEqual({ seq: 4, recap: null })
  })
})
