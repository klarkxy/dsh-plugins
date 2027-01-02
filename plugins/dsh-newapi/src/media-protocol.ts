import type { NormalizedGroupPricing } from './protocol.js'

export const MEDIA_SERVICE_KINDS = ['image', 'tts', 'stt', 'video'] as const
export type MediaServiceKind = (typeof MEDIA_SERVICE_KINDS)[number]

export type VideoProtocolMode = 'auto' | 'openai-video' | 'video-generations'
export type TtsAudioFormat = 'mp3' | 'wav' | 'flac' | 'opus'

export const TTS_AUDIO_FORMATS: readonly TtsAudioFormat[] = ['mp3', 'wav', 'flac', 'opus']
export const VIDEO_PROTOCOL_MODES: readonly VideoProtocolMode[] = ['auto', 'openai-video', 'video-generations']

export interface ServiceTargetDefault {
  siteId?: string
  model: string
  group?: string
}

export interface ImageServiceDefault extends ServiceTargetDefault {
  size?: string
  quality?: string
  n?: number
}

export interface TtsServiceDefault extends ServiceTargetDefault {
  voice?: string
  speed?: number
  format?: TtsAudioFormat
}

export interface SttServiceDefault extends ServiceTargetDefault {
  language?: string
  translate?: boolean
}

export interface VideoServiceDefault extends ServiceTargetDefault {
  videoProtocol?: VideoProtocolMode
  duration?: number
  size?: string
  aspectRatio?: string
  resolution?: string
}

export interface NonChatDefaults {
  image: ImageServiceDefault
  tts: TtsServiceDefault
  stt: SttServiceDefault
  video: VideoServiceDefault
}

export function defaultNonChatDefaults(): NonChatDefaults {
  return {
    image: { model: '' },
    tts: { model: '', voice: 'alloy', format: 'mp3' },
    stt: { model: '', translate: false },
    video: { model: '', videoProtocol: 'auto' },
  }
}

export function isMediaServiceKind(value: unknown): value is MediaServiceKind {
  return typeof value === 'string' && (MEDIA_SERVICE_KINDS as readonly string[]).includes(value)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function optString(value: unknown, max = 200): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : undefined
}

function modelString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value.trim().slice(0, 200) : fallback
}

function boundedNumber(value: unknown, min: number, max: number, integer = false): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return undefined
  return integer ? Math.round(value) : value
}

/** Field-by-field sanitizer: unknown keys are dropped and malformed fields fall back to `base`. */
export function sanitizeNonChatDefaults(input: unknown, base: NonChatDefaults = defaultNonChatDefaults()): NonChatDefaults {
  const row = asRecord(input)
  const image = asRecord(row.image)
  const tts = asRecord(row.tts)
  const stt = asRecord(row.stt)
  const video = asRecord(row.video)
  const format = TTS_AUDIO_FORMATS.find(item => item === tts.format) ?? base.tts.format
  const protocol = VIDEO_PROTOCOL_MODES.find(item => item === video.videoProtocol) ?? base.video.videoProtocol
  return {
    image: {
      siteId: optString(image.siteId, 120),
      model: modelString(image.model, base.image.model),
      group: optString(image.group, 120),
      size: optString(image.size, 60),
      quality: optString(image.quality, 40),
      n: boundedNumber(image.n, 1, 10, true) ?? base.image.n,
    },
    tts: {
      siteId: optString(tts.siteId, 120),
      model: modelString(tts.model, base.tts.model),
      group: optString(tts.group, 120),
      voice: optString(tts.voice, 80) ?? base.tts.voice,
      speed: boundedNumber(tts.speed, 0.25, 4) ?? base.tts.speed,
      format,
    },
    stt: {
      siteId: optString(stt.siteId, 120),
      model: modelString(stt.model, base.stt.model),
      group: optString(stt.group, 120),
      language: optString(stt.language, 30),
      translate: typeof stt.translate === 'boolean' ? stt.translate : base.stt.translate,
    },
    video: {
      siteId: optString(video.siteId, 120),
      model: modelString(video.model, base.video.model),
      group: optString(video.group, 120),
      videoProtocol: protocol,
      duration: boundedNumber(video.duration, 1, 120) ?? base.video.duration,
      size: optString(video.size, 60),
      aspectRatio: optString(video.aspectRatio, 30),
      resolution: optString(video.resolution, 30),
    },
  }
}

