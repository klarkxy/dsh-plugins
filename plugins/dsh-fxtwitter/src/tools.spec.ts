import { describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { FX_USER_AGENT, type FetchLike } from './client.ts'
import {
  TOOL_NAMES,
  X_CONVERSATION,
  X_POST,
  X_PROFILE,
  X_THREAD,
  X_USER_ARTICLES,
  X_USER_MEDIA,
  createFxTwitterTools,
} from './tools.ts'

const rawStatus = {
  id: '1234567890',
  url: 'https://x.com/alice/status/1234567890',
  text: 'hello world',
  raw_text: 'raw hello world',
  lang: 'en',
  created_at: 'Mon Jan 01 00:00:00 +0000 2026',
  author: { screen_name: 'alice', name: 'Alice', followers: 1200, verification: { verified: true } },
  replies: 12,
  reposts: 34,
  likes: 1200,
  views: 1250,
}

const rawUser = {
  id: '42',
  name: 'Alice',
  screen_name: 'alice',
  description: 'hello bio',
  followers: 1200,
  following: 34,
  statuses: 56,
  media_count: 7,
  likes: 890,
  verification: { verified: true, type: 'individual' },
}

interface RecordedCall {
  url: string
  init: RequestInit
}

function fakeFetch(json: unknown, status = 200) {
  const calls: RecordedCall[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(json), { status })
  }
  return { fetch, calls }
}

const signal = new AbortController().signal

function tool(name: string, fetch: FetchLike): ToolDefinition {
  const found = createFxTwitterTools({ fetch }).find(item => item.name === name)
  if (!found) throw new Error(`missing tool ${name}`)
  return found
}

async function run(name: string, fetch: FetchLike, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return await tool(name, fetch).execute(args, { signal } as never) as Record<string, unknown>
}

describe('tool creation and metadata', () => {
  it('creates exactly the six required tools', () => {
    expect(createFxTwitterTools().map(item => item.name)).toEqual([...TOOL_NAMES])
    expect([...TOOL_NAMES]).toEqual([
      'x_post', 'x_thread', 'x_conversation', 'x_profile', 'x_user_media', 'x_user_articles',
    ])
  })

  it('marks every definition read-only for the host retry policy', () => {
    for (const item of createFxTwitterTools()) expect(item.hostEffect).toBe('read-only')
  })

  it('describes the read-only nature, search outage, and broken timeline endpoint', () => {
    for (const item of createFxTwitterTools()) {
      expect(item.description).toContain('Read-only')
      expect(item.description).toContain('HTTP 503')
      expect(item.description).toContain('web_search')
      expect(item.description).toContain('/2/profile/{handle}/statuses')
      expect(item.description).toContain('HTTP 500')
    }
  })

  it('documents the default count and that upstream may return fewer posts', () => {
    for (const name of [X_USER_MEDIA, X_USER_ARTICLES]) {
      const definition = tool(name, fakeFetch({}).fetch)
      expect(definition.description).toContain('count is 1-50 and defaults to 20')
      expect(definition.description).toContain('may return fewer posts than requested')
      const properties = (definition.parameters as {
        properties?: Record<string, { default?: unknown; description?: string }>
      }).properties
      const count = properties?.count
      expect(count?.default).toBe(20)
      expect(String(count?.description)).toContain('may return fewer posts than requested')
    }
  })
})

