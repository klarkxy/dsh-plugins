import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { confinedPath, insideDirectory, inspectMedia, mediaWorkspace, publishMedia, stageMedia, CliMediaError, MEDIA_LIMITS, type MediaHost, type MediaInput, type PublishedMedia } from '@klarkxy/dsh-plugin-kit/cli-media'
import type { NewapiSite } from '../protocol.js'
import {
  TTS_AUDIO_FORMATS, VIDEO_PROTOCOL_MODES,
  defaultNonChatDefaults, parseMediaResultAttachment, sanitizeNonChatDefaults, summarizeMediaResult,
  type MediaResultItem, type MediaResultValue, type MediaServiceKind, type NonChatDefaults, type NonChatModelItem,
  type TtsAudioFormat, type VideoProtocolMode,
} from '../media-protocol.js'
import { MediaGatewayClient, type MediaGatewayClientOptions } from './media-client.js'
import type { NewApiClient } from './pat-client.js'

export interface MediaCatalogLike {
  defaultGroup?: string
  usableGroups?: Array<{ name: string; ratio: number; description: string }>
  nonChatModels?: NonChatModelItem[]
}

export interface MediaRuntimeLike {
  stateDir: string
  state: { sites: NewapiSite[] }
  catalogs: Map<string, MediaCatalogLike>
  groupKeys: { readGroupToken(siteId: string, group: string): Promise<string | undefined> }
  tokens: {
    getOrCreateGroupKey(siteId: string, group: string, client: NewApiClient, signal?: AbortSignal): Promise<string>
  }
  clientFor(site: NewapiSite): Promise<NewApiClient>
  setGroupEnabled(siteId: string, group: string, enabled: boolean): Promise<unknown>
  /** Optional non-chat-only key provisioner that never toggles chat providers. */
  ensureMediaGroupKey?(siteId: string, group: string, signal?: AbortSignal): Promise<string>
}

interface AttachmentsLike {
  imageHostPath?(ref: unknown): string | undefined
  fileHostPath?(ref: unknown): string | undefined
  readImage(ref: unknown, signal?: AbortSignal): Promise<{ data: Uint8Array }>
  readFileStream(ref: unknown, signal?: AbortSignal): AsyncIterable<Uint8Array>
  [key: string]: unknown
}

interface SandboxPolicyLike {
  resolve(input: { session?: unknown }): { workspaceRoot: string; mode: string }
}

export interface MediaOperationsContext {
  get?(name: string, strict?: boolean): unknown
  logger?: { warn?: (...args: unknown[]) => void; info?: (...args: unknown[]) => void; error?: (...args: unknown[]) => void }
}

/** Execution identity shared by agent tools and slash commands. */
export interface MediaExecContext {
  signal: AbortSignal
  /** Exact host Session object when running inside a session. */
  session?: unknown
  sessionId?: string
  callId?: string
  rootCallId?: string
  onProgress?: (line: string) => void
}

export interface MediaOperationDeps {
  fetchImpl?: typeof fetch
  /** Poll interval in ms; defaults to 4000. Tests pass a small value. */
  pollIntervalMs?: number
  defaultsPath?: string
}

export const SERVICE_LABEL: Record<MediaServiceKind, { zh: string; en: string }> = {
  image: { zh: '生图', en: 'Image generation' },
  tts: { zh: '语音合成', en: 'Speech synthesis' },
  stt: { zh: '语音转写', en: 'Speech transcription' },
  video: { zh: '视频生成', en: 'Video generation' },
}

