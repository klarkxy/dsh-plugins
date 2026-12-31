import { describe, expect, it } from 'vitest'
import { normalizePost, normalizePostList, normalizeProfile } from './normalize.ts'

const baseStatus = {
  type: 'status',
  id: '1234567890',
  url: 'https://x.com/alice/status/1234567890',
  text: 'hello world',
  raw_text: 'raw hello world',
  lang: 'en',
  created_at: 'Mon Jan 01 00:00:00 +0000 2026',
  created_timestamp: 1767225600,
  author: { screen_name: 'alice', name: 'Alice', followers: 1200, verification: { verified: true, type: 'individual' } },
  replies: 12,
  reposts: 34,
  quotes: 5,
  likes: 1200,
  views: 1250,
  bookmarks: 7,
  source: 'web',
  provider: 'x',
  embed_card: 'summary',
  community: { note: 'x' },
}

describe('normalizePost', () => {
  it('keeps the full text from status.text and drops raw_text and non-normalized keys', () => {
    const longText = 'a'.repeat(600)
    const post = normalizePost({ ...baseStatus, text: longText, raw_text: 'other' })
    expect(post.text).toBe(longText)
    expect(post.raw_text).toBeUndefined()
    expect(post.source).toBeUndefined()
    expect(post.provider).toBeUndefined()
    expect(post.embed_card).toBeUndefined()
    expect(post.community).toBeUndefined()
    expect(post).toEqual({
      id: '1234567890',
      url: 'https://x.com/alice/status/1234567890',
      text: longText,
      author: { handle: 'alice', name: 'Alice', verified: true, followers: 1200 },
      lang: 'en',
      createdAt: 'Mon Jan 01 00:00:00 +0000 2026',
      createdTimestamp: 1767225600,
      stats: { replies: 12, reposts: 34, quotes: 5, likes: 1200, views: 1250, bookmarks: 7 },
    })
  })

  it('omits empty strings, nulls, and non-finite numbers', () => {
    const post = normalizePost({
      ...baseStatus,
      lang: '',
      created_at: '',
      created_timestamp: Number.NaN,
      author: { screen_name: 'alice', name: 'Alice', followers: Number.POSITIVE_INFINITY, verification: { verified: false } },
      replies: Number.NaN,
      reposts: null,
      likes: 0,
      community_note: '',
      card: { url: '', title: 'x' },
      article: { id: '', title: '', preview_text: '' },
    })
    expect(post.lang).toBeUndefined()
    expect(post.createdAt).toBeUndefined()
    expect(post.createdTimestamp).toBeUndefined()
    expect(post.author).toEqual({ handle: 'alice', name: 'Alice', verified: false })
    expect(post.stats).toEqual({ quotes: 5, likes: 0, views: 1250, bookmarks: 7 })
    expect(post.communityNote).toBeUndefined()
    expect(post.card).toBeUndefined()
    expect(post.article).toBeUndefined()
    expect(JSON.stringify(post)).not.toContain('null')
  })

  it('orders media from media.all when present, trims videos, and appends external', () => {
    const post = normalizePost({
      ...baseStatus,
      media: {
        all: [
          {
            id: 'p1', format: 'jpg', type: 'photo', url: 'https://pbs.twimg.com/media/p1.jpg', width: 100, height: 200,
            transcode_url: 'https://pbs.twimg.com/media/p1-small.jpg', altText: 'a cat', tagged_users: [],
          },
          {
            id: 'v1', format: 'mp4', type: 'video', url: 'https://video.twimg.com/v1.mp4', thumbnail_url: 'https://pbs.twimg.com/v1.jpg',
            width: 1280, height: 720, duration: 91.7, transcode_url: 'https://video.twimg.com/v1-low.mp4', filesize: 1000,
            formats: [{}, {}], publisher: { id: 'pub' }, captions: [],
          },
          { id: 'g1', type: 'gif', url: 'https://video.twimg.com/g1.mp4', width: 320, height: 240, duration: 2.5 },
        ],
        photos: [{ type: 'photo', url: 'https://example.com/should-not-appear.jpg' }],
        videos: [],
        external: { type: 'video', url: 'https://example.com/ext.mp4', thumbnail_url: 'https://example.com/ext.jpg', width: 640, height: 360 },
        mosaic: { formats: [] },
        broadcast: { url: 'https://example.com/live' },
      },
    })
    expect(post.media).toEqual([
      { type: 'photo', url: 'https://pbs.twimg.com/media/p1.jpg', width: 100, height: 200, altText: 'a cat' },
      { type: 'video', url: 'https://video.twimg.com/v1.mp4', thumbnail: 'https://pbs.twimg.com/v1.jpg', width: 1280, height: 720, duration: 91.7 },
      { type: 'gif', url: 'https://video.twimg.com/g1.mp4', width: 320, height: 240, duration: 2.5 },
      { type: 'external', url: 'https://example.com/ext.mp4', thumbnail: 'https://example.com/ext.jpg', width: 640, height: 360 },
    ])
    const video = post.media![1] as unknown as Record<string, unknown>
    expect(video.formats).toBeUndefined()
    expect(video.publisher).toBeUndefined()
    expect(video.captions).toBeUndefined()
    expect(video.transcode_url).toBeUndefined()
    expect(video.filesize).toBeUndefined()
  })

  it('falls back to photos then videos and appends external when media.all is absent', () => {
    const post = normalizePost({
      ...baseStatus,
      media: {
        photos: [{ type: 'photo', url: 'https://example.com/p.jpg' }, { type: 'gif', url: 'https://example.com/g.mp4' }],
        videos: [{ type: 'video', url: 'https://example.com/v.mp4', thumbnail_url: 'https://example.com/t.jpg' }],
        external: { url: 'https://example.com/ext.mp4', thumbnail_url: 'https://example.com/ext.jpg' },
      },
    })
    expect(post.media).toEqual([
      { type: 'photo', url: 'https://example.com/p.jpg' },
      { type: 'gif', url: 'https://example.com/g.mp4' },
      { type: 'video', url: 'https://example.com/v.mp4', thumbnail: 'https://example.com/t.jpg' },
      { type: 'external', url: 'https://example.com/ext.mp4', thumbnail: 'https://example.com/ext.jpg' },
    ])
  })

  it('normalizes a full quote and a tombstone quote', () => {
    const full = normalizePost({
      ...baseStatus,
      quote: {
        id: '999', url: 'https://x.com/bob/status/999', text: 'quoted text', raw_text: 'raw quoted',
        author: { screen_name: 'bob', name: 'Bob' },
      },
    })
    expect(full.quote).toEqual({
      id: '999', url: 'https://x.com/bob/status/999', author: { handle: 'bob', name: 'Bob' }, text: 'quoted text',
    })

    const tombstone = normalizePost({
      ...baseStatus,
      quote: { id: '999', url: 'https://x.com/bob/status/999', text: null },
    })
    expect(tombstone.quote).toEqual({ unavailable: true, id: '999', url: 'https://x.com/bob/status/999' })

    const authorOnly = normalizePost({
      ...baseStatus,
      quote: { id: '999', url: 'https://x.com/bob/status/999', author: { screen_name: 'bob', name: 'Bob' } },
    })
    expect(authorOnly.quote).toEqual({ unavailable: true, id: '999', url: 'https://x.com/bob/status/999' })

    const emptyText = normalizePost({
      ...baseStatus,
      quote: { text: '', author: { screen_name: 'bob', name: 'Bob' } },
    })
    expect(emptyText.quote).toEqual({ unavailable: true })
  })

  it('normalizes poll, translation, article, card, replying_to, reposted_by, and flags', () => {
    const post = normalizePost({
      ...baseStatus,
      poll: {
        choices: [{ label: 'Yes', count: 6, percentage: 60 }, { label: 'No', count: Number.NaN, percentage: 40 }],
        total_votes: 10, ends_at: '2027-01-01T00:00:00.000Z', time_left_en: '1 day left',
      },
      translation: { text: '你好世界', source_lang: 'en', source_lang_en: 'en', target_lang: 'zh-cn', provider: 'google' },
      article: { id: 'a1', title: 'My article', preview_text: 'preview text', content: 'ignored', created_at: 'x' },
      card: { url: 'https://example.com', title: 'Example', description: 'Desc', domain: 'example.com', card_name: 'summary', image: {} },
      replying_to: { screen_name: 'carol', status: '555', url: 'https://x.com/carol/status/555', profile_url: 'https://x.com/carol' },
      reposted_by: { screen_name: 'dave', name: 'Dave' },
      possibly_sensitive: true,
      is_note_tweet: true,
      community_note: 'helpful note',
    })
    expect(post.poll).toEqual({
      choices: [{ label: 'Yes', count: 6, percentage: 60 }, { label: 'No', percentage: 40 }],
      totalVotes: 10, endsAt: '2027-01-01T00:00:00.000Z', timeLeft: '1 day left',
    })
    expect(post.translation).toEqual({ text: '你好世界', sourceLang: 'en', targetLang: 'zh-cn', provider: 'google' })
    expect(post.article).toEqual({ id: 'a1', title: 'My article', previewText: 'preview text' })
    expect(post.card).toEqual({ url: 'https://example.com', title: 'Example', description: 'Desc', domain: 'example.com' })
    expect(post.replyingTo).toEqual({ handle: 'carol', id: '555', url: 'https://x.com/carol/status/555' })
    expect(post.repostedBy).toEqual({ handle: 'dave', name: 'Dave' })
    expect(post.possiblySensitive).toBe(true)
    expect(post.noteTweet).toBe(true)
    expect(post.communityNote).toBe('helpful note')
  })

  it('tolerates malformed input', () => {
    expect(normalizePost(null)).toEqual({ id: '', url: '', text: '', author: { handle: '', name: '' } })
    expect(normalizePostList('nope')).toEqual([])
    expect(normalizePostList([null, baseStatus])).toHaveLength(2)
  })
})

