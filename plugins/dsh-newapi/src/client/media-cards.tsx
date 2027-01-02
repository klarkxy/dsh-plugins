import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
  ALL_MEDIA_COMMAND_NAMES, ALL_MEDIA_TOOL_NAMES, MEDIA_COMMAND_NAMES, MEDIA_TOOL_NAMES,
  decodeMediaCommandResult, mediaContentUrl, parseCommandArgs, parseMediaResultValue,
  type MediaResultItem, type MediaResultValue,
} from '../media-protocol.js'

export interface MediaCardsClient {
  slots: {
    inject(name: string, callback: () => unknown): unknown
    register(options: unknown, component: unknown): unknown
  }
  locale?: { getSnapshot(): { active: string }; subscribe?(listener: () => void): () => void }
  effect?(callback: () => unknown): unknown
}

export function useZhLocale(client: MediaCardsClient): boolean {
  const subscribe = useCallback((listener: () => void) => client.locale?.subscribe?.(listener) ?? (() => {}), [client])
  const active = useSyncExternalStore(subscribe, () => client.locale?.getSnapshot().active ?? 'zh', () => client.locale?.getSnapshot().active ?? 'zh')
  return active.toLowerCase().startsWith('zh')
}

function t(zh: boolean, zhText: string, enText: string): string { return zh ? zhText : enText }

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

const SERVICE_BADGES: Record<MediaResultValue['service'], { zh: string; en: string }> = {
  image: { zh: '图像', en: 'Image' },
  tts: { zh: '语音合成', en: 'Speech' },
  stt: { zh: '语音识别', en: 'Transcript' },
  video: { zh: '视频', en: 'Video' },
}

const TOOL_SERVICE: Record<string, MediaResultValue['service']> = {
  [MEDIA_TOOL_NAMES.imageGenerate]: 'image',
  [MEDIA_TOOL_NAMES.imageEdit]: 'image',
  [MEDIA_TOOL_NAMES.speechSynthesize]: 'tts',
  [MEDIA_TOOL_NAMES.audioTranscribe]: 'stt',
  [MEDIA_TOOL_NAMES.videoGenerate]: 'video',
  [MEDIA_TOOL_NAMES.videoTask]: 'video',
}

const COMMAND_SERVICE: Record<string, MediaResultValue['service']> = {
  [MEDIA_COMMAND_NAMES.image]: 'image',
  [MEDIA_COMMAND_NAMES.edit]: 'image',
  [MEDIA_COMMAND_NAMES.tts]: 'tts',
  [MEDIA_COMMAND_NAMES.stt]: 'stt',
  [MEDIA_COMMAND_NAMES.video]: 'video',
}

const ALL_COMMAND_FLAGS = ['model', 'group', 'site', 'size', 'quality', 'n', 'path', 'voice', 'speed', 'format', 'language', 'ratio', 'duration', 'resolution', 'protocol']
const ALL_COMMAND_BOOL_FLAGS = ['translate', 'background']

export function cleanCommandPreview(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return ''
  const parsed = parseCommandArgs(raw, ALL_COMMAND_FLAGS, ALL_COMMAND_BOOL_FLAGS)
  return (parsed.text || raw).trim().slice(0, 220)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function readToolArgs(block: unknown): Record<string, unknown> {
  if (!isPlainObject(block)) return {}
  const direct = block.args
  if (isPlainObject(direct) && !(direct instanceof Object && typeof (direct as { text?: unknown }).text === 'function')) {
    if (isPlainObject(direct.value)) return direct.value
    if (typeof (direct as { text?: unknown }).text !== 'function') return direct
  }
  const candidates = [block.argsRaw, isPlainObject(direct) ? (direct as { argsRaw?: unknown }).argsRaw : undefined, isPlainObject(block.call) ? block.call.argsRaw : undefined]
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim().startsWith('{')) continue
    try { const parsed = JSON.parse(raw); if (isPlainObject(parsed)) return parsed } catch { /* partial stream */ }
  }
  return {}
}

function promptOfArgs(args: Record<string, unknown>): string {
  for (const key of ['prompt', 'text', 'taskId']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 200)
  }
  if (Array.isArray(args.paths) && args.paths.length) return String(args.paths[0])
  return ''
}

