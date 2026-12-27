import { createHmac } from 'node:crypto'
import { resolve } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { SessionId, SessionSeq, type Session, type SessionEvent, type SessionHeader, type SessionLogOffset } from '@deepseek-ai/dsh-session'
import SessionQueryEngine, { SessionQueryError, type SessionSearchRequest } from '@deepseek-ai/dsh-session-query'
import {
  SessionSearchError,
  type SessionSearchCapabilities,
  type SessionSearchField,
  type SessionSearchOptions,
  type SessionSearchQuery,
  type SessionSearchSessionHit,
  type SessionSearchStreamFrame,
} from '@deepseek-ai/dsh-session-search'
import SqliteSessionSearch, { type Config as SqliteSearchConfig } from '@deepseek-ai/dsh-session-search-sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveConfig } from './contracts.ts'
import { MAX_SEARCH_SEEN_IDS, createCursorKey, decodeCursor, encodeCursor } from './cursor.ts'
import { searchSessions, type SessionSearchHost } from './query.ts'
import { liveTestSession, mountTestSessionStack, unpublishedTestSession } from './session-test.ts'

const HERE_CWD = resolve(process.cwd(), 'search-fixture', 'here')
const OTHER_CWD = resolve(process.cwd(), 'search-fixture', 'other')
const THIRD_CWD = resolve(process.cwd(), 'search-fixture', 'third')

interface StoredLog {
  header: SessionHeader
  events: SessionEvent[]
  inheritedEventCount: SessionLogOffset
  revision: string
}

class MemoryPersistence extends Service {
  readonly identity = Symbol('memory-persistence')
  readonly persistenceId = undefined

  constructor(ctx: Context, private readonly logs: Map<string, StoredLog>) {
    super(ctx, 'sessionPersistence')
  }

  drainFlushed(): void {}

  async list() {
    return [...this.logs.values()].map(log => ({ header: log.header, revision: log.revision }))
  }

  async stat(id: string) {
    const log = this.logs.get(id)
    return log === undefined ? undefined : { header: log.header, revision: log.revision }
  }

  async open(id: string) {
    const log = this.logs.get(id)
    if (log === undefined) throw new Error(`missing ${id}`)
    return {
      header: log.header,
      inheritedEventCount: log.inheritedEventCount,
      read: async () => ({ events: log.events, eventState: 'shared-frozen' as const }),
      close: async () => {},
    }
  }
}

class DisabledFallbackQuery extends SessionQueryEngine {
  searchCalls = 0

  override async searchSessions(_request: SessionSearchRequest, exec?: { signal?: AbortSignal }) {
    exec?.signal?.throwIfAborted()
    this.searchCalls += 1
    throw new SessionQueryError('session query search is disabled', 'SESSION_QUERY_SEARCH_DISABLED')
  }

  override searchEvents(): Promise<never> {
    return Promise.reject(new SessionQueryError('session query search is disabled', 'SESSION_QUERY_SEARCH_DISABLED'))
  }
}

const config = resolveConfig({ pageChars: 1_000, listLimit: 20, searchLimit: 20 })
const cursors = createCursorKey()
const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

function userMessage(text: string) {
  return {
    id: `u-${text.slice(0, 12)}-${text.length}`,
    role: 'user' as const,
    content: [{ type: 'text' as const, text }],
    source: { kind: 'user' as const },
  }
}

function say(session: Session, text: string) {
  return session.append('user/message', userMessage(text), { surfaceOp: 'append' })
}

function setTitle(session: Session, title: string) {
  ;(session.append as (type: string, data: unknown) => void)('session/title', {
    title,
    messageSeqs: [],
    source: { kind: 'user' },
  })
}

async function createColdLog(
  id: string,
  options: { cwd?: string; createdAt: number; parentSession?: SessionId; title?: string; texts: string[] },
): Promise<StoredLog> {
  const scratch = new Context()
  contexts.push(scratch)
  const session = await unpublishedTestSession(scratch, {
    id: SessionId(id),
    meta: {
      createdAt: options.createdAt,
      ...options.cwd === undefined ? {} : { cwd: options.cwd },
      ...options.parentSession === undefined ? {} : { parentSession: options.parentSession },
    },
  })
  if (options.title !== undefined) setTitle(session, options.title)
  for (const text of options.texts) say(session, text)
  return {
    header: session.header,
    events: [...session.snapshotEvents()],
    inheritedEventCount: session.inheritedEventCount,
    revision: `rev-${id}-1`,
  }
}