describe('normalizeProfile', () => {
  it('maps user fields and drops untrimmed keys', () => {
    const profile = normalizeProfile({
      type: 'user',
      id: '42',
      name: 'Alice',
      screen_name: 'alice',
      avatar_url: 'https://pbs.twimg.com/a.jpg',
      banner_url: 'https://pbs.twimg.com/b.jpg',
      description: 'hello bio',
      raw_description: 'raw bio',
      location: 'Mars',
      url: 'https://x.com/alice',
      website: 'https://alice.example',
      protected: false,
      followers: 1200,
      following: 34,
      statuses: 56,
      media_count: 7,
      likes: 890,
      joined: '2009-01-01',
      verification: { verified: true, verified_at: 1, type: 'individual' },
      about_account: 'ignored',
      profile_embed: {},
    })
    expect(profile).toEqual({
      id: '42',
      handle: 'alice',
      name: 'Alice',
      url: 'https://x.com/alice',
      bio: 'hello bio',
      location: 'Mars',
      website: 'https://alice.example',
      joined: '2009-01-01',
      protected: false,
      verified: { verified: true, type: 'individual' },
      counts: { followers: 1200, following: 34, posts: 56, media: 7, likes: 890 },
      avatar: 'https://pbs.twimg.com/a.jpg',
      banner: 'https://pbs.twimg.com/b.jpg',
    })
  })

  it('reads website from the API object form with display_url fallback', () => {
    const withUrl = normalizeProfile({
      screen_name: 'openai', name: 'OpenAI',
      website: { url: 'https://openai.com', display_url: 'openai.com' },
    })
    expect(withUrl.website).toBe('https://openai.com')

    const displayOnly = normalizeProfile({
      screen_name: 'openai', name: 'OpenAI',
      website: { url: '', display_url: 'openai.com' },
    })
    expect(displayOnly.website).toBe('openai.com')

    const empty = normalizeProfile({
      screen_name: 'jack', name: 'jack',
      website: null,
    })
    expect(empty.website).toBeUndefined()
  })

  it('omits empty strings and non-finite counts', () => {
    const profile = normalizeProfile({
      screen_name: 'bob', name: 'Bob', description: '', avatar_url: '', followers: Number.NaN, media_count: null,
    })
    expect(profile).toEqual({ handle: 'bob', name: 'Bob' })
  })
})
