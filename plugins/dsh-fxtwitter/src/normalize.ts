/**
 * Normalization of FxTwitter API payloads into trimmed, faithful shapes.
 * No field is invented, empty strings and nulls are omitted, and numbers are
 * emitted only when finite.
 */

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export interface NormalizedAuthor {
  handle: string
  name: string
  verified?: boolean
  followers?: number
}

export interface NormalizedMedia {
  type: 'photo' | 'gif' | 'video' | 'external'
  url: string
  thumbnail?: string
  width?: number
  height?: number
  duration?: number
  altText?: string
}

export interface NormalizedPollChoice {
  label: string
  count?: number
  percentage?: number
}

export interface NormalizedPoll {
  choices: NormalizedPollChoice[]
  totalVotes?: number
  endsAt?: string
  timeLeft?: string
}

export interface NormalizedQuote {
  id?: string
  url?: string
  author?: { handle: string; name: string }
  text?: string
  unavailable?: true
}

export interface NormalizedReplyingTo {
  handle: string
  id?: string
  url?: string
}

export interface NormalizedRepostedBy {
  handle: string
  name: string
}

export interface NormalizedTranslation {
  text: string
  sourceLang?: string
  targetLang?: string
  provider?: string
}

export interface NormalizedArticle {
  id?: string
  title?: string
  previewText?: string
}

export interface NormalizedCard {
  url: string
  title?: string
  description?: string
  domain?: string
}

export interface NormalizedStats {
  replies?: number
  reposts?: number
  quotes?: number
  likes?: number
  views?: number
  bookmarks?: number
}

export interface NormalizedPost {
  id: string
  url: string
  text: string
  lang?: string
  createdAt?: string
  createdTimestamp?: number
  author: NormalizedAuthor
  stats?: NormalizedStats
  media?: NormalizedMedia[]
  poll?: NormalizedPoll
  quote?: NormalizedQuote
  replyingTo?: NormalizedReplyingTo
  repostedBy?: NormalizedRepostedBy
  translation?: NormalizedTranslation
  article?: NormalizedArticle
  card?: NormalizedCard
  possiblySensitive?: boolean
  noteTweet?: boolean
  communityNote?: string
}

export interface NormalizedVerified {
  verified: boolean
  type?: string
}

export interface NormalizedCounts {
  followers?: number
  following?: number
  posts?: number
  media?: number
  likes?: number
}

export interface NormalizedProfile {
  id?: string
  handle: string
  name: string
  url?: string
  bio?: string
  location?: string
  website?: string
  joined?: string
  protected?: boolean
  verified?: NormalizedVerified
  counts?: NormalizedCounts
  avatar?: string
  banner?: string
}

type RawRecord = Record<string, unknown>

export function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function textValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function idText(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length > 0) return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function normalizeAuthor(input: unknown): NormalizedAuthor {
  const raw = isRecord(input) ? input : {}
  const author: NormalizedAuthor = { handle: textValue(raw.screen_name), name: textValue(raw.name) }
  const verification = isRecord(raw.verification) ? raw.verification : undefined
  if (typeof verification?.verified === 'boolean') author.verified = verification.verified
  else if (typeof raw.verified === 'boolean') author.verified = raw.verified
  const followers = finiteNumber(raw.followers)
  if (followers !== undefined) author.followers = followers
  return author
}

function normalizeStats(raw: RawRecord): NormalizedStats | undefined {
  const stats: NormalizedStats = {}
  const entries: Array<[keyof NormalizedStats, unknown]> = [
    ['replies', raw.replies],
    ['reposts', raw.reposts],
    ['quotes', raw.quotes],
    ['likes', raw.likes],
    ['views', raw.views],
    ['bookmarks', raw.bookmarks],
  ]
  for (const [key, value] of entries) {
    const number = finiteNumber(value)
    if (number !== undefined) stats[key] = number
  }
  return Object.keys(stats).length > 0 ? stats : undefined
}

const MEDIA_TYPES = new Set(['photo', 'gif', 'video', 'external'])

function normalizeMediaItem(input: unknown, fallback: 'photo' | 'video' | 'external'): NormalizedMedia | undefined {
  if (!isRecord(input)) return undefined
  const url = nonEmptyString(input.url)
  if (url === undefined) return undefined
  let type: NormalizedMedia['type']
  if (fallback === 'external') type = 'external'
  else if (typeof input.type === 'string' && MEDIA_TYPES.has(input.type)) type = input.type as NormalizedMedia['type']
  else type = fallback
  const media: NormalizedMedia = { type, url }
  const thumbnail = nonEmptyString(input.thumbnail_url)
  if (thumbnail !== undefined) media.thumbnail = thumbnail
  const width = finiteNumber(input.width)
  if (width !== undefined) media.width = width
  const height = finiteNumber(input.height)
  if (height !== undefined) media.height = height
  const duration = finiteNumber(input.duration)
  if (duration !== undefined) media.duration = duration
  const altText = nonEmptyString(input.altText)
  if (altText !== undefined) media.altText = altText
  return media
}

