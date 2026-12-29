import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { Readable, Writable } from 'node:stream'
import { client, methods, ndJsonStream, PROTOCOL_VERSION, type AgentCapabilities, type AuthMethod, type ClientConnection, type ContentBlock, type LoadSessionResponse, type McpServer, type NewSessionResponse, type PromptResponse, type RequestPermissionRequest, type RequestPermissionResponse, type SessionConfigOption, type SessionModeState, type SessionNotification } from '@agentclientprotocol/sdk'
import { launchSpec, redactSecrets, type LaunchSpec } from './spawn.ts'
import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import { packageVersion } from './version.ts'

export interface AcpAgentDefinition {
  route: string
  name: string
  command: string
  args: string[]
  env?: NodeJS.ProcessEnv
  sessionPerProcess?: boolean
  stderrErrorMarker?: string
}

export type PermissionHandler = (params: RequestPermissionRequest) => Promise<RequestPermissionResponse>
export type UpdateHandler = (notification: SessionNotification) => void

export interface EngineSessionState {
  acpSessionId?: string
  cwd: string
  busy: boolean
  suppressUpdates: boolean
  update?: UpdateHandler
  permission?: PermissionHandler
  modes?: SessionModeState | null
  configOptions?: SessionConfigOption[] | null
  usageBaseline?: { inputTokens: number; outputTokens: number; thoughtTokens: number; cacheReadTokens: number; cacheWriteTokens: number }
}

export interface OpenedAcpSession {
  acpSessionId: string
  recovered: boolean
  modes?: SessionModeState | null
  configOptions?: SessionConfigOption[] | null
  releaseSetup?: () => void
}

export interface WorkerInfo {
  capabilities?: AgentCapabilities
  authMethods?: AuthMethod[]
  stderrTail: string
  pid?: number
}

interface WorkerSession extends EngineSessionState {
  acpSessionId: string
  ephemeral: boolean
}

export interface EngineOptions {
  logger?: PluginLogger
  idleMs?: number
  spawnChild?: typeof spawn
  launch?: (command: string, args: readonly string[], env?: NodeJS.ProcessEnv) => LaunchSpec
}

const DEFAULT_IDLE_MS = 10 * 60_000
const NL = String.fromCharCode(10)

export class AcpProcessError extends Error {
  constructor(message: string, readonly stderrTail = '', readonly discardSession = false) { super(message); this.name = 'AcpProcessError' }
}

class AcpWorker {
  connection!: ClientConnection
  child!: ChildProcessWithoutNullStreams
  capabilities?: AgentCapabilities
  authMethods?: AuthMethod[]
  stderrTail = ''
  activePrompts = 0
  setupLeases = 0
  readonly sessions = new Map<string, WorkerSession>()
  private startPromise?: Promise<void>
  private readonly stderrListeners = new Set<(text: string) => void>()
  private closed = false
  private closePromise?: Promise<void>
  private exitPromise: Promise<void> = Promise.resolve()
  private idleTimer?: ReturnType<typeof setTimeout>

  constructor(readonly engine: AcpEngine, readonly definition: AcpAgentDefinition, readonly workerKey = definition.route) {}

