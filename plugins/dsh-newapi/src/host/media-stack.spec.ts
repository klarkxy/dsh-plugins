import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { projectToolSchema, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { NewapiSite } from '../protocol.ts'
import { MEDIA_COMMAND_NAMES, MEDIA_TOOL_NAMES, decodeMediaCommandResult, defaultNonChatDefaults, mediaContentUrl, parseMediaResultValue, type NonChatDefaults } from '../media-protocol.ts'
import { buildNonChatCatalog } from './non-chat-catalog.ts'
import { MediaOperations, type MediaRuntimeLike } from './media-operations.ts'
import { registerMediaCommands, registerMediaTools, type CommandsLike } from './media-capabilities.ts'

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const PNG_BYTES = Buffer.from(PNG_B64, 'base64')
const WAV_BYTES = (() => {
  const b = Buffer.alloc(64)
  b.write('RIFF', 0); b.writeUInt32LE(56, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34)
  b.write('data', 36); b.writeUInt32LE(20, 40)
  return b
})()
const MP4_BYTES = (() => {
  const b = Buffer.alloc(256, 7)
  b.writeUInt32BE(24, 0); b.write('ftyp', 4, 'ascii'); b.write('isom', 8, 'ascii')
  return b
})()

function pricingRow(name: string, extra: Record<string, unknown> = {}) {
  return { model_name: name, quota_type: 1, model_price: 0.04, model_ratio: 0, completion_ratio: 1, enable_groups: ['default', 'vip'], supported_endpoint_types: ['openai'], ...extra }
}

const PRICING = {
  group_ratio: { default: 1, vip: 0.5 },
  usable_group: { default: '默认分组', vip: 'VIP' },
  data: [
    pricingRow('gpt-4o'),
    pricingRow('gpt-image-1', { supported_endpoint_types: ['image-generation'], model_price: 0.08 }),
    pricingRow('dall-e-3', { supported_endpoint_types: ['image-generation'] }),
    pricingRow('tts-1'),
    pricingRow('whisper-1', { quota_type: 0, model_ratio: 1 }),
    pricingRow('sora-2', { model_price: 0.5 }),
    pricingRow('kling-v2-5-turbo', { supported_endpoint_types: ['openai-video'] }),
  ],
}

interface RecordedRequest { method: string; path: string; auth?: string; contentType: string; body: Buffer; json?: any }

async function listen(server: Server): Promise<string> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function closeServer(server: Server): Promise<void> {
  if (!server.listening) return
  server.closeAllConnections?.()
  await new Promise<void>(resolve => server.close(() => resolve()))
}

function makeSite(baseUrl: string): NewapiSite {
  return {
    id: 'site-a', providerId: 'newapi-site-a', baseUrl, userId: '1', alias: '测试网关', disabledModels: [], modelMeta: {},
    groupProviders: {
      default: { group: 'default', providerId: 'newapi-site-a-default', credentialRef: 'NEWAPI_SITE_A_DEFAULT', enabled: true, tokenStatus: 'ready', createdAt: 1, updatedAt: 1 },
      vip: { group: 'vip', providerId: 'newapi-site-a-vip', credentialRef: 'NEWAPI_SITE_A_VIP', enabled: false, tokenStatus: 'missing', createdAt: 1, updatedAt: 1 },
    },
    enabled: true, createdAt: 1, updatedAt: 1,
  }
}

function createMockGateway(cdnBaseUrl: () => string) {
  const requests: RecordedRequest[] = []
  const state = { videoPolls: 0, failOpenAiVideo: false, failBothSubmitVideos: false }
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(Buffer.from(c))
    const body = Buffer.concat(chunks)
    const url = new URL(req.url || '/', 'http://mock')
    let json: any
    try { json = JSON.parse(body.toString('utf8')) } catch { json = undefined }
    requests.push({ method: req.method || 'GET', path: url.pathname, auth: req.headers.authorization, contentType: String(req.headers['content-type'] ?? ''), body, ...(json !== undefined ? { json } : {}) })
    const sendJson = (status: number, value: unknown) => {
      const buf = Buffer.from(JSON.stringify(value))
      res.writeHead(status, { 'content-type': 'application/json' }); res.end(buf)
    }
    if (req.method === 'GET' && url.pathname === '/v1/models') return sendJson(200, { object: 'list', data: [] })
    if (req.method === 'POST' && url.pathname === '/v1/images/generations') {
      if (state.failBothSubmitVideos) return sendJson(500, { error: { message: 'forced failure' } })
      return sendJson(200, { created: 1, data: [{ b64_json: PNG_B64, revised_prompt: '精修提示词' }] })
    }
    if (req.method === 'POST' && url.pathname === '/v1/images/generations-cdn') {
      return sendJson(200, { created: 1, data: [{ url: `${cdnBaseUrl()}/cdn-image.png` }] })
    }
    if (req.method === 'POST' && url.pathname === '/v1/images/edits') return sendJson(200, { created: 1, data: [{ b64_json: PNG_B64 }] })
    if (req.method === 'POST' && url.pathname === '/v1/audio/speech') {
      res.writeHead(200, { 'content-type': 'audio/wav' }); res.end(WAV_BYTES); return
    }
    if (req.method === 'POST' && (url.pathname === '/v1/audio/transcriptions' || url.pathname === '/v1/audio/translations')) {
      return sendJson(200, { text: url.pathname.endsWith('translations') ? 'Hello world' : '你好世界' })
    }
    if (req.method === 'POST' && url.pathname === '/v1/videos') {
      if (state.failOpenAiVideo) return sendJson(404, { error: { message: 'no route' } })
      return sendJson(200, { id: 'vid-openai-1', object: 'video', status: 'queued' })
    }
    if (req.method === 'POST' && url.pathname === '/v1/video/generations') {
      return sendJson(200, { id: 'vid-legacy-1', task_id: 'vid-legacy-1', status: 'queued' })
    }
    const contentMatch = /^\/v1\/videos\/([^/]+)\/content$/.exec(url.pathname)
    if (req.method === 'GET' && contentMatch) {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(MP4_BYTES.byteLength) }); res.end(MP4_BYTES); return
    }
    const taskStateOf = (id: string): { state: 'queued' | 'running' | 'succeeded' | 'failed'; error?: string } => {
      state.videoPolls += 1
      if (id === 'vid-queued') return { state: 'queued' }
      if (id === 'vid-fail') return { state: 'failed', error: 'moderation blocked' }
      return state.videoPolls < 2 ? { state: 'running' } : { state: 'succeeded' }
    }
    const genFetch = /^\/v1\/video\/generations\/([^/]+)$/.exec(url.pathname)
    if (req.method === 'GET' && genFetch) {
      const s = taskStateOf(genFetch[1])
      const statusMap = { queued: 'QUEUED', running: 'IN_PROGRESS', succeeded: 'SUCCESS', failed: 'FAILURE' } as const
      return sendJson(200, { code: 'success', message: '', data: { task_id: genFetch[1], status: statusMap[s.state], progress: s.state === 'succeeded' ? '100%' : '10%', result_url: '', fail_reason: s.error } })
    }
    const vidFetch = /^\/v1\/videos\/([^/]+)$/.exec(url.pathname)
    if (req.method === 'GET' && vidFetch) {
      const id = vidFetch[1]
      const s = taskStateOf(id)
      const statusMap = { queued: 'queued', running: 'in_progress', succeeded: 'completed', failed: 'failed' } as const
      return sendJson(200, { id, status: statusMap[s.state], progress: s.state === 'succeeded' ? 100 : 20, ...(s.error ? { error: { message: s.error } } : {}) })
    }
    sendJson(404, { error: { message: `not found: ${url.pathname}` } })
  })
  return { server, requests, state }
}