async function mountSqliteSearch(
  logs: Map<string, StoredLog>,
  sqliteConfig: SqliteSearchConfig = {},
) {
  const ctx = new Context()
  contexts.push(ctx)
  await mountTestSessionStack(ctx)
  await ctx.plugin(MemoryPersistence, logs)
  await ctx.plugin(DisabledFallbackQuery)
  await ctx.plugin(SqliteSessionSearch, {
    indexPath: ':memory:',
    warmup: false,
    buildSessions: 100,
    ...sqliteConfig,
  })
  const query = ctx.sessionQuery as DisabledFallbackQuery
  const getSearch = () => ctx.get('sessionSearch')
  return { ctx, query, getSearch, logs }
}

function recordLive(logs: Map<string, StoredLog>, session: Session, rev = '1') {
  logs.set(session.id, {
    header: session.header,
    events: [...session.snapshotEvents()],
    inheritedEventCount: session.inheritedEventCount,
    revision: `rev-${session.id}-${rev}`,
  })
}

function okItems(outcome: { status: string; items?: unknown }) {
  if (outcome.status !== 'ok' || !Array.isArray(outcome.items)) {
    throw new Error(`expected ok items, got ${JSON.stringify(outcome)}`)
  }
  return outcome.items as Array<Record<string, unknown>>
}

function hit(id: string, overrides: Partial<SessionSearchSessionHit> = {}): SessionSearchSessionHit {
  return {
    sessionId: SessionId(id),
    title: `Title ${id}`,
    cwd: OTHER_CWD,
    createdAt: 100,
    match: {
      field: 'prompt',
      seq: SessionSeq(1),
      time: 100,
      snippet: `snippet for ${id}`,
      highlights: [],
    },
    ...overrides,
  }
}

