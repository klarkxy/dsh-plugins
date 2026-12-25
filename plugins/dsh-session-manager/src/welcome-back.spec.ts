import { resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import Query from '@deepseek-ai/dsh-session-query'
import { MessageId } from '@deepseek-ai/dsh-llm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveConfig } from './contracts.ts'
import {
  activeEventsOf,
  compactSession,
  lastResponseTime,
  prepareWelcomeBack,
  suggestContinuation,
  type PresenceModelHost,
  type PresenceServices,
} from './welcome-back.ts'
import { liveTestSession, mountTestSessionStack } from './session-test.ts'

const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose() })

async function fixture(config: Partial<Parameters<typeof resolveConfig>[0]> = {}, id = 'presence') {
  const ctx = new Context(); contexts.push(ctx)
  await mountTestSessionStack(ctx); await ctx.plugin(Query, [])
  const session = await liveTestSession(ctx, SessionId(id), { cwd: resolve('fixture') })
  return { ctx, session, config: resolveConfig(config) }
}

function request(session: Session, text: string) {
  return session.append('user/message', { id: MessageId(`u${session.snapshotEvents().length}`), role: 'user', source: { kind: 'user' } as never,
    content: [{ type: 'text', text }] }, { surfaceOp: 'append' })
}
function response(session: Session, turn: number, text: string) {
  return session.append('assistant/message', { turn, step: 1, stream: [],
    message: { id: MessageId(`a${turn}`), role: 'assistant', source: { kind: 'model', provider: 'fixture', model: 'fixture' },
      content: [{ type: 'text', text }] } }, { surfaceOp: 'append' })
}
function finish(session: Session, turn: number) {
  return session.append('turn/end', { turn, reason: { kind: 'completed' } } as never)
}
function conversation(session: Session) {
  session.append('turn/start', { turn: 1 })
  request(session, 'Repair the menu')
  response(session, 1, 'Menu repaired; restart pending.')
  finish(session, 1)
}

function hostModels(patch: Partial<PresenceModelHost> = {}): PresenceModelHost {
  return {
    signal: new AbortController().signal,
    ...patch,
  }
}

function services(ctx: Context, patch: Partial<PresenceServices> = {}): PresenceServices {
  return { sessionQuery: ctx.sessionQuery, ...patch }
}

const MIN = 60_000