describe('x_post', () => {
  it('builds the exact status URL with only provided query params', async () => {
    const { fetch, calls } = fakeFetch({ code: 200, status: rawStatus, author: rawStatus.author })
    const value = await run(X_POST, fetch, { target: 'https://x.com/alice/status/1234567890', lang: 'zh-cn', captions: true })
    expect(calls[0]!.url).toBe('https://api.fxtwitter.com/2/status/1234567890?lang=zh-cn&captions=true')
    expect(calls[0]!.init.headers).toEqual({ accept: 'application/json', 'user-agent': FX_USER_AGENT })
    const post = value.post as Record<string, unknown>
    expect(post.text).toBe('hello world')
    expect(post.raw_text).toBeUndefined()
    expect(value.text).toContain('@alice (Alice) — Mon Jan 01 00:00:00 +0000 2026')
    expect(value.text).toContain('hello world')
    expect(value.text).toContain('[12 replies · 34 reposts · 1.2K likes · 1.3K views]')
  })

  it('omits query params that were not provided', async () => {
    const { fetch, calls } = fakeFetch({ code: 200, status: rawStatus })
    await run(X_POST, fetch, { target: '1234567890', captions: false })
    expect(calls[0]!.url).toBe('https://api.fxtwitter.com/2/status/1234567890')
  })

  it('soft-fails on an invalid target without calling fetch', async () => {
    const { fetch, calls } = fakeFetch({ code: 200, status: rawStatus })
    const value = await run(X_POST, fetch, { target: 'not a post' })
    expect(calls).toHaveLength(0)
    expect(typeof value.error).toBe('string')
    expect(String(value.error)).toContain('invalid target')
    expect(String(value.error)).toContain('numeric post id')
    expect(String(value.error)).toContain('x_profile')
    expect(String(value.text).startsWith('x_post failed: ')).toBe(true)
  })

  it('soft-fails on HTTP 200 with envelope code 503 and on 404', async () => {
    const unavailable = fakeFetch({ code: 503, message: 'X/Twitter search is unavailable due to current API limitations.' }, 200)
    const first = await run(X_POST, unavailable.fetch, { target: '1234567890' })
    expect(first.error).toBe('HTTP 503 — X/Twitter search is unavailable due to current API limitations.')
    expect(first.text).toBe('x_post failed: HTTP 503 — X/Twitter search is unavailable due to current API limitations.')

    const notFound = fakeFetch({ code: 404, message: 'NOT_FOUND' }, 404)
    const second = await run(X_POST, notFound.fetch, { target: '1234567890' })
    expect(second.error).toBe('HTTP 404 — post is unavailable (deleted, protected, or wrong id)')
    expect(String(second.text).startsWith('x_post failed: ')).toBe(true)
  })

  it('soft-fails when the response omits the post object', async () => {
    const { fetch } = fakeFetch({ code: 200, message: 'OK' })
    const value = await run(X_POST, fetch, { target: '1234567890' })
    expect(value.error).toBe('the API returned no post')
    expect(value.text).toBe('x_post failed: the API returned no post')
    expect('post' in value).toBe(false)
  })
})

describe('x_thread', () => {
  it('builds the thread URL and returns the focal post plus thread', async () => {
    const { fetch, calls } = fakeFetch({
      code: 200,
      status: rawStatus,
      thread: [rawStatus, { ...rawStatus, id: '2222222222', text: 'second post' }],
      author: rawStatus.author,
    })
    const value = await run(X_THREAD, fetch, { target: 'https://x.com/i/web/status/1234567890' })
    expect(calls[0]!.url).toBe('https://api.fxtwitter.com/2/thread/1234567890')
    expect((value.post as Record<string, unknown>).id).toBe('1234567890')
    expect(Array.isArray(value.thread)).toBe(true)
    expect((value.thread as unknown[]).length).toBe(2)
    expect(value.text).toContain('Thread (2):')
    expect(value.text).toContain('2. @alice (Alice)')
    expect(value.text).toContain('second post')
  })

  it('soft-fails on an invalid target', async () => {
    const { fetch } = fakeFetch({ code: 200 })
    const value = await run(X_THREAD, fetch, { target: '' })
    expect(String(value.text).startsWith('x_thread failed: ')).toBe(true)
    expect(String(value.error)).toContain('invalid target')
  })

  it('soft-fails when the response omits the post object', async () => {
    const { fetch } = fakeFetch({ code: 200, thread: [rawStatus] })
    const value = await run(X_THREAD, fetch, { target: '1234567890' })
    expect(value.error).toBe('the API returned no post')
    expect(value.text).toBe('x_thread failed: the API returned no post')
  })
})

