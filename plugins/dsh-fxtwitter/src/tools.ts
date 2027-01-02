/**
 * The six read-only FxTwitter agent tools.
 * API and validation problems come back as `{ error, text }`; throwing is
 * reserved for caller abort via `exec.signal`.
 */
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { fxRequest, type FetchLike } from './client.ts'
import {
  isRecord,
  normalizePost,
  normalizePostList,
  normalizeProfile,
  type JsonValue,
  type NormalizedPost,
} from './normalize.ts'
import { renderConversation, renderPostBlock, renderPostsList, renderProfile, renderThreadView } from './render.ts'
import { parseHandleTarget, parsePostTarget } from './target.ts'

export const TOOL_NAMES = [
  'x_post',
  'x_thread',
  'x_conversation',
  'x_profile',
  'x_user_media',
  'x_user_articles',
] as const

export const X_POST = 'x_post'
export const X_THREAD = 'x_thread'
export const X_CONVERSATION = 'x_conversation'
export const X_PROFILE = 'x_profile'
export const X_USER_MEDIA = 'x_user_media'
export const X_USER_ARTICLES = 'x_user_articles'

export interface FxTwitterToolOptions {
  fetch?: FetchLike | typeof fetch
}

export type FxTwitterToolDefinition = ToolDefinition & { readonly hostEffect: 'read-only' }

// Attach after defineTool: the standard host drops unknown options, while
// the thread-management host records this field before deciding retry safety.
function readOnlyTool(definition: ToolDefinition): FxTwitterToolDefinition {
  return { ...definition, hostEffect: 'read-only' }
}

const OUTPUT = {
  schema: { type: 'object' as const, additionalProperties: true as const },
  render: (_args: unknown, value: unknown) => [
    { type: 'text' as const, text: String((value as { text?: unknown } | undefined)?.text ?? '') },
  ],
}

const READ_ONLY_NOTICE = 'Read-only: no login or API key is required.'
const SEARCH_NOTICE = 'X keyword search is unavailable upstream (HTTP 503), so use web_search to search.'
const TIMELINE_NOTICE = 'The upstream /2/profile/{handle}/statuses endpoint is broken (HTTP 500), so a plain recent-post timeline is deliberately not offered; use x_user_media or x_user_articles instead.'
const LIMITS_NOTICE = `${READ_ONLY_NOTICE} ${SEARCH_NOTICE} ${TIMELINE_NOTICE}`

function shorten(value: unknown): string {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return text.length > 80 ? `${text.slice(0, 77)}...` : text
}

function invalidTargetMessage(toolName: string, raw: unknown): string {
  return `invalid target ${JSON.stringify(shorten(raw))}. Pass a post URL such as https://x.com/user/status/1234567890, or a numeric post id of up to 25 digits. For an account, use x_profile, x_user_media, or x_user_articles instead of ${toolName}.`
}

function invalidHandleMessage(toolName: string, raw: unknown): string {
  return `invalid handle ${JSON.stringify(shorten(raw))}. Pass @name, a bare handle, a profile URL such as https://x.com/name, or id:<rest_id>. For an individual post, use x_post, x_thread, or x_conversation instead of ${toolName}.`
}

function failure(toolName: string, message: string): Record<string, JsonValue> {
  return { error: message, text: `${toolName} failed: ${message}` }
}

