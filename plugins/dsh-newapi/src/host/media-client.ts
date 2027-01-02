import { createWriteStream } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import type { VideoProtocolMode } from '../media-protocol.js'

export class MediaHttpError extends Error {
  readonly status?: number
  readonly code?: string
  constructor(message: string, status?: number, code?: string) {
    super(message)
    this.name = 'MediaHttpError'
    this.status = status
    this.code = code
  }
}

export interface ImageCandidate {
  data: Buffer
  revisedPrompt?: string
}

export type VideoTaskState = 'queued' | 'running' | 'succeeded' | 'failed'

export interface VideoTaskSnapshot {
  state: VideoTaskState
  progress?: string
  urls: string[]
  error?: string
  rawStatus: string
}

export interface MediaGatewayClientOptions {
  baseUrl: string
  siteBaseUrl?: string
  apiKey: string
  fetchImpl?: typeof fetch
}

const MAX_ERROR_BODY = 16_384

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function stripDataUrlBase64(raw: string): string {
  const match = /^data:[^,]+;base64,([\s\S]*)$/i.exec(raw.trim())
  return match ? match[1]! : raw
}

function decodeBase64Bounded(raw: string, maxBytes: number): Buffer {
  const clean = stripDataUrlBase64(raw).replace(/\s+/g, '')
  if (clean.length > Math.ceil(maxBytes * 4 / 3) + 64) throw new MediaHttpError('媒体 base64 内容超过大小上限')
  const buf = Buffer.from(clean, 'base64')
  if (buf.byteLength === 0 || buf.byteLength > maxBytes) throw new MediaHttpError('媒体内容为空或超过大小上限')
  return buf
}

async function readResponseBuffer(res: Response, maxBytes: number, signal?: AbortSignal): Promise<Buffer> {
  const lengthHeader = Number(res.headers.get('content-length') ?? 0)
  if (Number.isFinite(lengthHeader) && lengthHeader > maxBytes) {
    await res.body?.cancel().catch(() => {})
    throw new MediaHttpError('上游响应超过大小上限', res.status)
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.byteLength > maxBytes) throw new MediaHttpError('上游响应超过大小上限', res.status)
    return buf
  }
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  let finished = false
  try {
    for (;;) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) { finished = true; break }
      const chunk = Buffer.from(value)
      total += chunk.byteLength
      if (total > maxBytes) throw new MediaHttpError('上游响应超过大小上限', res.status)
      chunks.push(chunk)
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total)
}

async function readErrorEnvelope(res: Response): Promise<{ message: string; code?: string }> {
  const buf = await readResponseBuffer(res, MAX_ERROR_BODY).catch(() => Buffer.alloc(0))
  const raw = buf.toString('utf8').trim()
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const err = asRecord(parsed.error)
    const message = nonEmptyString(err?.message) ?? nonEmptyString(typeof parsed.error === 'string' ? parsed.error : undefined) ?? nonEmptyString(parsed.message) ?? raw.slice(0, 400)
    const code = typeof (err?.code ?? parsed.code) === 'string' || typeof (err?.code ?? parsed.code) === 'number' ? String(err?.code ?? parsed.code) : undefined
    return { message: message || `HTTP ${res.status}`, ...(code ? { code } : {}) }
  } catch {
    return { message: raw ? raw.slice(0, 400) : `HTTP ${res.status}` }
  }
}

/** Extract candidate video URLs from OpenAI Video, TaskDto, or plugin task payloads without scanning free-text prose. */
export function collectVideoUrls(root: unknown): string[] {
  const found = new Set<string>()
  const urlKeys = new Set(['result_url', 'resultUrl', 'video_url', 'videoUrl', 'download_url', 'downloadUrl', 'play_url', 'url'])
  const push = (value: unknown) => {
    if (typeof value !== 'string') return
    const s = value.trim()
    if (/^https?:\/\//i.test(s) || s.startsWith('/') || /^data:video\//i.test(s)) found.add(s)
  }
  const visit = (node: unknown, depth: number) => {
    if (depth > 3 || node === null || typeof node !== 'object') return
    if (Array.isArray(node)) { for (const item of node.slice(0, 16)) visit(item, depth + 1); return }
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (urlKeys.has(key)) { push(value); visit(value, depth + 1) }
      else if (key === 'videos' && Array.isArray(value)) { for (const item of value.slice(0, 8)) { push(item); visit(item, depth + 1) } }
      else if (key === 'data' || key === 'metadata' || key === 'output' || key === 'result') visit(value, depth + 1)
    }
  }
  visit(root, 0)
  return [...found]
}

