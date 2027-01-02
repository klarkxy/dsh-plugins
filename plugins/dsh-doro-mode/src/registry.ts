/**
 * Custom DSH root tool registry (`DoroToolRegistry`) mounted inside `preset-doro`.
 *
 * Exposes a single `run_code` entry backed by `ctx.doroMode` (`doro mcp`),
 * routes every bridged DSH official tool and installed plugin call through
 * DSH's native `ToolExecutionPipeline` (preserving approvals, guards, timeouts,
 * `tool/ptc-dispatch` nested call trees, `concludesTurn`, and image attachments),
 * and contributes only pure `doro mode` usage instructions without dumping tool
 * names or schemas into the system prompt.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage, HarnessError, type ContentBlock, type ToolCallId, type ToolSchema } from '@deepseek-ai/dsh-llm'
import type { SandboxExecutionPolicy } from '@deepseek-ai/dsh-sandbox'
import { scopeTarget, type ScopeKey } from '@deepseek-ai/dsh-scope'
import {
  defineTool,
  projectToolSchema,
  RUN_CODE_NAME,
  TOOL_ABORTED,
  ToolArgsError,
  type ToolDefinition,
  type ToolExecutionResult,
  type ToolRegistry,
  type ToolRunContext,
  type ToolStep,
} from '@deepseek-ai/dsh-tools'
import { ToolEntries, ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type { DoroRunCodeReceipt } from './contracts.ts'
import type { LoopbackMcpCallResult, LoopbackMcpTool } from './loopback-bridge.ts'
import type { DoroModeService } from './service.ts'

export const name = 'doro-tool-registry'
export const inject = ['tools', 'systemPrompt', 'doroMode'] as const

const DEFAULT_MAX_PARALLEL_SUB_CALLS = 10
const DEFAULT_MAX_SUB_CALLS_PER_MINUTE = 1024

/**
 * Pure doro mode system prompt guidance — intentionally omits tool names and schemas
 * so capabilities are discovered on demand inside the persistent JS window.
 */
export const DORO_ONLY_INSTRUCTION = [
  '`run_code` is the only tool you can call directly — calling any other tool name directly fails.',
  'You are running in Doro mode, backed by a persistent JavaScript window (`doro mode`).',
  'All DeepSeek Harness official tools, MCP integrations, and installed plugins are mounted inside the window as the downstream MCP server `dsh` (`require("mcp/dsh")`).',
  '',
  'How to work inside the window:',
  '- Discover available capabilities on demand with `help()`, `help.search(query)`, `dir()`, `require.available()`, and `await require("mcp/dsh").tools()`.',
  '- Invoke any DSH tool or plugin with `await require("mcp/dsh").call(toolName, args)` (standard JavaScript with CommonJS `require()`, top-level `await`, `return`, or a final expression value; do not write TypeScript syntax).',
  '- Batch parallel reads/queries with `Promise.all(...)`, keep intermediate data in window variables, and return compact summaries.',
  '- Omitting `session` reuses this conversation\'s persistent named window across turns (preserving variables and numbered results `_` / `_n`); pass `session: "new"` for an isolated window.',
  '- On `status: "session_archived"` (two-beat cold archive wake-up), your code did not run: inspect `session.archive()` / `session.history()`, restore selected JSON bindings with `await session.restore([...])`, and never replay side-effectful writes blindly.',
  '- On `timeout` or `interrupted`, check `state_partial`, `notice`, and `session_closed` before continuing. On `preview: true` or `truncated: true`, inspect or slice the full live value via `_n` or a named variable in the next turn.',
].join('\n')

const RUN_CODE_TOOL_DESCRIPTION = [
  'Execute JavaScript in a persistent doro mode window.',
  'Takes required `code` (JavaScript source) and `description` (concise 5-10 word summary shown in the UI), plus optional `session`, `inputs`, and `timeout_ms`.',
  'Omit `session` to reuse this conversation\'s persistent window, or pass `session: "new"` for an isolated window.',
  'Discover and call all DSH official tools and installed plugins inside the window via `help()`, `help.search(query)`, and `require("mcp/dsh")`.',
].join(' ')

const RUN_CODE_DESCRIPTION_PARAM =
  'Clear, concise summary of what this script does in active voice, 5-10 words (shown in the UI).'