function runningSummaryOf(block: Record<string, unknown>): string {
  const direct = block.args as { textPrefix?: unknown; text?: unknown } | undefined
  if (direct && (typeof direct.textPrefix === 'function' || typeof direct.text === 'function')) {
    for (const key of ['prompt', 'text', 'taskId']) {
      try {
        const value = typeof direct.textPrefix === 'function' ? (direct.textPrefix as (k: string, n: number) => string | undefined)(key, 200) : (direct.text as (k: string) => string | undefined)(key)
        if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 200)
      } catch { /* partial stream */ }
    }
  }
  return promptOfArgs(readToolArgs(block))
}
function textFromContent(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content.map(part => isPlainObject(part) && typeof part.text === 'string' ? part.text : '').filter(Boolean).join('\n')
}

export const mediaCardsCss = `
.dsh-newapi-root.dsh-newapi-media { display: flex; flex-direction: column; gap: 10px; min-width: 0; max-width: 100%; margin: 4px 0; padding: 12px 14px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-sizing: border-box; }
.dsh-newapi-root.dsh-newapi-media[data-state='error'] { border-color: var(--dsw-alias-state-error-primary); }
.dsh-newapi-root .dsh-newapi-media-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.dsh-newapi-root .dsh-newapi-media-title { display: inline-flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; font-weight: 600; }
.dsh-newapi-root .dsh-newapi-media-badge { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: var(--dsw-radius-lg); font-size: 11px; font-weight: 500; background: var(--dsw-alias-button-ghost-active-fill); color: var(--dsw-alias-brand-primary); }
.dsh-newapi-root .dsh-newapi-media-sub { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-newapi-root .dsh-newapi-media-preview { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.dsh-newapi-root .dsh-newapi-media-progress { height: 3px; border-radius: var(--dsw-radius-sm); overflow: hidden; background: var(--dsw-alias-bg-layer-3); position: relative; }
.dsh-newapi-root .dsh-newapi-media-progress::after { content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: 38%; border-radius: inherit; background: var(--dsw-alias-brand-primary); animation: dshNewapiMediaSlide 1.25s ease-in-out infinite; }
@keyframes dshNewapiMediaSlide { 0% { transform: translateX(-110%); } 100% { transform: translateX(280%); } }
.dsh-newapi-root .dsh-newapi-media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
@media (max-width: 640px) { .dsh-newapi-root .dsh-newapi-media-grid { grid-template-columns: minmax(0, 1fr); } }
.dsh-newapi-root .dsh-newapi-media-figure { margin: 0; display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dsh-newapi-root .dsh-newapi-media-img-btn { display: block; width: 100%; padding: 0; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); overflow: hidden; background: var(--dsw-alias-bg-layer-2); cursor: zoom-in; }
.dsh-newapi-root .dsh-newapi-media-img-btn img { display: block; width: 100%; height: auto; max-height: 360px; object-fit: contain; }
.dsh-newapi-root .dsh-newapi-media-caption { font-size: 11px; color: var(--dsw-alias-label-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-newapi-root .dsh-newapi-media-player { display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 8px 10px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); }
.dsh-newapi-root .dsh-newapi-media-player audio, .dsh-newapi-root .dsh-newapi-media-player video { width: 100%; max-width: 100%; }
.dsh-newapi-root .dsh-newapi-media-player video { max-height: 440px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-base); }
.dsh-newapi-root .dsh-newapi-media-player-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; font-size: 12px; }
.dsh-newapi-root .dsh-newapi-media-path { font-family: var(--dsw-font-markdown-code-font-family); font-size: 11px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
.dsh-newapi-root .dsh-newapi-media-btn { flex: none; display: inline-flex; align-items: center; justify-content: center; padding: 2px 10px; border-radius: var(--dsw-radius-sm); border: 0.5px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 20px; cursor: pointer; }
.dsh-newapi-root .dsh-newapi-media-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-newapi-root .dsh-newapi-media-transcript { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 21px; max-height: 360px; overflow-y: auto; padding: 10px 12px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); }
.dsh-newapi-root .dsh-newapi-media-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.dsh-newapi-root .dsh-newapi-media-prompt { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-newapi-root .dsh-newapi-media-prompt summary { cursor: pointer; }
.dsh-newapi-root .dsh-newapi-media-prompt p { margin: 6px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-newapi-root .dsh-newapi-media-error { margin: 0; font-size: 12px; line-height: 19px; color: var(--dsw-alias-state-error-primary); white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-newapi-root .dsh-newapi-media-lightbox { position: fixed; inset: 0; z-index: 1200; display: flex; align-items: center; justify-content: center; padding: 28px; background: var(--dsw-alias-bg-mask-1); cursor: zoom-out; }
.dsh-newapi-root .dsh-newapi-media-lightbox img { max-width: 92vw; max-height: 88vh; object-fit: contain; border-radius: var(--dsw-radius-md); }
`.trim()

