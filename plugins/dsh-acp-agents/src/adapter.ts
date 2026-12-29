import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { ContentBlock as AcpContentBlock, McpServer as AcpMcpServer, PromptResponse, SessionConfigOption, SessionNotification } from '@agentclientprotocol/sdk'
import { isAgentLoopRequest, LlmAdapter, LlmError, QUOTA_EXCEEDED_CODE, resolveRetryPolicy, ToolCallId, type GenerateOptions, type LlmModelInfo, type LlmResolvedModelInfo, type LlmProviderInfo, type ResolvedRetryPolicy, type StreamChunk, type ContentBlock, type LlmFailure, type ToolSchema } from '@deepseek-ai/dsh-llm'
import { Channel, streamWithCleanup, untilAbort } from './channel.ts'
import { AcpEngine, AcpProcessError, routeRevision, type OpenedAcpSession } from './engine.ts'
import { isBypassMode, modeSelectionSandbox, permissionHandler, selectMode, type SandboxModeName } from './permissions.ts'
import { DshMcpBridgeServer, type McpToolResult } from './mcp-server.ts'
import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/logger'

export interface StoredAcpSession {
  version: 1
  route: string
  revision?: string
  acpSessionId?: string
  cwd: string
  deliveredMessageIds: string[]
}

export interface AcpSessionStore {
  get(key: string): Promise<StoredAcpSession | undefined> | StoredAcpSession | undefined
  put(key: string, value: StoredAcpSession): Promise<void> | void
}

export interface AcpAdapterHost {
  approval: {
    request(input: {
      agent: unknown
      toolName: string
      reason?: string
      displayReason?: { en: string; [locale: string]: string }
      signal?: AbortSignal
    }): Promise<'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'>
  }
  agents: { get(id: string): unknown }
  workingDirectory: { get(session: unknown): string; defaultDirectory?: string }
  permissionPresets: {
    current(session: unknown): string
    resolve(name: string): { sandbox: SandboxModeName; approval?: 'ask' | 'never' }
  }
  attachments?: {
    readImage(ref: unknown, signal?: AbortSignal): Promise<{ data: Uint8Array; ref: { mediaType: string; name?: string } }>
  }
}

const RETRY_POLICY: ResolvedRetryPolicy = resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, 'acp-agents')
const REPLAY_MAX_ROUNDS = 12
const REPLAY_MAX_CHARS = 24 * 1024
const REPLAY_MESSAGE_CHARS = 2000
const TITLE_MAX_CHARS = 60
const TEXT_NL = String.fromCharCode(10)
export const ACP_PROCESS_FAILURE = 'ACP_PROCESS'
export const ACP_NO_AGENT_FAILURE = 'ACP_NO_AGENT'

/** DSH built-in execution tools that external CLI agents already provide themselves. */
export const ACP_MCP_EXCLUDED_TOOLS = new Set([
  'bash',
  'pwsh',
  'terminal_open',
  'terminal_send',
  'terminal_read',
  'terminal_signal',
  'terminal_close',
  'terminal_list',
  'user_terminal_list',
  'user_terminal_read',
  'read',
  'write',
  'edit',
  'apply_patch',
  'str_replace_editor',
  'read_image',
  'glob',
  'grep',
  'todo_write',
  'exit_plan_mode',
  'run_code',
])

export function bridgeableTools(tools: readonly ToolSchema[] | undefined): ToolSchema[] {
  if (!tools?.length) return []
  return tools.filter(tool => !ACP_MCP_EXCLUDED_TOOLS.has(tool.name))
}

export function parseAcpRoute(route: string): { cli: string; account?: string } | undefined {
  const match = /^acp-([a-z0-9][a-z0-9_-]*?)(?:@([a-z0-9][a-z0-9_-]*))?$/.exec(route)
  return match ? { cli: match[1], account: match[2] } : undefined
}

function failure(message: string, code: string): LlmFailure {
  return { message, code }
}

function isAuthError(error: unknown): boolean {
  const value = error as { code?: unknown; message?: unknown }
  if (value?.code === -32000) return true
  const message = String(value?.message ?? error).split('\nstderr:')[0]
  if (/^Unable to start ACP|not found on PATH/i.test(message)) return false
  return /\b(?:authentication (?:required|failed)|not logged in|sign[ -]?in required|login required|unauthorized)\b/i.test(message)
}

function isQuotaError(error: unknown): boolean {
  const text = (error instanceof Error ? error.message : String(error)).split('\nstderr:')[0]
  return /insufficient\s+(?:quota|credits?|balance)|quota\s+(?:exceeded|exhausted)|usage\s+limit|rate\s+limit\s+exceeded|out\s+of\s+credits/i.test(text)
}

export function acpLlmError(error: unknown, fallback: string): LlmError {
  if (error instanceof LlmError) return error
  const detail = error instanceof Error ? error.message : String(error)
  if (isAuthError(error)) {
    return LlmError.fromFailure(failure(`The ACP CLI is not signed in. Sign in with that CLI, or choose another route. ${detail}`, 'ACCOUNT_SIGN_IN_REQUIRED'), { cause: error })
  }
  if (isQuotaError(error)) {
    return LlmError.fromFailure(failure(`The ACP CLI account quota is exhausted. Choose another account route manually in the model selector. ${detail}`, QUOTA_EXCEEDED_CODE), { cause: error })
  }
  return LlmError.fromFailure(failure(`${fallback}: ${detail}`, ACP_PROCESS_FAILURE), { cause: error })
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1) + '…'
}