function normalizeMedia(input: unknown): NormalizedMedia[] | undefined {
  if (!isRecord(input)) return undefined
  const result: NormalizedMedia[] = []
  const all = Array.isArray(input.all) ? input.all : []
  const photos = Array.isArray(input.photos) ? input.photos : []
  const videos = Array.isArray(input.videos) ? input.videos : []
  if (all.length > 0) {
    for (const item of all) {
      const fallback = isRecord(item) && item.type === 'photo' ? 'photo' : 'video'
      const media = normalizeMediaItem(item, fallback)
      if (media !== undefined) result.push(media)
    }
  } else {
    for (const item of photos) {
      const media = normalizeMediaItem(item, 'photo')
      if (media !== undefined) result.push(media)
    }
    for (const item of videos) {
      const media = normalizeMediaItem(item, 'video')
      if (media !== undefined) result.push(media)
    }
  }
  if (Array.isArray(input.external)) {
    for (const item of input.external) {
      const media = normalizeMediaItem(item, 'external')
      if (media !== undefined) result.push(media)
    }
  } else {
    const media = normalizeMediaItem(input.external, 'external')
    if (media !== undefined) result.push(media)
  }
  return result.length > 0 ? result : undefined
}

function normalizePoll(input: unknown): NormalizedPoll | undefined {
  if (!isRecord(input)) return undefined
  const choices: NormalizedPollChoice[] = []
  if (Array.isArray(input.choices)) {
    for (const item of input.choices) {
      if (!isRecord(item)) continue
      const choice: NormalizedPollChoice = { label: textValue(item.label) }
      const count = finiteNumber(item.count)
      if (count !== undefined) choice.count = count
      const percentage = finiteNumber(item.percentage)
      if (percentage !== undefined) choice.percentage = percentage
      choices.push(choice)
    }
  }
  const poll: NormalizedPoll = { choices }
  const totalVotes = finiteNumber(input.total_votes)
  if (totalVotes !== undefined) poll.totalVotes = totalVotes
  const endsAt = nonEmptyString(input.ends_at)
  if (endsAt !== undefined) poll.endsAt = endsAt
  const timeLeft = nonEmptyString(input.time_left_en)
  if (timeLeft !== undefined) poll.timeLeft = timeLeft
  return poll
}

function normalizeQuote(input: unknown): NormalizedQuote | undefined {
  if (!isRecord(input)) return undefined
  const id = nonEmptyString(input.id)
  const url = nonEmptyString(input.url)
  const authorRaw = isRecord(input.author) ? input.author : undefined
  const author = authorRaw
    ? { handle: textValue(authorRaw.screen_name), name: textValue(authorRaw.name) }
    : undefined
  const text = nonEmptyString(input.text)
  if (text === undefined) {
    const unavailable: NormalizedQuote = { unavailable: true }
    if (id !== undefined) unavailable.id = id
    if (url !== undefined) unavailable.url = url
    return unavailable
  }
  const quote: NormalizedQuote = {}
  if (id !== undefined) quote.id = id
  if (url !== undefined) quote.url = url
  if (author !== undefined) quote.author = author
  quote.text = text
  return quote
}

function normalizeReplyingTo(input: unknown): NormalizedReplyingTo | undefined {
  if (!isRecord(input)) return undefined
  const handle = nonEmptyString(input.screen_name)
  if (handle === undefined) return undefined
  const replyingTo: NormalizedReplyingTo = { handle }
  const id = idText(input.status)
  if (id !== undefined) replyingTo.id = id
  const url = nonEmptyString(input.url)
  if (url !== undefined) replyingTo.url = url
  return replyingTo
}

function normalizeRepostedBy(input: unknown): NormalizedRepostedBy | undefined {
  if (!isRecord(input)) return undefined
  const handle = textValue(input.screen_name)
  const name = textValue(input.name)
  if (!handle && !name) return undefined
  return { handle, name }
}

function normalizeTranslation(input: unknown): NormalizedTranslation | undefined {
  if (!isRecord(input)) return undefined
  const text = nonEmptyString(input.text)
  if (text === undefined) return undefined
  const translation: NormalizedTranslation = { text }
  const sourceLang = nonEmptyString(input.source_lang)
  if (sourceLang !== undefined) translation.sourceLang = sourceLang
  const targetLang = nonEmptyString(input.target_lang)
  if (targetLang !== undefined) translation.targetLang = targetLang
  const provider = nonEmptyString(input.provider)
  if (provider !== undefined) translation.provider = provider
  return translation
}

function normalizeArticle(input: unknown): NormalizedArticle | undefined {
  if (!isRecord(input)) return undefined
  const article: NormalizedArticle = {}
  const id = nonEmptyString(input.id)
  if (id !== undefined) article.id = id
  const title = nonEmptyString(input.title)
  if (title !== undefined) article.title = title
  const previewText = nonEmptyString(input.preview_text)
  if (previewText !== undefined) article.previewText = previewText
  return Object.keys(article).length > 0 ? article : undefined
}

