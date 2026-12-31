import { describe, expect, it } from 'vitest'
import { parseHandleTarget, parsePostTarget } from './target.ts'

describe('parsePostTarget', () => {
  it('accepts a bare 1-25 digit post id, including legacy short ids', () => {
    expect(parsePostTarget('1234567890')).toBe('1234567890')
    expect(parsePostTarget(' 12345 ')).toBe('12345')
    expect(parsePostTarget('1234567890123456789012345')).toBe('1234567890123456789012345')
    expect(parsePostTarget('20')).toBe('20')
  })

  it('accepts allowlisted post URLs including /i/web/status/', () => {
    expect(parsePostTarget('https://x.com/alice/status/1234567890')).toBe('1234567890')
    expect(parsePostTarget('https://twitter.com/alice/statuses/1234567890?s=20')).toBe('1234567890')
    expect(parsePostTarget('https://www.x.com/alice/status/1234567890/video/1')).toBe('1234567890')
    expect(parsePostTarget('https://x.com/i/web/status/1234567890123456789')).toBe('1234567890123456789')
    expect(parsePostTarget('HTTP://FIXUPX.COM/alice/status/12345')).toBe('12345')
    expect(parsePostTarget('fxtwitter.com/alice/status/1234567890')).toBe('1234567890')
    expect(parsePostTarget('https://vxtwitter.com/alice/status/1234567890')).toBe('1234567890')
    expect(parsePostTarget('https://twittpr.com/alice/status/1234567890')).toBe('1234567890')
    expect(parsePostTarget('https://x.com/i/flow/status/1234567890')).toBe('1234567890')
    expect(parsePostTarget('https://x.com/alice/status/123')).toBe('123')
    expect(parsePostTarget('https://x.com/alice/status/1234567890123456789012345')).toBe('1234567890123456789012345')
  })

  it('rejects unsupported hosts, paths, and non-post inputs', () => {
    expect(parsePostTarget('')).toBeUndefined()
    expect(parsePostTarget('1234')).toBe('1234')
    expect(parsePostTarget('12345678901234567890123456')).toBeUndefined()
    expect(parsePostTarget('https://x.com/alice/status/12345678901234567890123456')).toBeUndefined()
    expect(parsePostTarget('abc123456')).toBeUndefined()
    expect(parsePostTarget('https://example.com/alice/status/1234567890')).toBeUndefined()
    expect(parsePostTarget('https://x.com.evil.example/alice/status/1234567890')).toBeUndefined()
    expect(parsePostTarget('https://x.com/alice')).toBeUndefined()
    expect(parsePostTarget('https://x.com/alice/status/abc')).toBeUndefined()
    expect(parsePostTarget('https://x.com/alice/statuses/')).toBeUndefined()
    expect(parsePostTarget('@alice')).toBeUndefined()
  })
})

describe('parseHandleTarget', () => {
  it('accepts @name and bare handles', () => {
    expect(parseHandleTarget('@jack')).toBe('jack')
    expect(parseHandleTarget('jack')).toBe('jack')
    expect(parseHandleTarget('  @Alice_123  ')).toBe('Alice_123')
    expect(parseHandleTarget('a_really_long_1')).toBe('a_really_long_1')
    expect(parseHandleTarget('a_really_long_12')).toBeUndefined()
  })

  it('accepts id:<rest_id> up to 25 digits', () => {
    expect(parseHandleTarget('id:1234567890')).toBe('id:1234567890')
    expect(parseHandleTarget('id:1234567890123456789012345')).toBe('id:1234567890123456789012345')
    expect(parseHandleTarget('id:12345678901234567890123456')).toBeUndefined()
    expect(parseHandleTarget('id:')).toBeUndefined()
    expect(parseHandleTarget('id:abc')).toBeUndefined()
  })

  it('accepts allowlisted profile URLs and rejects reserved segments', () => {
    expect(parseHandleTarget('https://x.com/jack')).toBe('jack')
    expect(parseHandleTarget('https://www.twitter.com/jack/with_replies')).toBe('jack')
    expect(parseHandleTarget('x.com/jack')).toBe('jack')
    expect(parseHandleTarget('https://fixupx.com/jack/')).toBe('jack')
    for (const reserved of [
      'home', 'search', 'explore', 'notifications', 'messages', 'settings', 'hashtag',
      'intent', 'share', 'login', 'signup', 'compose', 'i', 'tos', 'privacy',
    ]) {
      expect(parseHandleTarget(`https://x.com/${reserved}`), reserved).toBeUndefined()
      expect(parseHandleTarget(`https://x.com/${reserved}/profile`), reserved).toBeUndefined()
    }
  })

  it('rejects unsupported hosts, path forms, and malformed handles', () => {
    expect(parseHandleTarget('')).toBeUndefined()
    expect(parseHandleTarget('@')).toBeUndefined()
    expect(parseHandleTarget('@bad-handle')).toBeUndefined()
    expect(parseHandleTarget('bad handle')).toBeUndefined()
    expect(parseHandleTarget('https://example.com/jack')).toBeUndefined()
    expect(parseHandleTarget('https://x.com/')).toBeUndefined()
    expect(parseHandleTarget('https://x.com/bad-handle')).toBeUndefined()
    expect(parseHandleTarget('https://x.com/jack?foo=bar')).toBe('jack')
  })
})