function PathRow({ label, zh, onOpen }: { label: string; zh: boolean; onOpen?: () => void }) {
  return <div className="dsh-newapi-media-player-row">
    <span className="dsh-newapi-media-path" title={label}>{label}</span>
    {onOpen ? <button type="button" className="dsh-newapi-media-btn" onClick={onOpen}>{t(zh, '打开文件', 'Open')}</button> : null}
  </div>
}

function MediaItems({ value, zh, onOpenPath }: { value: MediaResultValue; zh: boolean; onOpenPath?: (path: string) => void }) {
  const [lightbox, setLightbox] = useState<{ url: string; alt: string } | null>(null)
  const closeLightbox = useCallback(() => setLightbox(null), [])
  useEffect(() => {
    if (!lightbox) return undefined
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeLightbox() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox, closeLightbox])

  const images = value.items.filter(item => item.kind === 'image')
  const audios = value.items.filter(item => item.kind === 'audio')
  const videos = value.items.filter(item => item.kind === 'video')

  return <>
    {images.length ? <div className="dsh-newapi-media-grid" data-testid="newapi-media-images">
      {images.map(item => {
        const url = mediaContentUrl(item)
        const alt = item.revisedPrompt || value.prompt || item.name
        return <figure className="dsh-newapi-media-figure" key={`${item.attachment.attachment.attachmentId}-${item.path}`}>
          <button type="button" className="dsh-newapi-media-img-btn" aria-label={t(zh, `放大查看 ${item.name}`, `Enlarge ${item.name}`)} onClick={() => setLightbox({ url, alt })}>
            <img src={url} alt={alt} loading="lazy" />
          </button>
          <figcaption className="dsh-newapi-media-caption" title={item.path}>{item.name} · {formatBytes(item.bytes)}</figcaption>
        </figure>
      })}
    </div> : null}
    {audios.map(item => {
      const url = mediaContentUrl(item)
      return <div className="dsh-newapi-media-player" key={`${item.attachment.attachment.attachmentId}-${item.path}`} data-testid="newapi-media-audio">
        <audio controls preload="metadata" src={url} aria-label={item.name} />
        <PathRow label={`${item.name} · ${formatBytes(item.bytes)} · ${item.path}`} zh={zh} {...(onOpenPath ? { onOpen: () => onOpenPath(item.path) } : {})} />
      </div>
    })}
    {videos.map(item => {
      const url = mediaContentUrl(item)
      return <div className="dsh-newapi-media-player" key={`${item.attachment.attachment.attachmentId}-${item.path}`} data-testid="newapi-media-video">
        <video controls playsInline preload="metadata" src={url} aria-label={item.name} />
        <PathRow label={`${item.name} · ${formatBytes(item.bytes)} · ${item.path}`} zh={zh} {...(onOpenPath ? { onOpen: () => onOpenPath(item.path) } : {})} />
      </div>
    })}
    {lightbox ? <div className="dsh-newapi-media-lightbox" role="dialog" aria-modal="true" aria-label={t(zh, '图片预览', 'Image preview')} onClick={closeLightbox}>
      <img src={lightbox.url} alt={lightbox.alt} onClick={event => event.stopPropagation()} />
    </div> : null}
  </>
}