describe('native ctx.sessionSearch integration (real SqliteSessionSearch)', () => {
  it('ranks sameCwd first, enriches live and persisted flags, and never calls disabled sessionQuery.searchSessions', async () => {
    const logs = new Map<string, StoredLog>()
    logs.set('cold-other', await createColdLog('cold-other', {
      cwd: OTHER_CWD,
      createdAt: 300,
      title: 'Cold Other',
      texts: ['needle token from cold other workspace'],
    }))
    logs.set('cold-here', await createColdLog('cold-here', {
      cwd: HERE_CWD,
      createdAt: 100,
      title: 'Cold Here',
      texts: ['needle token from cold here workspace'],
    }))

    const { ctx, query, getSearch } = await mountSqliteSearch(logs)
    const caller = await liveTestSession(ctx, SessionId('caller-live'), { cwd: HERE_CWD, createdAt: 50 })
    const liveHere = await liveTestSession(ctx, SessionId('live-here'), { cwd: HERE_CWD, createdAt: 200 })
    setTitle(liveHere, 'Live Here')
    say(liveHere, 'needle token from live here workspace')
    recordLive(logs, liveHere)

    const exec = { signal: new AbortController().signal, agent: { session: caller } }
    const result = await searchSessions(query, { query: 'needle token' }, exec, config, cursors, getSearch)
    expect(result.status).toBe('ok')
    expect(query.searchCalls).toBe(0)
    expect(result).not.toHaveProperty('complete')
    expect(result).not.toHaveProperty('indexState')

    const items = okItems(result)
    // Same-cwd sessions come before other-cwd sessions.
    expect(items.slice(0, 2).map(i => i.sessionId).sort()).toEqual(['cold-here', 'live-here'])
    expect(items[2]?.sessionId).toBe('cold-other')

    const liveRow = items.find(i => i.sessionId === 'live-here')
    expect(liveRow).toMatchObject({
      sessionId: 'live-here',
      title: 'Live Here',
      cwd: HERE_CWD,
      live: true,
      persisted: true,
      sameCwd: true,
      field: 'prompt',
      matchedBy: 'content',
      snippet: expect.stringContaining('needle token'),
    })
    expect(typeof liveRow?.seq).toBe('number')
    expect(typeof liveRow?.time).toBe('number')

    const coldRow = items.find(i => i.sessionId === 'cold-other')
    expect(coldRow).toMatchObject({
      sessionId: 'cold-other',
      title: 'Cold Other',
      cwd: OTHER_CWD,
      live: false,
      persisted: true,
      sameCwd: false,
      field: 'prompt',
      matchedBy: 'content',
    })

    // Explicit cwd filter narrows to that workspace only.
    const filteredCwd = await searchSessions(query, { query: 'needle token', cwd: OTHER_CWD }, exec, config, cursors, getSearch)
    expect(okItems(filteredCwd).map(i => i.sessionId)).toEqual(['cold-other'])
  })

  it('filters by parentSessions (parentSessionId, includeRoots, and both) and createdAt bounds', async () => {
    const logs = new Map<string, StoredLog>()
    logs.set('root-early', await createColdLog('root-early', {
      cwd: HERE_CWD,
      createdAt: 100,
      texts: ['lineage-marker in root'],
    }))
    logs.set('child-a', await createColdLog('child-a', {
      cwd: OTHER_CWD,
      createdAt: 200,
      parentSession: SessionId('root-early'),
      texts: ['lineage-marker in child a'],
    }))
    logs.set('child-b', await createColdLog('child-b', {
      cwd: OTHER_CWD,
      createdAt: 300,
      parentSession: SessionId('other-parent'),
      texts: ['lineage-marker in child b'],
    }))

    const { query, getSearch } = await mountSqliteSearch(logs)
    const exec = { signal: new AbortController().signal }

    const childrenOnly = await searchSessions(query, { query: 'lineage-marker', parentSessionId: 'root-early' }, exec, config, cursors, getSearch)
    expect(okItems(childrenOnly).map(i => i.sessionId)).toEqual(['child-a'])

    const rootsOnly = await searchSessions(query, { query: 'lineage-marker', includeRoots: true }, exec, config, cursors, getSearch)
    expect(okItems(rootsOnly).map(i => i.sessionId)).toEqual(['root-early'])

    const childrenAndRoots = await searchSessions(query, { query: 'lineage-marker', parentSessionId: 'root-early', includeRoots: true }, exec, config, cursors, getSearch)
    expect(okItems(childrenAndRoots).map(i => i.sessionId).sort()).toEqual(['child-a', 'root-early'])

    const createdRange = await searchSessions(query, { query: 'lineage-marker', createdFrom: 150, createdTo: 250 }, exec, config, cursors, getSearch)
    expect(okItems(createdRange).map(i => i.sessionId)).toEqual(['child-a'])

    const createdFrom = await searchSessions(query, { query: 'lineage-marker', createdFrom: 250 }, exec, config, cursors, getSearch)
    expect(okItems(createdFrom).map(i => i.sessionId)).toEqual(['child-b'])

    const createdTo = await searchSessions(query, { query: 'lineage-marker', createdTo: 150 }, exec, config, cursors, getSearch)
    expect(okItems(createdTo).map(i => i.sessionId)).toEqual(['root-early'])
  })

  it('deduplicates scope="both" across title and content phases and paginates seenIds cleanly across same and rest', async () => {
    const logs = new Map<string, StoredLog>()
    logs.set('title-exact', await createColdLog('title-exact', {
      cwd: OTHER_CWD,
      createdAt: 10,
      title: 'Aurora',
      texts: ['aurora body text also present'],
    }))
    logs.set('title-partial', await createColdLog('title-partial', {
      cwd: HERE_CWD,
      createdAt: 20,
      title: 'Aurora design notes',
      texts: ['aurora body text also present'],
    }))
    logs.set('content-here-1', await createColdLog('content-here-1', {
      cwd: HERE_CWD,
      createdAt: 30,
      title: 'Unrelated A',
      texts: ['aurora in same workspace 1'],
    }))
    logs.set('content-here-2', await createColdLog('content-here-2', {
      cwd: HERE_CWD,
      createdAt: 40,
      title: 'Unrelated B',
      texts: ['aurora in same workspace 2'],
    }))
    logs.set('content-other-1', await createColdLog('content-other-1', {
      cwd: OTHER_CWD,
      createdAt: 50,
      title: 'Unrelated C',
      texts: ['aurora in other workspace 1'],
    }))
    logs.set('content-third-1', await createColdLog('content-third-1', {
      cwd: THIRD_CWD,
      createdAt: 60,
      title: 'Unrelated D',
      texts: ['aurora in third workspace 1'],
    }))

    const { ctx, query, getSearch } = await mountSqliteSearch(logs)
    const caller = await liveTestSession(ctx, SessionId('caller-both'), { cwd: HERE_CWD, createdAt: 1 })
    const exec = { signal: new AbortController().signal, agent: { session: caller } }

    // Page 1 by 1 through all 6 hits — no duplicates, exact order: title hits -> sameCwd content -> rest content.
    const collected: Array<Record<string, unknown>> = []
    let cursor: string | undefined
    for (let page = 0; page < 10; page += 1) {
      const res = await searchSessions(query, { query: 'aurora', scope: 'both', limit: 1, cursor }, exec, config, cursors, getSearch)
      expect(res.status).toBe('ok')
      collected.push(...okItems(res))
      cursor = (res as { nextCursor?: string }).nextCursor
      if (cursor === undefined) break
    }
    expect(cursor).toBeUndefined()
    expect(collected).toHaveLength(6)
    expect(new Set(collected.map(i => i.sessionId)).size).toBe(6)
    expect(collected.slice(0, 2).map(i => [i.sessionId, i.matchedBy])).toEqual([
      ['title-exact', 'title'],
      ['title-partial', 'title'],
    ])
    expect(collected.slice(2, 4).every(i => i.matchedBy === 'content' && i.sameCwd === true)).toBe(true)
    expect(collected.slice(2, 4).map(i => i.sessionId).sort()).toEqual(['content-here-1', 'content-here-2'])
    expect(collected.slice(4, 6).every(i => i.matchedBy === 'content' && i.sameCwd === false)).toBe(true)
    expect(collected.slice(4, 6).map(i => i.sessionId).sort()).toEqual(['content-other-1', 'content-third-1'])
  })

  it('clamps per-pull limit to caps.maxLimit and loops with continuation:true to fill requested page', async () => {
    const logs = new Map<string, StoredLog>()
    for (let i = 1; i <= 7; i += 1) {
      logs.set(`s-${i}`, await createColdLog(`s-${i}`, {
        cwd: i <= 3 ? HERE_CWD : OTHER_CWD,
        createdAt: i * 10,
        title: `Session ${i}`,
        texts: [`clamping-token item ${i}`],
      }))
    }

    const { ctx, query, getSearch } = await mountSqliteSearch(logs, { defaultLimit: 2, maxLimit: 2 })
    const caller = await liveTestSession(ctx, SessionId('caller-clamp'), { cwd: HERE_CWD, createdAt: 1 })
    const exec = { signal: new AbortController().signal, agent: { session: caller } }

    const raw = getSearch()!
    const seenLimits: number[] = []
    const continuations: Array<boolean | undefined> = []
    const wrapped: SessionSearchHost = {
      capabilities: () => raw.capabilities(),
      stream(q, opts) {
        seenLimits.push(q.limit ?? -1)
        continuations.push(opts?.continuation)
        return raw.stream(q, opts)
      },
    }

    const page1 = await searchSessions(query, { query: 'clamping-token', limit: 5 }, exec, config, cursors, () => wrapped)
    expect(page1.status).toBe('ok')
    expect(okItems(page1)).toHaveLength(5)
    expect(okItems(page1).slice(0, 3).every(i => i.sameCwd === true)).toBe(true)
    expect(okItems(page1).slice(3, 5).every(i => i.sameCwd === false)).toBe(true)
    expect(seenLimits.every(l => l >= 1 && l <= 2)).toBe(true)
    // First pull is fresh (continuation omitted/false); subsequent intra-page pulls set continuation: true.
    expect(continuations[0]).toBeUndefined()
    expect(continuations.slice(1).every(flag => flag === true)).toBe(true)

    const page2 = await searchSessions(query, { query: 'clamping-token', limit: 5, cursor: (page1 as { nextCursor?: string }).nextCursor }, exec, config, cursors, () => wrapped)
    expect(page2.status).toBe('ok')
    expect(okItems(page2)).toHaveLength(2)
    expect(page2).not.toHaveProperty('nextCursor')
    const allIds = [...okItems(page1), ...okItems(page2)].map(i => i.sessionId)
    expect(new Set(allIds).size).toBe(7)
  })

  it('surfaces complete:false and indexState="indexing" from real SqliteSessionSearch while indexing slices remain', async () => {
    const logs = new Map<string, StoredLog>()
    for (let i = 1; i <= 5; i += 1) {
      logs.set(`slice-${i}`, await createColdLog(`slice-${i}`, {
        cwd: OTHER_CWD,
        createdAt: i * 10,
        texts: [`partial-slice-token item ${i}`],
      }))
    }

    const { query, getSearch } = await mountSqliteSearch(logs, { buildSessions: 2 })
    const res = await searchSessions(
      query,
      { query: 'partial-slice-token', limit: 10 },
      { signal: new AbortController().signal },
      config,
      cursors,
      getSearch,
    )
    expect(res).toMatchObject({
      status: 'ok',
      complete: false,
      indexState: 'indexing',
    })
    expect(okItems(res).length).toBeGreaterThanOrEqual(2)
  })
})