function success(value: Record<string, unknown>): Record<string, JsonValue> {
  return value as unknown as Record<string, JsonValue>
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

function commonParams(args: { lang?: string; captions?: boolean }): Record<string, string | undefined> {
  const params: Record<string, string | undefined> = {}
  const lang = typeof args.lang === 'string' ? args.lang.trim() : ''
  if (lang.length > 0) params.lang = lang
  if (args.captions === true) params.captions = 'true'
  return params
}

function addCursor(params: Record<string, string | undefined>, cursor: unknown): void {
  if (typeof cursor === 'string' && cursor.length > 0) params.cursor = cursor
}

function cursorBottom(body: Record<string, unknown>): string | undefined {
  const cursor = body.cursor
  if (!isRecord(cursor)) return undefined
  const bottom = cursor.bottom
  return typeof bottom === 'string' && bottom.length > 0 ? bottom : undefined
}

function resolvePostTarget(toolName: string, target: unknown): string | Record<string, JsonValue> {
  const id = typeof target === 'string' ? parsePostTarget(target) : undefined
  if (id === undefined) return failure(toolName, invalidTargetMessage(toolName, target))
  return id
}

function resolveHandle(toolName: string, handle: unknown): string | Record<string, JsonValue> {
  const parsed = typeof handle === 'string' ? parseHandleTarget(handle) : undefined
  if (parsed === undefined) return failure(toolName, invalidHandleMessage(toolName, handle))
  return parsed
}

function listValue(posts: NormalizedPost[], nextCursor: string | undefined, render: (posts: NormalizedPost[], cursor: string | undefined) => string): Record<string, JsonValue> {
  const value: Record<string, unknown> = { posts }
  if (nextCursor !== undefined) value.next_cursor = nextCursor
  value.text = render(posts, nextCursor)
  return success(value)
}

export function createFxTwitterTools(options: FxTwitterToolOptions = {}): FxTwitterToolDefinition[] {
  const request = (
    path: string,
    params: Record<string, string | undefined>,
    signal: AbortSignal,
    subject: 'post' | 'account',
  ) => fxRequest(path, params, { fetch: options.fetch, signal, subject })

  const xPost = readOnlyTool(defineTool({
    name: X_POST,
    description: `Fetch one X/Twitter post by URL or numeric id from the public FxTwitter API and return the normalized post plus readable text. ${LIMITS_NOTICE}`,
    parameters: {
      target: { type: 'string', required: true, description: 'Post URL (x.com, twitter.com, fxtwitter.com, fixupx.com, vxtwitter.com, twittpr.com) or a numeric post id of up to 25 digits.' },
      lang: { type: 'string', description: 'Translation target language such as en or zh-cn.' },
      captions: { type: 'boolean', description: 'When true, adds WebVTT caption tracks to videos; costs extra upstream requests.' },
    },
    output: OUTPUT,
    timeoutMs: 25_000,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const id = resolvePostTarget(X_POST, args.target)
      if (typeof id !== 'string') return id
      try {
        const result = await request(`/2/status/${encodeURIComponent(id)}`, commonParams(args), exec.signal, 'post')
        if (!result.ok) return failure(X_POST, result.message)
        if (!isRecord(result.body.status)) return failure(X_POST, 'the API returned no post')
        const post = normalizePost(result.body.status)
        return success({ post, text: renderPostBlock(post) })
      } catch (error) {
        if (exec.signal.aborted) throw error
        return failure(X_POST, errorMessage(error))
      }
    },
  }))

  const xThread = readOnlyTool(defineTool({
    name: X_THREAD,
    description: `Unroll an X/Twitter thread from its post URL or numeric id through the public FxTwitter API, returning the focal post, the full thread, and readable text. ${LIMITS_NOTICE}`,
    parameters: {
      target: { type: 'string', required: true, description: 'Post URL (x.com, twitter.com, fxtwitter.com, fixupx.com, vxtwitter.com, twittpr.com) or a numeric post id of up to 25 digits.' },
      lang: { type: 'string', description: 'Translation target language such as en or zh-cn.' },
      captions: { type: 'boolean', description: 'When true, adds WebVTT caption tracks to videos; costs extra upstream requests.' },
    },
    output: OUTPUT,
    timeoutMs: 25_000,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const id = resolvePostTarget(X_THREAD, args.target)
      if (typeof id !== 'string') return id
      try {
        const result = await request(`/2/thread/${encodeURIComponent(id)}`, commonParams(args), exec.signal, 'post')
        if (!result.ok) return failure(X_THREAD, result.message)
        if (!isRecord(result.body.status)) return failure(X_THREAD, 'the API returned no post')
        const post = normalizePost(result.body.status)
        const thread = normalizePostList(result.body.thread)
        return success({ post, thread, text: renderThreadView(post, thread) })
      } catch (error) {
        if (exec.signal.aborted) throw error
        return failure(X_THREAD, errorMessage(error))
      }
    },
  }))

  const xConversation = readOnlyTool(defineTool({
    name: X_CONVERSATION,
    description: `Read an X/Twitter post with its thread context and replies through the public FxTwitter API. ranking_mode likes is the default; recency orders replies by time. Pass next_cursor back as cursor to fetch the next page. ${LIMITS_NOTICE}`,
    parameters: {
      target: { type: 'string', required: true, description: 'Post URL (x.com, twitter.com, fxtwitter.com, fixupx.com, vxtwitter.com, twittpr.com) or a numeric post id of up to 25 digits.' },
      ranking_mode: { type: 'string', enum: ['likes', 'recency'], default: 'likes', description: 'Reply ordering: likes (default) or recency.' },
      cursor: { type: 'string', description: 'Pagination cursor returned as next_cursor by the previous page.' },
      lang: { type: 'string', description: 'Translation target language such as en or zh-cn.' },
      captions: { type: 'boolean', description: 'When true, adds WebVTT caption tracks to videos; costs extra upstream requests.' },
    },
    output: OUTPUT,
    timeoutMs: 25_000,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const id = resolvePostTarget(X_CONVERSATION, args.target)
      if (typeof id !== 'string') return id
      const params = commonParams(args)
      if (args.ranking_mode === 'likes' || args.ranking_mode === 'recency') params.ranking_mode = args.ranking_mode
      addCursor(params, args.cursor)
      try {
        const result = await request(`/2/conversation/${encodeURIComponent(id)}`, params, exec.signal, 'post')
        if (!result.ok) return failure(X_CONVERSATION, result.message)
        if (!isRecord(result.body.status)) return failure(X_CONVERSATION, 'the API returned no post')
        const post = normalizePost(result.body.status)
        const thread = normalizePostList(result.body.thread)
        const replies = normalizePostList(result.body.replies)
        const nextCursor = cursorBottom(result.body)
        const value: Record<string, unknown> = { post, thread, replies }
        if (nextCursor !== undefined) value.next_cursor = nextCursor
        value.text = renderConversation(post, thread, replies, nextCursor)
        return success(value)
      } catch (error) {
        if (exec.signal.aborted) throw error
        return failure(X_CONVERSATION, errorMessage(error))
      }
    },
  }))

  const xProfile = readOnlyTool(defineTool({
    name: X_PROFILE,
    description: `Read one X/Twitter account profile through the public FxTwitter API and return the normalized profile plus readable text. The handle may be @name, a bare name, a profile URL, or id:<rest_id>. ${LIMITS_NOTICE}`,
    parameters: {
      handle: { type: 'string', required: true, description: 'Account handle as @name or bare name, a profile URL, or id:<rest_id>.' },
    },
    output: OUTPUT,
    timeoutMs: 25_000,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const handle = resolveHandle(X_PROFILE, args.handle)
      if (typeof handle !== 'string') return handle
      try {
        const result = await request(`/2/profile/${encodeURIComponent(handle)}`, {}, exec.signal, 'account')
        if (!result.ok) return failure(X_PROFILE, result.message)
        if (!isRecord(result.body.user)) return failure(X_PROFILE, 'the API returned no profile')
        const profile = normalizeProfile(result.body.user)
        return success({ profile, text: renderProfile(profile) })
      } catch (error) {
        if (exec.signal.aborted) throw error
        return failure(X_PROFILE, errorMessage(error))
      }
    },
  }))

  const xUserMedia = readOnlyTool(defineTool({
    name: X_USER_MEDIA,
    description: `List an X/Twitter account's posts that carry media through the public FxTwitter API. count is 1-50 and defaults to 20; upstream may return fewer posts than requested. Pass next_cursor back as cursor to fetch the next page. ${LIMITS_NOTICE}`,
    parameters: {
      handle: { type: 'string', required: true, description: 'Account handle as @name or bare name, a profile URL, or id:<rest_id>.' },
      count: { type: 'integer', default: 20, description: 'Number of posts to request, 1-50 (default 20). Upstream may return fewer posts than requested.' },
      cursor: { type: 'string', description: 'Pagination cursor returned as next_cursor by the previous page.' },
    },
    output: OUTPUT,
    timeoutMs: 25_000,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const handle = resolveHandle(X_USER_MEDIA, args.handle)
      if (typeof handle !== 'string') return handle
      const params: Record<string, string | undefined> = {}
      if (args.count !== undefined) {
        if (!Number.isInteger(args.count) || args.count < 1 || args.count > 50) {
          return failure(X_USER_MEDIA, 'count must be an integer between 1 and 50.')
        }
      }
      params.count = String(args.count ?? 20)
      addCursor(params, args.cursor)
      try {
        const result = await request(`/2/profile/${encodeURIComponent(handle)}/media`, params, exec.signal, 'account')
        if (!result.ok) return failure(X_USER_MEDIA, result.message)
        return listValue(
          normalizePostList(result.body.results),
          cursorBottom(result.body),
          (posts, cursor) => renderPostsList(posts, cursor),
        )
      } catch (error) {
        if (exec.signal.aborted) throw error
        return failure(X_USER_MEDIA, errorMessage(error))
      }
    },
  }))

  const xUserArticles = readOnlyTool(defineTool({
    name: X_USER_ARTICLES,
    description: `List an X/Twitter account's articles through the public FxTwitter API. count is 1-50 and defaults to 20; upstream may return fewer posts than requested. Pass next_cursor back as cursor to fetch the next page. ${LIMITS_NOTICE}`,
    parameters: {
      handle: { type: 'string', required: true, description: 'Account handle as @name or bare name, a profile URL, or id:<rest_id>.' },
      count: { type: 'integer', default: 20, description: 'Number of posts to request, 1-50 (default 20). Upstream may return fewer posts than requested.' },
      cursor: { type: 'string', description: 'Pagination cursor returned as next_cursor by the previous page.' },
    },
    output: OUTPUT,
    timeoutMs: 25_000,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const handle = resolveHandle(X_USER_ARTICLES, args.handle)
      if (typeof handle !== 'string') return handle
      const params: Record<string, string | undefined> = {}
      if (args.count !== undefined) {
        if (!Number.isInteger(args.count) || args.count < 1 || args.count > 50) {
          return failure(X_USER_ARTICLES, 'count must be an integer between 1 and 50.')
        }
      }
      params.count = String(args.count ?? 20)
      addCursor(params, args.cursor)
      try {
        const result = await request(`/2/profile/${encodeURIComponent(handle)}/articles`, params, exec.signal, 'account')
        if (!result.ok) return failure(X_USER_ARTICLES, result.message)
        return listValue(
          normalizePostList(result.body.results),
          cursorBottom(result.body),
          (posts, cursor) => renderPostsList(posts, cursor),
        )
      } catch (error) {
        if (exec.signal.aborted) throw error
        return failure(X_USER_ARTICLES, errorMessage(error))
      }
    },
  }))

  return [xPost, xThread, xConversation, xProfile, xUserMedia, xUserArticles]
}