export interface NonChatModelItem {
  siteId: string
  bareModel: string
  displayName: string
  capabilities: MediaServiceKind[]
  supportedEndpointTypes: string[]
  groups: NormalizedGroupPricing[]
}

export interface NonChatClassifyInput {
  model_name?: string
  supported_endpoint_types?: string[]
  tags?: string | string[]
  function_tags?: string | string[]
}

const IMAGE_NAME_RE = /(?:^|[-_/])(?:dall-e-?[\w.]*|gpt-image[\w.-]*|image-generation|flux(?:\.?[\d.]+)?[\w.-]*|sdxl[\w.-]*|stable-diffusion[\w.-]*|sd3(?:\.5)?[\w.-]*|seedream[\w.-]*|midjourney[\w.-]*|mj-[\w.-]+|imagen[\w.-]*|cogview[\w.-]*|kolors[\w.-]*|ideogram[\w.-]*|recraft[\w.-]*|qwen-image[\w.-]*|z-image[\w.-]*|nano-banana[\w.-]*|hunyuan-image[\w.-]*)(?:$|[-_/])/i
const VIDEO_NAME_RE = /(?:^|[-_/:])(?:sora(?:-[\w.]+)*|veo-[\w.]+|kling[\w.-]*|seedance[\w.-]*|vidu[\w.-]*|cogvideo[\w.-]*|jimeng-video[\w.-]*|wan[\d.]*-(?:t2v|i2v)[\w.-]*|[\w.-]*-t2v|[\w.-]*-i2v|minimax-video[\w.-]*|hailuo[\w.-]*|pixverse[\w.-]*|runway[\w.-]*|gen-[34](?:-[\w.]+)*|ray-2[\w.-]*|hunyuan-video[\w.-]*)(?:$|[-_/:])/i
const TTS_NAME_RE = /(?:^|[-_/])(?:tts-1(?:-hd)?|tts|gpt-4o-mini-tts|speech-[\w.]+|cosyvoice[\w.-]*|sambert[\w.-]*|fish-speech[\w.-]*|index-tts|spark-tts|elevenlabs[\w.-]*)(?:$|[-_/])/i
const STT_NAME_RE = /(?:^|[-_/])(?:whisper[\w.-]*|gpt-4o(?:-mini)?-transcribe|[\w-]*transcribe|asr|stt|transcription|sensevoice[\w.-]*|paraformer[\w.-]*|funasr[\w.-]*|fireredasr[\w.-]*)(?:$|[-_/])/i

const IMAGE_TAG_RE = /image-generation|text-to-image|image-gen|文生图|图生图|图像生成|绘画|生图/i
const VIDEO_TAG_RE = /openai-video|video-generation|text-to-video|image-to-video|文生视频|图生视频|视频生成/i
const TTS_TAG_RE = /(?:^|[\s,;])(?:tts|text-to-speech|speech-synthesis)(?:$|[\s,;])|语音合成|文字转语音|配音/i
const STT_TAG_RE = /(?:^|[\s,;])(?:asr|stt|speech-to-text|transcription|transcribe)(?:$|[\s,;])|语音识别|语音转写|听写/i

function tagText(item: NonChatClassifyInput): string {
  const list = (v: string | string[] | undefined) => Array.isArray(v) ? v.join(' ') : (v ?? '')
  return `${list(item.tags)} ${list(item.function_tags)}`
}

