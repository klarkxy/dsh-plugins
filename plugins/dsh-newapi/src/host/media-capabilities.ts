import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  MEDIA_COMMAND_NAMES, MEDIA_TOOL_NAMES, encodeMediaCommandResult,
  parseCommandArgs, parseMediaResultValue, summarizeMediaResult,
  type MediaResultValue,
} from '../media-protocol.js'
import type { MediaExecContext, MediaOperations } from './media-operations.js'

export interface ToolsLike {
  register(tool: ToolDefinition): () => void
}

export interface CommandInvocationLike {
  agent: { session: unknown }
  rawInput: string
  attachments: ReadonlyArray<{ type: string; attachment?: { attachmentId?: unknown } }>
  signal: AbortSignal
}

export interface CommandResultLike {
  kind: 'success' | 'error'
  text?: string
}

export interface CommandsLike {
  register(definition: {
    name: string
    description: string
    input?: { hint: string; attachments?: boolean }
    handler: (invocation: CommandInvocationLike) => CommandResultLike | Promise<CommandResultLike>
  }): () => void
}

export interface CapabilityContextLike {
  get?(name: string, strict?: boolean): unknown
  logger?: { warn?: (...args: unknown[]) => void }
}

interface ToolExecLike {
  signal: AbortSignal
  callId?: unknown
  rootCallId?: unknown
  agent?: { session?: unknown & { id?: unknown } }
}

function toMediaExec(ops: MediaOperations, exec: ToolExecLike): MediaExecContext {
  const session = exec.agent?.session
  return {
    signal: ops.combineSignal(exec.signal),
    ...(session !== undefined ? { session, sessionId: String((session as { id?: unknown }).id ?? '') } : {}),
    callId: exec.callId !== undefined ? String(exec.callId) : undefined,
    rootCallId: exec.rootCallId !== undefined ? String(exec.rootCallId) : undefined,
  }
}