function createFakeAttachments(blobDir: string) {
  const files = new Map<string, { data: Buffer; path: string; kind: 'image' | 'file'; name: string }>()
  let seq = 0
  const persist = async (data: Buffer, kind: 'image' | 'file', name: string) => {
    const id = kind === 'file' ? createHash('sha256').update(data).digest('hex') : `img_${++seq}_${createHash('sha256').update(data).digest('hex').slice(0, 10)}`
    const path = join(blobDir, `${kind}-${id}`)
    await writeFile(path, data)
    files.set(id, { data, path, kind, name })
    return id
  }
  return {
    files,
    async validateImage(input: { data: Buffer }) {
      if (!Buffer.isBuffer(input.data) || input.data.subarray(0, 4).toString('hex') !== '89504e47') throw new Error('not a PNG image')
    },
    async saveImages(inputs: Array<{ data: Buffer; mediaType: string; name?: string }>) {
      const out = []
      for (const input of inputs) {
        const id = await persist(input.data, 'image', input.name || 'image.png')
        out.push({ attachmentId: id, mediaType: input.mediaType, bytes: input.data.byteLength, width: 1, height: 1, ...(input.name ? { name: input.name } : {}) })
      }
      return out
    },
    async saveFileStream(input: { data: AsyncIterable<Buffer> | AsyncIterable<Uint8Array>; name?: string }) {
      const chunks: Buffer[] = []
      for await (const chunk of input.data) chunks.push(Buffer.from(chunk))
      const data = Buffer.concat(chunks)
      const id = await persist(data, 'file', input.name || 'file.bin')
      return { attachmentId: id, name: input.name || 'file.bin', bytes: data.byteLength }
    },
    async readImage(ref: { attachmentId: string }) {
      const found = files.get(ref.attachmentId)
      if (!found) throw new Error('image not found')
      return { data: found.data }
    },
    async *readFileStream(ref: { attachmentId: string }) {
      const found = files.get(ref.attachmentId)
      if (!found) throw new Error('file not found')
      yield found.data
    },
    imageHostPath(ref: { attachmentId: string }) { return files.get(ref.attachmentId)?.path },
    fileHostPath(ref: { attachmentId: string }) { return files.get(ref.attachmentId)?.path },
  }
}