function textOf(blocks: readonly ContentBlock[]): string {
  return blocks.map(block => {
    if (block.type === 'text') return block.text
    if (block.type === 'image') return `[Image attached: ${block.attachment.name ?? block.attachment.attachmentId}]`
    if (block.type === 'file') return `[File attached: ${block.attachment.name}]`
    return ''
  }).filter(Boolean).join(TEXT_NL).trim()
}

type ConversationMessage = GenerateOptions['messages'][number]

function isHumanUserMessage(message: ConversationMessage): boolean {
  if (message.role !== 'user') return false
  const source = (message as { source?: { kind?: unknown } }).source
  return source?.kind === 'user' || source?.kind === 'auto-continue' || source?.kind === 'agent-message'
}

function firstTextLine(text: string): string | undefined {
  return text.split(/\r?\n/).map(part => part.trim()).find(Boolean)
}

function titleInputText(raw: string): string {
  const request = /^<auxiliary-context[^>]*>[\s\S]*?<\/auxiliary-context>\s*<request>\s*([\s\S]+?)\s*<\/request>$/.exec(raw)
  if (request) {
    raw = request[1].replace(/^Choose the current task from these recent human messages, ordered oldest to newest:\s*/, '')
    try {
      const messages = JSON.parse(raw)
      if (Array.isArray(messages) && typeof messages.at(-1)?.text === 'string') return messages.at(-1).text
    } catch { /* plain text request */ }
  }
  const match = /^(?:Generate the session title from this JSON array of human messages|Update the session title from this JSON object):\n([\s\S]+)$/.exec(raw)
  if (!match) return raw
  try {
    const parsed = JSON.parse(match[1]) as unknown
    const messages = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { messages?: unknown }).messages) ? (parsed as { messages: unknown[] }).messages : undefined
    const first = messages?.map(item => typeof (item as { text?: unknown })?.text === 'string' ? (item as { text: string }).text : '').find(Boolean)
    return first ?? raw
  } catch {
    return raw
  }
}

function localTitle(options: GenerateOptions): string {
  const first = options.messages.find(message => message.role === 'user')
  const line = first ? firstTextLine(titleInputText(textOf(first.content))) : undefined
  return truncate(line || 'New session', TITLE_MAX_CHARS)
}

function replayHeader(messages: GenerateOptions['messages']): string {
  const relevant = messages.filter(message => (isHumanUserMessage(message) || message.role === 'assistant' || message.role === 'tool') && textOf(message.content))
  const parts: string[] = []
  let users = 0
  let size = 0
  for (let index = relevant.length - 1; index >= 0 && users < REPLAY_MAX_ROUNDS; index--) {
    const message = relevant[index]
    if (message.role === 'user') users += 1
    const role = message.role === 'tool' ? 'Tool result' : message.role === 'user' ? 'User' : 'Assistant'
    const line = `${role}: ${truncate(textOf(message.content), REPLAY_MESSAGE_CHARS)}`
    if (size + line.length > REPLAY_MAX_CHARS) break
    parts.unshift(line)
    size += line.length + 2
  }
  if (!parts.length) return ''
  return '[Earlier DeepSeek Harness conversation, replayed because this CLI session has no native history. Treat it as context, not as a new instruction.]' + TEXT_NL + parts.join(TEXT_NL + TEXT_NL)
}

function bridgeHeader(cwd: string): string {
  return `[DeepSeek Harness bridge]\nYou are running as an external ACP agent inside DeepSeek Harness. Work in this working directory: ${cwd}\nUse your own tools and permissions for local execution. DeepSeek Harness tools are available through the MCP server named "dsh"; if they are not immediately visible, use this CLI's tool-search or MCP discovery capability to activate them. Use the dsh tools for reminders, scheduled tasks, and questions to the user instead of any scheduler or user-question mechanism built into this CLI. The DeepSeek Harness system prompt is not forwarded through this bridge. Your user-facing text and thinking are streamed back into the Harness session.\n[/DeepSeek Harness bridge]`
}

async function oneShotBlocks(options: GenerateOptions, images: boolean, attachments: AcpAdapterHost['attachments']) {
  const parts: AcpContentBlock[] = []
  if (options.system?.trim()) parts.push(acpText('System:\n' + options.system.trim()))
  for (const message of options.messages) {
    const role = message.role.charAt(0).toUpperCase() + message.role.slice(1)
    parts.push(acpText(role + ':\n'), ...await promptBlocks(message, images, attachments, options.signal))
  }
  return parts
}

function flattenConfigOptions(options: readonly SessionConfigOption[] | null | undefined): SessionConfigOption[] {
  return [...(options ?? [])]
}

function selectOptions(option: SessionConfigOption): Array<{ value: string; name: string; description?: string }> {
  if (option.type !== 'select') return []
  const flattened: Array<{ value: string; name: string; description?: string }> = []
  for (const entry of option.options) {
    if ('options' in entry) {
      for (const child of entry.options) flattened.push({ value: child.value, name: child.name, description: child.description ?? undefined })
    } else flattened.push({ value: entry.value, name: entry.name, description: entry.description ?? undefined })
  }
  return flattened
}

function modelOptions(configOptions: readonly SessionConfigOption[] | null | undefined): Array<{ value: string; name: string; description?: string }> {
  const option = flattenConfigOptions(configOptions).find(item => item.category === 'model' && item.type === 'select')
  if (!option) return []
  const seen = new Set<string>(['default'])
  return selectOptions(option).filter(item => {
    if (seen.has(item.value)) return false
    seen.add(item.value)
    return true
  })
}

function thoughtOption(configOptions: readonly SessionConfigOption[] | null | undefined): SessionConfigOption | undefined {
  return flattenConfigOptions(configOptions).find(item => item.category === 'thought_level' && item.type === 'select')
}