export class DoroRunFailedError extends HarnessError {
  constructor(message: string, code = 'DORO_RUN_FAILED') {
    super(message, code)
    this.name = 'DoroRunFailedError'
  }
}

export interface DoroToolRegistryOptions {
  readonly maxParallelSubCalls?: number
  readonly maxSubCallsPerMinute?: number
}

interface WorkingDirectoryServiceLike {
  ensure(agent: Agent, signal?: AbortSignal): Promise<string>
}

interface SandboxPolicyServiceLike {
  resolve(input: { session?: Agent['session'] }): SandboxExecutionPolicy
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function derivesFrom(entry: ToolDefinition | undefined, definition: ToolDefinition): boolean {
  for (let current = entry; current !== undefined; current = current.origin) {
    if (current === definition) return true
  }
  return false
}

function pruneReceipt(receipt: DoroRunCodeReceipt): Record<string, unknown> {
  const out: Record<string, unknown> = { status: receipt.status }
  if (receipt.session) out.session = receipt.session
  if (receipt.session_id) out.session_id = receipt.session_id
  if (receipt.vm_generation !== undefined && receipt.vm_generation > 0) out.vm_generation = receipt.vm_generation
  if (receipt.turn_seq !== undefined && receipt.turn_seq > 0) out.turn_seq = receipt.turn_seq
  if (receipt.session_rebuilt) out.session_rebuilt = true
  if (receipt.state_partial) out.state_partial = true
  if (receipt.session_closed) out.session_closed = true
  if (receipt.notice) out.notice = receipt.notice
  if (receipt.has_result) {
    out.has_result = true
    if (receipt.is_null) out.result = null
    else if (receipt.is_undefined) out.is_undefined = true
    else if ('result' in receipt) out.result = receipt.result
  }
  if (receipt.preview) out.preview = true
  if (receipt.truncated) out.truncated = true
  if (Array.isArray(receipt.logs) && receipt.logs.length > 0) out.logs = receipt.logs
  if (receipt.logs_truncated) out.logs_truncated = true
  if (receipt.logs_dropped !== undefined && receipt.logs_dropped > 0) out.logs_dropped = receipt.logs_dropped
  if (Array.isArray(receipt.background_logs) && receipt.background_logs.length > 0) {
    out.background_logs = receipt.background_logs
  }
  if (receipt.background_logs_truncated) out.background_logs_truncated = true
  if (receipt.background_logs_dropped !== undefined && receipt.background_logs_dropped > 0) {
    out.background_logs_dropped = receipt.background_logs_dropped
  }
  if (Array.isArray(receipt.source_warnings) && receipt.source_warnings.length > 0) {
    out.source_warnings = receipt.source_warnings
  }
  if (receipt.source_warnings_dropped !== undefined && receipt.source_warnings_dropped > 0) {
    out.source_warnings_dropped = receipt.source_warnings_dropped
  }
  if (receipt.error) out.error = receipt.error
  return out
}

function formatReceiptText(receipt: DoroRunCodeReceipt): string {
  return JSON.stringify(pruneReceipt(receipt), null, 2)
}

function summarizeReceiptFailure(receipt: DoroRunCodeReceipt): string {
  const err = receipt.error
  const loc = err && typeof err.line === 'number' && err.line > 0
    ? ` (line ${err.line}${typeof err.column === 'number' && err.column > 0 ? `:${err.column}` : ''})`
    : ''
  const detail = err?.message?.trim() || receipt.notice?.trim() || `status ${receipt.status}`
  return `doro run_code ${receipt.status}${loc}: ${detail}`
}

function renderContentText(content: readonly ContentBlock[]): string {
  const lines: string[] = []
  for (const block of content) {
    if (block.type === 'text') lines.push(block.text)
    else if (block.type === 'image') {
      const ref = block.attachment as { name?: string; attachmentId?: string; width?: number; height?: number }
      lines.push(`[image attached: ${ref.name ?? ref.attachmentId ?? 'image'}]`)
    }
  }
  return lines.join('\n')
}

function toMcpToolResult(result: ToolExecutionResult, hasForwardedImages: boolean): LoopbackMcpCallResult {
  if (result.isError) {
    return {
      isError: true,
      content: [{ type: 'text', text: result.error.message }],
    }
  }
  const renderedText = renderContentText(result.content)
  if (hasForwardedImages) {
    const summary: Record<string, unknown> = {
      ok: true,
      imagesAttachedToModelContext: true,
      ...(result.value !== undefined ? { value: result.value } : {}),
      ...(renderedText ? { text: renderedText } : {}),
    }
    return {
      content: [{ type: 'text', text: renderedText || JSON.stringify(summary) }],
      structuredContent: summary,
    }
  }
  if (isPlainObject(result.value)) {
    return {
      content: [{ type: 'text', text: renderedText || JSON.stringify(result.value) }],
      structuredContent: result.value,
    }
  }
  if (typeof result.value === 'string') {
    return {
      content: [{ type: 'text', text: result.value }],
    }
  }
  const fallbackText = renderedText || (result.value === undefined ? '' : JSON.stringify(result.value))
  return {
    content: [{ type: 'text', text: fallbackText }],
  }
}

function toLoopbackMcpTool(definition: ToolDefinition): LoopbackMcpTool {
  const schema = projectToolSchema(definition, false)
  const rawParams = schema.parameters as Record<string, unknown> | undefined
  const inputSchema = isPlainObject(rawParams)
    ? rawParams
    : { type: 'object', properties: {} }
  return {
    name: schema.name,
    description: schema.description,
    inputSchema,
  }
}

interface PendingSubDispatch {
  start(): Promise<void>
  classify(): 'parallel' | 'exclusive'
  abandon(reason?: string): void
  commit(): Promise<void>
  isCancelled(): boolean
  detachCancelListener(): void
  flight: Promise<void>
  settled: boolean
  mode?: 'parallel' | 'exclusive'
}

export class DoroToolRegistry implements ToolRegistry {
  private readonly bindingEntries = new ToolEntries('Doro tool registry')
  private readonly stepBindings = new WeakMap<ToolStep, ReadonlyMap<string, ToolDefinition>>()
  private readonly trackedAgents = new WeakSet<Agent>()
  private readonly pipeline: ToolExecutionPipeline
  private readonly entry: ToolDefinition
  private readonly maxParallel: number
  private readonly maxSubCallsPerMinute: number