/** Classify non-chat capabilities from New API endpoint tags and model naming, without hiding dual-capability chat models. */
export function classifyNonChatCapabilities(item: NonChatClassifyInput): MediaServiceKind[] {
  const name = String(item.model_name ?? '').trim()
  const endpoints = new Set((item.supported_endpoint_types ?? []).map(value => String(value).trim().toLowerCase()).filter(Boolean))
  const tags = tagText(item)
  const found = new Set<MediaServiceKind>()
  if (endpoints.has('image-generation') || endpoints.has('text-to-image') || IMAGE_NAME_RE.test(name) || IMAGE_TAG_RE.test(tags)) found.add('image')
  if (endpoints.has('openai-video') || endpoints.has('video') || endpoints.has('video-generation') || VIDEO_NAME_RE.test(name) || VIDEO_TAG_RE.test(tags)) found.add('video')
  if (endpoints.has('tts') || endpoints.has('audio-speech') || TTS_NAME_RE.test(name) || TTS_TAG_RE.test(tags)) found.add('tts')
  if (endpoints.has('asr') || endpoints.has('stt') || endpoints.has('audio-transcription') || STT_NAME_RE.test(name) || STT_TAG_RE.test(tags)) found.add('stt')
  return MEDIA_SERVICE_KINDS.filter(kind => found.has(kind))
}

export interface MediaResultAttachmentImage {
  type: 'image'
  attachment: {
    attachmentId: string
    mediaType: string
    bytes: number
    width: number
    height: number
    name?: string
  }
}

export interface MediaResultAttachmentFile {
  type: 'file'
  attachment: {
    attachmentId: string
    name: string
    bytes: number
  }
}

export type MediaResultAttachment = MediaResultAttachmentImage | MediaResultAttachmentFile

export interface MediaResultItem {
  kind: 'image' | 'audio' | 'video'
  path: string
  name: string
  mediaType: string
  bytes: number
  revisedPrompt?: string
  attachment: MediaResultAttachment
}

export interface MediaResultValue {
  version: 1
  service: MediaServiceKind
  action: 'generate' | 'edit' | 'synthesize' | 'transcribe' | 'video'
  model: string
  group: string
  siteId: string
  siteName: string
  createdAt: number
  prompt?: string
  voice?: string
  taskId?: string
  text?: string
  transcriptPath?: string
  sourceName?: string
  statusText?: string
  jobId?: string
  items: MediaResultItem[]
}

export const MEDIA_TOOL_NAMES = {
  imageGenerate: 'newapi_image_generate',
  imageEdit: 'newapi_image_edit',
  speechSynthesize: 'newapi_speech_synthesize',
  audioTranscribe: 'newapi_audio_transcribe',
  videoGenerate: 'newapi_video_generate',
  videoTask: 'newapi_video_task',
} as const

export const ALL_MEDIA_TOOL_NAMES: readonly string[] = Object.values(MEDIA_TOOL_NAMES)

export const MEDIA_COMMAND_NAMES = {
  image: 'newapi-image',
  edit: 'newapi-edit',
  tts: 'newapi-tts',
  stt: 'newapi-stt',
  video: 'newapi-video',
} as const

export const ALL_MEDIA_COMMAND_NAMES: readonly string[] = Object.values(MEDIA_COMMAND_NAMES)

export const MEDIA_ROUTE_PATH = '/dsh-newapi-media'

/** Build the same-origin authenticated streaming URL used by <img>, <audio> and <video>. */
export function mediaContentUrl(item: Pick<MediaResultItem, 'attachment' | 'mediaType'>): string {
  return `${MEDIA_ROUTE_PATH}?ref=${encodeURIComponent(JSON.stringify(item.attachment))}&ct=${encodeURIComponent(item.mediaType)}`
}