function modelConfigOption(configOptions: readonly SessionConfigOption[] | null | undefined): SessionConfigOption | undefined {
  return flattenConfigOptions(configOptions).find(item => item.category === 'model' && item.type === 'select')
}

function contentText(content: AcpContentBlock): string {
  if (content.type === 'text') return content.text
  if (content.type === 'image') return '[image]'
  if (content.type === 'audio') return '[audio]'
  if (content.type === 'resource_link') return `[resource: ${content.name ?? content.uri}]`
  return '[resource]'
}

function messageKey(message: GenerateOptions['messages'][number], index: number): string {
  const durable = message as { id?: unknown }
  if (typeof durable.id === 'string' && durable.id) return durable.id
  return `anonymous:${index}:${textOf(message.content).length}:${textOf(message.content).slice(0, 80)}`
}

function acpText(text: string): AcpContentBlock { return { type: 'text', text } }

async function promptBlocks(message: GenerateOptions['messages'][number], imageCapable: boolean, attachments: AcpAdapterHost['attachments'], signal?: AbortSignal): Promise<AcpContentBlock[]> {
  const output: AcpContentBlock[] = []
  for (const block of message.content) {
    if (block.type === 'text' && block.text.trim()) output.push(acpText(block.text))
    else if (block.type === 'tool-call') output.push(acpText('[Tool call: ' + block.name + ' ' + block.arguments + ']'))
    else if (block.type === 'image') {
      let sent = false
      if (imageCapable && attachments?.readImage) {
        try {
          const image = await attachments.readImage(block.attachment, signal)
          output.push({ type: 'image', data: Buffer.from(image.data).toString('base64'), mimeType: image.ref.mediaType })
          sent = true
        } catch { /* fall through to a textual placeholder */ }
      }
      if (!sent) output.push(acpText(`[Image attached: ${block.attachment.name ?? block.attachment.attachmentId}; ${block.attachment.mediaType}, ${block.attachment.bytes} bytes]`))
    } else if (block.type === 'file') output.push(acpText(`[File attached: ${block.attachment.name}; ${block.attachment.bytes} bytes]`))
  }
  if (!output.length) {
    const text = textOf(message.content)
    if (text) output.push(acpText(text))
  }
  return output.length ? output : [acpText('[empty message]')]
}

interface RenderState {
  channel: Channel<StreamChunk>
  nextIndex: number
  open?: { index: number; kind: 'text' | 'reasoning'; text: string }
}

function closeBlock(state: RenderState): void {
  if (!state.open) return
  const block: ContentBlock = state.open.kind === 'text'
    ? { type: 'text', text: state.open.text }
    : { type: 'reasoning', text: state.open.text }
  state.channel.push({ type: 'block-end', index: state.open.index, block })
  state.open = undefined
}

function appendRendered(state: RenderState, kind: 'text' | 'reasoning', text: string): void {
  if (!text) return
  if (!state.open || state.open.kind !== kind) {
    closeBlock(state)
    const index = state.nextIndex++
    state.open = { index, kind, text: '' }
    state.channel.push({ type: 'block-start', index, blockType: kind })
  }
  state.open.text += text
  state.channel.push({ type: kind === 'text' ? 'text-delta' : 'reasoning-delta', index: state.open.index, text } as StreamChunk)
}

function toolLine(update: Extract<SessionNotification['update'], { sessionUpdate: 'tool_call' | 'tool_call_update' }>): string {
  const title = 'title' in update && typeof update.title === 'string' ? update.title : ('name' in update && typeof update.name === 'string' ? update.name : 'tool call')
  const status = 'status' in update && typeof update.status === 'string' ? update.status : 'updated'
  return `\n[tool] ${title} — ${status}`
}

function renderAcpUpdate(state: RenderState, notification: SessionNotification): void {
  const update = notification.update
  if (update.sessionUpdate === 'agent_message_chunk') appendRendered(state, 'text', contentText(update.content))
  else if (update.sessionUpdate === 'agent_thought_chunk') appendRendered(state, 'reasoning', contentText(update.content))
  else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') appendRendered(state, 'reasoning', toolLine(update))
  else if (update.sessionUpdate === 'plan') {
    const entries = update.entries.map(entry => `- ${entry.content}${entry.status ? ` (${entry.status})` : ''}`).join('\n')
    appendRendered(state, 'reasoning', `\n[plan]\n${entries}`)
  }
}

function finishForStop(stopReason: string, aborted: boolean): StreamChunk {
  if (aborted || stopReason === 'cancelled') return { type: 'finish', reason: { kind: 'aborted', failure: failure('The ACP prompt was cancelled.', 'ABORTED') } }
  if (stopReason === 'max_tokens' || stopReason === 'max_turn_requests') return { type: 'finish', reason: { kind: 'max-tokens' } }
  if (stopReason === 'refusal') return { type: 'finish', reason: { kind: 'error', failure: failure('The ACP agent refused the prompt.', 'REFUSAL') } }
  return { type: 'finish', reason: { kind: 'stop' } }
}

interface CatalogState {
  configOptions?: SessionConfigOption[] | null
  image: boolean
}

class TrackingStreamChannel extends Channel<StreamChunk> {
  private readonly openBlocks = new Map<number, { kind: 'text' | 'reasoning'; text: string }>()

