/**
 * Host-plane coordinator service (`ctx.doroMode`) for `@klarkxy/dsh-doro-mode`.
 *
 * Owns configuration persistence, binary probing / GitHub Releases installation,
 * the shared loopback MCP bridge server, and the pool of per-session `doro mcp`
 * subprocesses (with idle reaping and clean archive-flushing shutdown).
 */
import { createHash } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import type { SandboxMode } from '@deepseek-ai/dsh-sandbox'
import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import {
  installDoroFromGithubReleases,
  isRunnableBinaryFile,
  loadDoroConfig,
  probeDoroBinary,
  resolveDoroPaths,
  saveDoroConfig,
  type DoroPaths,
  type InstallDoroOptions,
  type ProbeBinaryOptions,
} from './binary-manager.ts'
import {
  validateDoroConfigPatch,
  type DoroBinaryStatus,
  type DoroBuiltInPreset,
  type DoroInstallResult,
  type DoroModeConfig,
  type DoroModeSnapshot,
  type DoroRunCodeReceipt,
} from './contracts.ts'
import { DoroMcpClient, type DoroMcpLaunchOptions, type DoroRunCodeCallArgs } from './doro-mcp-client.ts'
import {
  DshLoopbackMcpBridge,
  type LoopbackMcpCallResult,
  type LoopbackMcpTool,
  type LoopbackRouteHandle,
} from './loopback-bridge.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    doroMode: DoroModeService
  }
}

export interface ExecuteRunCodeTurn {
  readonly sessionKey: string
  readonly cwd?: string
  readonly permissionMode?: SandboxMode
  readonly code: string
  readonly session?: string
  readonly inputs?: Record<string, unknown>
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly listTools: () => readonly LoopbackMcpTool[]
  readonly callTool: (
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<LoopbackMcpCallResult>
}

interface ActiveTurnHandler {
  listTools: () => readonly LoopbackMcpTool[]
  callTool: (
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<LoopbackMcpCallResult>
}

interface SessionWorker {
  readonly sessionKey: string
  readonly fingerprint: string
  readonly client: DoroMcpClient
  readonly routeHandle: LoopbackRouteHandle
  readonly usesManagedBinary: boolean
  activeTurn: ActiveTurnHandler | null
  lastToolsSnapshot: readonly LoopbackMcpTool[]
  lastUsedAt: number
}

export interface DoroModeServiceOptions {
  profileDir?: string
  logger?: PluginLogger
  paths?: DoroPaths
  probeOptions?: ProbeBinaryOptions
  installOptions?: InstallDoroOptions
  createClient?: (options: DoroMcpLaunchOptions) => DoroMcpClient
  reapIntervalMs?: number
}

const DEFAULT_REAP_INTERVAL_MS = 60_000
const MIN_PROCESS_IDLE_MS = 300_000

/**
 * Derive a deterministic, collision-resistant doro named session identifier
 * from a DSH session id. Kept within doro's alphanumeric/`-`/`_` constraints.
 */
export function defaultDoroSessionName(sessionKey: string): string {
  const safe = sessionKey.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 36)
  const digest = createHash('sha256').update(sessionKey).digest('hex').slice(0, 12)
  return safe ? `dsh_${safe}_${digest}` : `dsh_${digest}`
}

export function resolveEffectiveDoroLaunch(
  config: DoroModeConfig,
  permissionMode: SandboxMode | undefined,
): { preset: DoroBuiltInPreset; confineWorkdir: boolean } {
  if (config.preset === 'none') {
    return { preset: 'none', confineWorkdir: false }
  }
  if (config.preset === 'coding' && permissionMode === 'read-only') {
    return {
      preset: 'readonly',
      confineWorkdir: config.confineWorkdir !== 'never',
    }
  }
  const confineWorkdir = config.confineWorkdir === 'always'
    ? true
    : config.confineWorkdir === 'never'
      ? false
      : permissionMode !== 'danger-full-access'
  return {
    preset: config.preset,
    confineWorkdir,
  }
}

export class DoroModeService extends Service {
  readonly paths: DoroPaths
  private config: DoroModeConfig
  private readonly bridge = new DshLoopbackMcpBridge()
  private readonly workers = new Map<string, SessionWorker>()
  private readonly pendingStarts = new Map<string, Promise<SessionWorker>>()
  private readonly pendingStartControllers = new Map<string, AbortController>()
  private readonly pendingCloses = new Map<string, Promise<void>>()
  private readonly sessionGenerations = new Map<string, number>()
  private readonly logger?: PluginLogger
  private readonly probeOptions?: ProbeBinaryOptions
  private readonly installOptions?: InstallDoroOptions
  private readonly createClient: (options: DoroMcpLaunchOptions) => DoroMcpClient
  private configEpoch = 0
  private installEpoch = 0
  private cachedStatus: { epoch: number; status: DoroBinaryStatus } | null = null
  private disposed = false