export function MediaResultBody({ value, zh, onOpenPath }: { value: MediaResultValue; zh: boolean; onOpenPath?: (path: string) => void }) {
  const [copied, setCopied] = useState(false)
  const badge = SERVICE_BADGES[value.service]
  const titleAction = value.service === 'image' && value.action === 'edit' ? (zh ? '图像编辑' : 'Image edit')
    : value.service === 'stt' ? t(zh, '语音转写', 'Transcript')
      : t(zh, badge.zh, badge.en)
  const copyText = async (text: string) => {
    if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') return
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* clipboard optional */ }
  }
  const openTranscript = value.transcriptPath && onOpenPath ? () => onOpenPath(value.transcriptPath!) : undefined
  return <div className="dsh-newapi-root dsh-newapi-media" data-testid="newapi-media-result" data-service={value.service}>
    <style>{mediaCardsCss}</style>
    <div className="dsh-newapi-media-head">
      <div className="dsh-newapi-media-title">
        <span className="dsh-newapi-media-badge">{titleAction}</span>
        <span>{value.model}</span>
      </div>
      {value.transcriptPath ? <div className="dsh-newapi-media-player-row">
        <button type="button" className="dsh-newapi-media-btn" onClick={() => void copyText(value.text ?? '')}>{copied ? t(zh, '已复制', 'Copied') : t(zh, '复制文本', 'Copy text')}</button>
      </div> : null}
    </div>
    {value.statusText ? <p className="dsh-newapi-media-preview" role="status">{value.statusText}</p> : null}
    {value.text !== undefined ? <div className="dsh-newapi-media-transcript" data-testid="newapi-media-transcript">{value.text}</div> : null}
    <MediaItems value={value} zh={zh} {...(onOpenPath ? { onOpenPath } : {})} />
    {openTranscript ? <div className="dsh-newapi-media-player-row"><span className="dsh-newapi-media-sub">{value.transcriptPath}</span><button type="button" className="dsh-newapi-media-btn" onClick={openTranscript}>{t(zh, '打开文本文件', 'Open transcript')}</button></div> : null}
    {value.prompt ? <details className="dsh-newapi-media-prompt"><summary>{t(zh, '提示词 / 原文摘要', 'Prompt / input')}</summary><p>{value.prompt}</p></details> : null}
    <div className="dsh-newapi-media-meta">
      <span>{t(zh, `分组 ${value.group || '自动'}`, `Group ${value.group || 'auto'}`)}</span>
      <span>{value.siteName}</span>
      {value.voice ? <span>{t(zh, `音色 ${value.voice}`, `Voice ${value.voice}`)}</span> : null}
      {value.taskId ? <span>{`task: ${value.taskId}`}</span> : null}
    </div>
  </div>
}

function RunningCard({ service, zh, summary, detail, name }: { service: MediaResultValue['service']; zh: boolean; summary?: string; detail?: string; name: string }) {
  const badge = SERVICE_BADGES[service] ?? { zh: '媒体', en: 'Media' }
  return <div className="dsh-newapi-root dsh-newapi-media" data-testid="newapi-media-running" data-state="running" aria-busy="true">
    <style>{mediaCardsCss}</style>
    <div className="dsh-newapi-media-head">
      <div className="dsh-newapi-media-title"><span className="dsh-newapi-media-badge">{t(zh, badge.zh, badge.en)}</span><span>{name}</span></div>
      <span className="dsh-newapi-media-sub">{t(zh, '生成中…', 'Running…')}</span>
    </div>
    {summary ? <p className="dsh-newapi-media-preview">{summary}</p> : null}
    <div className="dsh-newapi-media-progress" role="progressbar" aria-label={t(zh, '正在处理', 'Processing')} />
    {detail ? <div className="dsh-newapi-media-meta">{detail}</div> : null}
  </div>
}

function ErrorCard({ zh, title, text, commandLine }: { zh: boolean; title: string; text: string; commandLine?: string }) {
  return <div className="dsh-newapi-root dsh-newapi-media" data-testid="newapi-media-error" data-state="error">
    <style>{mediaCardsCss}</style>
    <div className="dsh-newapi-media-head"><div className="dsh-newapi-media-title"><span className="dsh-newapi-media-badge">{title}</span><span>{t(zh, '调用失败', 'Failed')}</span></div></div>
    {commandLine ? <p className="dsh-newapi-media-preview"><code>{commandLine}</code></p> : null}
    <p className="dsh-newapi-media-error" role="alert">{text}</p>
  </div>
}

interface ToolSlotProps {
  phase?: 'preparing' | 'start' | 'result'
  block?: unknown
  toolName?: string
  cwd?: string
  openFile?: (path: string, options?: unknown) => void
}

