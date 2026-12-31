/**
 * Minimal read-only HTTP client for the public FxTwitter API.
 * The base URL is fixed; there is no config or self-host override.
 */

export const FX_API_BASE = 'https://api.fxtwitter.com'
export const FX_REQUEST_TIMEOUT_MS = 20_000
export const FX_USER_AGENT = 'dsh-fxtwitter/0.1 (+https://github.com/klarkxy/dsh-plugins)'
export const FX_MAX_RESPONSE_BYTES = 4 * 1024 * 1024

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>
export type ApiSubject = 'post' | 'account'

export type ApiResponse =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; message: string }

export interface RequestOptions {
  fetch?: FetchLike | typeof fetch
  signal?: AbortSignal
  timeoutMs?: number
  subject?: ApiSubject
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

function abortError(error: unknown): Error {
  if (error instanceof Error) return error
  return new Error('request aborted')
}

/** Build the absolute request URL, including only query params that were provided. */
export function buildApiUrl(path: string, query: Record<string, string | undefined> = {}): string {
  const url = new URL(`${FX_API_BASE}${path}`)
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string' && value.length > 0) url.searchParams.set(key, value)
  }
  return url.toString()
}

type BodyRead =
  | { ok: true; text: string }
  | { ok: false; tooLarge: true }

interface ChunkReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>
}

function readChunk(reader: ChunkReader, signal: AbortSignal): Promise<{ done: boolean; value?: Uint8Array }> {
  if (signal.aborted) return Promise.reject(abortError(signal.reason))
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError(signal.reason))
    signal.addEventListener('abort', onAbort, { once: true })
    reader.read().then(
      (chunk) => {
        signal.removeEventListener('abort', onAbort)
        resolve(chunk)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

async function readCappedBody(response: Response, limit: number, signal: AbortSignal): Promise<BodyRead> {
  const body = response.body
  if (!body) {
    if (signal.aborted) throw abortError(signal.reason)
    return { ok: true, text: '' }
  }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let complete = false
  let tooLarge = false
  try {
    for (;;) {
      const { done, value } = await readChunk(reader, signal)
      if (done) {
        complete = true
        break
      }
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > limit) {
        tooLarge = true
        break
      }
      chunks.push(value)
    }
  } finally {
    if (!complete) {
      try { await reader.cancel() } catch {}
    }
    reader.releaseLock()
  }
  if (signal.aborted) throw abortError(signal.reason)
  if (tooLarge) return { ok: false, tooLarge: true }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { ok: true, text: new TextDecoder().decode(merged) }
}

function errorDetail(body: Record<string, unknown>, rawBody: string, statusText: string): string {
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (message) return message
  const raw = rawBody.trim()
  if (raw) return raw.slice(0, 160)
  const status = statusText.trim()
  return status || 'request failed'
}

/**
 * Perform one GET request and interpret the FxTwitter envelope.
 * Caller aborts rethrow; API, envelope, parse, network, and timeout problems
 * come back as a soft `ok: false` result carrying a readable message.
 */
export async function fxRequest(
  path: string,
  query: Record<string, string | undefined> = {},
  options: RequestOptions = {},
): Promise<ApiResponse> {
  if (options.signal?.aborted) throw abortError(options.signal.reason)
  const timeoutMs = options.timeoutMs ?? FX_REQUEST_TIMEOUT_MS
  const fetchImpl = (options.fetch ?? globalThis.fetch) as FetchLike | undefined
  if (typeof fetchImpl !== 'function') return { ok: false, message: 'fetch is unavailable in this runtime' }

  const url = buildApiUrl(path, query)
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const combined = AbortSignal.any(options.signal ? [options.signal, controller.signal] : [controller.signal])

  let response: Response
  let bodyText: string
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': FX_USER_AGENT,
      },
      signal: combined,
      redirect: 'follow',
    })
    const read = await readCappedBody(response, FX_MAX_RESPONSE_BYTES, combined)
    if (options.signal?.aborted) throw abortError(options.signal.reason)
    if (!read.ok) return { ok: false, message: `response too large (limit ${FX_MAX_RESPONSE_BYTES} bytes)` }
    bodyText = read.text
  } catch (error) {
    if (options.signal?.aborted) throw abortError(error)
    if (timedOut) return { ok: false, message: `request timed out after ${timeoutMs}ms` }
    return { ok: false, message: `request failed: ${errorMessage(error)}` }
  } finally {
    clearTimeout(timer)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    return { ok: false, message: `HTTP ${response.status} — invalid JSON response` }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, message: `HTTP ${response.status} — invalid JSON response` }
  }

  const body = parsed as Record<string, unknown>
  const envelopeCode = typeof body.code === 'number' && Number.isFinite(body.code) ? body.code : undefined
  const httpStatus = response.status
  if (httpStatus >= 400 || (envelopeCode !== undefined && envelopeCode >= 400)) {
    const code = envelopeCode !== undefined && envelopeCode >= 400 ? envelopeCode : httpStatus
    if (code === 401 || code === 404) {
      const subject = options.subject === 'account' ? 'account' : 'post'
      return { ok: false, message: `HTTP ${code} — ${subject} is unavailable (deleted, protected, or wrong id)` }
    }
    return { ok: false, message: `HTTP ${code} — ${errorDetail(body, bodyText, response.statusText)}` }
  }
  return { ok: true, body }
}