function normalizeCard(input: unknown): NormalizedCard | undefined {
  if (!isRecord(input)) return undefined
  const url = nonEmptyString(input.url)
  if (url === undefined) return undefined
  const card: NormalizedCard = { url }
  const title = nonEmptyString(input.title)
  if (title !== undefined) card.title = title
  const description = nonEmptyString(input.description)
  if (description !== undefined) card.description = description
  const domain = nonEmptyString(input.domain)
  if (domain !== undefined) card.domain = domain
  return card
}

/** Normalize one FxTwitter status object. `raw_text` is never used. */
export function normalizePost(input: unknown): NormalizedPost {
  const raw = isRecord(input) ? input : {}
  const post: NormalizedPost = {
    id: idText(raw.id) ?? '',
    url: nonEmptyString(raw.url) ?? '',
    text: typeof raw.text === 'string' ? raw.text : '',
    author: normalizeAuthor(raw.author),
  }
  const lang = nonEmptyString(raw.lang)
  if (lang !== undefined) post.lang = lang
  const createdAt = nonEmptyString(raw.created_at)
  if (createdAt !== undefined) post.createdAt = createdAt
  const createdTimestamp = finiteNumber(raw.created_timestamp)
  if (createdTimestamp !== undefined) post.createdTimestamp = createdTimestamp
  const stats = normalizeStats(raw)
  if (stats !== undefined) post.stats = stats
  const media = normalizeMedia(raw.media)
  if (media !== undefined) post.media = media
  const poll = normalizePoll(raw.poll)
  if (poll !== undefined) post.poll = poll
  const quote = normalizeQuote(raw.quote)
  if (quote !== undefined) post.quote = quote
  const replyingTo = normalizeReplyingTo(raw.replying_to)
  if (replyingTo !== undefined) post.replyingTo = replyingTo
  const repostedBy = normalizeRepostedBy(raw.reposted_by)
  if (repostedBy !== undefined) post.repostedBy = repostedBy
  const translation = normalizeTranslation(raw.translation)
  if (translation !== undefined) post.translation = translation
  const article = normalizeArticle(raw.article)
  if (article !== undefined) post.article = article
  const card = normalizeCard(raw.card)
  if (card !== undefined) post.card = card
  if (typeof raw.possibly_sensitive === 'boolean') post.possiblySensitive = raw.possibly_sensitive
  if (typeof raw.is_note_tweet === 'boolean') post.noteTweet = raw.is_note_tweet
  const communityNote = nonEmptyString(raw.community_note)
  if (communityNote !== undefined) post.communityNote = communityNote
  return post
}

export function normalizePostList(input: unknown): NormalizedPost[] {
  return Array.isArray(input) ? input.map(normalizePost) : []
}

function normalizeProfileVerified(raw: RawRecord): NormalizedVerified | undefined {
  const verification = isRecord(raw.verification) ? raw.verification : undefined
  if (typeof verification?.verified === 'boolean') {
    const verified: NormalizedVerified = { verified: verification.verified }
    const type = nonEmptyString(verification.type)
    if (type !== undefined) verified.type = type
    return verified
  }
  if (typeof raw.verified === 'boolean') return { verified: raw.verified }
  return undefined
}

function profileWebsite(value: unknown): string | undefined {
  const direct = nonEmptyString(value)
  if (direct !== undefined) return direct
  if (!isRecord(value)) return undefined
  return nonEmptyString(value.url) ?? nonEmptyString(value.display_url)
}

function normalizeCounts(raw: RawRecord): NormalizedCounts | undefined {
  const counts: NormalizedCounts = {}
  const entries: Array<[keyof NormalizedCounts, unknown]> = [
    ['followers', raw.followers],
    ['following', raw.following],
    ['posts', raw.statuses],
    ['media', raw.media_count],
    ['likes', raw.likes],
  ]
  for (const [key, value] of entries) {
    const number = finiteNumber(value)
    if (number !== undefined) counts[key] = number
  }
  return Object.keys(counts).length > 0 ? counts : undefined
}

/** Normalize the `user` object returned by /2/profile/{handle}. */
export function normalizeProfile(input: unknown): NormalizedProfile {
  const raw = isRecord(input) ? input : {}
  const profile: NormalizedProfile = {
    handle: textValue(raw.screen_name),
    name: textValue(raw.name),
  }
  const id = nonEmptyString(raw.id)
  if (id !== undefined) profile.id = id
  const url = nonEmptyString(raw.url)
  if (url !== undefined) profile.url = url
  const bio = nonEmptyString(raw.description)
  if (bio !== undefined) profile.bio = bio
  const location = nonEmptyString(raw.location)
  if (location !== undefined) profile.location = location
  const website = profileWebsite(raw.website)
  if (website !== undefined) profile.website = website
  const joined = nonEmptyString(raw.joined)
  if (joined !== undefined) profile.joined = joined
  if (typeof raw.protected === 'boolean') profile.protected = raw.protected
  const verified = normalizeProfileVerified(raw)
  if (verified !== undefined) profile.verified = verified
  const counts = normalizeCounts(raw)
  if (counts !== undefined) profile.counts = counts
  const avatar = nonEmptyString(raw.avatar_url)
  if (avatar !== undefined) profile.avatar = avatar
  const banner = nonEmptyString(raw.banner_url)
  if (banner !== undefined) profile.banner = banner
  return profile
}