function isFiniteBytes(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function parseMediaResultAttachment(value: unknown): MediaResultAttachment | undefined {
  const row = asRecord(value)
  const att = asRecord(row.attachment)
  if (typeof att.attachmentId !== 'string' || !att.attachmentId || !isFiniteBytes(att.bytes)) return undefined
  if (row.type === 'image' && typeof att.mediaType === 'string' && att.mediaType.startsWith('image/')
    && typeof att.width === 'number' && att.width >= 0 && typeof att.height === 'number' && att.height >= 0) {
    const attachment: MediaResultAttachmentImage['attachment'] = {
      attachmentId: att.attachmentId, mediaType: att.mediaType, bytes: att.bytes, width: att.width, height: att.height,
    }
    if (typeof att.name === 'string' && att.name) attachment.name = att.name
    return { type: 'image', attachment }
  }
  if (row.type === 'file' && typeof att.name === 'string' && att.name) {
    return { type: 'file', attachment: { attachmentId: att.attachmentId, name: att.name.slice(0, 200), bytes: att.bytes } }
  }
  return undefined
}

function parseMediaItem(value: unknown): MediaResultItem | undefined {
  const row = asRecord(value)
  if (row.kind !== 'image' && row.kind !== 'audio' && row.kind !== 'video') return undefined
  if (typeof row.path !== 'string' || !row.path || typeof row.name !== 'string' || typeof row.mediaType !== 'string' || !isFiniteBytes(row.bytes)) return undefined
  const attachment = parseMediaResultAttachment(row.attachment)
  if (!attachment) return undefined
  const item: MediaResultItem = { kind: row.kind, path: row.path, name: row.name, mediaType: row.mediaType, bytes: row.bytes, attachment }
  if (typeof row.revisedPrompt === 'string' && row.revisedPrompt) item.revisedPrompt = row.revisedPrompt.slice(0, 4000)
  return item
}

/** Client-safe narrowing of durable `meta` or encoded command text back into a media payload. */
export function parseMediaResultValue(value: unknown): MediaResultValue | undefined {
  const row = asRecord(value)
  if (row.version !== 1 || !isMediaServiceKind(row.service) || !Array.isArray(row.items)) return undefined
  if (typeof row.model !== 'string' || typeof row.group !== 'string' || typeof row.siteId !== 'string' || typeof row.siteName !== 'string') return undefined
  const actions = ['generate', 'edit', 'synthesize', 'transcribe', 'video']
  if (typeof row.action !== 'string' || !actions.includes(row.action)) return undefined
  const items = row.items.map(parseMediaItem)
  if (items.some(item => !item)) return undefined
  const parsed: MediaResultValue = {
    version: 1, service: row.service, action: row.action as MediaResultValue['action'],
    model: row.model, group: row.group, siteId: row.siteId, siteName: row.siteName,
    createdAt: typeof row.createdAt === 'number' && Number.isFinite(row.createdAt) ? row.createdAt : 0,
    items: items as MediaResultItem[],
  }
  for (const key of ['prompt', 'voice', 'taskId', 'text', 'transcriptPath', 'sourceName', 'statusText', 'jobId'] as const) {
    const v = row[key]
    if (typeof v === 'string') parsed[key] = key === 'text' ? v : v.slice(0, 4000)
  }
  return parsed
}

export const MEDIA_COMMAND_RESULT_PREFIX = 'dsh-newapi-media:v1:'

export function encodeMediaCommandResult(value: MediaResultValue): string {
  const firstLine = summarizeMediaResult(value).split('\n')[0]?.slice(0, 160) || '媒体任务完成'
  return `${firstLine}\n${MEDIA_COMMAND_RESULT_PREFIX}${JSON.stringify(value)}`
}

export function decodeMediaCommandResult(text: string | undefined): MediaResultValue | undefined {
  if (!text) return undefined
  const index = text.indexOf(MEDIA_COMMAND_RESULT_PREFIX)
  if (index < 0) return undefined
  try { return parseMediaResultValue(JSON.parse(text.slice(index + MEDIA_COMMAND_RESULT_PREFIX.length).trim())) }
  catch { return undefined }
}

interface TokenSpan { text: string; start: number; end: number }

function tokenize(input: string): TokenSpan[] {
  const spans: TokenSpan[] = []
  let index = 0
  while (index < input.length) {
    while (index < input.length && /\s/.test(input[index]!)) index += 1
    if (index >= input.length) break
    const start = index
    let text = ''
    let quote = ''
    while (index < input.length) {
      const ch = input[index]!
      if (!quote && /\s/.test(ch)) break
      if (ch === '\'' || ch === '"' || ch === '`' ) {
        if (!quote) { quote = ch; index += 1; continue }
        if (quote === ch) { quote = ''; index += 1; continue }
      }
      if (ch === '\\' && quote !== "'" && index + 1 < input.length && /["'\\`\s]/.test(input[index + 1]!)) {
        text += input[index + 1]; index += 2; continue
      }
      text += ch; index += 1
    }
    spans.push({ text, start, end: index })
  }
  return spans
}

export interface ParsedCommandArgs {
  flags: Record<string, string>
  text: string
  error?: string
}

/** Parse optional leading `--key value` / `--key=value` flags and keep the verbatim remaining prompt text. */
export function parseCommandArgs(raw: string, valueFlags: readonly string[], booleanFlags: readonly string[] = []): ParsedCommandArgs {
  const allowedValues = new Set(valueFlags)
  const allowedBooleans = new Set(booleanFlags)
  const spans = tokenize(raw)
  const flags: Record<string, string> = {}
  let cursor = 0
  while (cursor < spans.length) {
    const token = spans[cursor]!.text
    if (!token.startsWith('--') || token.length <= 2) break
    const eq = token.indexOf('=')
    const name = (eq > 0 ? token.slice(2, eq) : token.slice(2)).toLowerCase()
    if (!allowedValues.has(name) && !allowedBooleans.has(name)) return { flags, text: raw.trim(), error: `未知参数 --${name}` }
    if (allowedBooleans.has(name) && eq < 0) { flags[name] = 'true'; cursor += 1; continue }
    if (eq > 0) {
      const value = token.slice(eq + 1)
      if (!value) return { flags, text: raw.trim(), error: `--${name} 需要一个值` }
      flags[name] = value; cursor += 1; continue
    }
    const next = spans[cursor + 1]
    if (!next || next.text.startsWith('--')) return { flags, text: raw.trim(), error: `--${name} 需要一个值` }
    flags[name] = next.text; cursor += 2
  }
  const text = cursor < spans.length ? raw.slice(spans[cursor]!.start).trim() : ''
  return { flags, text }
}

/** Short plain-text summary for running cards and model output. */
export function summarizeMediaResult(value: MediaResultValue): string {
  if (value.service === 'stt') {
    const body = value.text ?? ''
    const limit = 60_000
    const clipped = body.length > limit ? `${body.slice(0, limit)}\n…(已截断，完整文本见 ${value.transcriptPath ?? '转写文件'})` : body
    return `语音转写完成（模型 ${value.model}，分组 ${value.group}）${value.transcriptPath ? `\n完整文本文件：${value.transcriptPath}` : ''}\n\n${clipped}`
  }
  const lines = value.items.map(item => `- ${item.name}（${item.mediaType}，${Math.round(item.bytes / 1024)} KiB）：${item.path}（附件 ${item.attachment.attachment.attachmentId}）`)
  if (value.items.length === 0 && value.statusText) {
    return `${value.statusText}\n模型 ${value.model}，分组 ${value.group}${value.taskId ? `，任务 ${value.taskId}` : ''}。`
  }
  const head = value.service === 'image'
    ? `图像${value.action === 'edit' ? '编辑' : '生成'}完成：${value.items.length} 张，模型 ${value.model}，分组 ${value.group}。`
    : value.service === 'tts'
      ? `语音合成完成，模型 ${value.model}，音色 ${value.voice ?? '默认'}，分组 ${value.group}。`
      : `视频生成完成（任务 ${value.taskId ?? '—'}），模型 ${value.model}，分组 ${value.group}。`
  return [head, ...lines, '文件已保存到工作区并持久化为会话附件；在回复中可用 Markdown 链接（如 [文件名](相对路径)）提供给用户。'].join('\n')
}