  constructor(ctx: Context, options: DoroModeServiceOptions = {}) {
    super(ctx, 'doroMode')
    const profile = ctx.get('profileContext') as { dir?: string } | undefined
    this.paths = options.paths ?? resolveDoroPaths({ profileDir: options.profileDir ?? profile?.dir })
    this.config = loadDoroConfig(this.paths.configFile)
    this.logger = options.logger
    this.probeOptions = options.probeOptions
    this.installOptions = options.installOptions
    this.createClient = options.createClient ?? (launchOpts => new DoroMcpClient(launchOpts))

    const intervalMs = options.reapIntervalMs ?? DEFAULT_REAP_INTERVAL_MS
    ctx.effect(() => {
      const timer = setInterval(() => {
        void this.reapIdleWorkers()
      }, intervalMs)
      timer.unref?.()
      return () => {
        clearInterval(timer)
        void this.dispose()
      }
    }, 'doro-mode.lifecycle')
  }

  getConfig(): DoroModeConfig {
    return { ...this.config }
  }

  activeSessionCount(): number {
    return this.workers.size
  }

  async probeBinary(signal?: AbortSignal): Promise<DoroBinaryStatus> {
    const epoch = this.configEpoch
    const configSnapshot = this.getConfig()
    const status = await probeDoroBinary(configSnapshot, {
      ...this.probeOptions,
      paths: this.paths,
      signal,
    })
    if (!signal?.aborted && epoch === this.configEpoch) {
      this.cachedStatus = { epoch, status }
    }
    return status
  }

