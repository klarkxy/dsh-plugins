/**
 * Target parsing for FxTwitter post ids and account handles.
 * Self-contained: no third-party URL or id parser beyond the WHATWG URL class.
 */

const ALLOWED_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*(?:x|twitter|fxtwitter|fixupx|vxtwitter|twittpr)\.com$/i
const BARE_POST_ID_PATTERN = /^\d{1,25}$/
const HANDLE_PATTERN = /^[A-Za-z0-9_]{1,15}$/
const REST_ID_PATTERN = /^id:(\d{1,25})$/
const POST_PATH_PATTERN = /(?:^|\/)(?:status|statuses)\/(\d{1,25})(?=\/|$)/
const RESERVED_HANDLES = new Set([
  'home',
  'search',
  'explore',
  'notifications',
  'messages',
  'settings',
  'hashtag',
  'intent',
  'share',
  'login',
  'signup',
  'compose',
  'i',
  'tos',
  'privacy',
])

function parseAllowedUrl(input: string): URL | undefined {
  const candidate = input.trim()
  if (!candidate) return undefined
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) ? candidate : `https://${candidate}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    if (!ALLOWED_HOST_PATTERN.test(url.hostname)) return undefined
    return url
  } catch {
    return undefined
  }
}

/**
 * Parse a post target into its numeric post id.
 * Accepts a bare 1-25 digit id (the API rejects non-snowflake shapes), or an
 * allowlisted X-family URL whose path has
 * /status/<id>, /statuses/<id>, or /i/web/status/<id>.
 */
export function parsePostTarget(input: string): string | undefined {
  if (typeof input !== 'string') return undefined
  const raw = input.trim()
  if (!raw) return undefined
  if (BARE_POST_ID_PATTERN.test(raw)) return raw
  const url = parseAllowedUrl(raw)
  if (!url) return undefined
  const match = POST_PATH_PATTERN.exec(url.pathname)
  return match?.[1]
}

/**
 * Parse an account target into the handle form accepted by the API path.
 * Accepts @name, a bare name, id:<rest_id>, or an allowlisted URL whose first
 * path segment is a valid handle and not a reserved Twitter path segment.
 */
export function parseHandleTarget(input: string): string | undefined {
  if (typeof input !== 'string') return undefined
  const raw = input.trim()
  if (!raw) return undefined
  const restId = REST_ID_PATTERN.exec(raw)
  if (restId) return `id:${restId[1]}`
  const bare = raw.startsWith('@') ? raw.slice(1) : raw
  if (HANDLE_PATTERN.test(bare)) return bare
  const url = parseAllowedUrl(raw)
  if (!url) return undefined
  const segment = url.pathname.split('/').find(part => part.length > 0)
  if (!segment) return undefined
  let decoded: string
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    return undefined
  }
  if (!HANDLE_PATTERN.test(decoded)) return undefined
  if (RESERVED_HANDLES.has(decoded.toLowerCase())) return undefined
  return decoded
}