  constructor(
    private readonly ctx: Context,
    private readonly service: DoroModeService,
    options: DoroToolRegistryOptions = {},
  ) {
    this.maxParallel = Math.max(1, Math.trunc(options.maxParallelSubCalls ?? DEFAULT_MAX_PARALLEL_SUB_CALLS))
    this.maxSubCallsPerMinute = Math.max(1, Math.trunc(options.maxSubCallsPerMinute ?? DEFAULT_MAX_SUB_CALLS_PER_MINUTE))
    this.pipeline = new ToolExecutionPipeline(ctx, {
      get: (called, scope, toolStep) => this.binding(called, scope, toolStep),
    })
    this.entry = this.createRunCodeTool()
  }

  register(tool: ToolDefinition): () => void {
    return this.bindingEntries.register(tool)
  }

  include(registry: Pick<ToolRegistry, 'get' | 'getAll'>): () => void {
    return this.bindingEntries.include(registry)
  }

  get(toolName: string): ToolDefinition | undefined {
    return toolName === this.entry.name ? this.entry : undefined
  }

  getAll(): readonly ToolDefinition[] {
    return [this.entry]
  }

  bindings(scope?: ScopeKey, toolStep?: ToolStep): readonly ToolDefinition[] {
    if (toolStep === undefined) {
      return this.bindingEntries.resolveAll(scope)
    }
    const effectiveScope = scope ?? toolStep.agent
    const active: ToolDefinition[] = []
    for (const [toolName, declared] of this.declaredBindings(toolStep)) {
      if (this.bindingEntries.get(toolName, effectiveScope) === declared) {
        active.push(declared)
      }
    }
    return active
  }

  declaredBy(toolStep: ToolStep | undefined): boolean {
    return toolStep?.declarations.some(declared => derivesFrom(declared, this.entry)) === true
  }

  mountRoot(): () => void {
    const { ctx } = this
    const registry = this
    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    return ctx.effect(function* () {
      yield ctx.tools.setRoot(registry)
      yield ctx.systemPrompt.section({
        name: 'tools:doro-only',
        order: ctx.systemPrompt.getSectionOrder('PTC_ONLY'),
        interpolate: false,
        text: ({ toolStep }) => registry.declaredBy(toolStep) ? DORO_ONLY_INSTRUCTION : '',
      })
    }, 'doro-tool-registry.root')
  }

