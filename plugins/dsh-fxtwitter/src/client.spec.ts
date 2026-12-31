import { describe, expect, it } from 'vitest'
import {
  FX_API_BASE,
  FX_MAX_RESPONSE_BYTES,
  FX_REQUEST_TIMEOUT_MS,
  FX_USER_AGENT,
  buildApiUrl,
  fxRequest,
  type FetchLike,
} from './client.ts'

function response(status: number, body: string, statusText = ''): Response {
  return new Response(body, { status, statusText })
}

function fakeFetch(handler: (url: string, init: RequestInit) => Promise<Response> | Response) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init })
    return handler(url, init)
  }
  return { fetch, calls }
}

describe('client constants and URL building', () => {
  it('uses the fixed public base, user agent, and 20 second timeout', () => {
    expect(FX_API_BASE).toBe('https://api.fxtwitter.com')
    expect(FX_REQUEST_TIMEOUT_MS).toBe(20_000)
    expect(FX_USER_AGENT).toBe('dsh-fxtwitter/0.1 (+https://github.com/klarkxy/dsh-plugins)')
  })

  it('sends only provided non-empty query params', () => {
    expect(buildApiUrl('/2/status/1234567890')).toBe('https://api.fxtwitter.com/2/status/1234567890')
    expect(buildApiUrl('/2/status/1234567890', { lang: undefined, captions: 'true' }))
      .toBe('https://api.fxtwitter.com/2/status/1234567890?captions=true')
    expect(buildApiUrl('/2/profile/id%3A123/media', { count: '5', cursor: 'a+b' }))
      .toBe('https://api.fxtwitter.com/2/profile/id%3A123/media?count=5&cursor=a%2Bb')
  })
})

describe('fxRequest', () => {
  it('sends GET with JSON accept and user agent and no credentials', async () => {
    const { fetch, calls } = fakeFetch(() => response(200, JSON.stringify({ code: 200, status: { id: '1' } })))
    const result = await fxRequest('/2/status/1234567890', { lang: 'en' }, { fetch })
    expect(result).toEqual({ ok: true, body: { code: 200, status: { id: '1' } } })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.fxtwitter.com/2/status/1234567890?lang=en')
    expect(calls[0]!.init.method).toBe('GET')
    expect(calls[0]!.init.headers).toEqual({ accept: 'application/json', 'user-agent': FX_USER_AGENT })
    expect(calls[0]!.init.credentials).toBeUndefined()
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal)
  })

  it('treats an envelope code >= 400 as an error even when HTTP is 200', async () => {
    const { fetch } = fakeFetch(() => response(200, JSON.stringify({
      code: 503,
      message: 'X/Twitter search is unavailable due to current API limitations.',
    })))
    const result = await fxRequest('/2/status/1234567890', {}, { fetch })
    expect(result).toEqual({
      ok: false,
      message: 'HTTP 503 — X/Twitter search is unavailable due to current API limitations.',
    })
  })

  it('reports HTTP failures with the envelope message', async () => {
    const { fetch } = fakeFetch(() => response(500, JSON.stringify({ code: 500, message: 'upstream exploded' }), 'Internal Server Error'))
    const result = await fxRequest('/2/status/1234567890', {}, { fetch })
    expect(result).toEqual({ ok: false, message: 'HTTP 500 — upstream exploded' })
  })

  it('uses the first 160 JSON body chars for an error without a message', async () => {
    const longMessage = 'x'.repeat(200)
    const fromBody = await fxRequest('/2/status/1234567890', {}, {
      fetch: fakeFetch(() => response(502, JSON.stringify({ code: 502, extra: longMessage }))).fetch,
    })
    expect(fromBody).toEqual({ ok: false, message: `HTTP 502 — ${JSON.stringify({ code: 502, extra: longMessage }).slice(0, 160)}` })

    const fromRaw = await fxRequest('/2/status/1234567890', {}, {
      fetch: fakeFetch(() => response(503, '{"code":503}', 'Service Unavailable')).fetch,
    })
    expect(fromRaw).toEqual({ ok: false, message: 'HTTP 503 — {"code":503}' })
  })

  it('reports 401 and 404 as unavailable for the right subject', async () => {
    const body = JSON.stringify({ code: 404, message: 'NOT_FOUND' })
    const post = await fxRequest('/2/status/1234567890', {}, {
      fetch: fakeFetch(() => response(404, body)).fetch,
      subject: 'post',
    })
    expect(post).toEqual({ ok: false, message: 'HTTP 404 — post is unavailable (deleted, protected, or wrong id)' })

    const account = await fxRequest('/2/profile/jack', {}, {
      fetch: fakeFetch(() => response(401, JSON.stringify({ code: 401 }))).fetch,
      subject: 'account',
    })
    expect(account).toEqual({ ok: false, message: 'HTTP 401 — account is unavailable (deleted, protected, or wrong id)' })
  })

  it('reports non-JSON bodies as invalid JSON with the HTTP status', async () => {
    const okStatus = await fxRequest('/2/status/1234567890', {}, {
      fetch: fakeFetch(() => response(200, '<html>nope</html>')).fetch,
    })
    expect(okStatus).toEqual({ ok: false, message: 'HTTP 200 — invalid JSON response' })

    const errorStatus = await fxRequest('/2/status/1234567890', {}, {
      fetch: fakeFetch(() => response(500, 'not json at all')).fetch,
    })
    expect(errorStatus).toEqual({ ok: false, message: 'HTTP 500 — invalid JSON response' })
  })

  it('reports a request timeout as a soft error', async () => {
    const { fetch } = fakeFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
    }))
    const result = await fxRequest('/2/status/1234567890', {}, { fetch, timeoutMs: 15 })
    expect(result).toEqual({ ok: false, message: 'request timed out after 15ms' })
  })

  it('rethrows when the caller aborts', async () => {
    const controller = new AbortController()
    controller.abort(new Error('caller stopped'))
    const { fetch, calls } = fakeFetch(() => response(200, '{}'))
    await expect(fxRequest('/2/status/1234567890', {}, { fetch, signal: controller.signal }))
      .rejects.toThrow('caller stopped')
    expect(calls).toHaveLength(0)
  })

  it('returns a soft error for network failures', async () => {
    const { fetch } = fakeFetch(() => { throw new TypeError('fetch failed') })
    const result = await fxRequest('/2/status/1234567890', {}, { fetch })
    expect(result).toEqual({ ok: false, message: 'request failed: fetch failed' })
  })
})