describe('welcome-back preparation (0ms persisted post-turn recap)', () => {
  it('stays silent below the recap threshold and when both features are disabled', async () => {
    const { ctx, session, config } = await fixture()
    conversation(session)
    const last = session.snapshotEvents().at(-1)!.time
    const quiet = await prepareWelcomeBack(services(ctx), config, undefined, { sessionId: session.id },
      new AbortController().signal, () => last + 5 * MIN)
    expect(quiet).toEqual({ show: false })
    const disabled = resolveConfig({ recapMinutes: 0, compactMinutes: 0 })
    const off = await prepareWelcomeBack(services(ctx), disabled, undefined, { sessionId: session.id },
      new AbortController().signal, () => last + 500 * MIN)
    expect(off).toEqual({ show: false })
  })

  it('serves a persisted post-turn recap instantaneously past the recap threshold', async () => {
    const { ctx, session, config } = await fixture()
    conversation(session)
    const lastEvent = session.snapshotEvents().at(-1)!
    const stub = hostModels({
      recap: () => ({
        seq: lastEvent.seq,
        recap: { summary: '修复菜单', progress: '已改完待重启', nextStep: '重启验证' },
      }),
    })
    const value = await prepareWelcomeBack(services(ctx), config, stub, { sessionId: session.id },
      new AbortController().signal, () => lastEvent.time + 20 * MIN)
    expect(value).toMatchObject({
      show: true, sessionId: session.id, lastResponseAt: lastEvent.time, idleMinutes: 20,
      recap: { summary: '修复菜单', progress: '已改完待重启', nextStep: '重启验证' },
      compactSuggested: false, compactAvailable: false, compactMinutes: 60,
    })
  })

  it('skips stale recaps from older turns and hides card when no compact suggestion applies', async () => {
    const { ctx, session, config } = await fixture()
    conversation(session)
    const lastEvent = session.snapshotEvents().at(-1)!
    const stale = hostModels({
      recap: () => ({ seq: lastEvent.seq - 1, recap: { summary: 'old', progress: '', nextStep: '' } }),
    })
    expect(await prepareWelcomeBack(services(ctx), config, stale, { sessionId: session.id },
      new AbortController().signal, () => lastEvent.time + 20 * MIN)).toEqual({ show: false })

    // No stored recap for legacy session past compact threshold still shows compact notice.
    const compactOnly = await prepareWelcomeBack(
      services(ctx, {
        sessionController: { resolveAgent: vi.fn() },
        compaction: { compactNow: vi.fn() },
      }),
      config, undefined, { sessionId: session.id }, new AbortController().signal, () => lastEvent.time + 90 * MIN,
    )
    expect(compactOnly).toMatchObject({
      show: true, recap: null, compactSuggested: true, compactAvailable: true, compactMinutes: 60,
    })
  })

  it('skips when knownLastResponseAt matches the latest activity mark', async () => {
    const { ctx, session, config } = await fixture()
    conversation(session)
    const lastEvent = session.snapshotEvents().at(-1)!
    const stub = hostModels({
      recap: () => ({ seq: lastEvent.seq, recap: { summary: '修复菜单', progress: '已改完', nextStep: '' } }),
    })
    const quiet = await prepareWelcomeBack(services(ctx), config, stub,
      { sessionId: session.id, knownLastResponseAt: lastEvent.time }, new AbortController().signal, () => lastEvent.time + 20 * MIN)
    expect(quiet).toEqual({ show: false })
  })

  it('offers context choices even when root compaction is absent and no recap is stored', async () => {
    const { ctx, session, config } = await fixture()
    conversation(session)
    const last = session.snapshotEvents().at(-1)!.time
    const value = await prepareWelcomeBack(services(ctx), config, undefined,
      { sessionId: session.id }, new AbortController().signal, () => last + 90 * MIN)
    expect(value).toMatchObject({ show: true, recap: null, compactSuggested: true, compactAvailable: false })
  })

  it('never interrupts a running session or a delegated child session', async () => {
    const { ctx, session, config } = await fixture()
    conversation(session)
    const last = session.snapshotEvents().at(-1)!.time
    const running = await prepareWelcomeBack(
      services(ctx, { agents: { get: () => ({ status: 'running' }) } }),
      config, undefined, { sessionId: session.id }, new AbortController().signal, () => last + 90 * MIN)
    expect(running).toEqual({ show: false })
    const child = await liveTestSession(ctx, SessionId('presence-child'),
      { cwd: resolve('fixture'), origin: 'subagent', delegationDepth: 1, parentSession: session.id })
    child.append('turn/start', { turn: 1 })
    request(child, 'Delegated task')
    const childValue = await prepareWelcomeBack(services(ctx), config, undefined, { sessionId: child.id },
      new AbortController().signal, () => last + 90 * MIN)
    expect(childValue).toEqual({ show: false })
  })

  it('rejects invalid requests and empty sessions', async () => {
    const { ctx, session, config } = await fixture()
    await expect(prepareWelcomeBack(services(ctx), config, undefined, { sessionId: '' }, new AbortController().signal))
      .rejects.toMatchObject({ code: 'session-manager/invalid-request' })
    expect(await prepareWelcomeBack(services(ctx), config, undefined, { sessionId: session.id }, new AbortController().signal))
      .toEqual({ show: false })
  })
})