  private binding(toolName: string, scope: ScopeKey | undefined, toolStep: ToolStep | undefined): ToolDefinition | undefined {
    const current = this.bindingEntries.get(toolName, scope)
    if (current === undefined || toolStep === undefined) return current
    return this.declaredBindings(toolStep).get(toolName) === current ? current : undefined
  }

  private declaredBindings(toolStep: ToolStep): ReadonlyMap<string, ToolDefinition> {
    let declared = this.stepBindings.get(toolStep)
    if (declared === undefined) {
      declared = new Map(this.bindingEntries.resolveAll(toolStep.agent).map(def => [def.name, def]))
      this.stepBindings.set(toolStep, declared)
    }
    return declared
  }

  private trackAgentLifecycle(agent: Agent): void {
    if (this.trackedAgents.has(agent)) return
    this.trackedAgents.add(agent)
    const sessionKey = agent.session.id
    // Deliberately applies to every Doro-mode agent (including subagents): each agent
    // owns its own dedicated `doro mcp` worker that must release and flush archives when
    // the agent disposes or changes workspace root. No session writes or LLM calls occur.
    agent.ctx.effect(() => () => {
      void this.service.releaseSession(sessionKey)
    }, 'doro-mode.agent-cleanup')
    agent.ctx.on('session/event', (session, event) => {
      if (session === agent.session && (event.type as string) === 'workspace-root/change') {
        void this.service.releaseSession(sessionKey)
      }
    })
  }

  private async shapeDispatchLog(
    exec: ToolRunContext,
    subCallId: ToolCallId,
    toolName: string,
    isError: boolean,
    content: ContentBlock[],
  ): Promise<ContentBlock[]> {
    const agent = exec.agent
    if (!agent) return content
    try {
      const waterfall = this.ctx.waterfall as (
        target: unknown,
        event: string,
        payload: unknown,
        fallback: () => Promise<ContentBlock[]>,
      ) => Promise<ContentBlock[]>
      return await waterfall.call(
        this.ctx,
        scopeTarget(this.ctx.tools, agent),
        'tools/ptc-dispatch-log',
        { exec, agent, subCallId, name: toolName, isError, content },
        () => Promise.resolve(content),
      )
    } catch {
      return content
    }
  }