describe('New API media stack integration', () => {
  let rootDir = ''
  let workspace = ''
  let stateDir = ''
  let mock: ReturnType<typeof createMockGateway>
  let cdnServer: Server
  let cdnBase = ''
  let cdnAuthHeaders: Array<string | undefined> = []
  let site: NewapiSite
  let runtime: MediaRuntimeLike & { tokensByGroup: Record<string, string>; enableCalls: string[] }
  let attachments: ReturnType<typeof createFakeAttachments>
  let sandboxMode = 'workspace-write'
  let sessionBlocks: Record<string, unknown[]> = {}
  let jobsStarted: Array<Record<string, unknown>> = []

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'dsh-newapi-media-test-'))
    workspace = join(rootDir, 'workspace')
    stateDir = join(rootDir, 'profile-newapi')
    const blobDir = join(rootDir, 'blobs')
    await writeFile(join(rootDir, '.keep'), '')
    await mkdir(workspace, { recursive: true })
    await mkdir(blobDir, { recursive: true })
    cdnAuthHeaders = []
    cdnServer = createServer((req, res) => {
      cdnAuthHeaders.push(req.headers.authorization)
      res.writeHead(200, { 'content-type': 'image/png' }); res.end(PNG_BYTES)
    })
    cdnBase = await listen(cdnServer)
    mock = createMockGateway(() => cdnBase)
    const baseUrl = await listen(mock.server)
    site = makeSite(baseUrl)
    const tokensByGroup: Record<string, string> = { default: 'sk-default-key', vip: 'sk-vip-key' }
    const enableCalls: string[] = []
    const nonChatModels = buildNonChatCatalog({ siteId: site.id, userDefaultGroup: 'default', userGroups: { default: { desc: '默认' }, vip: { desc: 'VIP' } }, pricing: PRICING as never })
    runtime = {
      stateDir,
      state: { sites: [site] },
      catalogs: new Map([[site.id, { defaultGroup: 'default', usableGroups: [{ name: 'default', ratio: 1, description: '默认' }, { name: 'vip', ratio: 0.5, description: 'VIP' }], nonChatModels }]]),
      groupKeys: { readGroupToken: async (_s, g) => site.groupProviders[g]?.enabled ? tokensByGroup[g] : undefined },
      tokens: { getOrCreateGroupKey: async (_s, g) => tokensByGroup[g] ?? 'sk-default-key' },
      clientFor: async () => ({} as never),
      setGroupEnabled: async (_s, g, enabled) => {
        enableCalls.push(`${g}:${enabled}`)
        if (!site.groupProviders[g]) site.groupProviders[g] = { group: g, providerId: `newapi-site-a-${g}`, credentialRef: `NEWAPI_${g.toUpperCase()}`, enabled, tokenStatus: 'unknown', createdAt: 1, updatedAt: 1 }
        site.groupProviders[g]!.enabled = enabled
        site.groupProviders[g]!.tokenStatus = enabled ? 'ready' : 'missing'
        return site.groupProviders[g]!
      },
      tokensByGroup, enableCalls,
      ensureMediaGroupKey: async (_s: string, g: string) => {
        enableCalls.push('media-key:' + g)
        if (!site.groupProviders[g]) site.groupProviders[g] = { group: g, providerId: `newapi-site-a-${g}`, credentialRef: `NEWAPI_${g.toUpperCase()}`, enabled: false, tokenStatus: 'unknown', createdAt: 1, updatedAt: 1 }
        return tokensByGroup[g] ?? 'sk-default-key'
      },
    }
    attachments = createFakeAttachments(blobDir)
    sandboxMode = 'workspace-write'
    sessionBlocks = {}
    jobsStarted = []
  })

  afterEach(async () => {
    await closeServer(mock.server)
    await closeServer(cdnServer)
    await rm(rootDir, { recursive: true, force: true })
  })

  function makeOps(extraDeps: { pollIntervalMs?: number } = {}) {
    const ctx = {
      get(name: string) {
        if (name === 'attachments') return attachments
        if (name === 'sandboxPolicy') return { resolve: () => ({ workspaceRoot: workspace, mode: sandboxMode }) }
        if (name === 'sessionQuery') return {
          observeSession: (id: string) => ({ events: [{ type: 'user/message', data: { content: sessionBlocks[id] ?? [] } }], [Symbol.dispose]() {} }),
        }
        return undefined
      },
      logger: { warn() {} },
    }
    return new MediaOperations(ctx as never, runtime, { pollIntervalMs: 20, ...extraDeps })
  }

  it('builds non-chat catalog with manual capability overrides and respects group pricing', () => {
    const models = runtime.catalogs.get(site.id)!.nonChatModels!
    const ids = models.map(m => m.bareModel)
    expect(ids).toContain('gpt-image-1')
    expect(ids).toContain('tts-1')
    expect(ids).toContain('whisper-1')
    expect(ids).toContain('sora-2')
    expect(ids).not.toContain('gpt-4o')
    const img = models.find(m => m.bareModel === 'gpt-image-1')!
    expect(img.groups.find(g => g.group === 'vip')?.perCallUsd).toBe(0.04)

    const manual = buildNonChatCatalog({
      siteId: site.id, userGroups: { default: { desc: '默认' } }, pricing: { ...PRICING, data: [...PRICING.data, pricingRow('my-alias')] } as never,
      modelMeta: { 'my-alias': { nonChatCapabilities: ['image'] }, 'gpt-image-1': { nonChatCapabilities: [] } },
    })
    expect(manual.find(m => m.bareModel === 'my-alias')?.capabilities).toEqual(['image'])
    expect(manual.some(m => m.bareModel === 'gpt-image-1')).toBe(false)
  })

  it('persists defaults atomically and restores them across instances', async () => {
    const ops = makeOps()
    const defaults: NonChatDefaults = {
      ...defaultNonChatDefaults(),
      image: { model: 'gpt-image-1', group: 'default', size: '1024x1024', n: 1 },
      video: { model: 'sora-2', videoProtocol: 'auto', duration: 5 },
    }
    await ops.saveDefaults(defaults)
    const fresh = makeOps()
    await fresh.load()
    expect(fresh.defaults.image).toEqual(defaults.image)
    expect(fresh.defaults.video).toEqual(defaults.video)
    expect(fresh.defaults.tts.format).toBe('mp3')
  })

  it('generates images with defaults, publishes workspace files + attachments, and serves bytes with HTTP Range', async () => {
    const ops = makeOps()
    await ops.saveDefaults({ ...defaultNonChatDefaults(), image: { model: 'gpt-image-1', group: 'default', size: '1024x1024', n: 1 } })
    const result = await ops.imageGenerate({ prompt: '一只在月球上的猫' }, { signal: new AbortController().signal, sessionId: 'sess-1', session: { id: 'sess-1', header: { cwd: workspace } } })
    const parsed = parseMediaResultValue(result)!
    expect(parsed).toBeDefined()
    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]!.revisedPrompt).toBe('精修提示词')
    expect(parsed.items[0]!.mediaType).toBe('image/png')
    const fileInfo = await stat(join(workspace, parsed.items[0]!.path))
    expect(fileInfo.size).toBe(PNG_BYTES.byteLength)
    const req = mock.requests.find(r => r.path === '/v1/images/generations')!
    expect(req.auth).toBe('Bearer sk-default-key')
    expect(req.json).toMatchObject({ model: 'gpt-image-1', prompt: '一只在月球上的猫', size: '1024x1024', n: 1 })

    const url = `http://127.0.0.1${mediaContentUrl(parsed.items[0]!)}`
    const full = await ops.serveAttachment(new Request(url), { principal: { kind: 'owner' } })
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await full.arrayBuffer()).equals(PNG_BYTES)).toBe(true)
    const part = await ops.serveAttachment(new Request(url, { headers: { range: 'bytes=0-7' } }), { principal: { kind: 'owner' } })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 0-7/${PNG_BYTES.byteLength}`)
    expect(Buffer.from(await part.arrayBuffer()).subarray(0, 4).toString('hex')).toBe('89504e47')
    expect((await ops.serveAttachment(new Request(url, { headers: { range: 'bytes=999999-' } }), { principal: { kind: 'owner' } })).status).toBe(416)
    expect((await ops.serveAttachment(new Request(url), { principal: { kind: 'guest' } })).status).toBe(403)
  })

  it('checks read-only sandbox and outputDir traversal BEFORE spending upstream requests', async () => {
    const ops = makeOps()
    await ops.saveDefaults({ ...defaultNonChatDefaults(), image: { model: 'gpt-image-1' } })
    sandboxMode = 'read-only'
    const before = mock.requests.length
    await expect(ops.imageGenerate({ prompt: 'test' }, { signal: new AbortController().signal, session: { id: 's', header: { cwd: workspace } } })).rejects.toMatchObject({ code: 'read-only' })
    expect(mock.requests.length).toBe(before)

    sandboxMode = 'workspace-write'
    await expect(ops.imageGenerate({ prompt: 'test', outputDir: '../escape' }, { signal: new AbortController().signal, session: { id: 's', header: { cwd: workspace } } })).rejects.toThrow(/相对路径|outputDir/)
    expect(mock.requests.length).toBe(before)
  })

  it('reuses a group sk- key for an explicit group override WITHOUT enabling its chat provider', async () => {
    const ops = makeOps()
    await ops.saveDefaults({ ...defaultNonChatDefaults(), image: { model: 'gpt-image-1', group: 'vip' } })
    expect(site.groupProviders.vip!.enabled).toBe(false)
    const result = await ops.imageGenerate({ prompt: 'vip图' }, { signal: new AbortController().signal, session: { id: 's', header: { cwd: workspace } } })
    expect(result.group).toBe('vip')
    expect(site.groupProviders.vip!.enabled).toBe(false)
    expect(runtime.enableCalls).toEqual(['media-key:vip'])
    const req = mock.requests.find(r => r.path === '/v1/images/generations')!
    expect(req.auth).toBe('Bearer sk-vip-key')
  })

  it('edits images from workspace paths and synthesizes speech (sniffing WAV bytes over mp3 request)', async () => {
    const ops = makeOps()
    await ops.saveDefaults({ ...defaultNonChatDefaults(), image: { model: 'gpt-image-1' }, tts: { model: 'tts-1', voice: 'nova', format: 'mp3' } })
    await writeFile(join(workspace, 'input.png'), PNG_BYTES)
    const edited = await ops.imageEdit({ prompt: '换成蓝色背景', paths: ['input.png'] }, { signal: new AbortController().signal, session: { id: 's', header: { cwd: workspace } } })
    expect(edited.action).toBe('edit')
    const editReq = mock.requests.find(r => r.path === '/v1/images/edits')!
    expect(editReq.json.image).toMatch(/^data:image\/png;base64,/)

    const tts = await ops.speechSynthesize({ text: '你好，世界' }, { signal: new AbortController().signal, session: { id: 's', header: { cwd: workspace } } })
    expect(tts.voice).toBe('nova')
    expect(tts.items[0]!.kind).toBe('audio')
    expect(tts.items[0]!.mediaType).toBe('audio/wav')
    expect(tts.items[0]!.path.endsWith('.wav')).toBe(true)
    const ttsReq = mock.requests.find(r => r.path === '/v1/audio/speech')!
    expect(ttsReq.json).toMatchObject({ model: 'tts-1', input: '你好，世界', voice: 'nova', response_format: 'mp3' })
  })

  it('transcribes current-session audio attachments and rejects foreign attachments', async () => {
    const ops = makeOps()
    await ops.saveDefaults({ ...defaultNonChatDefaults(), stt: { model: 'whisper-1', language: 'zh' } })
    const audioRef = await attachments.saveFileStream({ data: (async function* () { yield WAV_BYTES })(), name: 'voice.wav' })
    sessionBlocks['sess-1'] = [{ type: 'file', attachment: audioRef }]
    const value = await ops.audioTranscribe({ attachmentId: audioRef.attachmentId }, { signal: new AbortController().signal, sessionId: 'sess-1', session: { id: 'sess-1', header: { cwd: workspace } } })
    expect(value.text).toBe('你好世界')
    expect(value.transcriptPath).toMatch(/-transcript\.txt$/)
    const savedTxt = await readFile(join(workspace, value.transcriptPath!), 'utf8')
    expect(savedTxt).toBe('你好世界')
    const sttReq = mock.requests.find(r => r.path === '/v1/audio/transcriptions')!
    expect(sttReq.contentType).toContain('multipart/form-data')
    expect(sttReq.body.toString('utf8')).toContain('whisper-1')

    await expect(ops.audioTranscribe({ attachmentId: 'foreign-att' }, { signal: new AbortController().signal, sessionId: 'sess-1', session: { id: 'sess-1', header: { cwd: workspace } } })).rejects.toMatchObject({ code: 'unknown-attachment' })
  })

  it('submits video via /v1/videos, polls OpenAI status, downloads via /content, and preserves task on timeout', async () => {
    const ops = makeOps()
    await ops.saveDefaults({ ...defaultNonChatDefaults(), video: { model: 'sora-2', videoProtocol: 'auto' } })
    const value = await ops.videoGenerate({ prompt: '海浪慢镜头', duration: 5 }, { signal: new AbortController().signal, session: { id: 's', header: { cwd: workspace } } })
    expect(value.taskId).toBe('vid-openai-1')
    expect(value.items[0]!.kind).toBe('video')
    expect(value.items[0]!.mediaType).toBe('video/mp4')
    expect((await stat(join(workspace, value.items[0]!.path))).size).toBe(MP4_BYTES.byteLength)
    const submitReq = mock.requests.find(r => r.path === '/v1/videos')!
    expect(submitReq.json).toMatchObject({ model: 'sora-2', prompt: '海浪慢镜头', seconds: '5' })
    expect(mock.requests.some(r => r.path === '/v1/videos/vid-openai-1/content' && r.auth === 'Bearer sk-default-key')).toBe(true)

    mock.state.videoPolls = 0
    const pending = await ops.videoTask({ taskId: 'vid-queued', siteId: site.id, waitSeconds: 0.06 }, { signal: new AbortController().signal, session: { id: 's', header: { cwd: workspace } } })
    expect(pending.items).toEqual([])
    expect(pending.statusText).toContain('vid-queued')

    await expect(ops.videoTask({ taskId: 'vid-fail', siteId: site.id, waitSeconds: 0 }, { signal: new AbortController().signal, session: { id: 's', header: { cwd: workspace } } })).rejects.toThrow(/moderation blocked/)
  })

  it('falls back to /v1/video/generations in auto mode when /v1/videos is missing', async () => {
    const ops = makeOps()
    await ops.saveDefaults({ ...defaultNonChatDefaults(), video: { model: 'sora-2', videoProtocol: 'auto' } })
    mock.state.failOpenAiVideo = true
    const value = await ops.videoGenerate({ prompt: '传统任务协议' }, { signal: new AbortController().signal, session: { id: 's', header: { cwd: workspace } } })
    expect(value.taskId).toBe('vid-legacy-1')
    expect(value.items[0]!.mediaType).toBe('video/mp4')
  })

  it('never forwards group Bearer keys to cross-origin CDN image URLs', async () => {
    const ops = makeOps()
    // Custom model + stub client route via fetchImpl? Use direct client test with gateway URL returning CDN URL:
    const { MediaGatewayClient } = await import('./media-client.ts')
    const cdnUrl = `${cdnBase}/pic.png`
    const fetchImpl: typeof fetch = async (input, init) => {
      const target = String(input)
      if (target.endsWith('/v1/images/generations')) {
        return new Response(JSON.stringify({ data: [{ url: cdnUrl }] }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return fetch(input as never, init as never)
    }
    const client = new MediaGatewayClient({ baseUrl: site.baseUrl, apiKey: 'sk-secret-key', fetchImpl })
    const images = await client.generateImage({ model: 'flux-dev', prompt: 'x' }, new AbortController().signal, 10 * 1024 * 1024)
    expect(images[0]!.data.equals(PNG_BYTES)).toBe(true)
    expect(cdnAuthHeaders).toEqual([undefined])
  })

  it('registers tools with valid projected schemas and refreshes descriptions when defaults change', async () => {
    const ops = makeOps()
    const registered = new Map<string, ToolDefinition>()
    let registerCount = 0
    const dispose = registerMediaTools({ register(tool) { registerCount += 1; registered.set(tool.name, tool); return () => { registered.delete(tool.name) } } }, ops, {})
    expect(registered.size).toBe(6)
    for (const tool of registered.values()) {
      const schema = projectToolSchema(tool)
      expect(schema.name).toBe(tool.name)
    }
    const initialCount = registerCount
    await ops.saveDefaults({ ...defaultNonChatDefaults(), image: { model: 'gpt-image-1', group: 'default' } })
    expect(registerCount).toBeGreaterThan(initialCount)
    expect(registered.get(MEDIA_TOOL_NAMES.imageGenerate)!.description).toContain('gpt-image-1')

    const imgTool = registered.get(MEDIA_TOOL_NAMES.imageGenerate)!
    const exec = { signal: new AbortController().signal, agent: { session: { id: 'sess-1', header: { cwd: workspace } } }, callId: 'c1', rootCallId: 'c1' } as never
    const value = await imgTool.execute({ prompt: '画一只猫' } as never, exec)
    const renderBlocks = imgTool.output.render({ prompt: '画一只猫' } as never, value as never) as Array<{ type: string }>
    expect(renderBlocks.some(b => b.type === 'image')).toBe(true)
    const meta = imgTool.output.presentationMeta!({ prompt: '画一只猫' } as never, value as never)
    expect(parseMediaResultValue(meta)).toBeDefined()
    dispose()
    expect(registered.size).toBe(0)
  })

  it('runs slash commands directly and settles background video jobs via JobHooks', async () => {
    const ops = makeOps()
    await ops.saveDefaults({ ...defaultNonChatDefaults(), image: { model: 'gpt-image-1' }, video: { model: 'sora-2' } })
    const defs = new Map<string, Parameters<CommandsLike['register']>[0]>()
    registerMediaCommands({ register(def) { defs.set(def.name, def); return () => { defs.delete(def.name) } } }, ops, {
      get: (name: string) => name === 'jobs' ? { start: (spec: unknown) => { jobsStarted.push(spec as Record<string, unknown>); return `job-${jobsStarted.length}` } } : undefined,
    })
    expect(defs.size).toBe(5)
    const agent = { session: { id: 'sess-1', header: { cwd: workspace } } }

    const empty = await defs.get(MEDIA_COMMAND_NAMES.image)!.handler({ agent, rawInput: '', attachments: [], signal: new AbortController().signal })
    expect(empty.kind).toBe('error')

    const ok = await defs.get(MEDIA_COMMAND_NAMES.image)!.handler({ agent, rawInput: '月光下的猫', attachments: [], signal: new AbortController().signal })
    expect(ok.kind).toBe('success')
    const decoded = decodeMediaCommandResult(ok.text)
    expect(decoded?.model).toBe('gpt-image-1')

    const bg = await defs.get(MEDIA_COMMAND_NAMES.video)!.handler({ agent, rawInput: '--background 星际飞船起飞', attachments: [], signal: new AbortController().signal })
    expect(bg.kind).toBe('success')
    expect(bg.text).toContain('job-1')
    expect(jobsStarted).toHaveLength(1)

    const spec = jobsStarted[0] as unknown as { run(handle: { updateProgress(line: string): void }): { cancel(reason?: string): void; done: Promise<{ status: string; result?: string }> } }
    const hooks = spec.run({ updateProgress() {} })
    const outcome = await hooks.done
    expect(outcome.status).toBe('completed')
    expect(outcome.result).toContain('.mp4')
  })

  it('blocks SVG XSS, missing/revoked peers, disabled models, and preserves /newapi-edit --quality and multi-quote prompts', async () => {
    const ops = makeOps()
    await ops.saveDefaults({ ...defaultNonChatDefaults(), image: { model: 'gpt-image-1', group: 'default' } })
    const result = await ops.imageGenerate({ prompt: 'sec-test' }, { signal: new AbortController().signal, sessionId: 'sess-1', session: { id: 'sess-1', header: { cwd: workspace } } })
    const item = result.items[0]!
    const refParam = encodeURIComponent(JSON.stringify(item.attachment))
    // 1. Client-supplied image/svg+xml is rejected with 415.
    const svgCt = await ops.serveAttachment(new Request(`http://127.0.0.1/dsh-newapi-media?ref=${refParam}&ct=image%2Fsvg%2Bxml`), { principal: { kind: 'owner' } })
    expect(svgCt.status).toBe(415)
    // 2. Uploaded SVG file attachment is rejected even if ?ct=image/png is requested.
    const svgFile = await attachments.saveFileStream({ data: (async function* () { yield Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') })(), name: 'logo.svg' })
    const svgRef = encodeURIComponent(JSON.stringify({ type: 'file', attachment: svgFile }))
    const svgFileRes = await ops.serveAttachment(new Request(`http://127.0.0.1/dsh-newapi-media?ref=${svgRef}&ct=image%2Fpng`), { principal: { kind: 'owner' } })
    expect(svgFileRes.status).toBe(415)
    // 3. Missing peer fails closed (503) and revoked peer is rejected (401).
    const validUrl = `http://127.0.0.1${mediaContentUrl(item)}`
    expect((await ops.serveAttachment(new Request(validUrl))).status).toBe(503)
    const revoked = new AbortController()
    revoked.abort()
    expect((await ops.serveAttachment(new Request(validUrl), { principal: { kind: 'owner' }, signal: revoked.signal })).status).toBe(401)
    // 4. HEAD returns 200 with CSP sandbox header and empty body.
    const headRes = await ops.serveAttachment(new Request(validUrl, { method: 'HEAD' }), { principal: { kind: 'owner' } })
    expect(headRes.status).toBe(200)
    expect(headRes.headers.get('content-security-policy')).toContain('sandbox')
    expect((await headRes.arrayBuffer()).byteLength).toBe(0)

    // 5. Disabled models and explicit empty nonChatCapabilities are blocked from loose fallback.
    site.disabledModels.push('gpt-image-1')
    await expect(ops.resolveRoute('image', { model: 'gpt-image-1' })).rejects.toThrow(/停用|无法/)
    site.disabledModels = []
    site.modelMeta['gpt-image-1'] = { nonChatCapabilities: [] }
    await expect(ops.resolveRoute('image', { model: 'gpt-image-1' })).rejects.toThrow(/未启用|无法/)
    delete site.modelMeta['gpt-image-1']

    // 6. /newapi-edit forwards --quality and preserves multi-quoted prompt text.
    await writeFile(join(workspace, 'ref.png'), PNG_BYTES)
    const defs = new Map<string, Parameters<CommandsLike['register']>[0]>()
    registerMediaCommands({ register(def) { defs.set(def.name, def); return () => {} } }, ops, {})
    const editRes = await defs.get(MEDIA_COMMAND_NAMES.edit)!.handler({
      agent: { session: { id: 'sess-1', header: { cwd: workspace } } },
      rawInput: '--quality high --path ref.png "一只猫" "在月亮上"',
      attachments: [],
      signal: new AbortController().signal,
    })
    expect(editRes.kind).toBe('success')
    const editReq = mock.requests.filter(r => r.path === '/v1/images/edits').at(-1)!
    expect(editReq.json.quality).toBe('high')
    expect(editReq.json.prompt).toBe('"一只猫" "在月亮上"')
  })
})