function openWorkspacePath(openFile: ToolSlotProps['openFile'], cwd: string | undefined, path: string): void {
  if (!openFile) return
  const abs = /^([A-Za-z]:[\\/]|\/)/.test(path) ? path : cwd ? `${cwd.replace(/[\\/]+$/, '')}/${path}` : path
  openFile(abs)
}

function createToolCardComponent(client: MediaCardsClient, toolName: string) {
  return function MediaToolSlot(props: ToolSlotProps) {
    const zh = useZhLocale(client)
    const block = isPlainObject(props.block) ? props.block : {}
    const phase = props.phase ?? ('meta' in block || 'content' in block ? 'result' : 'start')
    const service = TOOL_SERVICE[toolName] ?? 'image'
    const cwd = props.cwd
    const onOpenPath = props.openFile ? (path: string) => openWorkspacePath(props.openFile, cwd, path) : undefined

    if (phase !== 'result') {
      return <RunningCard service={service} zh={zh} summary={runningSummaryOf(block)} name={toolName} />
    }
    const meta = parseMediaResultValue(block.meta)
    if (meta) return <MediaResultBody value={meta} zh={zh} {...(onOpenPath ? { onOpenPath } : {})} />
    const bodyText = textFromContent(block.content)
    if (block.isError === true) return <ErrorCard zh={zh} title={toolName} text={bodyText || t(zh, '媒体调用失败', 'Media request failed')} />
    if (bodyText) return <div className="dsh-newapi-root dsh-newapi-media" data-testid="newapi-media-fallback"><style>{mediaCardsCss}</style><p className="dsh-newapi-media-preview">{bodyText}</p></div>
    const args = readToolArgs(block)
    return <RunningCard service={service} zh={zh} summary={promptOfArgs(args)} name={toolName} />
  }
}

interface CommandNodeLike {
  name?: string | null
  args?: string | null
  outcome?: { kind: 'success' | 'error'; text?: string } | null
}

function createCommandCardComponent(client: MediaCardsClient, commandName: string) {
  return function MediaCommandSlot(props: { node?: CommandNodeLike }) {
    const zh = useZhLocale(client)
    const node = props.node ?? {}
    const service = COMMAND_SERVICE[commandName] ?? 'image'
    const preview = cleanCommandPreview(node.args)
    const label = `/${commandName}`
    if (!node.outcome) return <RunningCard service={service} zh={zh} summary={preview} name={label} detail={t(zh, '正在通过 New API 默认非对话服务处理', 'Processing via New API non-chat service')} />
    if (node.outcome.kind === 'error') return <ErrorCard zh={zh} title={label} text={node.outcome.text || t(zh, '命令执行失败', 'Command failed')} {...(preview ? { commandLine: preview } : {})} />
    const value = decodeMediaCommandResult(node.outcome.text)
    if (value) return <MediaResultBody value={value} zh={zh} />
    return <div className="dsh-newapi-root dsh-newapi-media" data-testid="newapi-media-command-text">
      <style>{mediaCardsCss}</style>
      <div className="dsh-newapi-media-head"><div className="dsh-newapi-media-title"><span className="dsh-newapi-media-badge">{t(zh, SERVICE_BADGES[service].zh, SERVICE_BADGES[service].en)}</span><span>{label}</span></div></div>
      {preview ? <p className="dsh-newapi-media-sub">{preview}</p> : null}
      {node.outcome.text ? <p className="dsh-newapi-media-preview">{node.outcome.text}</p> : null}
    </div>
  }
}

/** Register transcript media cards for New API tools and slash commands. */
export function registerMediaViews(ctx: MediaCardsClient): void {
  const register = () => ctx.slots.inject('tool.call.toolview', () =>
    ALL_MEDIA_TOOL_NAMES.map(toolName =>
      ctx.slots.register({ name: 'tool.call.toolview', key: toolName }, createToolCardComponent(ctx, toolName)),
    ),
  )
  const registerCommands = () => ctx.slots.inject('conversation.chat.commandview', () =>
    ALL_MEDIA_COMMAND_NAMES.map(commandName =>
      ctx.slots.register({ name: 'conversation.chat.commandview', key: commandName }, createCommandCardComponent(ctx, commandName)),
    ),
  )
  if (ctx.effect) { ctx.effect(register); ctx.effect(registerCommands) }
  else { register(); registerCommands() }
}