describe('manual compaction', () => {
  const compactRequest = { sessionId: 'presence', requestId: '40a2f2d0-9f3b-4b9e-bd2b-45346188bb31' }

  it('fails closed without host services and validates the request shape', async () => {
    const { ctx } = await fixture()
    await expect(compactSession(services(ctx), compactRequest, new AbortController().signal))
      .rejects.toMatchObject({ code: 'session-manager/unavailable' })
    await expect(compactSession(services(ctx), { sessionId: 'presence', requestId: 'not-a-uuid' }, new AbortController().signal))
      .rejects.toMatchObject({ code: 'session-manager/invalid-request' })
  })

  it('maps busy, empty and successful compactions', async () => {
    const { ctx } = await fixture()
    const signal = new AbortController().signal
    const busyResolve: PresenceServices = services(ctx, {
      sessionController: { resolveAgent: vi.fn(async () => ({ error: { code: 'session/agent-busy' } })) },
      compaction: { compactNow: vi.fn() },
    })
    expect(await compactSession(busyResolve, compactRequest, signal)).toEqual({ compacted: false, reason: 'busy' })
    const agent = { fake: true }
    const nothing: PresenceServices = services(ctx, {
      sessionController: { resolveAgent: vi.fn(async () => ({ agent })) },
      compaction: { compactNow: vi.fn(async () => null) },
    })
    expect(await compactSession(nothing, compactRequest, signal)).toEqual({ compacted: false, reason: 'nothing' })
    const compactNow = vi.fn(async () => ({ shadowedTokenCount: 12_345 }))
    const worked: PresenceServices = services(ctx, {
      sessionController: { resolveAgent: vi.fn(async () => ({ agent })) },
      compaction: { compactNow },
    })
    expect(await compactSession(worked, compactRequest, signal)).toEqual({ compacted: true, shadowedTokens: 12_345 })
    expect(compactNow).toHaveBeenCalledWith(agent, signal)
    const locked: PresenceServices = services(ctx, {
      sessionController: { resolveAgent: vi.fn(async () => ({ agent })) },
      compaction: { compactNow: vi.fn(async () => {
        const error = new Error('another compaction is active') as Error & { code: string }
        error.name = 'ManualCompactionError'; error.code = 'busy'
        throw error
      }) },
    })
    expect(await compactSession(locked, compactRequest, signal)).toEqual({ compacted: false, reason: 'busy' })
  })

  it('wraps unexpected compaction failures with the backend class as the reason', async () => {
    const { ctx } = await fixture()
    const failing: PresenceServices = services(ctx, {
      sessionController: { resolveAgent: vi.fn(async () => ({ agent: {} })) },
      compaction: { compactNow: vi.fn(async () => {
        const error = new Error('summary failed') as Error & { code: string }
        error.name = 'ManualCompactionError'; error.code = 'summary'
        throw error
      }) },
    })
    await expect(compactSession(failing, compactRequest, new AbortController().signal))
      .rejects.toMatchObject({ code: 'session-manager/compact-failed', message: 'summary' })
  })
})