function toCommandExec(ops: MediaOperations, invocation: CommandInvocationLike): MediaExecContext {
  return {
    signal: ops.combineSignal(invocation.signal),
    session: invocation.agent.session,
    sessionId: String((invocation.agent.session as { id?: unknown }).id ?? ''),
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function defaultHint(value: string | undefined, group?: string): string {
  return value ? `${value}${group ? `（分组 ${group}）` : ''}` : `未配置默认模型（可传 model 参数指定）${group ? `（分组 ${group}）` : ''}`
}

function renderValue(valueUnknown: unknown) {
  const value = parseMediaResultValue(valueUnknown)
  if (!value) return [{ type: 'text', text: String(typeof valueUnknown === 'string' ? valueUnknown : JSON.stringify(valueUnknown)) }]
  const blocks: Array<Record<string, unknown>> = [{ type: 'text', text: summarizeMediaResult(value) }]
  if (value.jobId) blocks[0]!.text = `${blocks[0]!.text}\n收取方式：调用 job_output 工具（参数 job_id="${value.jobId}"）获取最终文件路径，或调用 job_kill 停止。`
  if (value.service === 'image' && value.items.length > 0) {
    const mdLines = value.items.map(item => `![${item.name}](${item.path})`).join('\n')
    blocks[0]!.text = `${blocks[0]!.text}\n\n请在你的最终回复中原样附上以下 Markdown 图片预览（不要放进代码块），让图片直接显示在助手回复里，用户无需展开工具记录：\n${mdLines}`
    for (const item of value.items) {
      if (item.attachment.type === 'image') blocks.push({ type: 'image', attachment: item.attachment.attachment })
    }
  }
  return blocks
}

function mediaResultSchema() { return { type: 'json' as const } }

function jsonOutput(value: MediaResultValue) { return JSON.parse(JSON.stringify(value)) }

function unquote(value: string): string {
  const s = value.trim()
  if (s.length < 2) return s
  const q = s[0]
  if ((q !== '"' && q !== "'") || s[s.length - 1] !== q) return s
  // Only strip outer quotes when the entire value is one single matched quoted segment.
  for (let i = 1; i < s.length - 1; i += 1) {
    if (s[i] === '\\' && q === '"') { i += 1; continue }
    if (s[i] === q) return s
  }
  return s.slice(1, -1)
}

function numFlag(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined || !raw.trim()) return undefined
  const n = Number(raw)
  if (!Number.isFinite(n)) throw new Error(`${label} 必须是数字：${raw}`)
  return n
}

function intFlag(raw: string | undefined, label: string): number | undefined {
  const n = numFlag(raw, label)
  if (n !== undefined && !Number.isInteger(n)) throw new Error(`${label} 必须是整数：${raw}`)
  return n
}

export function buildMediaTools(ops: MediaOperations, capCtx: CapabilityContextLike): ToolDefinition[] {
  const d = ops.defaults
  return [
    defineTool({
      name: MEDIA_TOOL_NAMES.imageGenerate,
      description: `使用 New API 生成图片并保存到当前会话工作区，结果直接在对话中展示。默认图像服务：${defaultHint(d.image.model, d.image.group)}。未传 model 时使用默认配置。`,
      parameters: {
        prompt: { type: 'string', required: true, description: '图像生成提示词：画面主体、风格、构图、色彩、光线等' },
        model: { type: 'string', description: '可选：覆盖默认图像模型 ID' },
        group: { type: 'string', description: '可选：指定 New API 分组（使用该分组的密钥与计费倍率）' },
        siteId: { type: 'string', description: '可选：指定 New API 站点 ID' },
        size: { type: 'string', description: '可选：尺寸，如 1024x1024、1536x1024、1024x1536' },
        quality: { type: 'string', description: '可选：画质（如 auto、low、medium、high、standard、hd，视模型支持）' },
        n: { type: 'integer', description: '可选：生成张数 1-10，默认取配置的默认张数' },
        outputDir: { type: 'string', description: '可选：工作区内保存子目录，默认 newapi-media' },
      },
      timeoutMs: 660_000,
      output: {
        schema: mediaResultSchema(),
        render: (_args, value) => renderValue(value) as never,
        presentationMeta: (_args, value) => (parseMediaResultValue(value) ?? {}) as never,
      },
      async execute(args, exec) { return jsonOutput(await ops.imageGenerate(args as unknown as Record<string, unknown>, toMediaExec(ops, exec))) },
    }),
    defineTool({
      name: MEDIA_TOOL_NAMES.imageEdit,
      description: `使用 New API 对输入图像进行编辑/重绘（图生图），结果保存到工作区并在对话中展示。默认图像服务：${defaultHint(d.image.model, d.image.group)}。参考图可用工作区路径 paths 或当前会话图片附件 attachmentIds。`,
      parameters: {
        prompt: { type: 'string', required: true, description: '改图要求：说明要修改、替换、扩展或保留的内容' },
        paths: { type: 'array', items: { type: 'string' }, description: '可选：工作区内参考图路径列表（与 attachmentIds 至少提供一项）' },
        attachmentIds: { type: 'array', items: { type: 'string' }, description: '可选：当前会话图片附件 ID 列表（用户上传的图片，与 paths 至少提供一项）' },
        model: { type: 'string', description: '可选：覆盖默认图像模型 ID' },
        group: { type: 'string', description: '可选：指定 New API 分组' },
        siteId: { type: 'string', description: '可选：指定 New API 站点 ID' },
        size: { type: 'string', description: '可选：输出尺寸' },
        quality: { type: 'string', description: '可选：画质档位' },
        n: { type: 'integer', description: '可选：生成张数 1-10，默认 1' },
        outputDir: { type: 'string', description: '可选：工作区内保存子目录' },
      },
      timeoutMs: 660_000,
      output: {
        schema: mediaResultSchema(),
        render: (_args, value) => renderValue(value) as never,
        presentationMeta: (_args, value) => (parseMediaResultValue(value) ?? {}) as never,
      },
      async execute(args, exec) { return jsonOutput(await ops.imageEdit(args as unknown as Record<string, unknown>, toMediaExec(ops, exec))) },
    }),
    defineTool({
      name: MEDIA_TOOL_NAMES.speechSynthesize,
      description: `使用 New API 文字转语音（TTS）合成语音音频，保存到工作区并在对话内提供播放器。默认语音合成服务：${defaultHint(d.tts.model, d.tts.group)}，默认音色 ${d.tts.voice ?? 'alloy'}。`,
      parameters: {
        text: { type: 'string', required: true, description: '要合成为语音的文本内容' },
        voice: { type: 'string', description: `可选：音色 ID（默认 ${d.tts.voice || 'alloy'}，如 alloy、nova、echo 或网关支持的音色名）` },
        speed: { type: 'number', description: '可选：语速倍率 0.25-4.0，默认 1.0' },
        format: { type: 'string', enum: ['mp3', 'wav', 'flac', 'opus'], description: '可选：输出音频格式，默认 mp3' },
        model: { type: 'string', description: '可选：覆盖默认 TTS 模型 ID' },
        group: { type: 'string', description: '可选：指定 New API 分组' },
        siteId: { type: 'string', description: '可选：指定 New API 站点 ID' },
        outputDir: { type: 'string', description: '可选：工作区内保存子目录' },
      },
      timeoutMs: 300_000,
      output: {
        schema: mediaResultSchema(),
        render: (_args, value) => renderValue(value) as never,
        presentationMeta: (_args, value) => (parseMediaResultValue(value) ?? {}) as never,
      },
      async execute(args, exec) { return jsonOutput(await ops.speechSynthesize(args as unknown as Record<string, unknown>, toMediaExec(ops, exec))) },
    }),
    defineTool({
      name: MEDIA_TOOL_NAMES.audioTranscribe,
      description: `使用 New API 语音识别（STT）转写音频文件或会话中的音频附件为文字（也可翻译为英文），结果直接展示并保存文本文件。默认语音识别服务：${defaultHint(d.stt.model, d.stt.group)}。`,
      parameters: {
        path: { type: 'string', description: '可选：工作区内音频文件路径（与 attachmentId 二选一）' },
        attachmentId: { type: 'string', description: '可选：当前会话音频附件 ID（用户在对话中上传的音频，与 path 二选一）' },
        language: { type: 'string', description: '可选：音频语言提示（如 zh、en、ja），留空自动识别' },
        translate: { type: 'boolean', description: '可选：true 时将语音翻译为英文文本（走 translations 接口），默认 false' },
        model: { type: 'string', description: '可选：覆盖默认语音识别模型 ID' },
        group: { type: 'string', description: '可选：指定 New API 分组' },
        siteId: { type: 'string', description: '可选：指定 New API 站点 ID' },
      },
      timeoutMs: 600_000,
      output: {
        schema: mediaResultSchema(),
        render: (_args, value) => renderValue(value) as never,
        presentationMeta: (_args, value) => (parseMediaResultValue(value) ?? {}) as never,
      },
      async execute(args, exec) { return jsonOutput(await ops.audioTranscribe(args as unknown as Record<string, unknown>, toMediaExec(ops, exec))) },
    }),
    defineTool({
      name: MEDIA_TOOL_NAMES.videoGenerate,
      description: `使用 New API 生成视频（文生视频或带首帧图的图生视频），完成后保存到工作区并在对话内提供视频播放器。默认视频服务：${defaultHint(d.video.model, d.video.group)}。耗时较长，后台任务模式可立即返回 jobId。`,
      parameters: {
        prompt: { type: 'string', required: true, description: '视频内容提示词：主体运动、场景、镜头语言、氛围等' },
        imagePath: { type: 'string', description: '可选：首帧参考图的工作区路径（用于图生视频）' },
        imageAttachmentId: { type: 'string', description: '可选：首帧参考图的会话图片附件 ID（与 imagePath 二选一）' },
        duration: { type: 'number', description: '可选：视频时长（秒），如 5、8、10，视模型支持范围' },
        size: { type: 'string', description: '可选：尺寸（如 1280x720、1920x1080）' },
        aspectRatio: { type: 'string', description: '可选：画幅比例（如 16:9、9:16、1:1）' },
        resolution: { type: 'string', description: '可选：清晰度档位（如 720p、1080p）' },
        videoProtocol: { type: 'string', enum: ['auto', 'openai-video', 'video-generations'], description: '可选：接口协议偏好，默认 auto（自动兼容 /v1/videos 与 /v1/video/generations）' },
        model: { type: 'string', description: '可选：覆盖默认视频模型 ID' },
        group: { type: 'string', description: '可选：指定 New API 分组' },
        siteId: { type: 'string', description: '可选：指定 New API 站点 ID' },
        background: { type: 'boolean', description: '可选：true 时作为后台任务运行并立即返回 jobId（完成后自动通知，用 job_output 收取）；默认 false 在当前调用内等待' },
        timeoutMs: { type: 'number', description: '可选：内联等待的最长毫秒数，默认 600000（10 分钟）；超时未完成的任务会保留 taskId 可用 newapi_video_task 续查' },
        outputDir: { type: 'string', description: '可选：工作区内保存子目录' },
      },
      timeoutMs: 1_900_000,
      output: {
        schema: mediaResultSchema(),
        render: (_args, value) => renderValue(value) as never,
        presentationMeta: (_args, value) => (parseMediaResultValue(value) ?? {}) as never,
      },
      async execute(args, exec) {
        const mediaExec = toMediaExec(ops, exec)
        if ((args as { background?: boolean }).background) {
          const jobs = capCtx.get?.('jobs', false) as { start(spec: unknown): unknown } | undefined
          if (!jobs) throw new Error('宿主后台任务服务 (jobs) 未启用，请改用 background: false 在当前调用内等待')
          const jobId = ops.startBackgroundVideo(args as unknown as Record<string, unknown>, mediaExec, jobs)
          const model = String(args.model || d.video.model || 'video')
          return jsonOutput({
            version: 1, service: 'video', action: 'video', model, group: String(args.group || d.video.group || ''),
            siteId: String(args.siteId || d.video.siteId || ''), siteName: 'New API', createdAt: Date.now(),
            jobId, statusText: `已提交后台视频生成任务（jobId: ${jobId}）。完成后会自动收到会话通知，也可随时用 job_output 查看进度或收取结果。`, items: [],
          })
        }
        return jsonOutput(await ops.videoGenerate(args as unknown as Record<string, unknown>, mediaExec))
      },
    }),
    defineTool({
      name: MEDIA_TOOL_NAMES.videoTask,
      description: '查询并继续等待一个已提交的 New API 视频任务；完成后自动下载视频到工作区并在对话中展示。用于超时后续查或手动查询任务。',
      parameters: {
        taskId: { type: 'string', required: true, description: 'New API 视频任务 ID（task_id 或视频 id）' },
        siteId: { type: 'string', description: '可选：提交任务时的 New API 站点 ID（不填则按默认/首个可用站点查找）' },
        group: { type: 'string', description: '可选：提交任务时使用的分组（查询与下载沿用原分组的密钥）' },
        model: { type: 'string', description: '可选：模型 ID（仅作展示标记）' },
        videoProtocol: { type: 'string', enum: ['auto', 'openai-video', 'video-generations'], description: '可选：优先查询的协议路径，默认自动兼容' },
        waitSeconds: { type: 'number', description: '可选：最多继续等待的秒数（默认 300；0 表示只查询一次当前状态）' },
        outputDir: { type: 'string', description: '可选：工作区内保存子目录' },
      },
      timeoutMs: 960_000,
      output: {
        schema: mediaResultSchema(),
        render: (_args, value) => renderValue(value) as never,
        presentationMeta: (_args, value) => (parseMediaResultValue(value) ?? {}) as never,
      },
      async execute(args, exec) { return jsonOutput(await ops.videoTask(args as unknown as Record<string, unknown>, toMediaExec(ops, exec))) },
    }),
  ]
}

function commonRouteArgs(flags: Record<string, string>): Record<string, unknown> {
  return {
    ...(flags.model ? { model: flags.model } : {}),
    ...(flags.group ? { group: flags.group } : {}),
    ...(flags.site ? { siteId: flags.site } : {}),
  }
}

export function registerMediaCommands(commands: CommandsLike, ops: MediaOperations, capCtx: CapabilityContextLike): () => void {
  const disposers: Array<() => void> = []
  const push = (def: Parameters<CommandsLike['register']>[0]) => {
    try { disposers.push(commands.register(def)) }
    catch (error) { capCtx.logger?.warn?.('dsh-newapi', `注册斜杠命令 /${def.name} 失败`, error) }
  }
  const run = async (fn: () => Promise<CommandResultLike>): Promise<CommandResultLike> => {
    try { return await fn() } catch (error) { return { kind: 'error', text: errorText(error) } }
  }

  push({
    name: MEDIA_COMMAND_NAMES.image,
    description: '直接用 New API 默认生图服务生成图片（支持 --model / --group / --size / --n 覆盖）',
    input: { hint: '[--model 模型] [--size 1024x1024] <图像提示词>', attachments: false },
    handler: invocation => run(async () => {
      const parsed = parseCommandArgs(invocation.rawInput, ['model', 'group', 'site', 'size', 'quality', 'n'])
      if (parsed.error) return { kind: 'error', text: parsed.error }
      if (!parsed.text.trim()) return { kind: 'error', text: '请在命令后输入图像提示词，例如：/newapi-image 一只在月球喝咖啡的猫' }
      const value = await ops.imageGenerate({
        ...commonRouteArgs(parsed.flags), prompt: unquote(parsed.text),
        ...(parsed.flags.size ? { size: parsed.flags.size } : {}),
        ...(parsed.flags.quality ? { quality: parsed.flags.quality } : {}),
        ...(intFlag(parsed.flags.n, '--n') !== undefined ? { n: intFlag(parsed.flags.n, '--n') } : {}),
      }, toCommandExec(ops, invocation))
      return { kind: 'success', text: encodeMediaCommandResult(value) }
    }),
  })

  push({
    name: MEDIA_COMMAND_NAMES.edit,
    description: '直接用 New API 编辑图片（在输入框附加参考图，或用 --path 指定工作区图片）',
    input: { hint: '[--model 模型] <改图要求>（可同时附加参考图）', attachments: true },
    handler: invocation => run(async () => {
      const parsed = parseCommandArgs(invocation.rawInput, ['model', 'group', 'site', 'size', 'quality', 'n', 'path'])
      if (parsed.error) return { kind: 'error', text: parsed.error }
      if (!parsed.text.trim()) return { kind: 'error', text: '请输入改图要求，例如：/newapi-edit 把背景换成日落海边（先附加一张图片）' }
      const attachmentIds = invocation.attachments
        .filter(block => block.type === 'image' || (block.type === 'file' && /\.(?:png|jpe?g|gif|webp)$/i.test(String((block.attachment as { name?: unknown } | undefined)?.name ?? ''))))
        .map(block => cleanId(block.attachment?.attachmentId))
        .filter(Boolean)
      const paths = parsed.flags.path ? [unquote(parsed.flags.path)] : []
      const value = await ops.imageEdit({
        ...commonRouteArgs(parsed.flags), prompt: unquote(parsed.text), attachmentIds, paths,
        ...(parsed.flags.size ? { size: parsed.flags.size } : {}),
        ...(parsed.flags.quality ? { quality: parsed.flags.quality } : {}),
        ...(intFlag(parsed.flags.n, '--n') !== undefined ? { n: intFlag(parsed.flags.n, '--n') } : {}),
      }, toCommandExec(ops, invocation))
      return { kind: 'success', text: encodeMediaCommandResult(value) }
    }),
  })

  push({
    name: MEDIA_COMMAND_NAMES.tts,
    description: '直接用 New API 默认语音合成服务朗读文本并生成音频（支持 --voice / --format 覆盖）',
    input: { hint: '[--voice 音色] [--model 模型] <朗读文本>', attachments: false },
    handler: invocation => run(async () => {
      const parsed = parseCommandArgs(invocation.rawInput, ['model', 'group', 'site', 'voice', 'speed', 'format'])
      if (parsed.error) return { kind: 'error', text: parsed.error }
      if (!parsed.text.trim()) return { kind: 'error', text: '请在命令后输入要朗读的文本，例如：/newapi-tts 你好，欢迎回来' }
      const value = await ops.speechSynthesize({
        ...commonRouteArgs(parsed.flags), text: unquote(parsed.text),
        ...(parsed.flags.voice ? { voice: parsed.flags.voice } : {}),
        ...(parsed.flags.format ? { format: parsed.flags.format } : {}),
        ...(numFlag(parsed.flags.speed, '--speed') !== undefined ? { speed: numFlag(parsed.flags.speed, '--speed') } : {}),
      }, toCommandExec(ops, invocation))
      return { kind: 'success', text: encodeMediaCommandResult(value) }
    }),
  })

  push({
    name: MEDIA_COMMAND_NAMES.stt,
    description: '直接用 New API 默认语音识别服务转写音频（附加音频文件或给路径，支持 --translate 译为英文）',
    input: { hint: '[--language zh] [音频文件路径]（或直接附加音频附件）', attachments: true },
    handler: invocation => run(async () => {
      const parsed = parseCommandArgs(invocation.rawInput, ['model', 'group', 'site', 'language'], ['translate'])
      if (parsed.error) return { kind: 'error', text: parsed.error }
      const audioCandidate = invocation.attachments.find(block => block.type === 'file' && Boolean(cleanId(block.attachment?.attachmentId)))
      const firstAttachment = cleanId(audioCandidate?.attachment?.attachmentId)
      const path = unquote(parsed.text)
      if (!path && !firstAttachment) return { kind: 'error', text: '请附加一个音频文件后发送 /newapi-stt，或在命令后写音频文件路径' }
      const value = await ops.audioTranscribe({
        ...commonRouteArgs(parsed.flags),
        ...(path ? { path } : { attachmentId: firstAttachment }),
        ...(parsed.flags.language ? { language: parsed.flags.language } : {}),
        ...(parsed.flags.translate !== undefined ? { translate: parsed.flags.translate === 'true' } : {}),
      }, toCommandExec(ops, invocation))
      return { kind: 'success', text: encodeMediaCommandResult(value) }
    }),
  })

  push({
    name: MEDIA_COMMAND_NAMES.video,
    description: '直接用 New API 默认视频服务生成视频（可附首帧图，支持 --duration / --ratio / --background）',
    input: { hint: '[--duration 5] [--ratio 16:9] [--model 模型] <视频提示词>', attachments: true },
    handler: invocation => run(async () => {
      const parsed = parseCommandArgs(invocation.rawInput, ['model', 'group', 'site', 'size', 'ratio', 'duration', 'resolution', 'protocol'], ['background'])
      if (parsed.error) return { kind: 'error', text: parsed.error }
      if (!parsed.text.trim()) return { kind: 'error', text: '请在命令后输入视频提示词，例如：/newapi-video 海浪拍打礁石，电影感慢镜头' }
      const firstImage = invocation.attachments.find(block => block.type === 'image' && Boolean(cleanId(block.attachment?.attachmentId)))
        ?? invocation.attachments.find(block => block.type === 'file' && Boolean(cleanId(block.attachment?.attachmentId)) && /\.(?:png|jpe?g|gif|webp)$/i.test(String((block.attachment as { name?: unknown } | undefined)?.name ?? '')))
      const imageAttachmentId = cleanId(firstImage?.attachment?.attachmentId)
      const args: Record<string, unknown> = {
        ...commonRouteArgs(parsed.flags), prompt: unquote(parsed.text),
        ...(parsed.flags.size ? { size: parsed.flags.size } : {}),
        ...(parsed.flags.ratio ? { aspectRatio: parsed.flags.ratio } : {}),
        ...(parsed.flags.resolution ? { resolution: parsed.flags.resolution } : {}),
        ...(parsed.flags.protocol ? { videoProtocol: parsed.flags.protocol } : {}),
        ...(numFlag(parsed.flags.duration, '--duration') !== undefined ? { duration: numFlag(parsed.flags.duration, '--duration') } : {}),
        ...(imageAttachmentId ? { imageAttachmentId } : {}),
      }
      const background = parsed.flags.background === 'true'
      if (background) {
        const jobs = capCtx.get?.('jobs', false) as { start(spec: unknown): unknown } | undefined
        if (!jobs) return { kind: 'error', text: '宿主后台任务服务 (jobs) 未启用，请去掉 --background 在当前调用内等待' }
        const jobId = ops.startBackgroundVideo(args, toCommandExec(ops, invocation), jobs)
        return { kind: 'success', text: `已提交后台视频生成任务（jobId: ${jobId}）。完成后会自动收到会话通知；可让助手调用 job_output 查看进度或收取结果。` }
      }
      const value = await ops.videoGenerate(args, toCommandExec(ops, invocation))
      return { kind: 'success', text: encodeMediaCommandResult(value) }
    }),
  })

  return () => { for (const dispose of disposers.splice(0).reverse()) { try { dispose() } catch { /* ignore */ } } }
}

function cleanId(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function registerMediaTools(tools: ToolsLike, ops: MediaOperations, capCtx: CapabilityContextLike): () => void {
  let active = true
  let current: Array<() => void> = []
  const mount = () => {
    for (const dispose of current.splice(0).reverse()) { try { dispose() } catch { /* ignore */ } }
    if (!active) return
    for (const tool of buildMediaTools(ops, capCtx)) {
      try { current.push(tools.register(tool)) }
      catch (error) { capCtx.logger?.warn?.('dsh-newapi', `注册工具 ${tool.name} 失败`, error) }
    }
  }
  mount()
  const offDefaults = ops.onDefaultsChanged(mount)
  return () => {
    active = false
    offDefaults()
    for (const dispose of current.splice(0).reverse()) { try { dispose() } catch { /* ignore */ } }
  }
}
