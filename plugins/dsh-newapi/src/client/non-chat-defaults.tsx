import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, Checkbox, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SiteStateSnapshot } from '../protocol.js'
import {
  MEDIA_SERVICE_KINDS, TTS_AUDIO_FORMATS, VIDEO_PROTOCOL_MODES,
  defaultNonChatDefaults, type MediaServiceKind, type NonChatDefaults, type TtsAudioFormat, type VideoProtocolMode,
} from '../media-protocol.js'

interface RpcResult<T> { ok: boolean; value?: T; error?: { message?: string } }

interface ClientRpcLike {
  connection: { rpc: { call(channel: string, endpoint: string, payload: unknown): Promise<RpcResult<unknown>> } }
}

type RunFn = (fn: () => Promise<unknown>, okMessage?: string) => Promise<void>

const CHANNEL = '/dsh-newapi'

async function callRpc<T>(client: ClientRpcLike, endpoint: string, payload: unknown): Promise<T> {
  const result = await client.connection.rpc.call(CHANNEL, endpoint, payload)
  if (!result?.ok) throw new Error(result?.error?.message || 'Request failed')
  return result.value as T
}

function txt(zh: boolean, zhText: string, enText: string): string { return zh ? zhText : enText }

export function capabilityLabel(kind: MediaServiceKind, zh: boolean): string {
  const map: Record<MediaServiceKind, [string, string]> = {
    image: ['生图', 'Image'],
    tts: ['语音合成', 'TTS'],
    stt: ['语音识别', 'STT'],
    video: ['视频', 'Video'],
  }
  return txt(zh, map[kind][0], map[kind][1])
}

interface FormDraft {
  image: { siteId: string; model: string; group: string; size: string; quality: string; n: string }
  tts: { siteId: string; model: string; group: string; voice: string; speed: string; format: TtsAudioFormat }
  stt: { siteId: string; model: string; group: string; language: string; translate: boolean }
  video: { siteId: string; model: string; group: string; videoProtocol: VideoProtocolMode; duration: string; size: string; aspectRatio: string; resolution: string }
}

function fromDefaults(d: NonChatDefaults): FormDraft {
  return {
    image: { siteId: d.image.siteId ?? '', model: d.image.model ?? '', group: d.image.group ?? '', size: d.image.size ?? '', quality: d.image.quality ?? '', n: d.image.n !== undefined ? String(d.image.n) : '' },
    tts: { siteId: d.tts.siteId ?? '', model: d.tts.model ?? '', group: d.tts.group ?? '', voice: d.tts.voice ?? 'alloy', speed: d.tts.speed !== undefined ? String(d.tts.speed) : '', format: d.tts.format ?? 'mp3' },
    stt: { siteId: d.stt.siteId ?? '', model: d.stt.model ?? '', group: d.stt.group ?? '', language: d.stt.language ?? '', translate: Boolean(d.stt.translate) },
    video: { siteId: d.video.siteId ?? '', model: d.video.model ?? '', group: d.video.group ?? '', videoProtocol: d.video.videoProtocol ?? 'auto', duration: d.video.duration !== undefined ? String(d.video.duration) : '', size: d.video.size ?? '', aspectRatio: d.video.aspectRatio ?? '', resolution: d.video.resolution ?? '' },
  }
}

function parseNum(raw: string, min: number, max: number, integer: boolean, label: string): { value?: number; error?: string } {
  const s = raw.trim()
  if (!s) return {}
  const n = Number(s)
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    return { error: `${label} ${integer ? `需为 ${min}-${max} 的整数` : `需在 ${min}-${max} 之间`}（留空表示不设置）` }
  }
  return { value: n }
}