describe('x_conversation', () => {
  it('passes ranking_mode, cursor, lang, and returns next_cursor from cursor.bottom', async () => {
    const { fetch, calls } = fakeFetch({
      code: 200,
      status: rawStatus,
      thread: [rawStatus],
      replies: [{ ...rawStatus, id: '3333333333', text: 'a reply' }],
      cursor: { bottom: 'NEXT-CURSOR' },
    })
    const value = await run(X_CONVERSATION, fetch, {
      target: '1234567890',
      ranking_mode: 'recency',
      cursor: 'PREV==',
      lang: 'en',
    })
    expect(calls[0]!.url).toBe('https://api.fxtwitter.com/2/conversation/1234567890?lang=en&ranking_mode=recency&cursor=PREV%3D%3D')
    expect(value.next_cursor).toBe('NEXT-CURSOR')
    expect((value.replies as unknown[]).length).toBe(1)
    expect(value.text).toContain('Thread context (1):')
    expect(value.text).toContain('Replies (1):')
    expect(value.text).toContain('NEXT-CURSOR')
    expect(value.text).toContain('cursor parameter')
  })

  it('omits ranking_mode, cursor, and next_cursor when absent', async () => {
    const { fetch, calls } = fakeFetch({ code: 200, status: rawStatus, thread: [], replies: [], cursor: {} })
    const value = await run(X_CONVERSATION, fetch, { target: '1234567890' })
    expect(calls[0]!.url).toBe('https://api.fxtwitter.com/2/conversation/1234567890')
    expect('next_cursor' in value).toBe(false)
    expect(value.text).toContain('Thread context (0):')
    expect(value.text).toContain('Replies (0):')
  })

  it('soft-fails on HTTP 500', async () => {
    const { fetch } = fakeFetch({ code: 500, message: 'boom' }, 500)
    const value = await run(X_CONVERSATION, fetch, { target: '1234567890' })
    expect(value.text).toBe('x_conversation failed: HTTP 500 — boom')
  })

  it('soft-fails when the response omits the post object', async () => {
    const { fetch } = fakeFetch({ code: 200, replies: [rawStatus] })
    const value = await run(X_CONVERSATION, fetch, { target: '1234567890' })
    expect(value.error).toBe('the API returned no post')
    expect(value.text).toBe('x_conversation failed: the API returned no post')
  })
})

describe('x_profile', () => {
  it('builds the profile URL for @name, bare name, profile URL, and id:<rest_id>', async () => {
    for (const [handle, expectedPath] of [
      ['@jack', '/2/profile/jack'],
      ['jack', '/2/profile/jack'],
      ['https://x.com/jack', '/2/profile/jack'],
      ['id:12345', '/2/profile/id%3A12345'],
    ] as const) {
      const { fetch, calls } = fakeFetch({ code: 200, message: 'OK', user: rawUser })
      const value = await run(X_PROFILE, fetch, { handle })
      expect(calls[0]!.url).toBe(`https://api.fxtwitter.com${expectedPath}`)
      expect((value.profile as Record<string, unknown>).handle).toBe('alice')
      expect(value.text).toContain('@alice (Alice)')
      expect(value.text).toContain('hello bio')
    }
  })

  it('soft-fails on an invalid handle', async () => {
    const { fetch, calls } = fakeFetch({ code: 200, user: rawUser })
    const value = await run(X_PROFILE, fetch, { handle: 'https://x.com/home' })
    expect(calls).toHaveLength(0)
    expect(String(value.error)).toContain('invalid handle')
    expect(String(value.error)).toContain('id:<rest_id>')
    expect(String(value.error)).toContain('x_post')
    expect(String(value.text).startsWith('x_profile failed: ')).toBe(true)
  })

  it('soft-fails with the account unavailable message on 404', async () => {
    const { fetch } = fakeFetch({ code: 404, message: 'NOT_FOUND' }, 404)
    const value = await run(X_PROFILE, fetch, { handle: 'nobody' })
    expect(value.error).toBe('HTTP 404 — account is unavailable (deleted, protected, or wrong id)')
  })

  it('soft-fails when the response omits the profile object', async () => {
    const { fetch } = fakeFetch({ code: 200, message: 'OK', user: null })
    const value = await run(X_PROFILE, fetch, { handle: 'jack' })
    expect(value.error).toBe('the API returned no profile')
    expect(value.text).toBe('x_profile failed: the API returned no profile')
    expect('profile' in value).toBe(false)
  })
})