describe('response body cap', () => {
  const encoder = new TextEncoder()

  function streamedResponse(chunks: Uint8Array[], onCancel?: () => void): Response {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      },
      cancel() {
        onCancel?.()
      },
    })
    return new Response(stream, { status: 200 })
  }

  it('defines a 4 MiB limit', () => {
    expect(FX_MAX_RESPONSE_BYTES).toBe(4 * 1024 * 1024)
  })

  it('accepts a streamed body up to the limit', async () => {
    const payload = JSON.stringify({ code: 200, status: { id: '1' } })
    const bytes = encoder.encode(payload)
    const half = Math.floor(bytes.byteLength / 2)
    const response = streamedResponse([bytes.slice(0, half), bytes.slice(half)])
    const result = await fxRequest('/2/status/1234567890', {}, { fetch: async () => response })
    expect(result).toEqual({ ok: true, body: { code: 200, status: { id: '1' } } })
  })

  it('rejects a body over the limit and cancels the stream', async () => {
    let cancelled = false
    let pulls = 0
    const megabyte = new Uint8Array(1024 * 1024).fill(0x20)
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++
        controller.enqueue(megabyte)
      },
      cancel() {
        cancelled = true
      },
    })
    const result = await fxRequest('/2/status/1234567890', {}, {
      fetch: async () => new Response(stream, { status: 200 }),
    })
    expect(result).toEqual({ ok: false, message: `response too large (limit ${FX_MAX_RESPONSE_BYTES} bytes)` })
    expect(cancelled).toBe(true)
    expect(pulls).toBeLessThanOrEqual(6)
  })

  it('rethrows when the caller aborts while the body stream is still open', async () => {
    const controller = new AbortController()
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(encoder.encode('{"code":200,"status":{"id":"1"}}'))
      },
      pull() {
        controller.abort(new Error('caller stopped'))
        return new Promise<void>(() => {})
      },
      cancel() {
        cancelled = true
      },
    })
    const result = fxRequest('/2/status/1234567890', {}, {
      signal: controller.signal,
      fetch: async () => new Response(stream, { status: 200 }),
    })
    await expect(result).rejects.toThrow('caller stopped')
    expect(cancelled).toBe(true)
  })

  it('rethrows when the caller aborts while an oversize cancel is pending', async () => {
    const controller = new AbortController()
    const megabyte = new Uint8Array(1024 * 1024).fill(0x20)
    let cancelStarted = false
    let releaseCancel!: () => void
    const cancelPending = new Promise<void>(resolve => { releaseCancel = resolve })
    const stream = new ReadableStream<Uint8Array>({
      start(streamController) {
        for (let index = 0; index < 5; index++) streamController.enqueue(megabyte)
      },
      async cancel() {
        cancelStarted = true
        controller.abort(new Error('caller stopped'))
        await cancelPending
      },
    })
    const result = fxRequest('/2/status/1234567890', {}, {
      signal: controller.signal,
      fetch: async () => new Response(stream, { status: 200 }),
    })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(cancelStarted).toBe(true)
    releaseCancel()
    await expect(result).rejects.toThrow('caller stopped')
  })

  it('rethrows when the caller aborts after the last chunk', async () => {
    const controller = new AbortController()
    const stream = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(encoder.encode(JSON.stringify({ code: 200, status: { id: '1' } })))
      },
      pull(streamController) {
        streamController.close()
        queueMicrotask(() => controller.abort(new Error('caller stopped')))
      },
    })
    const result = fxRequest('/2/status/1234567890', {}, {
      signal: controller.signal,
      fetch: async () => new Response(stream, { status: 200 }),
    })
    await expect(result).rejects.toThrow('caller stopped')
  })
})