  async getSnapshot(signal?: AbortSignal): Promise<DoroModeSnapshot> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const epoch = this.configEpoch
      const configSnapshot = this.getConfig()
      const status = await probeDoroBinary(configSnapshot, {
        ...this.probeOptions,
        paths: this.paths,
        signal,
      })
      if (epoch === this.configEpoch || attempt === 2) {
        if (!signal?.aborted && epoch === this.configEpoch) {
          this.cachedStatus = { epoch, status }
        }
        return {
          config: configSnapshot,
          status,
          activeSessions: this.workers.size,
        }
      }
    }
    const configSnapshot = this.getConfig()
    const status = await this.probeBinary(signal)
    return {
      config: configSnapshot,
      status,
      activeSessions: this.workers.size,
    }
  }

  async updateConfig(rawPatch: unknown, signal?: AbortSignal): Promise<DoroModeSnapshot> {
    const validated = validateDoroConfigPatch(rawPatch)
    if (!validated.ok) {
      throw new Error(validated.error)
    }
    const merged: DoroModeConfig = { ...this.config, ...validated.value }
    this.config = saveDoroConfig(this.paths.configFile, merged)
    this.configEpoch += 1
    this.cachedStatus = null
    // Gracefully retire idle workers so the next call picks up the updated launch flags
    // while preserving named variables via cold session archives.
    await this.retireIdleWorkers()
    return this.getSnapshot(signal)
  }

  async installFromReleases(signal?: AbortSignal): Promise<DoroInstallResult> {
    const installed = await installDoroFromGithubReleases({
      ...this.installOptions,
      paths: this.paths,
      signal,
      beforeReplace: async () => {
        signal?.throwIfAborted()
        // Stop idle workers using the managed binary ONLY once the new binary is
        // downloaded, verified, and probed, so failed downloads never discard in-memory state.
        const managedWorkers = [...this.workers.values()].filter(worker => worker.usesManagedBinary)
        if (managedWorkers.some(worker => worker.activeTurn !== null)) {
          throw new Error('Cannot replace the managed doro binary while a Doro run is active; wait for it to finish and retry.')
        }
        await Promise.all(managedWorkers.map(worker => this.closeWorker(worker)))
      },
    })

    this.installEpoch += 1
    this.cachedStatus = null
    signal?.throwIfAborted()

    // If the user previously entered a missing path or pointed to the managed path,
    // point cleanly to the freshly installed binary only when config did not change concurrently.
    const epochBeforePostProbe = this.configEpoch
    const configBeforePostProbe = this.getConfig()
    const probeAfter = await probeDoroBinary(configBeforePostProbe, {
      ...this.probeOptions,
      paths: this.paths,
      signal,
    })
    signal?.throwIfAborted()
    if (!probeAfter.found && this.configEpoch === epochBeforePostProbe) {
      this.config = saveDoroConfig(this.paths.configFile, {
        ...this.config,
        binaryPath: installed.binaryPath,
      })
      this.configEpoch += 1
      this.cachedStatus = null
    }
    const finalStatus = await this.probeBinary(signal)
    return { ...installed, status: finalStatus }
  }

  async executeRunCode(turn: ExecuteRunCodeTurn): Promise<DoroRunCodeReceipt> {
    if (this.disposed) {
      throw new Error('DoroModeService has been disposed')
    }
    turn.signal?.throwIfAborted()

    const autoDetect = this.config.binaryPath.trim().length === 0
    let usedCache = false
    let status: DoroBinaryStatus
    if (
      this.cachedStatus !== null
      && this.cachedStatus.epoch === this.configEpoch
      && this.cachedStatus.status.found
      && this.cachedStatus.status.binaryPath
    ) {
      if (autoDetect && !(await isRunnableBinaryFile(this.cachedStatus.status.binaryPath))) {
        this.cachedStatus = null
        status = await this.probeBinary(turn.signal)
      } else {
        status = this.cachedStatus.status
        usedCache = true
      }
    } else {
      status = await this.probeBinary(turn.signal)
    }

    if (!status.found || !status.binaryPath) {
      const hint = status.error ? ` (${status.error})` : ''
      throw new Error(
        `doro binary is not available${hint}. Open Plugins → Doro mode → Settings to install doro from GitHub Releases or configure its binary path.`,
      )
    }

    let worker: SessionWorker
    try {
      worker = await this.acquireWorker(turn, status.binaryPath)
    } catch (firstError) {
      if (!usedCache || !autoDetect || this.disposed || turn.signal?.aborted) {
        throw firstError
      }
      this.cachedStatus = null
      const fresh = await this.probeBinary(turn.signal)
      if (!fresh.found || !fresh.binaryPath || fresh.binaryPath === status.binaryPath) {
        throw firstError
      }
      worker = await this.acquireWorker(turn, fresh.binaryPath)
    }

    worker.lastUsedAt = Date.now()
    worker.lastToolsSnapshot = turn.listTools()
    worker.activeTurn = {
      listTools: turn.listTools,
      callTool: turn.callTool,
    }

    const callArgs: DoroRunCodeCallArgs = {
      code: turn.code,
      session: turn.session && turn.session.trim().length > 0
        ? turn.session.trim()
        : defaultDoroSessionName(turn.sessionKey),
      ...(turn.inputs !== undefined ? { inputs: turn.inputs } : {}),
      ...(turn.timeoutMs !== undefined ? { timeout_ms: turn.timeoutMs } : {}),
    }

    try {
      return await worker.client.callRunCode(callArgs, turn.signal)
    } catch (error) {
      // If the worker died or timed out past soft-interrupt grace, drop it so the next call
      // spawns a clean process and wakes from cold archive.
      if (!worker.client.alive) {
        await this.closeWorker(worker)
      }
      throw error
    } finally {
      worker.activeTurn = null
      worker.lastUsedAt = Date.now()
    }
  }

  async releaseSession(sessionKey: string): Promise<void> {
    this.sessionGenerations.set(sessionKey, (this.sessionGenerations.get(sessionKey) ?? 0) + 1)
    this.pendingStartControllers.get(sessionKey)?.abort(new Error('Doro session released'))
    const pendingStart = this.pendingStarts.get(sessionKey)
    if (pendingStart) {
      await pendingStart.catch(() => {})
    }
    const existing = this.workers.get(sessionKey)
    if (existing) {
      await this.closeWorker(existing)
    }
    const pendingClose = this.pendingCloses.get(sessionKey)
    if (pendingClose) {
      await pendingClose
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    for (const [key, gen] of this.sessionGenerations) {
      this.sessionGenerations.set(key, gen + 1)
    }
    for (const controller of this.pendingStartControllers.values()) {
      controller.abort(new Error('DoroModeService disposed'))
    }
    this.pendingStartControllers.clear()
    await Promise.allSettled([...this.pendingStarts.values()])
    const all = [...this.workers.values()]
    this.workers.clear()
    await Promise.allSettled(all.map(worker => this.closeWorker(worker)))
    await Promise.allSettled([...this.pendingCloses.values()])
    await this.bridge.close()
  }

  private async acquireWorker(turn: ExecuteRunCodeTurn, binaryPath: string): Promise<SessionWorker> {
    const { preset, confineWorkdir } = resolveEffectiveDoroLaunch(this.config, turn.permissionMode)
    const workdir = typeof turn.cwd === 'string' && turn.cwd.length > 0 ? turn.cwd : undefined
    const fingerprint = JSON.stringify({
      binaryPath,
      installEpoch: binaryPath === this.paths.managedBinaryPath ? this.installEpoch : 0,
      workdir: workdir ?? '',
      preset,
      confineWorkdir,
      archiveEnabled: this.config.archiveEnabled,
      archiveDir: this.config.archiveDir,
      modulesDir: this.config.modulesDir,
      timeoutMs: this.config.timeoutMs,
      maxResultBytes: this.config.maxResultBytes,
      maxLogBytes: this.config.maxLogBytes,
      idleTtlMs: this.config.idleTtlMs,
    })

    for (;;) {
      if (this.disposed) {
        throw new Error('DoroModeService has been disposed')
      }
      turn.signal?.throwIfAborted()

      // Wait for any in-flight graceful archive-flushing shutdown of the same session
      // before spawning a replacement window process.
      const pendingClose = this.pendingCloses.get(turn.sessionKey)
      if (pendingClose) {
        await pendingClose
        continue
      }

      const existing = this.workers.get(turn.sessionKey)
      if (existing) {
        if (existing.client.alive && existing.fingerprint === fingerprint) {
          return existing
        }
        await this.closeWorker(existing)
        continue
      }

      const inflight = this.pendingStarts.get(turn.sessionKey)
      if (inflight) {
        let started: SessionWorker | undefined
        try {
          started = await inflight
        } catch {
          continue
        }
        if (started.client.alive && started.fingerprint === fingerprint && this.workers.get(turn.sessionKey) === started) {
          return started
        }
        await this.closeWorker(started)
        continue
      }

      const generation = this.sessionGenerations.get(turn.sessionKey) ?? 0
      const startController = new AbortController()
      this.pendingStartControllers.set(turn.sessionKey, startController)
      const startSignal = turn.signal
        ? AbortSignal.any([turn.signal, startController.signal])
        : startController.signal

      const startPromise = this.spawnWorker(turn, binaryPath, preset, confineWorkdir, workdir, fingerprint, startSignal)
      this.pendingStarts.set(turn.sessionKey, startPromise)
      try {
        const worker = await startPromise
        if (this.disposed || (this.sessionGenerations.get(turn.sessionKey) ?? 0) !== generation) {
          await this.closeWorker(worker)
          throw new Error('Doro worker start invalidated by session release or service disposal')
        }
        this.workers.set(turn.sessionKey, worker)
        return worker
      } finally {
        if (this.pendingStarts.get(turn.sessionKey) === startPromise) {
          this.pendingStarts.delete(turn.sessionKey)
        }
        if (this.pendingStartControllers.get(turn.sessionKey) === startController) {
          this.pendingStartControllers.delete(turn.sessionKey)
        }
      }
    }
  }

  private async spawnWorker(
    turn: ExecuteRunCodeTurn,
    binaryPath: string,
    preset: DoroBuiltInPreset,
    confineWorkdir: boolean,
    workdir: string | undefined,
    fingerprint: string,
    startSignal: AbortSignal,
  ): Promise<SessionWorker> {
    let workerRef: SessionWorker | null = null
    const initialTools = turn.listTools()

    const routeHandle = await this.bridge.registerRoute({
      listTools: () => {
        if (workerRef?.activeTurn) return workerRef.activeTurn.listTools()
        return workerRef?.lastToolsSnapshot ?? initialTools
      },
      callTool: async (name, args, signal) => {
        const active = workerRef?.activeTurn
        if (!active) {
          return {
            isError: true,
            content: [{ type: 'text', text: `No active DSH run_code turn to execute tool "${name}".` }],
          }
        }
        return active.callTool(name, args, signal)
      },
    })

    const launchOptions: DoroMcpLaunchOptions = {
      binaryPath,
      bridgeUrl: routeHandle.url,
      ...(workdir ? { workdir } : {}),
      preset,
      confineWorkdir,
      archiveEnabled: this.config.archiveEnabled,
      ...(this.config.archiveDir ? { archiveDir: this.config.archiveDir } : {}),
      ...(this.config.modulesDir ? { modulesDir: this.config.modulesDir } : {}),
      timeoutMs: this.config.timeoutMs,
      maxResultBytes: this.config.maxResultBytes,
      maxLogBytes: this.config.maxLogBytes,
      idleTtlMs: this.config.idleTtlMs,
    }

    const client = this.createClient(launchOptions)
    const worker: SessionWorker = {
      sessionKey: turn.sessionKey,
      fingerprint,
      client,
      routeHandle,
      usesManagedBinary: binaryPath === this.paths.managedBinaryPath,
      activeTurn: null,
      lastToolsSnapshot: initialTools,
      lastUsedAt: Date.now(),
    }
    workerRef = worker

    try {
      await client.start(startSignal)
      this.logger?.debug('worker.started', 'Started doro mcp worker for DSH session.', {
        sessionKey: turn.sessionKey,
        preset,
        confineWorkdir,
      })
      return worker
    } catch (error) {
      routeHandle.dispose()
      await client.close().catch(() => {})
      throw error
    }
  }

  private async closeWorker(worker: SessionWorker): Promise<void> {
    if (this.workers.get(worker.sessionKey) === worker) {
      this.workers.delete(worker.sessionKey)
    }
    worker.activeTurn = null
    worker.routeHandle.dispose()
    const previous = this.pendingCloses.get(worker.sessionKey)
    const closing = (async () => {
      await worker.client.close().catch(() => {})
      if (previous) await previous.catch(() => {})
    })()
    this.pendingCloses.set(worker.sessionKey, closing)
    try {
      await closing
    } finally {
      if (this.pendingCloses.get(worker.sessionKey) === closing) {
        this.pendingCloses.delete(worker.sessionKey)
      }
    }
  }

  private async retireIdleWorkers(): Promise<void> {
    const idle = [...this.workers.values()].filter(worker => worker.activeTurn === null)
    await Promise.allSettled(idle.map(worker => this.closeWorker(worker)))
  }

  private async reapIdleWorkers(): Promise<void> {
    if (this.disposed) return
    const idleBudget = this.config.idleTtlMs
    if (idleBudget <= 0) return
    const threshold = Math.max(idleBudget, MIN_PROCESS_IDLE_MS)
    const now = Date.now()
    const expired = [...this.workers.values()].filter(
      worker => worker.activeTurn === null && now - worker.lastUsedAt >= threshold,
    )
    await Promise.allSettled(expired.map(worker => this.closeWorker(worker)))
  }
}