  get pid(): number | undefined { return this.child?.pid }
  get isClosed(): boolean { return this.closed }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      if (!this.closed && this.activePrompts === 0 && this.setupLeases === 0) void this.dispose('idle')
    }, this.engine.idleMs)
    this.idleTimer.unref?.()
  }

  async ensureStarted(): Promise<void> {
    if (this.closed) throw new AcpProcessError(`The ACP process for ${this.definition.route} is closed.`, this.stderrTail)
    return this.startPromise ??= this.start()
  }

  waitClosed(): Promise<void> {
    return this.exitPromise
  }

  private async start(): Promise<void> {
    let spec: LaunchSpec
    try { spec = (this.engine.launch ?? launchSpec)(this.definition.command, this.definition.args, this.definition.env) }
    catch (error) { throw new AcpProcessError(error instanceof Error ? error.message : String(error)) }
    this.engine.logger?.debug('acp.start', 'Starting ACP agent process.', { route: this.definition.route, displayPath: spec.displayPath })
    let child: ChildProcessWithoutNullStreams
    try {
      child = (this.engine.spawnChild ?? spawn)(spec.command, spec.args, {
        env: spec.env,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
      }) as ChildProcessWithoutNullStreams
    } catch (error) {
      throw new AcpProcessError(`Unable to start ACP agent "${this.definition.name}": ${error instanceof Error ? error.message : String(error)}`)
    }
    this.child = child
    this.exitPromise = new Promise(resolve => child.once('close', () => resolve()))
    child.stderr.on('data', chunk => {
      const text = redactSecrets(chunk.toString('utf8'))
      this.stderrTail = redactSecrets((this.stderrTail + text).slice(-8192))
      for (const listener of this.stderrListeners) listener(text)
    })
    child.once('error', error => {
      this.stderrTail = redactSecrets((this.stderrTail + NL + error.message).slice(-8192))
    })
    child.once('close', () => {
      this.closed = true
      if (this.idleTimer) clearTimeout(this.idleTimer)
      this.engine.workerClosed(this)
    })
    const input = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>
    const output = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>
    const stream = ndJsonStream(output, input)
    const app = client()
      .onNotification(methods.client.session.update, ({ params }) => {
        const session = this.sessions.get(params.sessionId)
        if (!session || session.suppressUpdates) return
        session.update?.(params)
      })
      .onRequest(methods.client.session.requestPermission, async ({ params }) => {
        const session = this.sessions.get(params.sessionId)
        if (!session?.permission) return { outcome: { outcome: 'cancelled' } }
        try { return await session.permission(params) }
        catch { return rejectPermission(params) }
      })
    this.connection = app.connect(stream)
    try {
      const response = await this.connection.agent.request(methods.agent.initialize, {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: {},
        clientInfo: { name: 'deepseek-harness', title: 'DeepSeek Harness', version: packageVersion() },
      })
      this.capabilities = response.agentCapabilities
      this.authMethods = response.authMethods ?? []
      this.touch()
    } catch (error) {
      await this.dispose('initialize-failed')
      throw this.processError('initialize the ACP agent', error)
    }
  }

  processError(action: string, error: unknown): Error {
    const detail = error instanceof Error ? error.message : String(error)
    const stderr = this.stderrTail.trim()
    return new AcpProcessError(`Unable to ${action} for ${this.definition.route}: ${detail}${stderr ? NL + 'stderr: ' + stderr : ''}`, this.stderrTail)
  }

  async createSession(cwd: string, handlers: Pick<EngineSessionState, 'update' | 'permission'>, ephemeral = false, mcpServers: McpServer[] = []): Promise<OpenedAcpSession> {
    await this.ensureStarted()
    this.touch()
    let response: NewSessionResponse
    try { response = await this.connection.agent.request(methods.agent.session.new, { cwd, mcpServers }) }
    catch (error) { throw this.processError('create an ACP session', error) }
    this.sessions.set(response.sessionId, {
      acpSessionId: response.sessionId,
      cwd,
      busy: false,
      suppressUpdates: false,
      ephemeral,
      update: handlers.update,
      permission: handlers.permission,
      modes: response.modes,
      configOptions: response.configOptions,
    })
    return { acpSessionId: response.sessionId, recovered: false, modes: response.modes, configOptions: response.configOptions }
  }

  async loadSession(acpSessionId: string, cwd: string, handlers: Pick<EngineSessionState, 'update' | 'permission'>, mcpServers: McpServer[] = []): Promise<OpenedAcpSession> {
    await this.ensureStarted()
    this.touch()
    const state: WorkerSession = {
      acpSessionId,
      cwd,
      busy: false,
      suppressUpdates: true,
      ephemeral: false,
      update: handlers.update,
      permission: handlers.permission,
    }
    this.sessions.set(acpSessionId, state)
    let response: LoadSessionResponse
    try { response = await this.connection.agent.request(methods.agent.session.load, { sessionId: acpSessionId, cwd, mcpServers }) }
    catch (error) {
      this.sessions.delete(acpSessionId)
      throw this.processError('load the saved ACP session', error)
    }
    state.suppressUpdates = false
    state.modes = response.modes
    state.configOptions = response.configOptions
    return { acpSessionId, recovered: true, modes: response.modes, configOptions: response.configOptions }
  }

  session(acpSessionId: string): WorkerSession | undefined {
    return this.sessions.get(acpSessionId)
  }

  retainSetup(): void {
    this.setupLeases += 1
    this.touch()
  }

  releaseSetup(): void {
    this.setupLeases = Math.max(0, this.setupLeases - 1)
    this.touch()
  }

  async waitForIdle(acpSessionId: string, timeoutMs: number): Promise<boolean> {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      const session = this.sessions.get(acpSessionId)
      if (!session?.busy) return true
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    return !this.sessions.get(acpSessionId)?.busy
  }

  async setMode(acpSessionId: string, modeId: string): Promise<boolean> {
    const session = this.sessions.get(acpSessionId)
    if (!session || session.modes?.currentModeId === modeId) return true
    try {
      await this.connection.agent.request(methods.agent.session.setMode, { sessionId: acpSessionId, modeId })
      session.modes = session.modes ? { ...session.modes, currentModeId: modeId } : session.modes
      return true
    } catch (error) {
      this.engine.logger?.warn('acp.mode.failed', 'Unable to set the ACP session mode.', error, { route: this.definition.route, modeId })
      return false
    }
  }

  async setConfigOption(acpSessionId: string, configId: string, value: string | boolean): Promise<void> {
    try {
      const params = typeof value === 'boolean'
        ? { sessionId: acpSessionId, configId, type: 'boolean' as const, value }
        : { sessionId: acpSessionId, configId, value }
      const response = await this.connection.agent.request(methods.agent.session.setConfigOption, params)
      const session = this.sessions.get(acpSessionId)
      if (session) session.configOptions = (response as { configOptions?: SessionConfigOption[] }).configOptions
    } catch (error) {
      this.engine.logger?.debug('acp.config.failed', 'Unable to set the ACP config option.', { route: this.definition.route, configId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async notifyModel(acpSessionId: string, modelId: string): Promise<void> {
    try { await this.connection.agent.request('session/set_model', { sessionId: acpSessionId, modelId }) }
    catch (error) {
      this.engine.logger?.debug('acp.model.failed', 'Unable to set the ACP model.', { route: this.definition.route, modelId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private onStderr(listener: (text: string) => void): () => void {
    this.stderrListeners.add(listener)
    return () => this.stderrListeners.delete(listener)
  }

  async prompt(acpSessionId: string, prompt: ContentBlock[]): Promise<PromptResponse> {
    const session = this.sessions.get(acpSessionId)
    if (!session) throw new AcpProcessError(`ACP session ${acpSessionId} is not live in this process.`, this.stderrTail)
    if (session.busy) throw new AcpProcessError(`ACP session ${acpSessionId} is already processing a prompt.`, this.stderrTail)
    session.busy = true
    this.activePrompts += 1
    this.touch()
    const request = this.connection.agent.request(methods.agent.session.prompt, { sessionId: acpSessionId, prompt })
    const marker = this.definition.stderrErrorMarker
    if (!marker) {
      try { return await request }
      catch (error) { throw this.processError('run the ACP prompt', error) }
      finally {
        session.busy = false
        this.activePrompts -= 1
        this.touch()
      }
    }
    void request.catch(() => {})
    let stderrBuffer = ''
    let stderrFailure: AcpProcessError | undefined
    let unsubscribe: () => void = () => {}
    const stderrWatch = new Promise<never>((_, reject) => {
      unsubscribe = this.onStderr(text => {
        stderrBuffer = (stderrBuffer + text).slice(-4096)
        if (!stderrBuffer.toLowerCase().includes(marker.toLowerCase())) return
        stderrFailure = new AcpProcessError(`Unable to run the ACP prompt for ${this.definition.route}: the agent reported a stream error.${NL}stderr: ${this.stderrTail.trim()}`, this.stderrTail, true)
        reject(stderrFailure)
      })
    })
    try { return await Promise.race([request, stderrWatch]) }
    catch (error) {
      if (stderrFailure && error === stderrFailure) {
        void this.cancel(acpSessionId)
        void this.dispose('stderr-stream-error')
        throw stderrFailure
      }
      throw this.processError('run the ACP prompt', error)
    }
    finally {
      unsubscribe()
      session.busy = false
      this.activePrompts -= 1
      this.touch()
    }
  }

  async cancel(acpSessionId: string): Promise<void> {
    try { await this.connection.agent.notify(methods.agent.session.cancel, { sessionId: acpSessionId }) }
    catch { /* cancellation is best effort */ }
  }

  async closeSession(acpSessionId: string): Promise<void> {
    this.sessions.delete(acpSessionId)
    if (!this.capabilities?.sessionCapabilities?.close) return
    try { await this.connection.agent.request(methods.agent.session.close, { sessionId: acpSessionId }) } catch { /* close is best effort */ }
  }

  async dispose(reason: string): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.closed = true
    if (this.idleTimer) clearTimeout(this.idleTimer)
    try { this.connection?.close() } catch { /* already closed */ }
    const child = this.child
    this.closePromise = terminateTree(child).finally(() => {
      this.engine.workerClosed(this)
      this.engine.logger?.debug('acp.stop', 'ACP agent process stopped.', { route: this.definition.route, reason })
    })
    return this.closePromise
  }
}

export class AcpEngine {
  readonly idleMs: number
  readonly logger?: PluginLogger
  readonly spawnChild?: typeof spawn
  readonly launch?: (command: string, args: readonly string[], env?: NodeJS.ProcessEnv) => LaunchSpec
  private readonly definitions = new Map<string, AcpAgentDefinition>()
  private readonly workers = new Map<string, Promise<AcpWorker>>()
  private readonly liveWorkers = new Set<AcpWorker>()
  private disposed = false

  constructor(options: EngineOptions = {}) {
    this.idleMs = options.idleMs ?? DEFAULT_IDLE_MS
    this.logger = options.logger
    this.spawnChild = options.spawnChild
    this.launch = options.launch
  }

  updateRoutes(definitions: readonly AcpAgentDefinition[]): void {
    this.definitions.clear()
    for (const definition of definitions) this.definitions.set(definition.route, definition)
  }

  routes(): string[] { return [...this.definitions.keys()] }

  definition(route: string): AcpAgentDefinition {
    const definition = this.definitions.get(route)
    if (!definition) throw new AcpProcessError(`Unknown ACP route ${route}.`)
    return definition
  }

  workerClosed(worker: AcpWorker): void {
    this.liveWorkers.delete(worker)
    this.workers.delete(worker.workerKey)
  }

  private worker(route: string, scope?: string): Promise<AcpWorker> {
    if (this.disposed) throw new AcpProcessError('The ACP plugin is disposed.')
    const definition = this.definition(route)
    const key = definition.sessionPerProcess && scope ? `${route}#${scope}` : route
    const existing = this.workers.get(key)
    if (existing) {
      return existing.then(async worker => {
        if (!worker.isClosed) return worker
        await worker.waitClosed()
        return this.worker(route, scope)
      })
    }
    const promise = (async () => {
      const worker = new AcpWorker(this, definition, key)
      await worker.ensureStarted()
      if (!worker.isClosed) this.liveWorkers.add(worker)
      return worker
    })()
    this.workers.set(key, promise)
    promise.catch(() => this.workers.delete(key))
    return promise
  }

  async authenticate(route: string, methodId: string): Promise<void> {
    const worker = await this.worker(route)
    await worker.connection.agent.request(methods.agent.authenticate, { methodId })
  }

  async disposeRoute(route: string): Promise<void> {
    const workers = [...this.liveWorkers].filter(worker => worker.definition.route === route)
    await Promise.all(workers.map(worker => worker.dispose('route-authentication-cancelled')))
  }

  async capabilities(route: string): Promise<WorkerInfo> {
    const worker = await this.worker(route)
    return { capabilities: worker.capabilities, authMethods: worker.authMethods, stderrTail: worker.stderrTail, pid: worker.pid }
  }

  /** Open a persistent logical session in the current worker, restoring an agent-native session when possible. */
  async openPersistent(route: string, cwd: string, priorAcpSessionId: string | undefined, handlers: Pick<EngineSessionState, 'update' | 'permission'>, mcpServers: (worker: AcpWorker) => McpServer[] = () => [], busyWaitMs = 5000, scope?: string): Promise<OpenedAcpSession & { worker: AcpWorker }> {
    const worker = await this.worker(route, scope)
    worker.retainSetup()
    try {
    let reusableSessionId = priorAcpSessionId
    if (priorAcpSessionId) {
      const live = worker.session(priorAcpSessionId)
      if (live && !live.ephemeral) {
        if (live.busy && !await worker.waitForIdle(priorAcpSessionId, busyWaitMs)) {
          this.logger?.warn('acp.session.discard', 'Discarding an ACP session that remained busy after cancellation.', { route, acpSessionId: priorAcpSessionId })
          await worker.closeSession(priorAcpSessionId)
          reusableSessionId = undefined
        } else {
          live.update = handlers.update
          live.permission = handlers.permission
          live.suppressUpdates = false
          return {
            acpSessionId: priorAcpSessionId,
            recovered: true,
            modes: live.modes,
            configOptions: live.configOptions,
            worker,
            releaseSetup: () => worker.releaseSetup(),
          }
        }
      }
    }
    if (reusableSessionId && worker.capabilities?.loadSession) {
      try {
        const opened = await worker.loadSession(reusableSessionId, cwd, handlers, mcpServers(worker))
        return { ...opened, worker, releaseSetup: () => worker.releaseSetup() }
      } catch (error) {
        this.logger?.warn('acp.resume.failed', 'Unable to load the saved ACP session; starting a fresh one.', error, { route })
      }
    }
    const opened = await worker.createSession(cwd, handlers, false, mcpServers(worker))
    return { ...opened, worker, releaseSetup: () => worker.releaseSetup() }
    } catch (error) {
      worker.releaseSetup()
      throw error
    }
  }

  async promptOneShot(route: string, cwd: string, prompt: ContentBlock[], onUpdate?: UpdateHandler): Promise<PromptResponse> {
    const deny: PermissionHandler = async params => rejectPermission(params)
    const worker = await this.worker(route)
    const opened = await worker.createSession(cwd, { update: onUpdate, permission: deny }, true)
    try { return await worker.prompt(opened.acpSessionId, prompt) }
    finally { await worker.closeSession(opened.acpSessionId) }
  }

  private async workerForSession(route: string, acpSessionId: string): Promise<AcpWorker | undefined> {
    for (const promise of this.workers.values()) {
      const worker = await promise.catch(() => undefined)
      if (worker?.definition.route === route && worker.session(acpSessionId)) return worker
    }
    return undefined
  }

  async cancel(route: string, acpSessionId: string): Promise<void> {
    const worker = await this.workerForSession(route, acpSessionId)
    await worker?.cancel(acpSessionId)
  }

  async setMode(route: string, acpSessionId: string, modeId: string): Promise<boolean> {
    const worker = await this.workerForSession(route, acpSessionId)
    return await worker?.setMode(acpSessionId, modeId) ?? false
  }

  async setConfigOption(route: string, acpSessionId: string, configId: string, value: string | boolean): Promise<void> {
    const worker = await this.workerForSession(route, acpSessionId)
    await worker?.setConfigOption(acpSessionId, configId, value)
  }

  async notifyModel(route: string, acpSessionId: string, modelId: string): Promise<void> {
    const worker = await this.workerForSession(route, acpSessionId)
    await worker?.notifyModel(acpSessionId, modelId)
  }

  /** Open and close one ephemeral session to inspect session-scoped config without prompting the CLI. */
  async describe(route: string, cwd: string): Promise<OpenedAcpSession & { capabilities?: AgentCapabilities }> {
    const worker = await this.worker(route)
    const opened = await worker.createSession(cwd, {}, true)
    try { return { ...opened, capabilities: worker.capabilities } }
    finally { await worker.closeSession(opened.acpSessionId) }
  }

  async prompt(route: string, acpSessionId: string, prompt: ContentBlock[]): Promise<PromptResponse> {
    const worker = await this.workerForSession(route, acpSessionId)
    if (!worker) throw new AcpProcessError(`No live ACP process exists for ${route}.`)
    return worker.prompt(acpSessionId, prompt)
  }

  async liveSession(route: string, acpSessionId: string): Promise<EngineSessionState | undefined> {
    const worker = await this.workerForSession(route, acpSessionId)
    return worker?.session(acpSessionId)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    const workers = [...this.liveWorkers]
    const pending = [...this.workers.values()].map(promise => promise.catch(() => undefined))
    for (const worker of await Promise.all(pending)) if (worker && !workers.includes(worker)) workers.push(worker)
    await Promise.all(workers.map(worker => worker.dispose('plugin-dispose')))
  }

  /** Test/acceptance visibility: number of process trees currently owned by the engine. */
  liveProcessCount(): number { return this.liveWorkers.size }
}

export function rejectPermission(params: RequestPermissionRequest): RequestPermissionResponse {
  const reject = params.options.find(option => option.kind === 'reject_once')
  return reject ? { outcome: { outcome: 'selected', optionId: reject.optionId } } : { outcome: { outcome: 'cancelled' } }
}

async function terminateTree(child: ChildProcessWithoutNullStreams | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.killed) return
  const pid = child.pid
  const closed = new Promise<void>(resolve => {
    if (child.exitCode !== null) resolve()
    else child.once('close', () => resolve())
  })
  if (pid && process.platform === 'win32') {
    await new Promise<void>(resolve => {
      const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' })
      const timer = setTimeout(() => { killer.kill(); resolve() }, 5000)
      killer.once('error', () => { clearTimeout(timer); child.kill(); resolve() })
      killer.once('close', () => { clearTimeout(timer); resolve() })
    })
  } else if (pid) {
    try { process.kill(-pid, 'SIGTERM') } catch { child.kill('SIGTERM') }
  } else child.kill('SIGTERM')
  await Promise.race([closed, new Promise<void>(resolve => setTimeout(resolve, 2000))])
  if (child.exitCode === null) {
    try { pid && process.platform !== 'win32' ? process.kill(-pid, 'SIGKILL') : child.kill('SIGKILL') } catch { /* already gone */ }
    await Promise.race([closed, new Promise<void>(resolve => setTimeout(resolve, 1000))])
  }
}