describe('ctx.sessionSearch edge cases, partial index visibility, cursor bounds, and error mapping', () => {
  async function mountBare() {
    const logs = new Map<string, StoredLog>()
    const ctx = new Context()
    contexts.push(ctx)
    await mountTestSessionStack(ctx)
    await ctx.plugin(MemoryPersistence, logs)
    await ctx.plugin(DisabledFallbackQuery)
    return { ctx, query: ctx.sessionQuery as DisabledFallbackQuery, logs }
  }

  it('filters out late-arriving caller.cwd hits during rest phase and continues with continuation:true', async () => {
    const { ctx, query } = await mountBare()
    const caller = await liveTestSession(ctx, SessionId('caller-skip'), { cwd: HERE_CWD, createdAt: 1 })
    const calls: Array<{ query: SessionSearchQuery; options?: SessionSearchOptions }> = []

    const allGlobal: SessionSearchSessionHit[] = [
      hit('same-late-1', { cwd: HERE_CWD }),
      hit('same-late-2', { cwd: HERE_CWD }),
      hit('other-1', { cwd: OTHER_CWD }),
      hit('other-2', { cwd: OTHER_CWD }),
    ]

    const mockSearch: SessionSearchHost = {
      capabilities: () => ({ enabled: true, indexedFields: ['title', 'prompt', 'response'], maxLimit: 10 }),
      async *stream(q, opts) {
        calls.push({ query: q, options: opts })
        const excl = new Set<string>(q.excludeSessionIds ?? [])
        if (q.scope?.kind === 'workspace') {
          yield { type: 'done', hasMore: false, complete: true }
          return
        }
        const remaining = allGlobal.filter(item => !excl.has(item.sessionId))
        const limit = q.limit ?? 10
        const page = remaining.slice(0, limit)
        if (page.length > 0) yield { type: 'matches', items: page }
        yield { type: 'done', hasMore: remaining.length > page.length, complete: true }
      },
    }

    const res = await searchSessions(
      query,
      { query: 'hello', limit: 2 },
      { signal: new AbortController().signal, agent: { session: caller } },
      config,
      cursors,
      () => mockSearch,
    )
    expect(res.status).toBe('ok')
    expect(okItems(res).map(i => i.sessionId)).toEqual(['other-1', 'other-2'])
    expect(res).not.toHaveProperty('nextCursor')
    // Verify title was excluded from content fields and continuation was set after the first pull.
    expect(calls[0]?.query.fields).toEqual(['prompt', 'response'])
    expect(calls[0]?.query.scope).toEqual({ kind: 'workspace', paths: [HERE_CWD] })
    expect(calls[0]?.options?.continuation).toBeUndefined()
    expect(calls[1]?.query.scope).toEqual({ kind: 'global' })
    expect(calls[1]?.options?.continuation).toBe(true)
    expect(calls[2]?.options?.continuation).toBe(true)
    expect(calls[2]?.query.excludeSessionIds).toEqual(expect.arrayContaining(['same-late-1', 'same-late-2']))
  })

  it('surfaces complete:false and indexState for indexing, settled, and failed partial responses', async () => {
    const { query } = await mountBare()

    for (const state of ['indexing', 'settled', 'failed'] as const) {
      const mockSearch: SessionSearchHost = {
        capabilities: () => ({ enabled: true, indexedFields: ['prompt'], maxLimit: 20 }),
        async *stream() {
          yield { type: 'matches', items: [hit('partial-1')] }
          yield { type: 'done', hasMore: false, complete: false, progress: { state, counts: { indexed: 1, total: 5 } } }
        },
      }
      const res = await searchSessions(query, { query: 'abc' }, { signal: new AbortController().signal }, config, cursors, () => mockSearch)
      expect(res).toMatchObject({
        status: 'ok',
        complete: false,
        indexState: state,
        items: [expect.objectContaining({ sessionId: 'partial-1', field: 'prompt', matchedBy: 'content' })],
      })
    }

    // Complete=false without progress omits indexState cleanly.
    const noProgress: SessionSearchHost = {
      capabilities: () => ({ enabled: true, indexedFields: ['prompt'], maxLimit: 20 }),
      async *stream() {
        yield { type: 'done', hasMore: false, complete: false }
      },
    }
    const noProgressRes = await searchSessions(query, { query: 'abc' }, { signal: new AbortController().signal }, config, cursors, () => noProgress)
    expect(noProgressRes).toMatchObject({ status: 'ok', complete: false, items: [] })
    expect(noProgressRes).not.toHaveProperty('indexState')
  })

  it('returns empty ok without calling stream when only title is indexed, and falls back when disabled', async () => {
    const { query } = await mountBare()
    const streamSpy = vi.fn()
    const titleOnlySearch: SessionSearchHost = {
      capabilities: () => ({ enabled: true, indexedFields: ['title'] as SessionSearchField[], maxLimit: 20 }),
      stream: streamSpy,
    }
    const empty = await searchSessions(query, { query: 'abc' }, { signal: new AbortController().signal }, config, cursors, () => titleOnlySearch)
    expect(empty).toMatchObject({ status: 'ok', items: [] })
    expect(streamSpy).not.toHaveBeenCalled()
    expect(query.searchCalls).toBe(0)

    const disabledCapsSearch: SessionSearchHost = {
      capabilities: (): SessionSearchCapabilities => ({ enabled: false, indexedFields: ['prompt'], maxLimit: 20 }),
      stream: streamSpy,
    }
    const fallback = await searchSessions(query, { query: 'abc' }, { signal: new AbortController().signal }, config, cursors, () => disabledCapsSearch)
    expect(query.searchCalls).toBe(1)
    expect(fallback).toMatchObject({ status: 'disabled', code: 'SESSION_QUERY_SEARCH_DISABLED' })
  })

  it('maps SessionSearchError codes accurately and rethrows SESSION_SEARCH_ABORTED', async () => {
    const { query } = await mountBare()

    const failing = (error: unknown): SessionSearchHost => ({
      capabilities: () => ({ enabled: true, indexedFields: ['prompt'], maxLimit: 20 }),
      async *stream(): AsyncIterable<SessionSearchStreamFrame> {
        throw error
      },
    })

    const disabled = await searchSessions(
      query,
      { query: 'abc' },
      { signal: new AbortController().signal },
      config,
      cursors,
      () => failing(new SessionSearchError('search disabled', 'SESSION_SEARCH_DISABLED')),
    )
    expect(disabled).toEqual({ status: 'disabled', code: 'SESSION_SEARCH_DISABLED', message: 'search disabled' })

    const indexFailed = await searchSessions(
      query,
      { query: 'abc' },
      { signal: new AbortController().signal },
      config,
      cursors,
      () => failing(new SessionSearchError('corrupt fts index', 'SESSION_SEARCH_INDEX_FAILED')),
    )
    expect(indexFailed).toEqual({ status: 'failed', code: 'SESSION_SEARCH_INDEX_FAILED', message: 'corrupt fts index' })

    const sourceUnavailable = await searchSessions(
      query,
      { query: 'abc' },
      { signal: new AbortController().signal },
      config,
      cursors,
      () => failing(new SessionSearchError('store unreadable', 'SESSION_SEARCH_SOURCE_UNAVAILABLE')),
    )
    expect(sourceUnavailable).toEqual({ status: 'failed', code: 'SESSION_SEARCH_SOURCE_UNAVAILABLE', message: 'store unreadable' })

    await expect(searchSessions(
      query,
      { query: 'abc' },
      { signal: new AbortController().signal },
      config,
      cursors,
      () => failing(new SessionSearchError('aborted', 'SESSION_SEARCH_ABORTED')),
    )).rejects.toMatchObject({ code: 'SESSION_SEARCH_ABORTED' })

    // Stream ending without a terminal done frame maps to SESSION_SEARCH_INDEX_FAILED.
    const noDone: SessionSearchHost = {
      capabilities: () => ({ enabled: true, indexedFields: ['prompt'], maxLimit: 20 }),
      async *stream() {
        yield { type: 'matches', items: [hit('x')] }
      },
    }
    const missingDone = await searchSessions(query, { query: 'abc' }, { signal: new AbortController().signal }, config, cursors, () => noDone)
    expect(missingDone).toMatchObject({ status: 'failed', code: 'SESSION_SEARCH_INDEX_FAILED' })
  })

  it('validates backend and seenIds cursor bounds and rejects mismatched backends', async () => {
    const { query } = await mountBare()

    const sign = (payload: Record<string, unknown>) => {
      const json = JSON.stringify(payload)
      return `${Buffer.from(json, 'utf8').toString('base64url')}.${createHmac('sha256', cursors.secret).update(json).digest('base64url')}`
    }

    // Valid session-search cursor with seenIds round-trips.
    const valid = encodeCursor({
      kind: 'search',
      filter: '{"q":"a"}',
      phase: 'rest',
      hostCursor: '',
      backend: 'session-search',
      seenIds: ['s-1', 's-2'],
    }, cursors)
    expect(decodeCursor(valid, 'search', cursors)).toMatchObject({ backend: 'session-search', seenIds: ['s-1', 's-2'] })

    // Invalid backend value.
    expect(() => decodeCursor(sign({ kind: 'search', filter: '{}', phase: 'rest', hostCursor: '', backend: 'other' }), 'search', cursors))
      .toThrow(/invalid/)
    // Empty or whitespace seenIds entry.
    expect(() => decodeCursor(sign({ kind: 'search', filter: '{}', phase: 'rest', hostCursor: '', backend: 'session-search', seenIds: [''] }), 'search', cursors))
      .toThrow(/invalid/)
    expect(() => decodeCursor(sign({ kind: 'search', filter: '{}', phase: 'rest', hostCursor: '', backend: 'session-search', seenIds: ['   '] }), 'search', cursors))
      .toThrow(/invalid/)
    // Exceeds MAX_SEARCH_SEEN_IDS.
    const tooMany = Array.from({ length: MAX_SEARCH_SEEN_IDS + 1 }, (_, i) => `s-${i}`)
    expect(() => decodeCursor(sign({ kind: 'search', filter: '{}', phase: 'rest', hostCursor: '', backend: 'session-search', seenIds: tooMany }), 'search', cursors))
      .toThrow(/invalid/)
    // Mixing seenIds with session-query backend or non-empty hostCursor.
    expect(() => decodeCursor(sign({ kind: 'search', filter: '{}', phase: 'rest', hostCursor: '', backend: 'session-query', seenIds: ['s-1'] }), 'search', cursors))
      .toThrow(/invalid/)
    expect(() => decodeCursor(sign({ kind: 'search', filter: '{}', phase: 'rest', hostCursor: 'x', backend: 'session-search', seenIds: ['s-1'] }), 'search', cursors))
      .toThrow(/invalid/)

    // Mismatched backend between page 1 (session-search) and page 2 (session-query fallback) is rejected.
    const mockSearch: SessionSearchHost = {
      capabilities: () => ({ enabled: true, indexedFields: ['prompt'], maxLimit: 10 }),
      async *stream() {
        yield { type: 'matches', items: [hit('s-1')] }
        yield { type: 'done', hasMore: true, complete: true }
      },
    }
    const page1 = await searchSessions(query, { query: 'abc', limit: 1 }, { signal: new AbortController().signal }, config, cursors, () => mockSearch)
    expect(page1.status).toBe('ok')
    const page1Cursor = (page1 as { nextCursor?: string }).nextCursor
    expect(typeof page1Cursor).toBe('string')

    const mismatched = await searchSessions(query, { query: 'abc', limit: 1, cursor: page1Cursor }, { signal: new AbortController().signal }, config, cursors, () => undefined)
    expect(mismatched).toMatchObject({ status: 'failed', code: 'SESSION_QUERY_INVALID_CURSOR' })
  })

  it('falls back to titlesFor when sessionSearch hit omits title', async () => {
    const { ctx, query } = await mountBare()
    const liveSession = await liveTestSession(ctx, SessionId('untitled-hit'), { cwd: OTHER_CWD, createdAt: 10 })
    setTitle(liveSession, 'Live Fallback Title')

    const mockSearch: SessionSearchHost = {
      capabilities: () => ({ enabled: true, indexedFields: ['prompt'], maxLimit: 10 }),
      async *stream() {
        yield {
          type: 'matches',
          items: [{
            sessionId: SessionId('untitled-hit'),
            cwd: OTHER_CWD,
            createdAt: 10,
            match: { field: 'prompt', seq: SessionSeq(1), time: 10, snippet: 'body snippet', highlights: [] },
          }],
        }
        yield { type: 'done', hasMore: false, complete: true }
      },
    }

    const res = await searchSessions(query, { query: 'body' }, { signal: new AbortController().signal }, config, cursors, () => mockSearch)
    expect(res.status).toBe('ok')
    expect(okItems(res)[0]).toMatchObject({
      sessionId: 'untitled-hit',
      title: 'Live Fallback Title',
      live: true,
      persisted: false,
    })
  })

  it('omits continuation on the first content search page after a title-only page 1 under scope:"both"', async () => {
    const { ctx, query } = await mountBare()
    const titled = await liveTestSession(ctx, SessionId('title-page1'), { cwd: OTHER_CWD, createdAt: 10 })
    setTitle(titled, 'Discovery query')
    const continuations: Array<boolean | undefined> = []
    const contentHits = [hit('content-p2'), hit('content-p3')]

    const mockSearch: SessionSearchHost = {
      capabilities: () => ({ enabled: true, indexedFields: ['prompt'], maxLimit: 10 }),
      async *stream(q, opts) {
        continuations.push(opts?.continuation)
        const excl = new Set<string>(q.excludeSessionIds ?? [])
        const remaining = contentHits.filter(item => !excl.has(item.sessionId))
        const page = remaining.slice(0, q.limit ?? 10)
        if (page.length > 0) yield { type: 'matches', items: page }
        yield { type: 'done', hasMore: remaining.length > page.length, complete: true }
      },
    }

    const page1 = await searchSessions(query, { query: 'discovery', scope: 'both', limit: 1 }, { signal: new AbortController().signal }, config, cursors, () => mockSearch)
    expect(page1.status).toBe('ok')
    expect(okItems(page1).map(i => [i.sessionId, i.matchedBy])).toEqual([['title-page1', 'title']])
    expect(continuations).toEqual([])

    const page2 = await searchSessions(query, { query: 'discovery', scope: 'both', limit: 1, cursor: (page1 as { nextCursor?: string }).nextCursor }, { signal: new AbortController().signal }, config, cursors, () => mockSearch)
    expect(page2.status).toBe('ok')
    expect(okItems(page2).map(i => [i.sessionId, i.matchedBy])).toEqual([['content-p2', 'content']])
    expect(continuations).toEqual([undefined])

    const page3 = await searchSessions(query, { query: 'discovery', scope: 'both', limit: 1, cursor: (page2 as { nextCursor?: string }).nextCursor }, { signal: new AbortController().signal }, config, cursors, () => mockSearch)
    expect(page3.status).toBe('ok')
    expect(okItems(page3).map(i => [i.sessionId, i.matchedBy])).toEqual([['content-p3', 'content']])
    expect(continuations).toEqual([undefined, true])
  })

  it('sets complete:false when native sessionSearch pagination exceeds MAX_SEARCH_SEEN_IDS instead of truncating silently', async () => {
    const { query } = await mountBare()
    const priorSeen = Array.from({ length: MAX_SEARCH_SEEN_IDS }, (_, i) => `seen-${i}`)
    const incomingCursor = encodeCursor({
      kind: 'search',
      filter: JSON.stringify({ text: 'dense', scope: 'content', filters: [], cwd: null, limit: 1, rankSameCwd: false }),
      phase: 'rest',
      hostCursor: '',
      backend: 'session-search',
      seenIds: priorSeen,
    }, cursors)

    const mockSearch: SessionSearchHost = {
      capabilities: () => ({ enabled: true, indexedFields: ['prompt'], maxLimit: 20 }),
      async *stream() {
        yield { type: 'matches', items: [hit('overflow-1')] }
        yield { type: 'done', hasMore: true, complete: true }
      },
    }

    const res = await searchSessions(
      query,
      { query: 'dense', limit: 1, cursor: incomingCursor },
      { signal: new AbortController().signal },
      config,
      cursors,
      () => mockSearch,
    )
    expect(res).toMatchObject({
      status: 'ok',
      complete: false,
    })
    expect(res).not.toHaveProperty('nextCursor')
    expect(okItems(res).map(i => i.sessionId)).toEqual(['overflow-1'])
  })
})