export function draftToDefaults(draft: FormDraft): { value?: NonChatDefaults; error?: string } {
  const n = parseNum(draft.image.n, 1, 10, true, '默认张数')
  const speed = parseNum(draft.tts.speed, 0.25, 4, false, '语速')
  const duration = parseNum(draft.video.duration, 1, 120, false, '视频时长')
  const error = n.error || speed.error || duration.error
  if (error) return { error }
  const opt = (s: string) => s.trim() ? s.trim() : undefined
  return {
    value: {
      image: {
        ...(opt(draft.image.siteId) ? { siteId: opt(draft.image.siteId) } : {}),
        model: draft.image.model.trim(),
        ...(opt(draft.image.group) ? { group: opt(draft.image.group) } : {}),
        ...(opt(draft.image.size) ? { size: opt(draft.image.size) } : {}),
        ...(opt(draft.image.quality) ? { quality: opt(draft.image.quality) } : {}),
        ...(n.value !== undefined ? { n: n.value } : {}),
      },
      tts: {
        ...(opt(draft.tts.siteId) ? { siteId: opt(draft.tts.siteId) } : {}),
        model: draft.tts.model.trim(),
        ...(opt(draft.tts.group) ? { group: opt(draft.tts.group) } : {}),
        ...(opt(draft.tts.voice) ? { voice: opt(draft.tts.voice) } : { voice: 'alloy' }),
        ...(speed.value !== undefined ? { speed: speed.value } : {}),
        format: draft.tts.format,
      },
      stt: {
        ...(opt(draft.stt.siteId) ? { siteId: opt(draft.stt.siteId) } : {}),
        model: draft.stt.model.trim(),
        ...(opt(draft.stt.group) ? { group: opt(draft.stt.group) } : {}),
        ...(opt(draft.stt.language) ? { language: opt(draft.stt.language) } : {}),
        translate: draft.stt.translate,
      },
      video: {
        ...(opt(draft.video.siteId) ? { siteId: opt(draft.video.siteId) } : {}),
        model: draft.video.model.trim(),
        ...(opt(draft.video.group) ? { group: opt(draft.video.group) } : {}),
        videoProtocol: draft.video.videoProtocol,
        ...(duration.value !== undefined ? { duration: duration.value } : {}),
        ...(opt(draft.video.size) ? { size: opt(draft.video.size) } : {}),
        ...(opt(draft.video.aspectRatio) ? { aspectRatio: opt(draft.video.aspectRatio) } : {}),
        ...(opt(draft.video.resolution) ? { resolution: opt(draft.video.resolution) } : {}),
      },
    },
  }
}

function SelectInput({ value, onChange, children, label }: { value: string; onChange: (next: string) => void; children: ReactNode; label: string }) {
  return <select className="dsh-ui-select newapi-grow" aria-label={label} value={value} onChange={event => onChange(event.target.value)}>{children}</select>
}

