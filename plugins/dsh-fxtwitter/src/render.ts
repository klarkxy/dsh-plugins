/**
 * Plain-text rendering of normalized FxTwitter values.
 * Compact, one block per post, no markdown tables, and never truncates text.
 */
import type {
  NormalizedPoll,
  NormalizedPost,
  NormalizedProfile,
  NormalizedQuote,
  NormalizedStats,
  NormalizedTranslation,
  NormalizedMedia,
} from './normalize.ts'

export function formatCount(value: number): string {
  const abs = Math.abs(value)
  if (abs < 1000) return String(value)
  const units: Array<[number, string]> = [
    [1_000_000_000_000, 'T'],
    [1_000_000_000, 'B'],
    [1_000_000, 'M'],
    [1_000, 'K'],
  ]
  for (let index = 0; index < units.length; index++) {
    const [size, suffix] = units[index]!
    if (abs < size) continue
    let rounded = Math.round((value / size) * 10) / 10
    if (Math.abs(rounded) >= 1000 && index > 0) {
      const [largerSize, largerSuffix] = units[index - 1]!
      rounded = Math.round((value / largerSize) * 10) / 10
      return `${String(rounded).replace(/\.0$/, '')}${largerSuffix}`
    }
    return `${String(rounded).replace(/\.0$/, '')}${suffix}`
  }
  return String(value)
}

function formatDuration(duration: number): string {
  const rounded = Math.round(duration * 10) / 10
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
  return `${text}s`
}

function renderStats(stats: NormalizedStats | undefined): string | undefined {
  if (!stats) return undefined
  const entries: Array<[keyof NormalizedStats, string]> = [
    ['replies', 'replies'],
    ['reposts', 'reposts'],
    ['quotes', 'quotes'],
    ['likes', 'likes'],
    ['views', 'views'],
    ['bookmarks', 'bookmarks'],
  ]
  const parts: string[] = []
  for (const [key, label] of entries) {
    const value = stats[key]
    if (value !== undefined) parts.push(`${formatCount(value)} ${label}`)
  }
  if (parts.length === 0) return undefined
  return `[${parts.join(' · ')}]`
}

function renderMedia(media: NormalizedMedia): string {
  const timed = (media.type === 'video' || media.type === 'gif') && media.duration !== undefined
    ? ` ${formatDuration(media.duration)}`
    : ''
  const thumb = media.thumbnail ? ` (thumb ${media.thumbnail})` : ''
  return `[${media.type}${timed}] ${media.url}${thumb}`
}

function renderQuote(quote: NormalizedQuote): string {
  if (quote.unavailable) return '[quoting unavailable post]'
  const handle = quote.author?.handle
  const text = quote.text ?? ''
  if (handle && text) return `[quoting @${handle}: ${text}]`
  if (handle) return `[quoting @${handle}]`
  if (text) return `[quoting: ${text}]`
  return '[quoting unavailable post]'
}

function renderPoll(poll: NormalizedPoll): string {
  const parts: string[] = []
  for (const choice of poll.choices) {
    const suffixes: string[] = []
    if (choice.percentage !== undefined) suffixes.push(`${String(choice.percentage)}%`)
    if (choice.count !== undefined) suffixes.push(`(${formatCount(choice.count)})`)
    parts.push(suffixes.length > 0 ? `${choice.label} ${suffixes.join(' ')}` : choice.label)
  }
  if (poll.totalVotes !== undefined) parts.push(`${formatCount(poll.totalVotes)} votes`)
  if (poll.endsAt) parts.push(`ends ${poll.endsAt}`)
  else if (poll.timeLeft) parts.push(poll.timeLeft)
  return `[poll: ${parts.join(' · ')}]`
}

function renderTranslation(translation: NormalizedTranslation): string {
  if (translation.targetLang) return `[translation ${translation.targetLang}: ${translation.text}]`
  return `[translation: ${translation.text}]`
}