  private createRunCodeTool(): ToolDefinition {
    const registry = this
    return defineTool({
      name: RUN_CODE_NAME,
      host: 'bound',
      description: RUN_CODE_TOOL_DESCRIPTION,
      parameters: {
        code: {
          type: 'string',
          required: true,
          description: 'JavaScript source code to evaluate inside the persistent doro window.',
        },
        description: {
          type: 'string',
          required: true,
          description: RUN_CODE_DESCRIPTION_PARAM,
        },
        session: {
          type: 'string',
          description: 'Optional named window override; omit to reuse this conversation\'s persistent window, or pass "new" to allocate an isolated window.',
        },
        inputs: {
          type: 'object',
          additionalProperties: true,
          description: 'Optional JSON object exposed to the script as per-turn `inputs`.',
        },
        timeout_ms: {
          type: 'number',
          description: 'Optional per-call execution timeout in milliseconds (0 disables timeout).',
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            status: { type: 'string', required: true },
            receiptText: { type: 'string', required: true },
            session: { type: 'string' },
            turnSeq: { type: 'number' },
          },
        },
        render: (_args, value) => [{ type: 'text', text: value.receiptText }],
      },
      async execute(args, exec) {
        if (args.description.trim().length === 0) {
          throw new ToolArgsError(['invalid description: expected a non-empty string'])
        }
        if (args.timeout_ms !== undefined && (!Number.isFinite(args.timeout_ms) || args.timeout_ms < 0)) {
          throw new ToolArgsError(['invalid timeout_ms: expected a non-negative finite number'])
        }
        if (args.inputs !== undefined && args.inputs !== null && !isPlainObject(args.inputs)) {
          throw new ToolArgsError(['invalid inputs: expected a JSON object'])
        }
        const normalizedInputs = isPlainObject(args.inputs) ? args.inputs : undefined

        if (exec.agent) {
          registry.trackAgentLifecycle(exec.agent)
        }

        const wdService = registry.ctx.get('workingDirectory') as WorkingDirectoryServiceLike | undefined
        const cwd = exec.agent && wdService
          ? await wdService.ensure(exec.agent, exec.signal)
          : undefined
        exec.signal.throwIfAborted()

        const policyService = registry.ctx.get('sandboxPolicy') as SandboxPolicyServiceLike | undefined
        const permissionMode = policyService
          ? policyService.resolve(exec.agent ? { session: exec.agent.session } : {}).mode
          : undefined

        const effectiveTimeoutMs = args.timeout_ms !== undefined
          ? Math.trunc(args.timeout_ms)
          : registry.service.getConfig().timeoutMs
        const maxSubCalls = effectiveTimeoutMs === 0
          ? Infinity
          : Math.max(16, Math.floor((effectiveTimeoutMs / 60_000) * registry.maxSubCallsPerMinute))

        const runController = new AbortController()
        const onOuterAbort = () => runController.abort(exec.signal.reason)
        exec.signal.addEventListener('abort', onOuterAbort, { once: true })

        let subCallCounter = 0
        const pendingQueue: PendingSubDispatch[] = []
        const commitQueue: PendingSubDispatch[] = []
        const inFlight = new Set<Promise<void>>()
        const logWork = new Set<Promise<void>>()
        let exclusiveActive = false
        let driving = false
        let driverRun: Promise<void> = Promise.resolve()
        let wake: (() => void) | undefined

        const wakeup = () => {
          const release = wake
          wake = undefined
          release?.()
        }

        const drive = (): Promise<void> => {
          if (driving) return driverRun
          driving = true
          driverRun = (async () => {
            try {
              for (;;) {
                const signal = new Promise<void>((resolve) => { wake = resolve })
                const commitHead = commitQueue[0]
                if (commitHead !== undefined && commitHead.settled) {
                  commitQueue.shift()
                  try {
                    await commitHead.commit()
                  } finally {
                    if (commitHead.mode === 'exclusive') exclusiveActive = false
                  }
                  continue
                }
                const head = pendingQueue[0]
                if (head !== undefined) {
                  if (runController.signal.aborted || head.isCancelled()) {
                    pendingQueue.shift()
                    head.abandon()
                    continue
                  }
                  const mode = head.classify()
                  const hasCapacity = !exclusiveActive
                    && (mode === 'exclusive' ? inFlight.size === 0 : inFlight.size < registry.maxParallel)
                  if (hasCapacity) {
                    if (mode === 'exclusive') exclusiveActive = true
                    head.mode = mode
                    pendingQueue.shift()
                    commitQueue.push(head)
                    await head.start()
                    const flight: Promise<void> = head.flight.catch(() => {}).finally(() => {
                      inFlight.delete(flight)
                      wakeup()
                    })
                    inFlight.add(flight)
                    continue
                  }
                }
                if (pendingQueue.length === 0 && commitQueue.length === 0 && inFlight.size === 0) return
                await signal
              }
            } finally {
              driving = false
              wake = undefined
            }
          })()
          return driverRun
        }

        const drainDispatches = async (): Promise<void> => {
          await drive().catch(() => {})
          while (logWork.size > 0) await Promise.allSettled([...logWork])
        }

        const listTools = (): readonly LoopbackMcpTool[] =>
          registry.bindings(exec.agent, exec.toolStep).map(toLoopbackMcpTool)

        const callTool = async (
          toolName: string,
          toolArgs: Record<string, unknown>,
          httpSignal: AbortSignal,
        ): Promise<LoopbackMcpCallResult> => {
          if (runController.signal.aborted) {
            return {
              isError: true,
              content: [{ type: 'text', text: `${RUN_CODE_NAME} run is over; tool "${toolName}" not dispatched.` }],
            }
          }
          if (httpSignal.aborted) {
            return {
              isError: true,
              content: [{ type: 'text', text: `"${toolName}" call cancelled before dispatch.` }],
            }
          }
          const n = ++subCallCounter
          if (n > maxSubCalls) {
            const msg = `Exceeded maximum nested DSH tool calls (${maxSubCalls}) for this run_code invocation.`
            runController.abort(new Error(msg))
            return { isError: true, content: [{ type: 'text', text: msg }] }
          }

          const def = registry.binding(toolName, exec.agent, exec.toolStep)
          const schema: ToolSchema | undefined = def ? projectToolSchema(def, true) : undefined
          const subCallId = `${String(exec.callId)}:ptc:${n}` as ToolCallId
          const subSignal = AbortSignal.any([exec.signal, runController.signal, httpSignal])

          const input = {
            callId: subCallId,
            rootCallId: exec.rootCallId,
            name: toolName,
            ...(schema !== undefined ? { schema } : {}),
            arguments: toolArgs,
            ...(exec.agent ? { agent: exec.agent } : {}),
            ...(exec.toolStep !== undefined ? { toolStep: exec.toolStep } : {}),
            parent: { token: exec.token, host: exec.host },
            signal: subSignal,
          }

          return await new Promise<LoopbackMcpCallResult>((resolve) => {
            let parked:
              | { kind: 'post-result' | 'final-result'; exec: ToolRunContext; result: ToolExecutionResult }
              | undefined
            let failureError: unknown
            let resolved = false
            let cancelListenerDetached = false

            const detachCancelListener = (): void => {
              if (cancelListenerDetached) return
              cancelListenerDetached = true
              subSignal.removeEventListener('abort', onQueuedCancel)
            }

            const resolveOnce = (value: LoopbackMcpCallResult): void => {
              if (resolved) return
              resolved = true
              detachCancelListener()
              resolve(value)
            }

            const settle = (result: ToolExecutionResult, hasForwardedImages: boolean): void => {
              resolveOnce(toMcpToolResult(result, hasForwardedImages))
              const agent = exec.agent
              if (!agent) return
              const appendEvent = agent.session.append.bind(agent.session) as (type: string, data: unknown) => void
              const task: Promise<void> = (async () => {
                try {
                  const logged = await registry.shapeDispatchLog(exec, subCallId, toolName, result.isError, result.content)
                  appendEvent('tool/ptc-dispatch', {
                    rootCallId: exec.rootCallId,
                    parentCallId: exec.callId,
                    subCallId,
                    name: toolName,
                    arguments: toolArgs,
                    isError: result.isError,
                    ...(result.error?.info !== undefined ? { error: result.error.info } : {}),
                    content: logged,
                    ...(result.meta !== undefined ? { meta: result.meta } : {}),
                  })
                } catch {
                  // Best-effort dispatch event logging: never leak unhandled rejections or wedge commit backpressure.
                }
              })().finally(() => { logWork.delete(task) })
              logWork.add(task)
            }

            const item: PendingSubDispatch = {
              flight: Promise.resolve(),
              settled: false,
              classify: () => registry.pipeline.executionMode(input).kind,
              isCancelled: () => subSignal.aborted,
              detachCancelListener,
              abandon: (reason?: string) => {
                resolveOnce({
                  isError: true,
                  content: [{ type: 'text', text: reason ?? `${RUN_CODE_NAME} run ended; "${toolName}" call abandoned.` }],
                })
              },
              async start(): Promise<void> {
                detachCancelListener()
                if (subSignal.aborted) {
                  failureError = new Error(`"${toolName}" call cancelled before execution.`)
                  this.settled = true
                  this.flight = Promise.resolve()
                  return
                }
                try {
                  if (exec.agent) {
                    const appendEvent = exec.agent.session.append.bind(exec.agent.session) as (type: string, data: unknown) => void
                    appendEvent('tool/ptc-dispatch-start', {
                      rootCallId: exec.rootCallId,
                      parentCallId: exec.callId,
                      subCallId,
                      name: toolName,
                      arguments: toolArgs,
                    })
                  }
                  const prepared = await registry.pipeline.prepare(input)
                  if (prepared.kind === 'dispatch') {
                    this.flight = registry.pipeline.dispatch(prepared.exec).then(
                      (dispatchOutcome) => {
                        parked = { kind: dispatchOutcome.kind, exec: prepared.exec, result: dispatchOutcome.result }
                        this.settled = true
                      },
                      (error) => {
                        failureError = error
                        this.settled = true
                      },
                    )
                    return
                  }
                  parked = { kind: prepared.kind, exec: prepared.exec, result: prepared.result }
                  this.settled = true
                } catch (error) {
                  failureError = error
                  this.settled = true
                  this.flight = Promise.resolve()
                }
              },
              async commit(): Promise<void> {
                if (failureError !== undefined) {
                  resolveOnce({
                    isError: true,
                    content: [{ type: 'text', text: errorMessage(failureError) }],
                  })
                  return
                }
                if (parked === undefined) {
                  resolveOnce({
                    isError: true,
                    content: [{ type: 'text', text: `"${toolName}" call terminated without a result.` }],
                  })
                  return
                }
                try {
                  const result = await registry.pipeline.complete(parked.exec, parked)
                  const images = result.content.filter(block => block.type === 'image')
                  const hasForwardedImages = !result.isError && images.length > 0
                  if (hasForwardedImages) {
                    exec.deferContext(createUserMessage({
                      content: result.content,
                      source: { kind: 'tool-registry' },
                    }))
                  }
                  for (const extraContext of result.additionalContexts ?? []) {
                    exec.deferContext(extraContext)
                  }
                  if (result.concludesTurn) {
                    exec.concludeTurn()
                  }
                  settle(result, hasForwardedImages)
                  while (logWork.size > registry.maxParallel) await Promise.race(logWork)
                } catch (error) {
                  resolveOnce({
                    isError: true,
                    content: [{ type: 'text', text: errorMessage(error) }],
                  })
                }
              },
            }

            const onQueuedCancel = () => {
              const idx = pendingQueue.indexOf(item)
              if (idx >= 0) {
                pendingQueue.splice(idx, 1)
                item.abandon(`"${toolName}" call cancelled while queued.`)
                wakeup()
              }
            }

            subSignal.addEventListener('abort', onQueuedCancel, { once: true })
            pendingQueue.push(item)

            wakeup()
            void drive().catch(() => {})
          })
        }

        let receipt: DoroRunCodeReceipt
        try {
          receipt = await registry.service.executeRunCode({
            sessionKey: exec.agent?.session.id ?? '__standalone__',
            ...(cwd ? { cwd } : {}),
            ...(permissionMode ? { permissionMode } : {}),
            code: args.code,
            ...(args.session !== undefined ? { session: args.session } : {}),
            ...(normalizedInputs !== undefined ? { inputs: normalizedInputs } : {}),
            ...(args.timeout_ms !== undefined ? { timeoutMs: Math.trunc(args.timeout_ms) } : {}),
            signal: exec.signal,
            listTools,
            callTool,
          })
        } catch (error) {
          if (error instanceof HarnessError) throw error
          if (exec.signal.aborted && error instanceof Error && error.name === 'AbortError') {
            const abortErr = new HarnessError(error.message, TOOL_ABORTED)
            abortErr.name = 'AbortError'
            throw abortErr
          }
          throw new DoroRunFailedError(`doro run_code failed: ${errorMessage(error)}`)
        } finally {
          exec.signal.removeEventListener('abort', onOuterAbort)
          runController.abort(`${RUN_CODE_NAME} settled`)
          await drainDispatches()
        }

        const receiptText = formatReceiptText(receipt)

        if (receipt.status === 'completed' || receipt.status === 'session_archived') {
          return {
            status: receipt.status,
            receiptText,
            ...(receipt.session ? { session: receipt.session } : {}),
            ...(receipt.turn_seq !== undefined ? { turnSeq: receipt.turn_seq } : {}),
          }
        }

        if (exec.signal.aborted && (receipt.status === 'interrupted' || receipt.status === 'canceled')) {
          const detail = receipt.notice
            ? `tool call aborted: ${receipt.notice}\n${receiptText}`
            : `tool call aborted\n${receiptText}`
          const abortErr = new HarnessError(detail, TOOL_ABORTED)
          abortErr.name = 'AbortError'
          throw abortErr
        }

        throw new DoroRunFailedError(`${summarizeReceiptFailure(receipt)}\n${receiptText}`)
      },
      presentCall: args => ({
        card: 'generic',
        title: args.description,
        kind: 'execute',
        rawInput: args.code,
      }),
    })
  }
}

export function apply(ctx: Context): void {
  const service = ctx.get('doroMode')
  if (!service) {
    throw new Error('doro-tool-registry requires the host doroMode service (@klarkxy/dsh-doro-mode)')
  }
  new DoroToolRegistry(ctx, service).mountRoot()
}
