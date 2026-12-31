import { describe, expect, it } from 'vitest'
import type { NormalizedPost, NormalizedProfile } from './normalize.ts'
import {
  formatCount,
  nextCursorLine,
  renderConversation,
  renderPostBlock,
  renderPostsList,
  renderProfile,
  renderThreadView,
} from './render.ts'

function post(overrides: Partial<NormalizedPost> = {}): NormalizedPost {
  return {
    id: '1234567890',
    url: 'https://x.com/alice/status/1234567890',
    text: 'hello world',
    createdAt: 'Mon Jan 01 00:00:00 +0000 2026',
    author: { handle: 'alice', name: 'Alice' },
    ...overrides,
  }
}

describe('formatCount', () => {
  it('formats compact counts', () => {
    expect(formatCount(0)).toBe('0')
    expect(formatCount(999)).toBe('999')
    expect(formatCount(1000)).toBe('1K')
    expect(formatCount(1200)).toBe('1.2K')
    expect(formatCount(1_250_000)).toBe('1.3M')
    expect(formatCount(2_400_000_000)).toBe('2.4B')
    expect(formatCount(1_500_000_000_000)).toBe('1.5T')
    expect(formatCount(999_999)).toBe('1M')
    expect(formatCount(999_999_999)).toBe('1B')
    expect(formatCount(999_949_999)).toBe('999.9M')
  })
})

describe('renderPostBlock', () => {
  it('renders author, url, full text, stats, and media without truncating', () => {
    const longText = 'Line one.\n' + 'x'.repeat(700)
    const block = renderPostBlock(post({
      text: longText,
      stats: { replies: 12, reposts: 34, quotes: 5, likes: 1200, views: 1250 },
      media: [
        { type: 'photo', url: 'https://pbs.twimg.com/p.jpg' },
        { type: 'video', url: 'https://video.twimg.com/v.mp4', thumbnail: 'https://pbs.twimg.com/t.jpg', duration: 91.7 },
        { type: 'gif', url: 'https://video.twimg.com/g.mp4' },
        { type: 'external', url: 'https://example.com/e.mp4', thumbnail: 'https://example.com/e.jpg' },
      ],
    }))
    expect(block).toBe([
      '@alice (Alice) — Mon Jan 01 00:00:00 +0000 2026',
      'https://x.com/alice/status/1234567890',
      longText,
      '[12 replies · 34 reposts · 5 quotes · 1.2K likes · 1.3K views]',
      '[photo] https://pbs.twimg.com/p.jpg',
      '[video 91.7s] https://video.twimg.com/v.mp4 (thumb https://pbs.twimg.com/t.jpg)',
      '[gif] https://video.twimg.com/g.mp4',
      '[external] https://example.com/e.mp4 (thumb https://example.com/e.jpg)',
    ].join('\n'))
    expect(block).toContain(longText)
  })

  it('includes only present stats and optional decorations', () => {
    const block = renderPostBlock(post({
      stats: { bookmarks: 3 },
      quote: { author: { handle: 'bob', name: 'Bob' }, text: 'quoted' },
      replyingTo: { handle: 'carol' },
      poll: {
        choices: [{ label: 'Yes', count: 6, percentage: 60 }, { label: 'No', count: 4, percentage: 40 }],
        totalVotes: 10, endsAt: '2027-01-01T00:00:00.000Z',
      },
      translation: { text: '你好世界', targetLang: 'zh-cn' },
      article: { title: 'My article' },
    }))
    expect(block).toContain('[3 bookmarks]')
    expect(block).toContain('[quoting @bob: quoted]')
    expect(block).toContain('[replying to @carol]')
    expect(block).toContain('[poll: Yes 60% (6) · No 40% (4) · 10 votes · ends 2027-01-01T00:00:00.000Z]')
    expect(block).toContain('[translation zh-cn: 你好世界]')
    expect(block).toContain('[article: My article]')
  })

  it('renders a tombstone quote with an unavailable marker', () => {
    const block = renderPostBlock(post({ quote: { unavailable: true } }))
    expect(block).toContain('[quoting unavailable post]')
    expect(block).not.toContain('@undefined')
  })

  it('renders without a date when createdAt is absent', () => {
    const block = renderPostBlock(post({ createdAt: undefined, text: 'only text' }))
    expect(block.split('\n')[0]).toBe('@alice (Alice)')
  })
})

describe('thread, conversation, and list rendering', () => {
  it('renders the post then numbered thread blocks', () => {
    const text = renderThreadView(post(), [post({ text: 'second' }), post({ text: 'third' })])
    expect(text).toContain('Thread (2):')
    expect(text).toContain('1. @alice (Alice) — Mon Jan 01 00:00:00 +0000 2026\nhttps://x.com/alice/status/1234567890\nsecond')
    expect(text).toContain('2. @alice (Alice) — Mon Jan 01 00:00:00 +0000 2026\nhttps://x.com/alice/status/1234567890\nthird')
  })

  it('renders conversation with thread context, replies, and the cursor line', () => {
    const text = renderConversation(
      post({ text: 'root' }),
      [post({ text: 'parent' })],
      [post({ text: 'reply one' }), post({ text: 'reply two' })],
      'NEXT==',
    )
    expect(text.indexOf('root')).toBeLessThan(text.indexOf('Thread context (1):'))
    expect(text.indexOf('Thread context (1):')).toBeLessThan(text.indexOf('Replies (2):'))
    expect(text).toContain('1. @alice (Alice) — Mon Jan 01 00:00:00 +0000 2026\nhttps://x.com/alice/status/1234567890\nreply one')
    expect(text.endsWith(nextCursorLine('NEXT=='))).toBe(true)
    expect(nextCursorLine('NEXT==')).toContain('cursor')
    expect(nextCursorLine('NEXT==')).toContain('NEXT==')
  })

  it('renders empty conversation sections with zero counts', () => {
    const text = renderConversation(post(), [], [])
    expect(text).toContain('Thread context (0):')
    expect(text).toContain('Replies (0):')
  })

  it('renders numbered list blocks and the cursor line', () => {
    const text = renderPostsList([post({ text: 'first' }), post({ text: 'second' })], 'CUR')
    expect(text).toContain('1. @alice (Alice)')
    expect(text).toContain('2. @alice (Alice)')
    expect(text.endsWith(nextCursorLine('CUR'))).toBe(true)
    expect(renderPostsList([])).toBe('No posts returned.')
  })
})

describe('renderProfile', () => {
  it('renders compact profile fields containing only present values', () => {
    const profile: NormalizedProfile = {
      id: '42', handle: 'alice', name: 'Alice', url: 'https://x.com/alice', bio: 'hello bio',
      location: 'Mars', website: 'https://alice.example', joined: '2009-01-01', protected: false,
      verified: { verified: true, type: 'individual' },
      counts: { followers: 1200, following: 34, posts: 56, media: 7, likes: 890 },
      avatar: 'https://pbs.twimg.com/a.jpg', banner: 'https://pbs.twimg.com/b.jpg',
    }
    expect(renderProfile(profile)).toBe([
      '@alice (Alice)',
      'https://x.com/alice',
      'hello bio',
      'location: Mars',
      'website: https://alice.example',
      'joined: 2009-01-01',
      'verified: yes (individual)',
      'protected: no',
      'followers: 1.2K · following: 34 · posts: 56 · media: 7 · likes: 890',
      'avatar: https://pbs.twimg.com/a.jpg',
      'banner: https://pbs.twimg.com/b.jpg',
    ].join('\n'))
    expect(renderProfile({ handle: 'bob', name: 'Bob' })).toBe('@bob (Bob)')
  })
})