describe('x_user_media and x_user_articles', () => {
  const results = { code: 200, results: [rawStatus], cursor: { top: 'TOP', bottom: 'BOTTOM' } }

  it('lists media with count and cursor pass-through', async () => {
    const { fetch, calls } = fakeFetch(results)
    const value = await run(X_USER_MEDIA, fetch, { handle: 'alice', count: 5, cursor: 'CUR' })
    expect(calls[0]!.url).toBe('https://api.fxtwitter.com/2/profile/alice/media?count=5&cursor=CUR')
    expect((value.posts as unknown[]).length).toBe(1)
    expect(value.next_cursor).toBe('BOTTOM')
    expect(value.text).toContain('1. @alice (Alice)')
    expect(value.text).toContain('BOTTOM')
  })

  it('sends the default count of 20 when omitted on both list tools', async () => {
    const media = fakeFetch(results)
    const mediaValue = await run(X_USER_MEDIA, media.fetch, { handle: '@alice' })
    expect(media.calls[0]!.url).toBe('https://api.fxtwitter.com/2/profile/alice/media?count=20')
    expect(mediaValue.next_cursor).toBe('BOTTOM')

    const articles = fakeFetch(results)
    const articlesValue = await run(X_USER_ARTICLES, articles.fetch, { handle: '@alice' })
    expect(articles.calls[0]!.url).toBe('https://api.fxtwitter.com/2/profile/alice/articles?count=20')
    expect(articlesValue.next_cursor).toBe('BOTTOM')
    expect(String(articlesValue.text).startsWith('1. @alice (Alice)')).toBe(true)
  })

  it('returns an empty list when the API omits results', async () => {
    const { fetch } = fakeFetch({ code: 200, message: 'OK' })
    const value = await run(X_USER_MEDIA, fetch, { handle: 'alice' })
    expect(value.posts).toEqual([])
    expect(value.text).toBe('No posts returned.')
    expect('next_cursor' in value).toBe(false)
  })

  it('rejects out-of-range count as a soft error', async () => {
    const { fetch, calls } = fakeFetch(results)
    const value = await run(X_USER_MEDIA, fetch, { handle: 'alice', count: 0 })
    expect(calls).toHaveLength(0)
    expect(value.text).toBe('x_user_media failed: count must be an integer between 1 and 50.')
  })

  it('soft-fails on invalid handle and 503 responses', async () => {
    const { fetch } = fakeFetch(results)
    const bad = await run(X_USER_ARTICLES, fetch, { handle: 'bad handle' })
    expect(String(bad.text).startsWith('x_user_articles failed: ')).toBe(true)

    const failing = fakeFetch({ code: 503, message: 'X/Twitter search is unavailable due to current API limitations.' }, 200)
    const unavailable = await run(X_USER_MEDIA, failing.fetch, { handle: 'alice' })
    expect(unavailable.text).toBe('x_user_media failed: HTTP 503 — X/Twitter search is unavailable due to current API limitations.')
  })
})

describe('caller abort', () => {
  it('throws instead of returning a soft error', async () => {
    const controller = new AbortController()
    controller.abort(new Error('caller stopped'))
    const { fetch } = fakeFetch({ code: 200, status: rawStatus })
    const definition = tool(X_POST, fetch)
    await expect(definition.execute({ target: '1234567890' }, { signal: controller.signal } as never))
      .rejects.toThrow('caller stopped')
  })
})

describe('output render', () => {
  it('renders text for success and error values', async () => {
    const definition = tool(X_POST, fakeFetch({ code: 200 }).fetch)
    expect(definition.output.render({}, { text: 'hello' } as never)).toEqual([{ type: 'text', text: 'hello' }])
    expect(definition.output.render({}, { error: 'e', text: 'x_post failed: e' } as never))
      .toEqual([{ type: 'text', text: 'x_post failed: e' }])
    expect(definition.output.render({}, {} as never)).toEqual([{ type: 'text', text: '' }])
  })
})