describe('ghost continuation suggestions', () => {
  it('uses fixed text only in fixed mode', async () => {
    const { ctx, session } = await fixture()
    conversation(session)
    const seq = session.snapshotEvents().at(-1)!.seq
    const fixed = await suggestContinuation(services(ctx), resolveConfig({ continueText: '接着修复菜单' }), undefined,
      { sessionId: session.id }, new AbortController().signal)
    expect(fixed).toEqual({ text: '接着修复菜单', seq })
    const plain = await suggestContinuation(services(ctx), resolveConfig(), undefined,
      { sessionId: session.id }, new AbortController().signal)
    expect(plain).toEqual({ text: null, seq, fallback: true })
  })

  it('reads persisted post-turn suggestion immediately in auto mode without firing another call', async () => {
    const { ctx, session } = await fixture()
    conversation(session)
    const seq = session.snapshotEvents().at(-1)!.seq
    const awaitPending = vi.fn()
    const ensureSuggestion = vi.fn()
    const stub = hostModels({
      suggestion: () => ({ seq, text: '继续处理重启验证' }),
      awaitPending,
      ensureSuggestion,
    })
    const result = await suggestContinuation(services(ctx), resolveConfig({ continueMode: 'auto' }), stub,
      { sessionId: session.id }, new AbortController().signal)
    expect(result).toEqual({ text: '继续处理重启验证', seq })
    expect(awaitPending).not.toHaveBeenCalled()
    expect(ensureSuggestion).not.toHaveBeenCalled()
  })

  it('joins an in-flight post-turn job without triggering ensureSuggestion', async () => {
    const { ctx, session } = await fixture()
    conversation(session)
    const seq = session.snapshotEvents().at(-1)!.seq
    const awaitPending = vi.fn(async () => ({ seq, continued: false, suggestion: '从在途任务复用' }))
    const ensureSuggestion = vi.fn()
    const stub = hostModels({ awaitPending, ensureSuggestion })
    const result = await suggestContinuation(services(ctx), resolveConfig({ continueMode: 'auto' }), stub,
      { sessionId: session.id }, new AbortController().signal)
    expect(result).toEqual({ text: '从在途任务复用', seq })
    expect(awaitPending).toHaveBeenCalledWith(session.id, seq, expect.any(AbortSignal))
    expect(ensureSuggestion).not.toHaveBeenCalled()

    // When the in-flight post-turn job dispatched auto-continue, report pending.
    const continuing = hostModels({
      awaitPending: vi.fn(async () => ({ seq, continued: true })),
      ensureSuggestion,
    })
    expect(await suggestContinuation(services(ctx), resolveConfig({ continueMode: 'auto' }), continuing,
      { sessionId: session.id }, new AbortController().signal)).toEqual({ text: null, pending: true })
  })

  it('falls back to ensureSuggestion when no persisted or in-flight job exists for the latest cut', async () => {
    const { ctx, session } = await fixture()
    conversation(session)
    const seq = session.snapshotEvents().at(-1)!.seq
    const ensureSuggestion = vi.fn(async () => '暖缓存补算结果')
    const stub = hostModels({
      awaitPending: vi.fn(async () => undefined),
      ensureSuggestion,
    })
    const result = await suggestContinuation(services(ctx), resolveConfig({ continueMode: 'auto' }), stub,
      { sessionId: session.id }, new AbortController().signal)
    expect(result).toEqual({ text: '暖缓存补算结果', seq })
    expect(ensureSuggestion).toHaveBeenCalledWith(session.id, seq, expect.any(AbortSignal))
  })

  it('hides the previous line while a turn is open and never suggests for empty or subagent sessions', async () => {
    const { ctx, session } = await fixture()
    const ensureSuggestion = vi.fn()
    const stub = hostModels({ ensureSuggestion })
    const config = resolveConfig({ continueMode: 'auto' })
    const signal = new AbortController().signal

    expect(await suggestContinuation(services(ctx), config, stub, { sessionId: session.id }, signal))
      .toEqual({ text: null, pending: true })

    conversation(session)
    session.append('turn/start', { turn: 2 })
    expect(await suggestContinuation(services(ctx), config, stub, { sessionId: session.id }, signal))
      .toEqual({ text: null, pending: true })

    const child = await liveTestSession(ctx, SessionId('suggest-child'),
      { cwd: resolve('fixture'), origin: 'subagent', delegationDepth: 1, parentSession: session.id })
    child.append('turn/start', { turn: 1 })
    expect(await suggestContinuation(services(ctx), config, stub, { sessionId: child.id }, signal))
      .toEqual({ text: null })
    expect(ensureSuggestion).not.toHaveBeenCalled()
  })

  it('propagates request or owner cancellation cleanly', async () => {
    const { ctx, session } = await fixture()
    conversation(session)
    const owner = new AbortController()
    owner.abort()
    await expect(suggestContinuation(
      services(ctx),
      resolveConfig({ continueMode: 'auto' }),
      { signal: owner.signal },
      { sessionId: session.id },
      new AbortController().signal,
    )).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('activity reading', () => {
  it('prefers the newest response event', async () => {
    const { session } = await fixture()
    conversation(session)
    const events = session.snapshotEvents()
    const last = events.at(-1)!
    expect(lastResponseTime(events, session.header.createdAt)).toBe(last.time)
    expect(lastResponseTime([], session.header.createdAt)).toBe(session.header.createdAt)
  })

  it('selects the active branch like query.ts branchView and degrades when it is unavailable', async () => {
    const plain = [{ type: 'user/message', seq: 0, time: 1, data: {} }]
    expect(activeEventsOf({ events: plain as never })).toBe(plain)
    const active = [{ type: 'user/message', seq: 5, time: 2, data: {} }]
    const withMarker = [...plain, { type: 'session/active-branch', seq: 1, time: 2, data: {} }]
    expect(activeEventsOf({ events: withMarker as never, activeEvents: active })).toBe(active)
    expect(activeEventsOf({ events: plain as never, branchRevision: 2, activeEvents: active })).toBe(active)
    expect(activeEventsOf({ events: withMarker as never })).toBeUndefined()
    expect(activeEventsOf({ events: plain as never, branchRevision: 1 })).toBeUndefined()
  })

  it('answers show:false for a branched session without an active-branch projection', async () => {
    const { ctx, session, config } = await fixture()
    conversation(session)
    const query = ctx.sessionQuery
    const original = query.observeSession.bind(query)
    const spied = vi.spyOn(query, 'observeSession').mockImplementation(async (id, options) => {
      const observation = await original(id, options)
      return new Proxy(observation, {
        get(target, key, receiver) {
          if (key === 'events') return [...target.events, { type: 'session/active-branch', seq: 999, time: Date.now(), data: {} }]
          return Reflect.get(target, key, receiver)
        },
      })
    })
    try {
      const value = await prepareWelcomeBack(services(ctx), config, hostModels(), { sessionId: session.id },
        new AbortController().signal, () => Date.now() + 90 * MIN)
      expect(value).toEqual({ show: false })
    } finally {
      spied.mockRestore()
    }
  })
})