export function normalizeVideoTaskPayload(payload: unknown): VideoTaskSnapshot {
  const root = asRecord(payload)
  if (!root) throw new MediaHttpError('视频任务查询响应不是有效 JSON 对象')
  if ((root.success === false) || (root.code !== undefined && root.code !== 'success' && root.code !== 0 && root.code !== 200)) {
    throw new MediaHttpError(nonEmptyString(root.message) ?? '查询视频任务失败', undefined, typeof root.code === 'string' ? root.code : undefined)
  }
  const data = asRecord(root.data)
  const inner = data && (data.status !== undefined || data.task_id !== undefined || data.state !== undefined) ? data : root
  const rawStatus = String(inner.status ?? inner.state ?? '').trim()
  const status = rawStatus.toLowerCase()
  let state: VideoTaskState
  if (['completed', 'succeeded', 'success', 'done', 'finished', 'finish'].includes(status)) state = 'succeeded'
  else if (['failed', 'failure', 'error', 'cancelled', 'canceled'].includes(status)) state = 'failed'
  else if (['in_progress', 'processing', 'running', 'in-progress'].includes(status)) state = 'running'
  else state = 'queued'
  const errObj = asRecord(inner.error)
  const progressRaw = inner.progress
  const progress = typeof progressRaw === 'number' && Number.isFinite(progressRaw) ? `${Math.round(progressRaw)}%` : nonEmptyString(progressRaw)
  const error = nonEmptyString(inner.fail_reason)
    ?? nonEmptyString(errObj?.message)
    ?? nonEmptyString(typeof inner.error === 'string' ? inner.error : undefined)
    ?? (state === 'failed' ? `视频任务失败（${rawStatus || 'unknown'}）` : undefined)
  const urls = collectVideoUrls(inner)
  return {
    state,
    ...(progress ? { progress } : {}),
    urls,
    ...(error ? { error } : {}),
    rawStatus: rawStatus || state,
  }
}

export class MediaGatewayClient {
  readonly base: string
  private readonly trustedOrigins: Set<string>
  private readonly apiKey: string
  private readonly fetchImpl: typeof fetch