  override push(chunk: StreamChunk): void {
    if (chunk.type === 'block-start' && (chunk.blockType === 'text' || chunk.blockType === 'reasoning')) this.openBlocks.set(chunk.index, { kind: chunk.blockType, text: '' })
    else if ((chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') && this.openBlocks.has(chunk.index)) this.openBlocks.get(chunk.index)!.text += chunk.text
    else if (chunk.type === 'block-end') this.openBlocks.delete(chunk.index)
    super.push(chunk)
  }

  finishOpenBlocks(): void {
    for (const [index, block] of [...this.openBlocks]) {
      this.push({ type: 'block-end', index, block: { type: block.kind, text: block.text } })
    }
  }
}

interface SuspendedMcpCall {
  id: ToolCallId
  name: string
  args: unknown
  emitted: boolean
  resolve: (result: McpToolResult | Promise<McpToolResult>) => void
  reject: (error: Error) => void
}

type Worker = Awaited<ReturnType<AcpEngine['openPersistent']>>['worker']

// Start a fresh native session when settings change. A loaded session may
// report a previous override as its current value, hiding the CLI default.
function sessionRevision(engine: AcpEngine, options: GenerateOptions, sandbox: SandboxModeName, approval?: string): string {
  return JSON.stringify([routeRevision(engine.definition(options.provider)), options.model || 'default',
    options.reasoningEffort, sandbox, approval])
}

async function configure(worker: Worker, opened: OpenedAcpSession, options: GenerateOptions): Promise<void> {
  const id = opened.acpSessionId
  const model = options.model || 'default'
  const config = modelConfigOption(opened.configOptions)
  if (config && (model !== 'default' || selectOptions(config).some(option => option.value === model))) {
    await worker.setConfigOption(id, config.id, model)
  } else if (model !== 'default') await worker.notifyModel(id, model)
  options.signal?.throwIfAborted()
  if (options.reasoningEffort) {
    const thought = thoughtOption(worker.session(id)?.configOptions ?? opened.configOptions)
    if (!thought) throw new AcpProcessError('The ACP agent does not support reasoning effort.')
    await worker.setConfigOption(id, thought.id, String(options.reasoningEffort))
  }
}

function inputsAfter(messages: GenerateOptions['messages'], delivered: string[]) {
  const seen = new Set(delivered)
  const entries = messages.map((message, index) => ({ message, index, id: messageKey(message, index) }))
    .filter(entry => isHumanUserMessage(entry.message))
  const boundary = entries.reduce((last, entry, i) => seen.has(entry.id) ? i : last, -1)
  if (boundary >= 0) return entries.slice(boundary + 1)
  // On initial attachment, only the trailing requests are new. Older
  // questions and answers belong to the bounded context replay.
  const lastAnswer = messages.map(message => message.role).lastIndexOf('assistant')
  const fresh = entries.filter(entry => entry.index > lastAnswer)
  return fresh.length ? fresh : entries.slice(-1)
}

interface ActiveTurn {
  worker: Worker
  approval: AbortController
  settled?: boolean
  key: string
  route: string
  acpSessionId: string
  promptPromise: Promise<PromptResponse>
  render?: RenderState
  pending: Map<string, SuspendedMcpCall>
  batch: SuspendedMcpCall[]
  batchTimer?: ReturnType<typeof setTimeout>
  acceptingCalls: boolean
  suspended: boolean
  suspendedUpdates: SessionNotification[]
  stopWaiting?: () => void
  cancelled: boolean
  suspension: Promise<void>
  resolveSuspension?: () => void
  sentKeys: string[]
  stored: StoredAcpSession
}

function newSuspension(turn: Pick<ActiveTurn, 'suspension' | 'resolveSuspension'>): void {
  turn.suspension = new Promise<void>(resolve => { turn.resolveSuspension = resolve })
}

function unavailableResult(reason = 'tool result unavailable'): McpToolResult {
  return { content: [{ type: 'text', text: `Error: ${reason}` }], isError: true }
}

function stdioForwarderPath(): string {
  const built = fileURLToPath(new URL('./mcp-stdio-forwarder.js', import.meta.url))
  if (existsSync(built)) return built
  return fileURLToPath(new URL('./mcp-stdio-forwarder.mjs', import.meta.url))
}

export class AcpLlmAdapter extends LlmAdapter {
  private readonly catalogs = new Map<string, { revision: string; promise: Promise<CatalogState> }>()
  private readonly running = new Set<string>()
  private readonly owners = new Map<string, { worker: Worker; id: string }>()
  private disposed = false
  private readonly cancelling = new Map<string, Promise<void>>()
  private readonly turns = new Map<string, ActiveTurn>()

  constructor(
    readonly engine: AcpEngine,
    readonly host: AcpAdapterHost,
    readonly store: AcpSessionStore,
    readonly logger?: PluginLogger,
    readonly mcp?: DshMcpBridgeServer,
    readonly statusHooks?: { authError(route: string): void; success(route: string): void },
  ) { super() }

  providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: this.engine.definition(provider).name }
  }

  override providerRetryPolicy(): ResolvedRetryPolicy { return RETRY_POLICY }

  private catalog(provider: string): Promise<CatalogState> {
    const revision = routeRevision(this.engine.definition(provider))
    const cached = this.catalogs.get(provider)
    if (cached?.revision === revision) return cached.promise
    const promise = (async (): Promise<CatalogState> => {
      const cwd = this.host.workingDirectory.defaultDirectory ?? process.cwd()
      const probe = await this.engine.describe(provider, cwd)
      return {
        configOptions: probe.configOptions,
        image: probe.capabilities?.promptCapabilities?.image === true,
      }
    })().catch(error => {
      if (this.catalogs.get(provider)?.promise === promise) this.catalogs.delete(provider)
      throw error
    })
    this.catalogs.set(provider, { revision, promise })
    return promise
  }