function FieldWrap({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div className="dsh-ui-field"><span className="dsh-ui-label">{label}</span>{children}{hint ? <span className="dsh-ui-hint">{hint}</span> : null}</div>
}

export function NonChatDefaultsCard({ zh, sites, defaults, busy, client, run }: {
  zh: boolean
  sites: SiteStateSnapshot[]
  defaults: NonChatDefaults | undefined
  busy: boolean
  client: ClientRpcLike
  run: RunFn
}) {
  const base = defaults ?? defaultNonChatDefaults()
  const baselineKey = JSON.stringify(base)
  const baseline = useMemo(() => JSON.parse(baselineKey) as NonChatDefaults, [baselineKey])
  const [draft, setDraft] = useState<FormDraft>(() => fromDefaults(baseline))
  const [error, setError] = useState('')
  useEffect(() => { setDraft(fromDefaults(baseline)); setError('') }, [baseline])

  const converted = draftToDefaults(draft)
  const normalizedBaseline = useMemo(() => draftToDefaults(fromDefaults(baseline)).value ?? baseline, [baseline])
  const dirty = converted.value ? JSON.stringify(converted.value) !== JSON.stringify(normalizedBaseline) : JSON.stringify(draft) !== JSON.stringify(fromDefaults(baseline))

  const enabledSites = sites.filter(site => site.enabled !== false)
  const groupsForSite = (siteId: string): string[] => {
    const chosen = siteId ? enabledSites.filter(site => site.siteId === siteId) : enabledSites
    const names = new Set<string>()
    for (const site of chosen) {
      for (const g of site.catalog?.usableGroups ?? []) names.add(g.name)
      for (const g of site.groups ?? []) names.add(g.name)
    }
    return [...names]
  }
  const modelOptionsFor = (kind: MediaServiceKind, siteId: string): Array<{ value: string; label: string }> => {
    const out: Array<{ value: string; label: string }> = []
    const seen = new Set<string>()
    const pool = siteId ? enabledSites.filter(site => site.siteId === siteId) : enabledSites
    for (const site of pool) {
      for (const item of site.catalog?.nonChatModels ?? []) {
        if (!item.capabilities.includes(kind) || (site.disabledModels ?? []).includes(item.bareModel)) continue
        const key = `${site.siteId}:${item.bareModel}`
        if (seen.has(key)) continue
        seen.add(key)
        const price = item.groups[0]?.badgeLabel
        out.push({ value: item.bareModel, label: `${item.bareModel} · ${site.siteName}${price ? ` · ${price}` : ''}` })
      }
    }
    return out.sort((a, b) => a.value.localeCompare(b.value))
  }

  const renderTargetFields = (kind: MediaServiceKind, value: { siteId: string; model: string; group: string }, patch: (part: Partial<{ siteId: string; model: string; group: string }>) => void) => {
    const listId = `newapi-nonchat-models-${kind}`
    const options = modelOptionsFor(kind, value.siteId)
    const groups = groupsForSite(value.siteId)
    if (value.group && !groups.includes(value.group)) groups.push(value.group)
    const siteUnavailable = Boolean(value.siteId) && !enabledSites.some(site => site.siteId === value.siteId)
    return <>
      <FieldWrap label={txt(zh, '站点', 'Site')} hint={siteUnavailable ? txt(zh, `当前配置的站点「${value.siteId}」已停用或不存在，请改选其他站点或自动选择`, `Configured site "${value.siteId}" is disabled or removed`) : undefined}>
        <SelectInput label={`${kind} site`} value={value.siteId} onChange={next => {
          const nextGroups = groupsForSite(next)
          patch({ siteId: next, ...(value.group && !nextGroups.includes(value.group) ? { group: '' } : {}) })
        }}>
          <option value="">{txt(zh, '自动选择站点', 'Automatic')}</option>
          {siteUnavailable ? <option value={value.siteId}>{`${value.siteId} (${txt(zh, '不可用', 'unavailable')})`}</option> : null}
          {enabledSites.map(site => <option key={site.siteId} value={site.siteId}>{site.siteName}</option>)}
        </SelectInput>
      </FieldWrap>
      <FieldWrap label={txt(zh, '默认模型', 'Default model')} hint={options.length ? txt(zh, `可从 ${options.length} 个候选模型选择，也可直接输入自定义模型名`, `${options.length} candidates; custom model IDs also allowed`) : txt(zh, '可直接输入模型 ID；同步站点后会出现候选列表', 'Enter a model ID, or sync a site to see candidates')}>
        <Input className="newapi-grow" list={listId} value={value.model} placeholder={txt(zh, '输入或选择模型 ID', 'Model ID')} onChange={event => patch({ model: event.target.value })} />
        <datalist id={listId}>{options.map(option => <option key={`${value.siteId}-${option.label}`} value={option.value}>{option.label}</option>)}</datalist>
      </FieldWrap>
      <FieldWrap label={txt(zh, '分组（可选）', 'Group (optional)')}>
        <SelectInput label={`${kind} group`} value={value.group} onChange={next => patch({ group: next })}>
          <option value="">{txt(zh, '自动选择分组（优先已启用分组）', 'Auto group')}</option>
          {groups.map(group => <option key={group} value={group}>{group}</option>)}
        </SelectInput>
      </FieldWrap>
    </>
  }

  const save = () => {
    const next = draftToDefaults(draft)
    if (next.error || !next.value) { setError(next.error || txt(zh, '配置格式有误', 'Invalid configuration')); return }
    setError('')
    void run(() => callRpc(client, 'newapi.defaults.set', { defaults: next.value }), txt(zh, '非对话默认服务已保存', 'Non-chat defaults saved'))
  }

  return <section className="dsh-ui-card" data-testid="newapi-nonchat-defaults" aria-label={txt(zh, '非对话默认服务', 'Non-chat default services')}>
    <div className="newapi-site-head">
      <div className="newapi-title-row"><h4 className="dsh-ui-heading">{txt(zh, '非对话默认服务', 'Non-chat default services')}</h4>{dirty ? <Tag tone="warning">{txt(zh, '有未保存更改', 'Unsaved changes')}</Tag> : null}</div>
      <span className="dsh-ui-meta">{txt(zh, '生图 · 语音 · 视频', 'Image · Audio · Video')}</span>
    </div>
    <p className="dsh-ui-help">{txt(zh, '配置默认的图像、语音合成、语音识别与视频模型。配置后可直接在对话中输入「帮我画…」「读一下这段文字」「生成一段视频」，或使用斜杠命令直接出结果。推理使用分组对应的 sk- 令牌；指定未启用的分组只会创建推理令牌，不会打开对话分组或注册对话模型。', 'Choose default image, TTS, STT and video models. Use them in conversation prompts or slash commands once configured.')}</p>
    {error || converted.error ? <div className="dsh-ui-banner dsh-ui-banner--danger" role="alert"><p>{error || converted.error}</p></div> : null}

    <div className="dsh-ui-section">
      <h5 className="dsh-ui-heading">{txt(zh, '1. 图像生成与编辑（默认生图）', '1. Image generation & edit')}</h5>
      <div className="dsh-ui-fields-grid">
        {renderTargetFields('image', draft.image, part => setDraft(d => ({ ...d, image: { ...d.image, ...part } })))}
        <FieldWrap label={txt(zh, '默认尺寸（可选）', 'Default size')}>
          <Input className="newapi-grow" value={draft.image.size} placeholder="1024x1024 / 1536x1024" onChange={event => setDraft(d => ({ ...d, image: { ...d.image, size: event.target.value } }))} />
        </FieldWrap>
        <FieldWrap label={txt(zh, '默认画质（可选）', 'Default quality')}>
          <Input className="newapi-grow" value={draft.image.quality} placeholder="auto / high / medium" onChange={event => setDraft(d => ({ ...d, image: { ...d.image, quality: event.target.value } }))} />
        </FieldWrap>
        <FieldWrap label={txt(zh, '默认张数（1-10）', 'Default count (1-10)')}>
          <Input className="newapi-grow" type="number" min={1} max={10} value={draft.image.n} placeholder="1" onChange={event => setDraft(d => ({ ...d, image: { ...d.image, n: event.target.value } }))} />
        </FieldWrap>
      </div>
    </div>

    <div className="dsh-ui-section">
      <h5 className="dsh-ui-heading">{txt(zh, '2. 语音合成（TTS，文字转语音）', '2. Text to speech (TTS)')}</h5>
      <div className="dsh-ui-fields-grid">
        {renderTargetFields('tts', draft.tts, part => setDraft(d => ({ ...d, tts: { ...d.tts, ...part } })))}
        <FieldWrap label={txt(zh, '默认音色', 'Default voice')}>
          <Input className="newapi-grow" value={draft.tts.voice} placeholder="alloy" onChange={event => setDraft(d => ({ ...d, tts: { ...d.tts, voice: event.target.value } }))} />
        </FieldWrap>
        <FieldWrap label={txt(zh, '默认语速（0.25-4）', 'Default speed (0.25-4)')}>
          <Input className="newapi-grow" type="number" step="0.05" min={0.25} max={4} value={draft.tts.speed} placeholder="1.0" onChange={event => setDraft(d => ({ ...d, tts: { ...d.tts, speed: event.target.value } }))} />
        </FieldWrap>
        <FieldWrap label={txt(zh, '输出格式', 'Audio format')}>
          <SelectInput label="tts format" value={draft.tts.format} onChange={next => setDraft(d => ({ ...d, tts: { ...d.tts, format: next as TtsAudioFormat } }))}>
            {TTS_AUDIO_FORMATS.map(format => <option key={format} value={format}>{format}</option>)}
          </SelectInput>
        </FieldWrap>
      </div>
    </div>

    <div className="dsh-ui-section">
      <h5 className="dsh-ui-heading">{txt(zh, '3. 语音识别（STT，转写/翻译）', '3. Speech to text (STT)')}</h5>
      <div className="dsh-ui-fields-grid">
        {renderTargetFields('stt', draft.stt, part => setDraft(d => ({ ...d, stt: { ...d.stt, ...part } })))}
        <FieldWrap label={txt(zh, '语言提示（可选）', 'Language hint')}>
          <Input className="newapi-grow" value={draft.stt.language} placeholder="zh / en / ja（留空自动）" onChange={event => setDraft(d => ({ ...d, stt: { ...d.stt, language: event.target.value } }))} />
        </FieldWrap>
        <div className="dsh-ui-field"><span className="dsh-ui-label">{txt(zh, '翻译模式', 'Translation')}</span>
          <Checkbox checked={draft.stt.translate} label={txt(zh, '默认将语音翻译为英文（translations 接口）', 'Translate speech to English by default')} onChange={checked => setDraft(d => ({ ...d, stt: { ...d.stt, translate: checked } }))} />
        </div>
      </div>
    </div>

    <div className="dsh-ui-section">
      <h5 className="dsh-ui-heading">{txt(zh, '4. 视频生成', '4. Video generation')}</h5>
      <div className="dsh-ui-fields-grid">
        {renderTargetFields('video', draft.video, part => setDraft(d => ({ ...d, video: { ...d.video, ...part } })))}
        <FieldWrap label={txt(zh, '接口协议', 'Protocol mode')} hint={txt(zh, 'auto 兼容新版 OpenAI 视频协议与传统任务接口', 'auto bridges /v1/videos and legacy task routes')}>
          <SelectInput label="video protocol" value={draft.video.videoProtocol} onChange={next => setDraft(d => ({ ...d, video: { ...d.video, videoProtocol: next as VideoProtocolMode } }))}>
            {VIDEO_PROTOCOL_MODES.map(mode => <option key={mode} value={mode}>{mode === 'auto' ? txt(zh, 'auto（自动兼容）', 'auto') : mode}</option>)}
          </SelectInput>
        </FieldWrap>
        <FieldWrap label={txt(zh, '默认时长（秒）', 'Default duration (s)')}>
          <Input className="newapi-grow" type="number" min={1} max={120} value={draft.video.duration} placeholder="5" onChange={event => setDraft(d => ({ ...d, video: { ...d.video, duration: event.target.value } }))} />
        </FieldWrap>
        <FieldWrap label={txt(zh, '默认尺寸（可选）', 'Default size')}>
          <Input className="newapi-grow" value={draft.video.size} placeholder="1280x720 / 1920x1080" onChange={event => setDraft(d => ({ ...d, video: { ...d.video, size: event.target.value } }))} />
        </FieldWrap>
        <FieldWrap label={txt(zh, '画幅比例（可选）', 'Aspect ratio')}>
          <Input className="newapi-grow" value={draft.video.aspectRatio} placeholder="16:9 / 9:16 / 1:1" onChange={event => setDraft(d => ({ ...d, video: { ...d.video, aspectRatio: event.target.value } }))} />
        </FieldWrap>
        <FieldWrap label={txt(zh, '清晰度（可选）', 'Resolution')}>
          <Input className="newapi-grow" value={draft.video.resolution} placeholder="720p / 1080p" onChange={event => setDraft(d => ({ ...d, video: { ...d.video, resolution: event.target.value } }))} />
        </FieldWrap>
      </div>
    </div>

    <div className="newapi-scope-guide">
      <span className="dsh-ui-label">{txt(zh, '在对话中使用', 'Use in conversation')}</span>
      <p className="dsh-ui-hint">{txt(zh, '• 对助手直接说：「画一张…」「把这张图改成…」「把这段话读出来」「转写这段录音」「生成一段…的视频」。模型会自动调用对应的新工具，并使用这里的默认模型。', 'Ask the assistant naturally or pass overrides. The agent tools use these defaults automatically.')}</p>
      <p className="dsh-ui-hint">{txt(zh, '• 直接输入斜杠命令（不经对话模型，立即执行并展示卡片）：', 'Or run slash commands directly (no LLM round-trip):')}</p>
      <ul>
        <li className="newapi-scope-row"><code>/newapi-image &lt;提示词&gt;</code><span className="dsh-ui-hint">{txt(zh, '生成图片，支持 --model / --size 等参数', 'Generate image with optional flags')}</span></li>
        <li className="newapi-scope-row"><code>/newapi-edit &lt;要求&gt;</code><span className="dsh-ui-hint">{txt(zh, '改图（先附加参考图）', 'Edit image (attach reference image)')}</span></li>
        <li className="newapi-scope-row"><code>/newapi-tts &lt;文本&gt;</code><span className="dsh-ui-hint">{txt(zh, '语音合成（--voice / --speed）', 'Synthesize speech')}</span></li>
        <li className="newapi-scope-row"><code>/newapi-stt</code><span className="dsh-ui-hint">{txt(zh, '转写音频（先附加音频或给路径，支持 --translate）', 'Transcribe audio')}</span></li>
        <li className="newapi-scope-row"><code>/newapi-video &lt;提示词&gt;</code><span className="dsh-ui-hint">{txt(zh, '生成视频（--duration / --ratio / --background）', 'Generate video')}</span></li>
      </ul>
    </div>

    <div className="dsh-ui-actions">
      <Button variant="primary" disabled={busy || !dirty || Boolean(converted.error)} onClick={save}>{txt(zh, '保存非对话默认服务', 'Save non-chat defaults')}</Button>
      {dirty ? <Button variant="outline" disabled={busy} onClick={() => { setDraft(fromDefaults(baseline)); setError('') }}>{txt(zh, '放弃更改', 'Discard')}</Button> : null}
      {enabledSites.length === 0 ? <span className="dsh-ui-hint">{txt(zh, '添加并同步站点后可直接从候选模型中选择。', 'Add and sync a site to pick from discovered models.')}</span> : null}
    </div>
  </section>
}

export function NonChatCatalogSection({ zh, site, busy, client, run }: {
  zh: boolean
  site: SiteStateSnapshot
  busy: boolean
  client: ClientRpcLike
  run: RunFn
}) {
  const [open, setOpen] = useState(false)
  const [customModel, setCustomModel] = useState('')
  const [customCaps, setCustomCaps] = useState<MediaServiceKind[]>(['image'])
  const allItems = site.catalog?.nonChatModels ?? []
  // Also surface models that carry a manual nonChatCapabilities override (including explicit empty [] overrides so they remain manageable).
  const manualOnly = Object.entries(site.modelMeta ?? {})
    .filter(([bare, meta]) => Array.isArray(meta?.nonChatCapabilities) && !allItems.some(item => item.bareModel === bare))
    .map(([bare, meta]) => ({
      siteId: site.siteId, bareModel: bare, displayName: bare, capabilities: (meta.nonChatCapabilities ?? []).filter(kind => (MEDIA_SERVICE_KINDS as readonly string[]).includes(kind)),
      supportedEndpointTypes: [], groups: [],
    }))
  const items = [...allItems, ...manualOnly]
  const activeItems = items.filter(item => item.capabilities.length > 0)

  const effectiveCaps = (bareModel: string, fallback: MediaServiceKind[]): MediaServiceKind[] => {
    const override = site.modelMeta?.[bareModel]?.nonChatCapabilities
    return Array.isArray(override) ? override : fallback
  }

  const saveCaps = (bareModel: string, next: MediaServiceKind[]) => {
    const existing = site.modelMeta?.[bareModel] ?? {}
    void run(() => callRpc(client, 'newapi.models.setMeta', { siteId: site.siteId, model: bareModel, meta: { ...existing, nonChatCapabilities: next } }), txt(zh, '非对话能力标签已更新', 'Non-chat capability tags updated'))
  }

  return <section className="dsh-ui-section" data-testid={`newapi-nonchat-section-${site.siteId}`} aria-label={txt(zh, '非对话模型', 'Non-chat models')}>
    <div className="newapi-section-head">
      <h5 className="dsh-ui-heading">{txt(zh, '非对话模型（生图 / 语音 / 视频）', 'Non-chat models (image / audio / video)')}</h5>
      <div className="newapi-title-row">
        <span className="dsh-ui-meta">{txt(zh, `${items.length} 个`, `${items.length}`)}</span>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? txt(zh, '收起', 'Hide') : txt(zh, '管理标签', 'Manage tags')}</Button>
      </div>
    </div>
    <p className="dsh-ui-hint">{txt(zh, '根据站点接口类型与模型命名自动识别，可点击标签手动纠正；设为不选任何标签即不作为非对话模型使用。', 'Auto-detected from endpoint types and model names; click tags to correct manually.')}</p>
    {open ? <div className="dsh-ui-stack">
      {items.length === 0 ? <p className="dsh-ui-muted">{txt(zh, '当前目录未自动识别出非对话模型，可在下方按模型 ID 手动添加标签。', 'No non-chat models detected; tag a custom model below.')}</p> : items.map(item => {
        const caps = effectiveCaps(item.bareModel, item.capabilities)
        const disabled = (site.disabledModels ?? []).includes(item.bareModel)
        return <div className="dsh-ui-card dsh-ui-card--flat" key={item.bareModel} data-testid={`newapi-nonchat-model-${item.bareModel}`}>
          <div className="newapi-title-row">
            <Checkbox checked={!disabled} disabled={busy || site.enabled === false} label={item.bareModel} onChange={enabled => void run(() => callRpc(client, 'newapi.models.setEnabled', { siteId: site.siteId, id: item.bareModel, enabled }))} />
            {item.groups.slice(0, 3).map(group => <Tag key={group.group} tone="neutral">{group.badgeLabel}</Tag>)}
          </div>
          <div className="newapi-cap-options">
            {MEDIA_SERVICE_KINDS.map(kind => {
              const active = caps.includes(kind)
              return <Button
                key={kind}
                type="button"
                data-testid={`newapi-cap-${item.bareModel}-${kind}`}
                aria-pressed={active}
                size="sm"
                variant={active ? 'outline' : 'ghost'}
                disabled={busy}
                onClick={() => saveCaps(item.bareModel, active ? caps.filter(row => row !== kind) : MEDIA_SERVICE_KINDS.filter(row => [...caps, kind].includes(row)))}
              >{active ? '✓ ' : ''}{capabilityLabel(kind, zh)}</Button>
            })}
          </div>
        </div>
      })}
      <div className="dsh-ui-card dsh-ui-card--flat">
        <FieldWrap label={txt(zh, '手动标记自定义模型', 'Tag a custom model ID')} hint={txt(zh, '适用于网关自定义别名模型未被自动识别的情况', 'Useful for custom model aliases not matched by naming rules')}>
          <Input className="newapi-grow" value={customModel} placeholder={txt(zh, '模型 ID，例如 my-image-v2', 'e.g. my-image-v2')} onChange={event => setCustomModel(event.target.value)} />
        </FieldWrap>
        <div className="newapi-cap-options">
          {MEDIA_SERVICE_KINDS.map(kind => <Checkbox key={kind} checked={customCaps.includes(kind)} label={capabilityLabel(kind, zh)} onChange={checked => setCustomCaps(prev => checked ? MEDIA_SERVICE_KINDS.filter(row => [...prev, kind].includes(row)) : prev.filter(row => row !== kind))} />)}
        </div>
        <div className="dsh-ui-actions">
          <Button size="sm" variant="outline" disabled={busy || !customModel.trim() || customCaps.length === 0} onClick={() => {
            const bare = customModel.trim()
            const existing = site.modelMeta?.[bare] ?? {}
            void run(() => callRpc(client, 'newapi.models.setMeta', { siteId: site.siteId, model: bare, meta: { ...existing, nonChatCapabilities: customCaps } }), txt(zh, '已保存非对话模型标签', 'Non-chat tags saved'))
            setCustomModel('')
          }}>{txt(zh, '添加标签', 'Add tags')}</Button>
        </div>
      </div>
    </div> : activeItems.length ? <div className="newapi-tags">
      {activeItems.slice(0, 12).map(item => <Tag key={item.bareModel} tone={item.capabilities.includes('image') ? 'info' : item.capabilities.includes('video') ? 'warning' : 'neutral'}>{item.bareModel} · {item.capabilities.map(kind => capabilityLabel(kind, zh)).join('/')}</Tag>)}
      {activeItems.length > 12 ? <span className="dsh-ui-meta">+{activeItems.length - 12}</span> : null}
    </div> : null}
  </section>
}

export { MEDIA_SERVICE_KINDS }