interface ResolvedRoute {
  site: NewapiSite
  group: string
  model: string
  key: string
  item?: NonChatModelItem
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function toCliExec(exec: MediaExecContext): { signal: AbortSignal; agent?: { session: never } } {
  return { signal: exec.signal, ...(exec.session !== undefined ? { agent: { session: exec.session as never } } : {}) }
}

export function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolvePromise() }, ms)
    const onAbort = () => { clearTimeout(timer); reject(signal.reason instanceof Error ? signal.reason : new Error('已取消')) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function errorText(error: unknown): string {
  if (error === undefined || error === null) return ''
  return error instanceof Error ? error.message : String(error)
}

const SAFE_INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const SAFE_INLINE_MEDIA_TYPES = new Set([
  ...SAFE_INLINE_IMAGE_TYPES,
  'audio/mpeg', 'audio/wav', 'audio/flac', 'audio/ogg', 'audio/mp4', 'audio/webm',
  'video/mp4', 'video/quicktime', 'video/webm',
])

function sniffSafeMediaType(head: Uint8Array, hint?: string): string | undefined {
  if (head.byteLength < 4) return undefined
  const buf = Buffer.isBuffer(head) ? head : Buffer.from(head.buffer, head.byteOffset, head.byteLength)
  if (buf.byteLength >= 8 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.byteLength >= 6 && /^GIF8[79]a$/.test(buf.toString('ascii', 0, 6))) return 'image/gif'
  if (buf.byteLength >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.byteLength >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav'
  if (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0)) return 'audio/mpeg'
  if (buf.toString('ascii', 0, 4) === 'fLaC') return 'audio/flac'
  if (buf.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg'
  if (buf.byteLength >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12)
    if (/^(?:heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) return undefined
    if (brand === 'qt  ') return 'video/quicktime'
    return hint?.startsWith('audio/') ? 'audio/mp4' : 'video/mp4'
  }
  if (buf.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
    return hint?.startsWith('audio/') ? 'audio/webm' : 'video/webm'
  }
  return undefined
}

async function readFileHead(path: string, bytes = 64): Promise<Buffer> {
  const handle = await open(path, 'r')
  try {
    const head = Buffer.alloc(bytes)
    const { bytesRead } = await handle.read(head, 0, bytes, 0)
    return head.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

function parseByteRange(rangeHeader: string, total: number): { start: number; end: number } | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
  if (!match || (match[1] === '' && match[2] === '')) return undefined
  const rawStart = match[1] === '' ? Math.max(0, total - Number(match[2])) : Number(match[1])
  const rawEnd = match[1] === '' ? total - 1 : match[2] === '' ? total - 1 : Math.min(total - 1, Number(match[2]))
  const start = Math.max(0, Math.floor(rawStart))
  const end = Math.min(total - 1, Math.floor(rawEnd))
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= total) return undefined
  return { start, end }
}

function buildOutputDir(workspace: string, rawSubdir?: string): { target: string; rel: string } {
  const cleaned = clean(rawSubdir).replace(/\\/g, '/') || 'newapi-media'
  if (cleaned.startsWith('/') || /^[A-Za-z]:/.test(cleaned)) throw new Error('outputDir 必须是工作区内的相对路径')
  const parts = cleaned.split('/').filter(part => part && part !== '.')
  if (parts.length === 0 || parts.some(part => part === '..')) throw new Error('outputDir 不能包含 .. 或越界路径')
  const target = resolve(workspace, ...parts)
  if (!insideDirectory(workspace, target)) throw new Error('outputDir 必须位于当前会话工作区内')
  return { target, rel: parts.join('/') }
}

function audioExtForFormat(format: TtsAudioFormat): string {
  return ({ mp3: '.mp3', wav: '.wav', flac: '.flac', opus: '.ogg' } as const)[format]
}

export class MediaOperations {
  private currentDefaults: NonChatDefaults = defaultNonChatDefaults()
  private loadPromise?: Promise<void>
  private readonly defaultsListeners = new Set<() => void>()
  private readonly fetchImpl?: typeof fetch
  private readonly pollIntervalMs: number
  private readonly defaultsPath: string
  private readonly lifetime = new AbortController()

  constructor(private readonly ctx: MediaOperationsContext, private readonly runtime: MediaRuntimeLike, deps: MediaOperationDeps = {}) {
    this.fetchImpl = deps.fetchImpl
    this.pollIntervalMs = Math.max(50, deps.pollIntervalMs ?? 4_000)
    this.defaultsPath = deps.defaultsPath ?? join(runtime.stateDir, 'non-chat-defaults.json')
  }

  get defaults(): NonChatDefaults { return structuredClone(this.currentDefaults) }

  private notifyDefaultsChanged(): void {
    for (const listener of [...this.defaultsListeners]) {
      try { listener() } catch { /* observer errors stay isolated */ }
    }
  }

  async load(): Promise<void> {
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          const raw = JSON.parse(await readFile(this.defaultsPath, 'utf8')) as unknown
          const candidate = raw && typeof raw === 'object' && !Array.isArray(raw) && 'defaults' in raw ? (raw as { defaults: unknown }).defaults : raw
          this.currentDefaults = sanitizeNonChatDefaults(candidate)
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') this.ctx.logger?.warn?.('dsh-newapi', '读取非对话默认配置失败，使用默认值', error)
          this.currentDefaults = defaultNonChatDefaults()
        }
        this.notifyDefaultsChanged()
      })()
    }
    return this.loadPromise
  }

  async saveDefaults(input: unknown): Promise<NonChatDefaults> {
    if (this.loadPromise) await this.loadPromise.catch(() => {})
    const next = sanitizeNonChatDefaults(input)
    await mkdir(this.runtime.stateDir, { recursive: true })
    const tmp = `${this.defaultsPath}.${process.pid}.${randomUUID()}.tmp`
    await writeFile(tmp, `${JSON.stringify({ version: 1, defaults: next }, null, 2)}\n`, 'utf8')
    await rename(tmp, this.defaultsPath)
    this.currentDefaults = next
    this.loadPromise = Promise.resolve()
    this.notifyDefaultsChanged()
    return this.defaults
  }

  onDefaultsChanged(listener: () => void): () => void {
    this.defaultsListeners.add(listener)
    return () => { this.defaultsListeners.delete(listener) }
  }

  dispose(): void { this.lifetime.abort(new Error('New API media service disposed')) }

  combineSignal(signal: AbortSignal): AbortSignal { return AbortSignal.any([signal, this.lifetime.signal]) }

  private get attachments(): AttachmentsLike {
    const store = this.ctx.get?.('attachments')
    if (!store) throw new Error('宿主附件服务 (attachments) 不可用，无法保存媒体结果')
    return store as AttachmentsLike
  }

  private get mediaHost(): MediaHost {
    const store = this.attachments
    const policy = this.ctx.get?.('sandboxPolicy') as SandboxPolicyLike | undefined
    const fallback: SandboxPolicyLike = {
      resolve: ({ session }) => {
        const header = (session as { header?: { cwd?: unknown } } | undefined)?.header
        const root = typeof header?.cwd === 'string' && header.cwd.trim() ? header.cwd : process.cwd()
        return { workspaceRoot: root, mode: 'workspace-write' }
      },
    }
    return {
      sandboxPolicy: policy ?? fallback,
      attachments: store as never,
      get: (name: string) => this.ctx.get?.(name),
    } as MediaHost
  }

  private async ensureWorkspace(exec: MediaExecContext): Promise<string> {
    return mediaWorkspace(this.mediaHost, toCliExec(exec) as never, true)
  }

  private async ensureDestination(workspace: string, subdir?: string): Promise<{ target: string; rel: string }> {
    const { target, rel } = buildOutputDir(workspace, subdir)
    const rootInfo = await lstat(workspace)
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
      throw new CliMediaError('outside-workspace', 'The workspace is unavailable or a symbolic link.')
    }
    const base = await realpath(workspace)
    let part = base
    for (const segment of rel.split('/').filter(Boolean)) {
      part = join(part, segment)
      try {
        const info = await lstat(part)
        if (info.isSymbolicLink()) {
          throw new CliMediaError('outside-workspace', 'Symbolic links are not accepted for outputDir.')
        }
        if (!info.isDirectory()) {
          throw new CliMediaError('invalid-destination', `outputDir path segment is not a directory: ${segment}`)
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
          try {
            await mkdir(part)
          } catch (mkdirErr) {
            if ((mkdirErr as NodeJS.ErrnoException)?.code !== 'EEXIST') throw mkdirErr
            const existing = await lstat(part)
            if (existing.isSymbolicLink()) {
              throw new CliMediaError('outside-workspace', 'Symbolic links are not accepted for outputDir.')
            }
            if (!existing.isDirectory()) {
              throw new CliMediaError('invalid-destination', `outputDir path segment is not a directory: ${segment}`)
            }
          }
        } else {
          throw error
        }
      }
    }
    await confinedPath(workspace, target)
    return { target, rel }
  }

  private async withStaging<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    await mkdir(this.runtime.stateDir, { recursive: true })
    const dir = await mkdtemp(join(this.runtime.stateDir, 'media-staging-'))
    try { return await fn(dir) }
    finally { await rm(dir, { recursive: true, force: true }).catch(() => {}) }
  }

  private toResultItem(pub: PublishedMedia, revisedPrompt?: string): MediaResultItem {
    return {
      kind: pub.kind, path: pub.path, name: pub.name, mediaType: pub.mediaType, bytes: pub.bytes,
      ...(revisedPrompt ? { revisedPrompt } : {}),
      attachment: pub.attachment as unknown as MediaResultItem['attachment'],
    }
  }

  private async getGroupKey(site: NewapiSite, group: string, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    if (this.runtime.ensureMediaGroupKey) return this.runtime.ensureMediaGroupKey(site.id, group, signal)
    if (!site.groupProviders[group]?.enabled) await this.runtime.setGroupEnabled(site.id, group, true)
    const stored = await this.runtime.groupKeys.readGroupToken(site.id, group)
    if (stored && stored.trim() && !stored.includes('*')) return stored.trim()
    const created = await this.runtime.tokens.getOrCreateGroupKey(site.id, group, await this.runtime.clientFor(site), signal)
    if (!created || !created.trim() || created.includes('*')) throw new Error(`分组 ${group} 的模型密钥不可用`)
    return created.trim()
  }

  async resolveRoute(kind: MediaServiceKind, override: { model?: string; siteId?: string; group?: string }, opts: { requireModel?: boolean; signal?: AbortSignal } = {}): Promise<ResolvedRoute> {
    await this.load()
    const d = this.currentDefaults[kind]
    const model = clean(override.model) || d.model
    if (opts.requireModel !== false && !model) {
      throw new Error(`尚未配置默认${SERVICE_LABEL[kind].zh}模型：请在「设置 → New API → 非对话服务」选择模型并保存，或在调用时指定 model 参数。`)
    }
    const siteHint = clean(override.siteId) || d.siteId || ''
    const groupHint = clean(override.group) || d.group || ''
    const enabledSites = this.runtime.state.sites.filter(site => site.enabled !== false)
    const sites = siteHint ? enabledSites.filter(site => site.id === siteHint) : enabledSites
    if (sites.length === 0) {
      throw new Error(siteHint ? `指定的 New API 站点 ${siteHint} 不存在或未启用` : '尚未添加或未启用任何 New API 站点，请先在「设置 → New API」配置站点')
    }
    const combinedSignal = opts.signal ? AbortSignal.any([this.lifetime.signal, opts.signal]) : this.lifetime.signal
    combinedSignal.throwIfAborted()

    const strong: Array<{ site: NewapiSite; item?: NonChatModelItem }> = []
    const loose: Array<{ site: NewapiSite; item?: NonChatModelItem }> = []
    let blockedReason = ''
    for (const site of sites) {
      if (opts.requireModel === false || !model) { loose.push({ site }); continue }
      const lowerModel = model.toLowerCase()
      const isDisabled = site.disabledModels.some(entry => entry === model || entry.toLowerCase() === lowerModel)
      if (isDisabled) {
        blockedReason = `模型 ${model} 已在站点设置中停用`
        continue
      }
      const metaEntry = site.modelMeta?.[model]
        ?? Object.entries(site.modelMeta ?? {}).find(([key]) => key.toLowerCase() === lowerModel)?.[1]
      if (Array.isArray(metaEntry?.nonChatCapabilities) && !metaEntry.nonChatCapabilities.includes(kind)) {
        blockedReason = `模型 ${model} 未启用「${SERVICE_LABEL[kind].zh}」非对话能力`
        continue
      }
      const nc = (this.runtime.catalogs.get(site.id)?.nonChatModels ?? []).filter(row => !site.disabledModels.includes(row.bareModel))
      const item = nc.find(row => row.bareModel === model) ?? nc.find(row => row.bareModel.toLowerCase() === lowerModel)
      if (!item) loose.push({ site })
      else if (item.capabilities.includes(kind)) strong.push({ site, item })
      else blockedReason = `模型 ${model} 不支持「${SERVICE_LABEL[kind].zh}」`
    }
    const ordered = [...strong, ...loose]
    let lastError = blockedReason
    for (const { site, item } of ordered) {
      const catalog = this.runtime.catalogs.get(site.id)
      const enabledGroups = Object.values(site.groupProviders).filter(row => row.enabled && row.tokenStatus !== 'invalid').map(row => row.group)
      const catalogGroups = item?.groups.map(g => g.group) ?? []
      const preferred = groupHint
        ? [groupHint]
        : catalogGroups.length > 0
          ? [...new Set([
              ...catalogGroups.filter(g => enabledGroups.includes(g)),
              ...catalogGroups,
            ])].slice(0, 5)
          : [...new Set([
              ...enabledGroups,
              ...(catalog?.defaultGroup ? [catalog.defaultGroup] : []),
              ...(catalog?.usableGroups?.[0]?.name ? [catalog.usableGroups[0].name] : []),
              'default',
            ])].slice(0, 5)
      for (const group of preferred) {
        if (catalog?.usableGroups?.length && !catalog.usableGroups.some(row => row.name === group) && !site.groupProviders[group]) {
          lastError = `分组 ${group} 在该站点不可用`
          continue
        }
        try {
          const key = await this.getGroupKey(site, group, combinedSignal)
          return { site, group, model: model || item?.bareModel || '', key, item }
        } catch (error) {
          lastError = errorText(error)
        }
      }
    }
    throw new Error(`无法为${SERVICE_LABEL[kind].zh}解析可用的分组密钥（模型 ${model || '未指定'}）：${lastError || '没有可用分组'}`)
  }

  private gatewayFor(route: ResolvedRoute): MediaGatewayClient {
    return new MediaGatewayClient({
      baseUrl: route.site.relayBaseUrl || route.site.baseUrl,
      siteBaseUrl: route.site.baseUrl,
      apiKey: route.key,
      ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
    } satisfies MediaGatewayClientOptions)
  }

  private baseResult(service: MediaServiceKind, action: MediaResultValue['action'], route: ResolvedRoute): Omit<MediaResultValue, 'items'> {
    const site = route.site
    let siteName = site.alias || site.baseUrl
    try { if (!site.alias) siteName = new URL(site.baseUrl).hostname } catch { /* keep raw */ }
    return { version: 1, service, action, model: route.model, group: route.group, siteId: site.id, siteName, createdAt: Date.now() }
  }

  private async publishImageCandidates(candidates: Array<{ data: Buffer; revisedPrompt?: string }>, exec: MediaExecContext, prompt: string, action: 'generate' | 'edit', route: ResolvedRoute, outputDir?: string): Promise<MediaResultValue> {
    const workspace = await this.ensureWorkspace(exec)
    const dest = await this.ensureDestination(workspace, outputDir)
    return this.withStaging(async stageDir => {
      const stagedFiles: Array<{ file: string; revisedPrompt?: string }> = []
      for (const [index, candidate] of candidates.slice(0, 10).entries()) {
        exec.signal.throwIfAborted()
        const file = join(stageDir, `image-${index}.bin`)
        await writeFile(file, candidate.data, { flag: 'wx', signal: exec.signal })
        const info = await inspectMedia(file, 'image')
        if (!SAFE_INLINE_IMAGE_TYPES.has(info.mediaType)) {
          throw new CliMediaError('unsupported-media', 'The host cannot attach this image format. Use PNG, JPEG, GIF or WebP.')
        }
        await this.mediaHost.attachments.validateImage({ data: candidate.data, mediaType: info.mediaType as never, name: `image-${index}.bin` })
        stagedFiles.push({ file, revisedPrompt: candidate.revisedPrompt })
      }
      if (stagedFiles.length === 0) throw new Error('上游未返回可发布的图像')
      const items: MediaResultItem[] = []
      const writtenWorkspacePaths: string[] = []
      try {
        for (const staged of stagedFiles) {
          exec.signal.throwIfAborted()
          const pub = await publishMedia(this.mediaHost, staged.file, stageDir, dest.target, workspace, 'image', exec.signal)
          writtenWorkspacePaths.push(pub.path)
          items.push(this.toResultItem(pub, staged.revisedPrompt))
        }
      } catch (error) {
        for (const relPath of writtenWorkspacePaths) {
          await rm(join(workspace, relPath), { force: true }).catch(() => {})
        }
        throw error
      }
      return { ...this.baseResult('image', action, route), prompt, items }
    })
  }

  async imageGenerate(args: Record<string, unknown>, exec: MediaExecContext): Promise<MediaResultValue> {
    await this.load()
    const prompt = clean(args.prompt)
    if (!prompt) throw new Error('prompt 不能为空')
    const d = this.currentDefaults.image
    const route = await this.resolveRoute('image', args, { signal: exec.signal })
    const size = clean(args.size) || d.size || ''
    const quality = clean(args.quality) || d.quality || ''
    const nRaw = typeof args.n === 'number' && Number.isFinite(args.n) ? Math.round(args.n) : d.n ?? 1
    const n = Math.min(10, Math.max(1, nRaw))
    const body: Record<string, unknown> = { model: route.model, prompt, n }
    if (size && size !== 'auto') body.size = size
    if (quality && quality !== 'default' && quality !== 'auto') body.quality = quality
    else if (quality === 'auto') body.quality = 'auto'
    const preflightWorkspace = await this.ensureWorkspace(exec)
    await this.ensureDestination(preflightWorkspace, clean(args.outputDir) || undefined)
    const client = this.gatewayFor(route)
    const candidates = await client.generateImage(body, exec.signal, MEDIA_LIMITS.image)
    return this.publishImageCandidates(candidates.slice(0, n), exec, prompt, 'generate', route, clean(args.outputDir) || undefined)
  }

  private async readImagesAsDataUrls(attachmentIds: string[], paths: string[], exec: MediaExecContext): Promise<string[]> {
    const inputs: MediaInput[] = [
      ...paths.filter(Boolean).map(path => ({ kind: 'image' as const, path })),
      ...attachmentIds.filter(Boolean).map(attachmentId => ({ kind: 'image' as const, attachmentId })),
    ]
    if (inputs.length === 0) throw new Error('改图需要提供至少一张输入图像（paths 或 attachmentIds，或在命令中附加图片）')
    if (inputs.length > 8) throw new Error('单次改图最多使用 8 张输入图像')
    const workspace = await this.ensureWorkspace(exec)
    return this.withStaging(async stageDir => {
      const inputDir = join(stageDir, 'inputs')
      await mkdir(inputDir, { recursive: true })
      const staged = await stageMedia(this.mediaHost, toCliExec(exec) as never, workspace, inputDir, inputs)
      let total = 0
      const dataUrls: string[] = []
      for (const item of staged) {
        total += item.bytes
        if (total > 32 * 1024 * 1024) throw new Error('输入图像总大小超过 32 MiB，请先压缩后再试')
        const data = await readFile(item.path)
        dataUrls.push(`data:${item.mediaType};base64,${data.toString('base64')}`)
      }
      return dataUrls
    })
  }

  async imageEdit(args: Record<string, unknown>, exec: MediaExecContext): Promise<MediaResultValue> {
    await this.load()
    const prompt = clean(args.prompt)
    if (!prompt) throw new Error('改图提示词 prompt 不能为空')
    const paths = Array.isArray(args.paths) ? args.paths.map(clean).filter(Boolean) : clean(args.path) ? [clean(args.path)] : []
    const attachmentIds = Array.isArray(args.attachmentIds) ? args.attachmentIds.map(clean).filter(Boolean) : clean(args.attachmentId) ? [clean(args.attachmentId)] : []
    const dataUrls = await this.readImagesAsDataUrls(attachmentIds, paths, exec)
    const d = this.currentDefaults.image
    const route = await this.resolveRoute('image', args, { signal: exec.signal })
    const size = clean(args.size) || d.size || ''
    const quality = clean(args.quality) || d.quality || ''
    const nRaw = typeof args.n === 'number' && Number.isFinite(args.n) ? Math.round(args.n) : 1
    const n = Math.min(10, Math.max(1, nRaw))
    const body: Record<string, unknown> = {
      model: route.model, prompt, n,
      image: dataUrls.length === 1 ? dataUrls[0] : dataUrls,
      images: dataUrls,
    }
    if (size && size !== 'auto') body.size = size
    if (quality && quality !== 'default' && quality !== 'auto') body.quality = quality
    const preflightWorkspace = await this.ensureWorkspace(exec)
    await this.ensureDestination(preflightWorkspace, clean(args.outputDir) || undefined)
    const client = this.gatewayFor(route)
    const candidates = await client.editImage(body, exec.signal, MEDIA_LIMITS.image)
    return this.publishImageCandidates(candidates.slice(0, n), exec, prompt, 'edit', route, clean(args.outputDir) || undefined)
  }

  async speechSynthesize(args: Record<string, unknown>, exec: MediaExecContext): Promise<MediaResultValue> {
    await this.load()
    const text = typeof args.text === 'string' ? args.text : typeof args.prompt === 'string' ? args.prompt : ''
    if (!text.trim()) throw new Error('语音合成文本 text 不能为空')
    if (text.length > 20_000) throw new Error('单次语音合成文本过长（最多 20000 字符），请分段合成')
    const d = this.currentDefaults.tts
    const route = await this.resolveRoute('tts', args, { signal: exec.signal })
    const voice = clean(args.voice) || d.voice || 'alloy'
    const rawFormat = clean(args.format) || d.format || 'mp3'
    const format = (TTS_AUDIO_FORMATS as readonly string[]).includes(rawFormat) ? rawFormat as TtsAudioFormat : 'mp3'
    const speed = typeof args.speed === 'number' && Number.isFinite(args.speed) ? args.speed : d.speed
    const body: Record<string, unknown> = { model: route.model, input: text, voice, response_format: format }
    if (typeof speed === 'number' && Number.isFinite(speed) && speed >= 0.25 && speed <= 4) body.speed = speed
    const preflightWorkspace = await this.ensureWorkspace(exec)
    await this.ensureDestination(preflightWorkspace, clean(args.outputDir) || undefined)
    const client = this.gatewayFor(route)
    const speech = await client.speech(body, exec.signal, MEDIA_LIMITS.audio)
    const workspace = await this.ensureWorkspace(exec)
    const dest = await this.ensureDestination(workspace, clean(args.outputDir) || undefined)
    const item = await this.withStaging(async stageDir => {
      const file = join(stageDir, `speech${audioExtForFormat(format)}`)
      await writeFile(file, speech.data, { flag: 'wx', signal: exec.signal })
      return this.toResultItem(await publishMedia(this.mediaHost, file, stageDir, dest.target, workspace, 'audio', exec.signal))
    })
    return { ...this.baseResult('tts', 'synthesize', route), voice, prompt: text.slice(0, 500), items: [item] }
  }

  async audioTranscribe(args: Record<string, unknown>, exec: MediaExecContext): Promise<MediaResultValue> {
    await this.load()
    const path = clean(args.path)
    const attachmentId = clean(args.attachmentId)
    if (!path && !attachmentId) throw new Error('请提供音频文件路径 path 或会话附件 attachmentId，或在命令中附加音频文件')
    const d = this.currentDefaults.stt
    const route = await this.resolveRoute('stt', args, { signal: exec.signal })
    const language = clean(args.language) || d.language || ''
    const translate = typeof args.translate === 'boolean' ? args.translate : Boolean(d.translate)
    const input: MediaInput = path ? { kind: 'audio', path } : { kind: 'audio', attachmentId }
    const workspace = await this.ensureWorkspace(exec)
    const dest = await this.ensureDestination(workspace, clean(args.outputDir) || undefined)
    const { data, filename, mime } = await this.withStaging(async stageDir => {
      const inputDir = join(stageDir, 'inputs')
      await mkdir(inputDir, { recursive: true })
      const [staged] = await stageMedia(this.mediaHost, toCliExec(exec) as never, workspace, inputDir, [input])
      return { data: await readFile(staged.path), filename: basename(staged.path), mime: staged.mediaType }
    })
    const client = this.gatewayFor(route)
    const transcript = await client.transcribe({ model: route.model, data, filename, mime, ...(language ? { language } : {}), ...(translate ? { translate: true } : {}) }, exec.signal)
    const transcriptName = `${randomUUID().slice(0, 8)}-transcript.txt`
    await writeFile(join(dest.target, transcriptName), transcript, { encoding: 'utf8', flag: 'wx', signal: exec.signal })
    const transcriptRel = `${dest.rel}/${transcriptName}`
    return {
      ...this.baseResult('stt', 'transcribe', route),
      text: transcript || '（未识别到语音文本）',
      transcriptPath: transcriptRel,
      sourceName: path ? basename(path) : (attachmentId || '音频附件'),
      items: [],
    }
  }

  private async stageFirstFrameDataUrl(imagePath: string, imageAttachmentId: string, exec: MediaExecContext): Promise<string | undefined> {
    if (!imagePath && !imageAttachmentId) return undefined
    const input: MediaInput = imagePath ? { kind: 'image', path: imagePath } : { kind: 'image', attachmentId: imageAttachmentId }
    const workspace = await this.ensureWorkspace(exec)
    return this.withStaging(async stageDir => {
      const inputDir = join(stageDir, 'inputs')
      await mkdir(inputDir, { recursive: true })
      const [staged] = await stageMedia(this.mediaHost, toCliExec(exec) as never, workspace, inputDir, [input])
      const data = await readFile(staged.path)
      return `data:${staged.mediaType};base64,${data.toString('base64')}`
    })
  }

  private async runVideoTask(route: ResolvedRoute, model: string, taskId: string, via: 'videos' | 'generations', timeoutMs: number, outputDir: string | undefined, prompt: string | undefined, exec: MediaExecContext): Promise<MediaResultValue> {
    const client = this.gatewayFor(route)
    const prefer = via === 'videos' ? 'videos' : 'generations'
    const finiteTimeout = Number.isFinite(timeoutMs)
    const deadline = finiteTimeout ? Date.now() + timeoutMs : Number.POSITIVE_INFINITY
    let consecutiveErrors = 0
    let lastPollError = ''
    let lastProgress = ''
    for (;;) {
      exec.signal.throwIfAborted()
      let snap
      try {
        snap = await client.fetchVideoTask(taskId, prefer, exec.signal)
        consecutiveErrors = 0
      } catch (error) {
        if (exec.signal.aborted) throw error
        consecutiveErrors += 1
        lastPollError = errorText(error)
        if (consecutiveErrors >= 6) throw new Error(`连续多次查询视频任务状态失败（任务 ${taskId}）：${lastPollError}`)
        if (Date.now() >= deadline) {
          return {
            ...this.baseResult('video', 'video', { ...route, model }),
            taskId,
            ...(prompt ? { prompt } : {}),
            statusText: `查询视频任务超时（最近错误：${lastPollError}）。稍后可用 newapi_video_task 继续等待并下载，参数 taskId="${taskId}"、siteId="${route.site.id}"、group="${route.group}"。`,
            items: [],
          }
        }
        const waitMs = finiteTimeout ? Math.min(this.pollIntervalMs, Math.max(0, deadline - Date.now())) : this.pollIntervalMs
        if (waitMs > 0) await sleepWithSignal(waitMs, exec.signal)
        continue
      }
      lastProgress = `${snap.rawStatus}${snap.progress ? ` ${snap.progress}` : ''}`
      exec.onProgress?.(`视频任务 ${taskId}：${lastProgress}`)
      if (snap.state === 'failed') throw new Error(`视频任务失败（任务 ${taskId}）：${snap.error || snap.rawStatus}`)
      if (snap.state === 'succeeded') {
        try {
          const workspace = await this.ensureWorkspace(exec)
          const dest = await this.ensureDestination(workspace, outputDir)
          const item = await this.withStaging(async stageDir => {
            const file = join(stageDir, `video-${randomUUID().slice(0, 8)}.mp4`)
            await client.downloadVideoToFile(snap!.urls, taskId, file, MEDIA_LIMITS.video, exec.signal)
            return this.toResultItem(await publishMedia(this.mediaHost, file, stageDir, dest.target, workspace, 'video', exec.signal))
          })
          return { ...this.baseResult('video', 'video', { ...route, model }), taskId, ...(prompt ? { prompt } : {}), items: [item] }
        } catch (error) {
          if (exec.signal.aborted) throw error
          return {
            ...this.baseResult('video', 'video', { ...route, model }),
            taskId,
            ...(prompt ? { prompt } : {}),
            statusText: `视频已在服务端生成完成，但下载或保存失败（${errorText(error)}）。稍后可用 newapi_video_task 重试下载，参数 taskId="${taskId}"、siteId="${route.site.id}"、group="${route.group}"。`,
            items: [],
          }
        }
      }
      if (Date.now() >= deadline) {
        return {
          ...this.baseResult('video', 'video', { ...route, model }),
          taskId,
          ...(prompt ? { prompt } : {}),
          statusText: `视频任务仍在生成中（当前状态：${lastProgress}）。稍后可用 newapi_video_task 继续等待并下载，参数 taskId="${taskId}"、siteId="${route.site.id}"、group="${route.group}"。`,
          items: [],
        }
      }
      const waitMs = finiteTimeout ? Math.min(this.pollIntervalMs, Math.max(0, deadline - Date.now())) : this.pollIntervalMs
      if (waitMs > 0) await sleepWithSignal(waitMs, exec.signal)
    }
  }

  async videoGenerate(args: Record<string, unknown>, exec: MediaExecContext): Promise<MediaResultValue> {
    await this.load()
    const prompt = clean(args.prompt)
    if (!prompt) throw new Error('视频提示词 prompt 不能为空')
    const d = this.currentDefaults.video
    const rawProtocol = clean(args.videoProtocol) || clean(args.protocol) || d.videoProtocol || 'auto'
    const protocol: VideoProtocolMode = (VIDEO_PROTOCOL_MODES as readonly string[]).includes(rawProtocol) ? rawProtocol as VideoProtocolMode : 'auto'
    const route = await this.resolveRoute('video', args, { signal: exec.signal })
    const duration = typeof args.duration === 'number' && Number.isFinite(args.duration) && args.duration > 0 ? args.duration : d.duration
    const size = clean(args.size) || d.size || ''
    const aspectRatio = clean(args.aspectRatio) || clean(args.ratio) || d.aspectRatio || ''
    const resolution = clean(args.resolution) || d.resolution || ''
    const imagePath = clean(args.imagePath) || clean(args.path)
    const imageAttachmentId = clean(args.imageAttachmentId) || clean(args.attachmentId)
    const frameDataUrl = await this.stageFirstFrameDataUrl(imagePath, imageAttachmentId, exec)
    const body: Record<string, unknown> = { model: route.model, prompt }
    if (typeof duration === 'number' && duration >= 1 && duration <= 120) {
      body.duration = duration
      if (protocol !== 'video-generations') body.seconds = String(duration)
    }
    if (size) body.size = size
    if (aspectRatio) body.aspect_ratio = aspectRatio
    if (resolution) body.resolution = resolution
    if (frameDataUrl) { body.image = frameDataUrl; body.input_reference = frameDataUrl }
    const preflightWorkspace = await this.ensureWorkspace(exec)
    await this.ensureDestination(preflightWorkspace, clean(args.outputDir) || undefined)
    const client = this.gatewayFor(route)
    const submitted = await client.submitVideo(body, protocol, exec.signal)
    const timeoutMs = args.timeoutMs === Number.POSITIVE_INFINITY
      ? Number.POSITIVE_INFINITY
      : typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs) && args.timeoutMs >= 1000
        ? Math.min(args.timeoutMs, 1_800_000)
        : 600_000
    return this.runVideoTask(route, route.model, submitted.taskId, submitted.via, timeoutMs, clean(args.outputDir) || undefined, prompt, exec)
  }

  async videoTask(args: Record<string, unknown>, exec: MediaExecContext): Promise<MediaResultValue> {
    const taskId = clean(args.taskId)
    if (!taskId) throw new Error('taskId 不能为空')
    await this.load()
    const route = await this.resolveRoute('video', { siteId: clean(args.siteId) || undefined, group: clean(args.group) || undefined, model: clean(args.model) || undefined }, { requireModel: false, signal: exec.signal })
    const rawProtocol = clean(args.videoProtocol) || this.currentDefaults.video.videoProtocol || 'auto'
    const via = rawProtocol === 'video-generations' ? 'generations' : 'videos'
    const waitSeconds = typeof args.waitSeconds === 'number' && Number.isFinite(args.waitSeconds) ? Math.max(0, Math.min(args.waitSeconds, 900)) : 300
    return this.runVideoTask(route, clean(args.model) || this.currentDefaults.video.model || 'video', taskId, via, waitSeconds * 1000, clean(args.outputDir) || undefined, undefined, exec)
  }

  /** Start a background DSH job for video generation; returns the registry job id. */
  startBackgroundVideo(args: Record<string, unknown>, exec: MediaExecContext, jobs: { start(spec: unknown): unknown }): string {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal])
    const label = clean(args.prompt).slice(0, 80) || 'New API 视频生成'
    const owner = exec.sessionId
    const spec: Record<string, unknown> = {
      kind: 'newapi-video',
      label,
      ...(owner ? { owner } : {}),
      ...(exec.callId && exec.rootCallId ? { toolCall: { callId: exec.callId, rootCallId: exec.rootCallId } } : {}),
      outputLimitBytes: 16_384,
      run: (handle: { updateProgress(line: string): void }) => {
        const runExec: MediaExecContext = { ...exec, signal, onProgress: line => handle.updateProgress(line.slice(0, 200)) }
        const done = this.videoGenerate({ ...args, timeoutMs: Number.POSITIVE_INFINITY }, runExec).then((value) => {
          const ok = value.items.length > 0
          return { status: ok ? 'completed' as const : 'failed' as const, ...(ok ? {} : { detail: value.statusText }), result: summarizeMediaResult(value) }
        }).catch((error: unknown) => {
          if (signal.aborted) {
            return { status: 'killed' as const, detail: errorText(controller.signal.reason) || errorText(this.lifetime.signal.reason) || '已取消' }
          }
          return { status: 'failed' as const, detail: errorText(error).slice(0, 400) }
        })
        return {
          cancel: () => { try { controller.abort(new Error('用户或宿主取消后台视频任务')) } catch { /* idempotent */ } },
          done,
        }
      },
    }
    return String(jobs.start(spec))
  }

  /** Authenticated, Range-capable streaming resource for stored image/audio/video attachments. */
  async serveAttachment(request: Request, peer?: { principal?: { kind?: string }; signal?: AbortSignal }): Promise<Response> {
    if (peer !== undefined) {
      if (peer.signal?.aborted) return new Response('Unauthorized', { status: 401, headers: { 'cache-control': 'no-store' } })
      if (peer.principal?.kind !== 'owner') return new Response('Forbidden', { status: 403, headers: { 'cache-control': 'no-store' } })
    } else {
      const connection = this.ctx.get?.('connection') as { requestRejection?(req: unknown): number | undefined } | undefined
      if (typeof connection?.requestRejection === 'function') {
        const rejection = connection.requestRejection(request)
        if (rejection !== undefined) return new Response('Forbidden', { status: rejection, headers: { 'cache-control': 'no-store' } })
      } else {
        return new Response('Service unavailable', { status: 503, headers: { 'cache-control': 'no-store' } })
      }
    }
    const url = new URL(request.url)
    const refRaw = url.searchParams.get('ref')
    const ctQuery = url.searchParams.get('ct')?.trim().toLowerCase()
    if (!refRaw || refRaw.length > 16_384) return new Response('Bad request', { status: 400 })
    if (ctQuery !== undefined && !SAFE_INLINE_MEDIA_TYPES.has(ctQuery)) {
      return new Response('Unsupported media type', { status: 415 })
    }
    let ref: NonNullable<ReturnType<typeof parseMediaResultAttachment>> | undefined
    try { ref = parseMediaResultAttachment(JSON.parse(refRaw)) } catch { return new Response('Bad request', { status: 400 }) }
    if (!ref) return new Response('Bad request', { status: 400 })
    if (ref.type === 'image') {
      const declaredType = ref.attachment.mediaType.trim().toLowerCase()
      if (!SAFE_INLINE_IMAGE_TYPES.has(declaredType)) return new Response('Unsupported media type', { status: 415 })
      if (ctQuery !== undefined && ctQuery !== declaredType) return new Response('Unsupported media type', { status: 415 })
    }
    const attachments = this.attachments
    const headOnly = request.method === 'HEAD'
    const displayName = ref.type === 'file' ? ref.attachment.name : ref.attachment.name || 'image'
    const makeHeaders = (contentType: string, acceptRanges: boolean): Record<string, string> => ({
      'content-type': contentType,
      ...(acceptRanges ? { 'accept-ranges': 'bytes' } : {}),
      'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(displayName)}`,
    })
    const hostPath = ref.type === 'image' ? attachments.imageHostPath?.(ref.attachment) : attachments.fileHostPath?.(ref.attachment)
    if (hostPath) {
      try {
        const info = await stat(hostPath)
        if (!info.isFile()) return new Response('Not found', { status: 404 })
        const total = info.size
        if (total !== ref.attachment.bytes) return new Response('Attachment length mismatch', { status: 409 })
        const head = await readFileHead(hostPath)
        const sniffed = sniffSafeMediaType(head, ctQuery)
        if (!sniffed || !SAFE_INLINE_MEDIA_TYPES.has(sniffed)) {
          return new Response('Unsupported media type', { status: 415 })
        }
        if (ref.type === 'image' && !SAFE_INLINE_IMAGE_TYPES.has(sniffed)) {
          return new Response('Unsupported media type', { status: 415 })
        }
        const baseHeaders = makeHeaders(ref.type === 'image' ? ref.attachment.mediaType : sniffed, true)
        const range = request.headers.get('range')
        if (range) {
          const parsedRange = parseByteRange(range, total)
          if (!parsedRange) {
            return new Response('Range not satisfiable', { status: 416, headers: { 'content-range': `bytes */${total}` } })
          }
          const { start, end } = parsedRange
          const length = end - start + 1
          if (headOnly) {
            return new Response(null, {
              status: 206,
              headers: { ...baseHeaders, 'content-length': String(length), 'content-range': `bytes ${start}-${end}/${total}` },
            })
          }
          const stream = createReadStream(hostPath, { start, end })
          return new Response(Readable.toWeb(stream) as unknown as BodyInit, {
            status: 206,
            headers: { ...baseHeaders, 'content-length': String(length), 'content-range': `bytes ${start}-${end}/${total}` },
          })
        }
        if (headOnly) {
          return new Response(null, { status: 200, headers: { ...baseHeaders, 'content-length': String(total) } })
        }
        const stream = createReadStream(hostPath)
        return new Response(Readable.toWeb(stream) as unknown as BodyInit, {
          status: 200, headers: { ...baseHeaders, 'content-length': String(total) },
        })
      } catch {
        return new Response('Attachment unavailable', { status: 404 })
      }
    }
    try {
      if (ref.type === 'image') {
        const stored = await attachments.readImage(ref.attachment, request.signal)
        if (stored.data.byteLength > MEDIA_LIMITS.image) return new Response('Too large', { status: 413 })
        const sniffed = sniffSafeMediaType(stored.data.subarray(0, 64), ctQuery)
        if (!sniffed || !SAFE_INLINE_IMAGE_TYPES.has(sniffed)) {
          return new Response('Unsupported media type', { status: 415 })
        }
        const total = stored.data.byteLength
        const baseHeaders = makeHeaders(ref.attachment.mediaType, true)
        const range = request.headers.get('range')
        if (range) {
          const parsedRange = parseByteRange(range, total)
          if (!parsedRange) {
            return new Response('Range not satisfiable', { status: 416, headers: { 'content-range': `bytes */${total}` } })
          }
          const slice = stored.data.slice(parsedRange.start, parsedRange.end + 1)
          return new Response(headOnly ? null : slice, {
            status: 206,
            headers: { ...baseHeaders, 'content-length': String(slice.byteLength), 'content-range': `bytes ${parsedRange.start}-${parsedRange.end}/${total}` },
          })
        }
        const copy = headOnly ? null : stored.data.slice()
        return new Response(copy, { status: 200, headers: { ...baseHeaders, 'content-length': String(total) } })
      }
      const maxBytes = MEDIA_LIMITS.video
      const iterable = attachments.readFileStream(ref.attachment, request.signal)
      const iterator = iterable[Symbol.asyncIterator]()
      const prefixChunks: Buffer[] = []
      let prefixSize = 0
      let streamDone = false
      try {
        while (prefixSize < 64) {
          const next = await iterator.next()
          if (next.done) { streamDone = true; break }
          const buf = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value)
          prefixSize += buf.byteLength
          if (prefixSize > maxBytes) {
            await iterator.return?.()
            return new Response('Too large', { status: 413 })
          }
          prefixChunks.push(buf)
        }
      } catch (err) {
        await iterator.return?.().catch(() => {})
        throw err
      }
      const headBuf = Buffer.concat(prefixChunks, prefixSize)
      const sniffed = sniffSafeMediaType(headBuf.subarray(0, 64), ctQuery)
      if (!sniffed || !SAFE_INLINE_MEDIA_TYPES.has(sniffed)) {
        if (!streamDone) await iterator.return?.().catch(() => {})
        return new Response('Unsupported media type', { status: 415 })
      }
      const baseHeaders = makeHeaders(sniffed, false)
      if (headOnly) {
        if (!streamDone) await iterator.return?.().catch(() => {})
        return new Response(null, { status: 200, headers: baseHeaders })
      }
      let sent = prefixSize
      let prefixEmitted = false
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            if (!prefixEmitted) {
              prefixEmitted = true
              if (headBuf.byteLength > 0) controller.enqueue(new Uint8Array(headBuf.buffer, headBuf.byteOffset, headBuf.byteLength))
              if (streamDone) controller.close()
              return
            }
            const next = await iterator.next()
            if (next.done) { controller.close(); return }
            const buf = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value)
            sent += buf.byteLength
            if (sent > maxBytes) {
              await iterator.return?.().catch(() => {})
              controller.error(new Error('Attachment exceeds media size limit'))
              return
            }
            controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
          } catch (err) {
            await iterator.return?.().catch(() => {})
            controller.error(err)
          }
        },
        async cancel() {
          await iterator.return?.().catch(() => {})
        },
      })
      return new Response(body, { status: 200, headers: baseHeaders })
    } catch {
      return new Response('Attachment unavailable', { status: 404 })
    }
  }
}