  async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const catalog = await this.catalog(provider)
    const image = catalog.image ? (['text', 'image'] as const) : (['text'] as const)
    return [
      { provider, id: 'default', name: 'CLI default', inputModalities: image },
      ...modelOptions(catalog.configOptions).map(option => ({ provider, id: option.value, name: option.name, description: option.description, inputModalities: image })),
    ]
  }

  async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    const catalog = await this.catalog(provider)
    const listed = modelOptions(catalog.configOptions).find(option => option.value === model)
    const thought = thoughtOption(catalog.configOptions)
    const efforts = thought ? selectOptions(thought).map(option => ({ id: option.value as never, name: option.name, description: option.description })) : []
    return {
      provider,
      id: model,
      name: model === 'default' ? 'CLI default' : listed?.name ?? model,
      description: listed?.description,
      inputModalities: catalog.image ? ['text', 'image'] : ['text'],
      reasoning: efforts.length ? { efforts } : undefined,
    }
  }

  stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const channel = new TrackingStreamChannel()
    const controller = new AbortController()
    const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
    // DSH marks the original options object, before any copies for cancellation.
    const producer = this.run({ ...options, signal }, channel, isAgentLoopRequest(options)).catch(error => {
      if (options.signal?.aborted) {
        channel.finishOpenBlocks()
        channel.push(finishForStop('cancelled', true))
        channel.end()
        return
      }
      const mapped = acpLlmError(error, 'ACP request failed')
      if (mapped.code === 'ACCOUNT_SIGN_IN_REQUIRED') this.statusHooks?.authError(options.provider)
      channel.finishOpenBlocks()
      channel.error(mapped)
    })
    return streamWithCleanup(channel, controller, producer)
  }

  private async run(options: GenerateOptions, channel: TrackingStreamChannel, agentLoop: boolean): Promise<void> {
    if (this.disposed) throw new AcpProcessError('The ACP adapter is closed.')
    const auxiliary = options.purpose || !options.sessionId || !agentLoop
    if (auxiliary) options.signal?.throwIfAborted()
    if (options.purpose === 'session-title') {
      const titleState: RenderState = { channel, nextIndex: 0 }
      appendRendered(titleState, 'text', localTitle(options))
      closeBlock(titleState)
      channel.push({ type: 'finish', reason: { kind: 'stop' } })
      channel.end()
      return
    }
    if (auxiliary) await this.runOneShot(options, channel)
    else {
      const key = String(options.sessionId)
      if (this.running.has(key)) throw new AcpProcessError('An ACP request for this session is already in progress.')
      this.running.add(key)
      try { await this.runPersistent(options, channel) } finally { this.running.delete(key) }
    }
  }

  private async runOneShot(options: GenerateOptions, channel: TrackingStreamChannel): Promise<void> {
    const state: RenderState = { channel, nextIndex: 0 }
    const cwd = this.host.workingDirectory.defaultDirectory ?? process.cwd()
    const response = await untilAbort(this.engine.promptOneShot(options.provider, cwd,
      images => oneShotBlocks(options, images, this.host.attachments),
      notification => renderAcpUpdate(state, notification),
      (worker, session) => this.configureSession(worker, session, options, 'read-only'), options.signal), options.signal)
    closeBlock(state)
    channel.push(finishForStop(response.stopReason, options.signal?.aborted === true))
    channel.end()
  }

  private async configureSession(worker: Worker, opened: OpenedAcpSession, options: GenerateOptions, sandbox: SandboxModeName) {
    const modes = opened.modes
    const mode = selectMode(modes, sandbox)
    const changed = mode && await worker.setMode(opened.acpSessionId, mode)
    const current = modes?.currentModeId ?? ''
    if (!changed && sandbox !== 'danger-full-access'
      && isBypassMode(current, modes?.availableModes.find(item => item.id === current)?.name)) {
      throw new AcpProcessError('Cannot safely leave the ACP permission bypass mode.')
    }
    options.signal?.throwIfAborted()
    await configure(worker, opened, options)
  }

  private sessionAgent(options: GenerateOptions): { agent: unknown; cwd: string; sandbox: SandboxModeName; approval?: 'ask' | 'never' } {
    const sessionId = String(options.sessionId)
    const agent = this.host.agents.get(sessionId)
    if (!agent) throw LlmError.fromFailure(failure(`No live DeepSeek Harness agent was found for session ${sessionId}; the ACP request cannot continue safely.`, ACP_NO_AGENT_FAILURE))
    const session = (agent as { session?: unknown }).session ?? agent
    const cwd = this.host.workingDirectory.get(session) || this.host.workingDirectory.defaultDirectory
    if (!cwd) throw LlmError.fromFailure(failure(`No working directory is available for session ${sessionId}.`, ACP_NO_AGENT_FAILURE))
    const preset = this.host.permissionPresets.resolve(this.host.permissionPresets.current(session))
    return { agent, cwd, sandbox: preset.sandbox, approval: preset.approval }
  }

  private async runPersistent(options: GenerateOptions, channel: TrackingStreamChannel): Promise<void> {
    const key = String(options.sessionId)
    await this.cancelling.get(key)
    const existing = this.turns.get(key)
    if (existing) {
      existing.stopWaiting?.()
      try {
        options.signal?.throwIfAborted()
        const { agent, cwd, sandbox, approval } = this.sessionAgent(options)
        const results = this.matchingToolResults(existing, options.messages)
        const live = existing.worker.session(existing.acpSessionId)
        const fresh = inputsAfter(options.messages, [...existing.stored.deliveredMessageIds, ...existing.sentKeys])
        if (fresh.length && results.size) {
          for (const [id, result] of results) {
            existing.pending.get(id)?.resolve(this.toolResultMessageToMcp(result, options.signal))
            existing.pending.delete(id)
          }
        }
        if (!fresh.length && (!live || existing.worker.isClosed || existing.route !== options.provider || cwd !== existing.stored.cwd
          || existing.stored.revision !== sessionRevision(this.engine, options, sandbox, approval))) {
          throw new AcpProcessError('ACP settings changed while a tool was running. Start a new request.')
        }
        if (live && !existing.worker.isClosed && existing.route === options.provider && cwd === existing.stored.cwd
          && existing.stored.revision === sessionRevision(this.engine, options, sandbox, approval)
          && results.size && !fresh.length) {
          live.permission = permissionHandler({ approval: this.host.approval, agent, signal: existing.approval.signal, readOnly: sandbox === 'read-only' })
          return this.resumeTurn(existing, results, options, channel)
        }
      } catch (error) {
        await this.abandonTurn(existing, 'The previous ACP request cannot be resumed.')
        throw error
      }
      await this.abandonTurn(existing, 'A new Harness request replaced the suspended prompt.')
    }
    options.signal?.throwIfAborted()
    await this.startTurn(options, channel)
  }

  private mcpServers(endpoint: { url: string; token: string } | undefined): ((worker: { capabilities?: { mcpCapabilities?: { http?: boolean } } }) => AcpMcpServer[]) {
    return worker => {
      if (!endpoint) return []
      if (worker.capabilities?.mcpCapabilities?.http === true) {
        return [{ type: 'http', name: 'dsh', url: endpoint.url, headers: [{ name: 'Authorization', value: `Bearer ${endpoint.token}` }] }]
      }
      return [{
        name: 'dsh',
        command: process.execPath,
        args: [stdioForwarderPath()],
        env: [
          { name: 'ELECTRON_RUN_AS_NODE', value: '1' },
          { name: 'DSH_MCP_URL', value: endpoint.url },
          { name: 'DSH_MCP_TOKEN', value: endpoint.token },
        ],
      }]
    }
  }

  private updateMcpTools(key: string, tools: readonly ToolSchema[] | undefined): void {
    if (!this.mcp) return
    const bridged = bridgeableTools(tools)
    if (tools?.length === 1 && tools[0]?.name === 'run_code') this.logger?.debug('acp.mcp.ptc', 'PTC-only tool catalog is not exposed to the ACP CLI.')
    this.mcp.updateTools(key, bridged)
  }

  private async startTurn(options: GenerateOptions, channel: TrackingStreamChannel): Promise<void> {
    const { agent, cwd, sandbox, approval } = this.sessionAgent(options)
    const key = String(options.sessionId)
    const prior = await this.store.get(key)
    options.signal?.throwIfAborted()
    const revision = sessionRevision(this.engine, options, sandbox, approval)
    const outstanding = inputsAfter(options.messages, prior?.deliveredMessageIds ?? [])
    const lastAnswer = options.messages.map(message => message.role).lastIndexOf('assistant')
    const retry = !outstanding.length || outstanding[0].index < lastAnswer
    const compatible = !retry && prior?.version === 1 && prior.route === options.provider && prior.revision === revision && prior.cwd === cwd
    const stored: StoredAcpSession = {
      version: 1, route: options.provider, cwd, revision,
      acpSessionId: compatible ? prior.acpSessionId : undefined,
      deliveredMessageIds: retry ? [] : [...(prior?.deliveredMessageIds ?? [])],
    }
    const previous = this.owners.get(key)
    if (previous && (previous.worker.isClosed || previous.id !== stored.acpSessionId)) await previous.worker.closeSession(previous.id)
    const initialRender: RenderState = { channel, nextIndex:0 }
    let turn!: ActiveTurn
    const approvalLifetime = new AbortController()
    const handler = permissionHandler({
      approval: this.host.approval, agent, signal: approvalLifetime.signal, readOnly: sandbox === 'read-only',
    })
    const endpoint = this.mcp ? await this.mcp.endpoint(key) : undefined
    this.updateMcpTools(key, options.tools)
    const opened = await untilAbort(this.engine.openPersistent(options.provider, cwd, stored.acpSessionId, {
      update: notification => {
        if (turn) {
          if (!turn.acceptingCalls) return
          if (turn.render) renderAcpUpdate(turn.render, notification)
          else if (turn.suspended) turn.suspendedUpdates.push(notification)
          return
        }
        renderAcpUpdate(initialRender, notification)
      },
      permission: async params => handler(params),
    }, this.mcpServers(endpoint), 0, key), options.signal, late => {
      late.releaseSetup?.()
      return late.worker.closeSession(late.acpSessionId)
    }).catch(error => {
      approvalLifetime.abort()
      if (endpoint) this.mcp?.release(key, endpoint.token)
      throw error
    })
    const { worker, acpSessionId } = opened
    try {
      const live = worker.session(acpSessionId)
      if (!live || this.disposed || worker.isClosed) throw new AcpProcessError('ACP session closed during setup.')
      const owner = { worker, id: acpSessionId }
      this.owners.set(key, owner)
      live.releaseBridge = () => {
        if (this.owners.get(key) !== owner) return
        this.owners.delete(key)
        if (endpoint) this.mcp?.release(key, endpoint.token)
      }
      options.signal?.throwIfAborted()
      await untilAbort(this.configureSession(worker, opened, options, modeSelectionSandbox({ sandbox, approval })), options.signal)
      stored.acpSessionId = acpSessionId

      const currentEntries = inputsAfter(options.messages, stored.deliveredMessageIds)
      if (!currentEntries.length) throw LlmError.fromFailure(failure('The ACP request contained no new message.', 'EMPTY_RESPONSE'))
      const currentIndex = currentEntries[currentEntries.length - 1].index
      const prompt: AcpContentBlock[] = []
      if (!opened.recovered) {
        prompt.push(acpText(bridgeHeader(cwd)))
        const replay = replayHeader(options.messages.slice(0, currentEntries[0].index))
        if (replay) prompt.push(acpText(replay))
      }
      for (const entry of currentEntries) prompt.push(...await promptBlocks(entry.message, worker.capabilities?.promptCapabilities?.image === true, this.host.attachments, options.signal))
      const sentKeys = options.messages
        .map((message, index) => ({ message, index }))
        .filter(entry => entry.index <= currentIndex && isHumanUserMessage(entry.message))
        .map(entry => messageKey(entry.message, entry.index))

      options.signal?.throwIfAborted()
      if (this.disposed || worker.isClosed) throw new AcpProcessError('ACP session closed before the prompt.')
      const turnBase = {
        worker, approval: approvalLifetime,
        key,
        route: options.provider,
        acpSessionId: opened.acpSessionId,
        render: initialRender,
        pending: new Map<string, SuspendedMcpCall>(),
        batch: [],
        acceptingCalls: true,
        suspended: false,
        suspendedUpdates: [],
        cancelled: false,
        sentKeys,
        stored,
        suspension: Promise.resolve(),
        resolveSuspension: undefined,
      }
      turn = turnBase as unknown as ActiveTurn
      newSuspension(turn)
      const promptPromise = worker.prompt(acpSessionId, prompt)
      turn.promptPromise = promptPromise
      const settled = () => { turn.settled = true; turn.acceptingCalls = false; turn.approval.abort() }
      void promptPromise.then(settled, settled)
      this.turns.set(key, turn)
      await this.waitTurn(turn, initialRender, options)
    } catch (error) {
      if (!turn) {
        approvalLifetime.abort()
        await worker.closeSession(acpSessionId)
        if (endpoint) this.mcp?.release(key, endpoint.token)
        stored.acpSessionId = undefined
        await this.store.put(key, stored)
      }
      throw error
    } finally {
      opened.releaseSetup?.()
    }
  }

  private async resumeTurn(turn: ActiveTurn, results: Map<string, ConversationMessage>, options: GenerateOptions, channel: TrackingStreamChannel): Promise<void> {
    this.updateMcpTools(turn.key, options.tools)
    const state: RenderState = { channel, nextIndex: 0 }
    turn.render = state
    for (const cached of turn.suspendedUpdates.splice(0)) renderAcpUpdate(state, cached)
    newSuspension(turn)
    turn.suspended = false
    for (const [id, call] of [...turn.pending]) {
      if (!call.emitted) continue
      const message = results.get(id)
      if (message) call.resolve(this.toolResultMessageToMcp(message, options.signal))
      else call.resolve(unavailableResult())
      turn.pending.delete(id)
    }
    const allowed = new Set(bridgeableTools(options.tools).map(tool => tool.name))
    turn.batch = turn.batch.filter(call => {
      if (allowed.has(call.name)) return true
      call.resolve(unavailableResult('Tool removed from this request.'))
      turn.pending.delete(String(call.id))
      return false
    })
    if (turn.batch.length && !turn.settled) this.suspendBatch(turn)
    await this.waitTurn(turn, state, options)
  }

  private finishTurn(turn: ActiveTurn, reason: string): void {
    if (this.turns.get(turn.key) === turn) this.turns.delete(turn.key)
    turn.stopWaiting?.()
    turn.approval.abort()
    turn.acceptingCalls = false
    this.failPending(turn, reason)
    turn.render = undefined
    turn.suspendedUpdates.length = 0
  }

  private async discard(turn: ActiveTurn): Promise<void> {
    turn.stored.acpSessionId = undefined
    await turn.worker.closeSession(turn.acpSessionId)
    if (!this.disposed) {
      // A cancelled prompt is historical context for subsequent inputs.
      // Failed setup and failed requests must remain retryable.
      if (turn.cancelled) await this.commitDelivered(turn)
      else await this.store.put(turn.key, turn.stored)
    }
  }

  private async waitTurn(turn: ActiveTurn, state: RenderState, options: GenerateOptions): Promise<void> {
    const signal = options.signal
    let timer: ReturnType<typeof setTimeout> | undefined
    let expire!: () => void
    const deadline = new Promise<void>(resolve => { expire = resolve })
    const abort = (): void => {
      if (turn.cancelled) return
      turn.cancelled = true
      turn.approval.abort()
      turn.acceptingCalls = false
      void turn.worker.cancel(turn.acpSessionId)
      this.failPending(turn, 'The Harness turn was cancelled.')
      timer = setTimeout(expire, 3000)
    }
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
    try {
      const outcome = await Promise.race([
        turn.promptPromise.then(response => ({ type: 'response' as const, response })),
        turn.suspension.then(() => ({ type: 'suspended' as const })),
        deadline.then(() => ({ type: 'cancelled' as const })),
      ])
      if (outcome.type === 'suspended' && !turn.cancelled) {
        const stop = () => {
          if (this.turns.get(turn.key) !== turn) return
          const closing = this.abandonTurn(turn, 'Suspended request cancelled.').catch(error => {
            this.logger?.warn('acp.cancel', 'Unable to close suspended request.', error)
          }).finally(() => this.cancelling.delete(turn.key))
          this.cancelling.set(turn.key, closing)
        }
        const timeout = setTimeout(stop, 30 * 60_000)
        timeout.unref?.()
        signal?.addEventListener('abort', stop, { once: true })
        turn.stopWaiting = () => {
          clearTimeout(timeout)
          signal?.removeEventListener('abort', stop)
          turn.stopWaiting = undefined
        }
        return
      }
      this.finishTurn(turn, 'The ACP prompt ended.')
      closeBlock(state)
      if (turn.cancelled || outcome.type !== 'response' || outcome.response.stopReason === 'cancelled') {
        await this.discard(turn)
        state.channel.push(finishForStop('cancelled', true))
      } else {
        await this.commitDelivered(turn)
        this.statusHooks?.success(turn.route)
        state.channel.push(finishForStop(outcome.response.stopReason, false))
      }
      state.channel.end()
    } catch (error) {
      this.finishTurn(turn, 'The ACP prompt failed.')
      await this.discard(turn)
      if (!turn.cancelled) throw error
      closeBlock(state)
      state.channel.push(finishForStop('cancelled', true))
      state.channel.end()
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
  }

  private async commitDelivered(turn: ActiveTurn): Promise<void> {
    const delivered = new Set(turn.stored.deliveredMessageIds)
    for (const key of turn.sentKeys) delivered.add(key)
    const next = { ...turn.stored, deliveredMessageIds: [...delivered].slice(-100) }
    await this.store.put(turn.key, next)
    turn.stored = next
  }

  private failPending(turn: ActiveTurn, reason: string): void {
    if (turn.batchTimer) clearTimeout(turn.batchTimer)
    turn.batchTimer = undefined
    for (const call of [...turn.pending.values(), ...turn.batch.filter(call => !turn.pending.has(String(call.id)))]) {
      call.resolve(unavailableResult(reason))
    }
    turn.pending.clear()
    turn.batch.length = 0
  }

  private suspendBatch(turn: ActiveTurn): void {
    turn.batchTimer = undefined
    if (!turn.acceptingCalls || turn.cancelled || this.turns.get(turn.key) !== turn) return
    const calls = turn.batch.splice(0)
    if (!calls.length) return
    const state = turn.render
    if (!state) {
      for (const call of calls) {
        call.resolve(unavailableResult('no active Harness model stream'))
        turn.pending.delete(String(call.id))
      }
      return
    }
    turn.suspended = true
    closeBlock(state)
    for (const call of calls) {
      const index = state.nextIndex++
      const argumentsText = JSON.stringify(call.args ?? {})
      call.emitted = true
      state.channel.push({ type: 'block-start', index, blockType: 'tool-call' })
      state.channel.push({ type: 'tool-call-delta', index, id: call.id, name: call.name, argumentsDelta: argumentsText })
      state.channel.push({ type: 'block-end', index, block: { type: 'tool-call', id: call.id, name: call.name, arguments: argumentsText } })
    }
    state.channel.push({ type: 'finish', reason: { kind: 'tool-calls' } })
    state.channel.end()
    turn.render = undefined
    turn.resolveSuspension?.()
  }

  async handleMcpCall(sessionId: string, name: string, args: unknown): Promise<McpToolResult> {
    const turn = this.turns.get(sessionId)
    if (!turn || !turn.acceptingCalls || turn.cancelled) {
      throw new Error('No active DeepSeek Harness model stream can accept this MCP tool call.')
    }
    return await new Promise<McpToolResult>((resolve, reject) => {
      const call: SuspendedMcpCall = {
        id: ToolCallId(`acp-mcp-${randomUUID()}`),
        name,
        args,
        resolve,
        reject,
        emitted: false,
      }
      turn.pending.set(String(call.id), call)
      turn.batch.push(call)
      if (!turn.batchTimer && turn.render && !turn.suspended) {
        turn.batchTimer = setTimeout(() => this.suspendBatch(turn), 8)
      }
    })
  }

  private matchingToolResults(turn: ActiveTurn, messages: GenerateOptions['messages']): Map<string, ConversationMessage> {
    const results = new Map<string, ConversationMessage>()
    for (const message of messages) {
      if (message.role !== 'tool') continue
      const value = message as { toolCallId?: unknown; source?: { kind?: unknown; callId?: unknown } }
      const callId = typeof value.toolCallId === 'string'
        ? value.toolCallId
        : value.source?.kind === 'tool' && typeof value.source.callId === 'string' ? value.source.callId : undefined
      if (callId && turn.pending.has(callId)) results.set(callId, message)
    }
    return results
  }

  private async toolResultMessageToMcp(message: ConversationMessage, signal?: AbortSignal): Promise<McpToolResult> {
    const content: McpToolResult['content'] = []
    for (const block of message.content) {
      if (block.type === 'text') content.push({ type: 'text', text: block.text })
      else if (block.type === 'reasoning') content.push({ type: 'text', text: block.text })
      else if (block.type === 'image') {
        try {
          const image = await this.host.attachments?.readImage(block.attachment, signal)
          if (image) content.push({ type: 'image', data: Buffer.from(image.data).toString('base64'), mimeType: image.ref.mediaType })
          else content.push({ type: 'text', text: `[Image result unavailable: ${block.attachment.name ?? block.attachment.attachmentId}]` })
        } catch {
          content.push({ type: 'text', text: `[Image result unavailable: ${block.attachment.name ?? block.attachment.attachmentId}]` })
        }
      } else if (block.type === 'file') content.push({ type: 'text', text: `[File result: ${block.attachment.name}]` })
      else if (block.type === 'tool-call') content.push({ type: 'text', text: `[Nested tool call: ${block.name} ${block.arguments}]` })
    }
    if (!content.length) content.push({ type: 'text', text: '' })
    return { content, ...(message as { isError?: boolean }).isError === true ? { isError: true } : {} }
  }

  private async abandonTurn(turn: ActiveTurn, reason: string): Promise<void> {
    turn.cancelled = true
    this.finishTurn(turn, reason)
    void turn.worker.cancel(turn.acpSessionId)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        turn.promptPromise.catch(() => {}),
        new Promise<void>(resolve => { timer = setTimeout(resolve, 3000) }),
      ])
    } finally {
      clearTimeout(timer)
      await this.discard(turn)
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    await Promise.all(this.cancelling.values())
    await Promise.all([...this.turns.values()].map(turn => this.abandonTurn(turn, 'the ACP plugin is being disposed')))
  }
}