  constructor(options: MediaGatewayClientOptions) {
    const raw = options.baseUrl.trim().replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/+$/, '')
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new MediaHttpError('模型 API 地址仅支持 http/https')
    this.base = parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname)
    this.trustedOrigins = new Set([parsed.origin])
    if (options.siteBaseUrl) {
      try { this.trustedOrigins.add(new URL(options.siteBaseUrl).origin) } catch { /* ignore malformed secondary origin */ }
    }
    this.apiKey = options.apiKey
    this.fetchImpl = options.fetchImpl ?? fetch
  }

  private url(path: string): string { return `${this.base}${path}` }

  private async fetchFollowing(url: string, init: RequestInit, signal: AbortSignal, attachAuth: boolean): Promise<{ res: Response; finalUrl: string }> {
    let current = url
    let currentInit: RequestInit = { ...init, redirect: 'manual' }
    for (let hop = 0; hop <= 3; hop += 1) {
      signal.throwIfAborted()
      const target = new URL(current)
      if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new MediaHttpError('媒体下载地址协议不受支持')
      const canAuth = attachAuth && this.trustedOrigins.has(target.origin)
      const headers = new Headers(currentInit.headers as HeadersInit | undefined)
      if (canAuth) headers.set('authorization', `Bearer ${this.apiKey}`)
      else headers.delete('authorization')
      const res = await this.fetchImpl(current, { ...currentInit, headers, signal })
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location')
        await res.body?.cancel().catch(() => {})
        if (!location || hop === 3) throw new MediaHttpError(`媒体请求重定向异常（HTTP ${res.status}）`, res.status)
        const next = new URL(location, current)
        if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new MediaHttpError('媒体重定向到不支持的协议')
        current = next.href
        const preserveBody = res.status === 307 || res.status === 308
        const nextMethod = !preserveBody && (res.status === 303 || ((res.status === 301 || res.status === 302) && (currentInit.method ?? 'GET').toUpperCase() === 'POST'))
          ? 'GET'
          : (currentInit.method ?? 'GET')
        const nextHeaders = new Headers(currentInit.headers as HeadersInit | undefined)
        nextHeaders.delete('authorization')
        if (!preserveBody && nextMethod === 'GET') {
          nextHeaders.delete('content-type')
          nextHeaders.delete('content-length')
        }
        currentInit = {
          ...currentInit,
          method: nextMethod,
          headers: nextHeaders,
          redirect: 'manual',
          ...(preserveBody ? {} : { body: undefined }),
        }
        continue
      }
      return { res, finalUrl: current }
    }
    throw new MediaHttpError('媒体请求重定向次数过多')
  }

  private async postJson(path: string, body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const { res } = await this.fetchFollowing(this.url(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    }, signal, true)
    if (!res.ok) {
      const err = await readErrorEnvelope(res)
      throw new MediaHttpError(`${err.message}（${path} HTTP ${res.status}${err.code ? ` ${err.code}` : ''}）`, res.status, err.code)
    }
    const text = (await readResponseBuffer(res, 64 * 1024 * 1024, signal)).toString('utf8')
    try { return JSON.parse(text) }
    catch { throw new MediaHttpError(`${path} 返回了非 JSON 响应`, res.status) }
  }

  private async imageResponseCandidates(payload: unknown, maxBytes: number, signal: AbortSignal): Promise<ImageCandidate[]> {
    const root = asRecord(payload)
    if (!root) throw new MediaHttpError('图像接口返回的不是 JSON 对象')
    const rawList = Array.isArray(root.data) ? root.data
      : Array.isArray(root.images) ? root.images.map(item => typeof item === 'string' ? { url: item } : item)
      : undefined
    if (!rawList || rawList.length === 0) throw new MediaHttpError('图像接口响应中没有可用的 data 图像列表')
    const out: ImageCandidate[] = []
    for (const entry of rawList.slice(0, 16)) {
      signal.throwIfAborted()
      if (typeof entry === 'string') {
        if (entry.startsWith('data:')) out.push({ data: decodeBase64Bounded(entry, maxBytes) })
        else {
          const { res } = await this.fetchFollowing(entry.startsWith('/') ? this.url(entry) : entry, { method: 'GET' }, signal, true)
          if (!res.ok) { const err = await readErrorEnvelope(res); throw new MediaHttpError(`下载图像失败：${err.message}（HTTP ${res.status}）`, res.status) }
          out.push({ data: await readResponseBuffer(res, maxBytes, signal) })
        }
        continue
      }
      const row = asRecord(entry)
      if (!row) continue
      const b64 = nonEmptyString(row.b64_json) ?? nonEmptyString(row.base64)
      const url = nonEmptyString(row.url)
      const revised = nonEmptyString(row.revised_prompt)
      if (b64) {
        out.push({ data: decodeBase64Bounded(b64, maxBytes), ...(revised ? { revisedPrompt: revised } : {}) })
      } else if (url) {
        if (/^data:/i.test(url)) out.push({ data: decodeBase64Bounded(url, maxBytes), ...(revised ? { revisedPrompt: revised } : {}) })
        else {
          const { res } = await this.fetchFollowing(url.startsWith('/') ? this.url(url) : url, { method: 'GET' }, signal, true)
          if (!res.ok) { const err = await readErrorEnvelope(res); throw new MediaHttpError(`下载图像失败：${err.message}（HTTP ${res.status}）`, res.status) }
          const data = await readResponseBuffer(res, maxBytes, signal)
          out.push({ data, ...(revised ? { revisedPrompt: revised } : {}) })
        }
      }
    }
    if (out.length === 0) throw new MediaHttpError('图像接口未返回可识别的 url 或 b64_json 数据')
    return out
  }

  async generateImage(body: Record<string, unknown>, signal: AbortSignal, maxBytes: number): Promise<ImageCandidate[]> {
    const payload = await this.postJson('/v1/images/generations', body, signal)
    return this.imageResponseCandidates(payload, maxBytes, signal)
  }

  async editImage(body: Record<string, unknown>, signal: AbortSignal, maxBytes: number): Promise<ImageCandidate[]> {
    const payload = await this.postJson('/v1/images/edits', body, signal)
    return this.imageResponseCandidates(payload, maxBytes, signal)
  }

  async speech(body: Record<string, unknown>, signal: AbortSignal, maxBytes: number): Promise<{ data: Buffer; contentType: string }> {
    const { res } = await this.fetchFollowing(this.url('/v1/audio/speech'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'audio/*, application/octet-stream, application/json' },
      body: JSON.stringify(body),
    }, signal, true)
    if (!res.ok) {
      const err = await readErrorEnvelope(res)
      throw new MediaHttpError(`语音合成失败：${err.message}（HTTP ${res.status}）`, res.status, err.code)
    }
    const contentType = (res.headers.get('content-type') ?? 'application/octet-stream').split(';', 1)[0]!.trim().toLowerCase()
    if (contentType.includes('json')) {
      const jsonLimit = Math.ceil(maxBytes * 4 / 3) + 65_536
      const buf = await readResponseBuffer(res, jsonLimit, signal)
      let parsed: Record<string, unknown> | undefined
      try { parsed = asRecord(JSON.parse(buf.toString('utf8'))) } catch { /* fall through */ }
      const b64 = parsed && (nonEmptyString(parsed.audio) ?? nonEmptyString(parsed.data) ?? nonEmptyString(asRecord(parsed.data)?.audio))
      if (b64) return { data: decodeBase64Bounded(b64, maxBytes), contentType: 'audio/mpeg' }
      throw new MediaHttpError(`语音合成返回了错误信息：${nonEmptyString(parsed?.message) ?? buf.toString('utf8').slice(0, 300)}`)
    }
    const data = await readResponseBuffer(res, maxBytes, signal)
    if (data.byteLength < 4) throw new MediaHttpError('语音合成返回的音频为空')
    return { data, contentType }
  }

  async transcribe(input: { model: string; data: Buffer; filename: string; mime: string; language?: string; translate?: boolean }, signal: AbortSignal): Promise<string> {
    const path = input.translate ? '/v1/audio/translations' : '/v1/audio/transcriptions'
    const form = new FormData()
    const safeName = input.filename.replace(/["\r\n]/g, '_').slice(-120) || 'audio.bin'
    form.append('file', new Blob([new Uint8Array(input.data)], { type: input.mime }), safeName)
    form.append('model', input.model)
    form.append('response_format', 'json')
    if (input.language?.trim()) form.append('language', input.language.trim())
    const { res } = await this.fetchFollowing(this.url(path), { method: 'POST', body: form, headers: { accept: 'application/json' } }, signal, true)
    if (!res.ok) {
      const err = await readErrorEnvelope(res)
      throw new MediaHttpError(`语音转写失败：${err.message}（HTTP ${res.status}）`, res.status, err.code)
    }
    const buf = await readResponseBuffer(res, 16 * 1024 * 1024, signal)
    const text = buf.toString('utf8')
    try {
      const parsed = asRecord(JSON.parse(text))
      if (parsed) {
        const direct = typeof parsed.text === 'string' ? parsed.text : typeof asRecord(parsed.data)?.text === 'string' ? (asRecord(parsed.data)!.text as string) : undefined
        if (direct !== undefined) return direct
        if (parsed.error || parsed.success === false) throw new MediaHttpError(`语音转写失败：${nonEmptyString(parsed.message) ?? '上游返回错误'}`)
      }
    } catch (error) {
      if (error instanceof MediaHttpError) throw error
      /* plain text body */
    }
    return text.trim()
  }

  async submitVideo(body: Record<string, unknown>, mode: VideoProtocolMode, signal: AbortSignal): Promise<{ taskId: string; via: 'videos' | 'generations' }> {
    if (mode === 'video-generations') {
      const res = await this.postJson('/v1/video/generations', body, signal)
      return { taskId: this.extractTaskId(res), via: 'generations' }
    }
    try {
      const res = await this.postJson('/v1/videos', body, signal)
      return { taskId: this.extractTaskId(res), via: 'videos' }
    } catch (error) {
      if (mode === 'auto' && error instanceof MediaHttpError && (error.status === 404 || error.status === 405 || error.status === 501)) {
        const res = await this.postJson('/v1/video/generations', body, signal)
        return { taskId: this.extractTaskId(res), via: 'generations' }
      }
      throw error
    }
  }

  private extractTaskId(payload: unknown): string {
    const root = asRecord(payload)
    const data = asRecord(root?.data)
    const id = nonEmptyString(root?.id) ?? nonEmptyString(root?.task_id) ?? nonEmptyString(data?.task_id) ?? nonEmptyString(data?.id)
    if (!id || id.length > 200) throw new MediaHttpError('视频任务提交成功但未返回任务 id')
    return id
  }

  async fetchVideoTask(taskId: string, prefer: 'videos' | 'generations', signal: AbortSignal): Promise<VideoTaskSnapshot> {
    const order: Array<'videos' | 'generations'> = prefer === 'videos' ? ['videos', 'generations'] : ['generations', 'videos']
    let lastError: unknown
    for (const kind of order) {
      const path = kind === 'videos' ? `/v1/videos/${encodeURIComponent(taskId)}` : `/v1/video/generations/${encodeURIComponent(taskId)}`
      const { res } = await this.fetchFollowing(this.url(path), { method: 'GET', headers: { accept: 'application/json' } }, signal, true)
      if (!res.ok) {
        const err = await readErrorEnvelope(res)
        lastError = new MediaHttpError(`查询视频任务失败：${err.message}（HTTP ${res.status}）`, res.status, err.code)
        continue
      }
      const buf = await readResponseBuffer(res, 8 * 1024 * 1024, signal)
      let parsed: unknown
      try { parsed = JSON.parse(buf.toString('utf8')) } catch { lastError = new MediaHttpError('视频任务状态响应不是 JSON'); continue }
      try { return normalizeVideoTaskPayload(parsed) } catch (error) { lastError = error }
    }
    throw lastError instanceof Error ? lastError : new MediaHttpError('查询视频任务失败')
  }

  /** Download a completed video to a staging file, trying result URLs then the OpenAI content proxy. */
  async downloadVideoToFile(urls: readonly string[], taskId: string, destPath: string, maxBytes: number, signal: AbortSignal): Promise<{ path: string; bytes: number }> {
    const candidates = [...urls]
    const contentPath = this.url(`/v1/videos/${encodeURIComponent(taskId)}/content`)
    candidates.push(contentPath)
    const errors: string[] = []
    for (const candidate of candidates) {
      signal.throwIfAborted()
      const url = candidate.startsWith('/') ? this.url(candidate) : candidate
      try {
        if (/^data:/i.test(url)) {
          const buf = decodeBase64Bounded(url, maxBytes)
          await writeFile(destPath, buf, { flag: 'wx', signal })
          return { path: destPath, bytes: buf.byteLength }
        }
        const { res } = await this.fetchFollowing(url, { method: 'GET', headers: { accept: 'video/*, application/octet-stream, */*' } }, signal, true)
        if (!res.ok) {
          const err = await readErrorEnvelope(res)
          errors.push(`${url.slice(0, 120)}: HTTP ${res.status} ${err.message}`)
          continue
        }
        const ct = (res.headers.get('content-type') ?? '').toLowerCase()
        if (ct.includes('json') || ct.startsWith('text/html')) {
          const err = await readErrorEnvelope(res)
          errors.push(`${url.slice(0, 120)}: ${err.message}`)
          continue
        }
        if (!res.body) { errors.push(`${url.slice(0, 120)}: 空响应体`); continue }
        let bytes = 0
        const source = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream)
        const bounded = async function* () {
          for await (const chunk of source) {
            signal.throwIfAborted()
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            bytes += buf.byteLength
            if (bytes > maxBytes) throw new MediaHttpError('视频文件超过下载大小上限')
            yield buf
          }
        }
        try {
          await pipeline(bounded(), createWriteStream(destPath, { flags: 'wx' }), { signal })
          if (bytes < 12) throw new MediaHttpError('下载的视频文件过小，疑似无效内容')
          return { path: destPath, bytes }
        } catch (err) {
          await rm(destPath, { force: true }).catch(() => {})
          throw err
        }
      } catch (error) {
        if (signal.aborted) throw error
        errors.push(error instanceof Error ? error.message : String(error))
      }
    }
    throw new MediaHttpError(`视频已生成但下载失败：${errors.slice(-3).join('；') || '无可用下载地址'}`)
  }
}