/** Render one normalized post as a compact plain-text block. */
export function renderPostBlock(post: NormalizedPost): string {
  const lines: string[] = []
  const created = post.createdAt ? ` — ${post.createdAt}` : ''
  lines.push(`@${post.author.handle} (${post.author.name})${created}`)
  if (post.url) lines.push(post.url)
  if (post.text) lines.push(post.text)
  const stats = renderStats(post.stats)
  if (stats) lines.push(stats)
  if (post.media) for (const item of post.media) lines.push(renderMedia(item))
  if (post.quote) lines.push(renderQuote(post.quote))
  if (post.replyingTo) lines.push(`[replying to @${post.replyingTo.handle}]`)
  if (post.poll) lines.push(renderPoll(post.poll))
  if (post.translation) lines.push(renderTranslation(post.translation))
  if (post.article) {
    const title = post.article.title ?? post.article.previewText
    if (title) lines.push(`[article: ${title}]`)
  }
  return lines.join('\n')
}

function numberPosts(posts: readonly NormalizedPost[]): string[] {
  return posts.map((post, index) => `${index + 1}. ${renderPostBlock(post)}`)
}

export function nextCursorLine(cursor: string): string {
  return `More results available: pass ${cursor} as the cursor parameter to fetch the next page.`
}

/** Render the focal post followed by the numbered unrolled thread. */
export function renderThreadView(post: NormalizedPost, thread: readonly NormalizedPost[]): string {
  const sections = [renderPostBlock(post)]
  const body = numberPosts(thread)
  sections.push(body.length > 0 ? `Thread (${thread.length}):\n${body.join('\n\n')}` : `Thread (${thread.length}):`)
  return sections.join('\n\n')
}

/** Render the focal post, then thread context, then replies, then the cursor line. */
export function renderConversation(
  post: NormalizedPost,
  thread: readonly NormalizedPost[],
  replies: readonly NormalizedPost[],
  nextCursor?: string,
): string {
  const sections = [renderPostBlock(post)]
  const threadBody = numberPosts(thread)
  sections.push(threadBody.length > 0 ? `Thread context (${thread.length}):\n${threadBody.join('\n\n')}` : `Thread context (${thread.length}):`)
  const replyBody = numberPosts(replies)
  sections.push(replyBody.length > 0 ? `Replies (${replies.length}):\n${replyBody.join('\n\n')}` : `Replies (${replies.length}):`)
  if (nextCursor) sections.push(nextCursorLine(nextCursor))
  return sections.join('\n\n')
}

/** Render a numbered list of posts, followed by the cursor line when present. */
export function renderPostsList(posts: readonly NormalizedPost[], nextCursor?: string): string {
  const body = numberPosts(posts)
  const sections = [body.length > 0 ? body.join('\n\n') : 'No posts returned.']
  if (nextCursor) sections.push(nextCursorLine(nextCursor))
  return sections.join('\n\n')
}

/** Render one normalized account profile. */
export function renderProfile(profile: NormalizedProfile): string {
  const lines: string[] = [`@${profile.handle} (${profile.name})`]
  if (profile.url) lines.push(profile.url)
  if (profile.bio) lines.push(profile.bio)
  if (profile.location) lines.push(`location: ${profile.location}`)
  if (profile.website) lines.push(`website: ${profile.website}`)
  if (profile.joined) lines.push(`joined: ${profile.joined}`)
  if (profile.verified) {
    const label = profile.verified.verified ? 'yes' : 'no'
    const type = profile.verified.type ? ` (${profile.verified.type})` : ''
    lines.push(`verified: ${label}${type}`)
  }
  if (profile.protected !== undefined) lines.push(`protected: ${profile.protected ? 'yes' : 'no'}`)
  if (profile.counts) {
    const parts: string[] = []
    const entries: Array<[keyof NonNullable<NormalizedProfile['counts']>, string]> = [
      ['followers', 'followers'],
      ['following', 'following'],
      ['posts', 'posts'],
      ['media', 'media'],
      ['likes', 'likes'],
    ]
    for (const [key, label] of entries) {
      const value = profile.counts[key]
      if (value !== undefined) parts.push(`${label}: ${formatCount(value)}`)
    }
    if (parts.length > 0) lines.push(parts.join(' · '))
  }
  if (profile.avatar) lines.push(`avatar: ${profile.avatar}`)
  if (profile.banner) lines.push(`banner: ${profile.banner}`)
  return lines.join('\n')
}
