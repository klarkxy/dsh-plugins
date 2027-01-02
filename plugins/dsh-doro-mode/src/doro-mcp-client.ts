/**
 * Zero-dependency MCP stdio JSON-RPC 2.0 client for `doro mcp`.
 *
 * Manages one spawned `doro mcp` process, performs the MCP initialize handshake,
 * forwards cancellation signals via `notifications/cancelled` (triggering doro's
 * VM-level soft interrupt), and closes stdin cleanly on shutdown so doro flushes
 * cold session archives to disk before exiting.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type { DoroBuiltInPreset, DoroRunCodeReceipt } from './contracts.ts'

export interface DoroMcpLaunchOptions {
  binaryPath: string
  bridgeUrl: string
  workdir?: string
  namespace?: string
  preset: DoroBuiltInPreset
  confineWorkdir: boolean
  archiveEnabled: boolean
  archiveDir?: string
  modulesDir?: string
  timeoutMs: number
  maxResultBytes: number
  maxLogBytes: number
  idleTtlMs: number
  /** Extra CLI args prepended before `mcp` (primarily for running test stubs via `process.execPath`). */
  prefixArgs?: readonly string[]
  /** Extra CLI args (primarily for testing with custom stub commands). */
  extraArgs?: readonly string[]
  /** Override startup handshake timeout in ms. */
  startupTimeoutMs?: number
  /** Grace period in ms after sending notifications/cancelled before forcing abort. */
  cancelGraceMs?: number
}

export interface DoroRunCodeCallArgs {
  code: string
  session?: string
  inputs?: Record<string, unknown>
  timeout_ms?: number
}

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

const DEFAULT_STARTUP_TIMEOUT_MS = 15_000
const DEFAULT_CANCEL_GRACE_MS = 5_000
const SHUTDOWN_GRACE_MS = 3_000
const MAX_STDERR_CHARS = 8_192

export function buildDoroMcpArgs(options: DoroMcpLaunchOptions): string[] {
  const args: string[] = ['mcp', '--trust-mode']
  if (options.preset !== 'none') {
    args.push('--preset', options.preset)
  }
  if (options.confineWorkdir) {
    args.push('--confine-workdir')
  }
  if (typeof options.workdir === 'string' && options.workdir.length > 0) {
    args.push('--workdir', options.workdir)
  }
  if (options.namespace && options.namespace.trim().length > 0) {
    args.push('--namespace', options.namespace.trim())
  }
  args.push('--mcp-server', `dsh=${options.bridgeUrl}`)
  if (!options.archiveEnabled) {
    args.push('--no-archive')
  } else if (options.archiveDir && options.archiveDir.trim().length > 0) {
    args.push('--archive-dir', options.archiveDir.trim())
  }
  if (options.modulesDir && options.modulesDir.trim().length > 0) {
    args.push('--modules-dir', options.modulesDir.trim())
  }
  args.push('--timeout', options.timeoutMs === 0 ? '0s' : `${options.timeoutMs}ms`)
  args.push('--max-result-bytes', String(options.maxResultBytes))
  args.push('--max-log-bytes', String(options.maxLogBytes))
  args.push('--idle-ttl', options.idleTtlMs === 0 ? '0s' : `${options.idleTtlMs}ms`)
  if (options.extraArgs && options.extraArgs.length > 0) {
    args.push(...options.extraArgs)
  }
  return args
}

function parseRunCodeReceipt(callResult: unknown): DoroRunCodeReceipt {
  if (!callResult || typeof callResult !== 'object') {
    throw new Error('doro mcp returned an empty tools/call result')
  }
  const record = callResult as Record<string, unknown>
  if (record.structuredContent && typeof record.structuredContent === 'object' && !Array.isArray(record.structuredContent)) {
    const structured = record.structuredContent as Record<string, unknown>
    if (typeof structured.status === 'string') {
      return structured as unknown as DoroRunCodeReceipt
    }
  }
  if (Array.isArray(record.content)) {
    for (const item of record.content) {
      if (item && typeof item === 'object' && (item as Record<string, unknown>).type === 'text') {
        const text = (item as Record<string, unknown>).text
        if (typeof text === 'string' && text.trim().length > 0) {
          try {
            const parsed = JSON.parse(text) as unknown
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof (parsed as Record<string, unknown>).status === 'string') {
              return parsed as DoroRunCodeReceipt
            }
          } catch {
            // Fall through to plain-text wrapper below.
          }
          if (record.isError === true) {
            return {
              status: 'error',
              error: { status: 'error', message: text },
            }
          }
          return {
            status: 'completed',
            has_result: true,
            result: text,
          }
        }
      }
    }
  }
  if (record.isError === true) {
    return { status: 'error', error: { status: 'error', message: 'doro mcp returned an unspecified error' } }
  }
  return { status: 'completed' }
}

export class DoroMcpClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private nextId = 1
  private readonly pending = new Map<number, PendingRequest>()
  private stdoutBuffer = ''
  private stderrTail = ''
  private closed = false
  private retired = false
  private exited = false
  private started = false
  private closePromise: Promise<void> | null = null
  private _serverInstructions = ''
  private _toolDescription = ''

  constructor(private readonly options: DoroMcpLaunchOptions) {}

  get alive(): boolean {
    return (
      this.started
      && !this.closed
      && !this.retired
      && !this.exited
      && this.child !== null
      && this.child.exitCode === null
      && this.child.signalCode === null
      && !this.child.killed
    )
  }

  get serverInstructions(): string {
    return this._serverInstructions
  }

  get toolDescription(): string {
    return this._toolDescription
  }

  async start(signal?: AbortSignal): Promise<void> {
    if (this.closed) throw new Error('DoroMcpClient is already closed')
    if (this.started) return
    signal?.throwIfAborted()

    const args = [...(this.options.prefixArgs ?? []), ...buildDoroMcpArgs(this.options)]
    const child = spawn(this.options.binaryPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    this.child = child

    const onStreamError = (streamName: string) => (error: Error) => {
      if (this.closed) return
      this.retireWithError(new Error(`doro mcp ${streamName} error: ${error.message}`))
    }
    child.stdin.on('error', onStreamError('stdin'))
    child.stdout.on('error', onStreamError('stdout'))
    child.stderr.on('error', onStreamError('stderr'))

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      this.handleStdoutChunk(chunk)
    })
    const onStdoutClosed = () => {
      const trailing = this.stdoutBuffer.trim()
      this.stdoutBuffer = ''
      if (trailing.length > 0) {
        this.handleJsonLine(trailing)
      }
      if (!this.closed && (!this.exited || this.pending.size > 0)) {
        const detail = this.stderrTail.trim()
        const suffix = detail ? `: ${detail}` : ''
        this.retireWithError(new Error(`doro mcp stdout closed unexpectedly${suffix}`))
      }
    }
    child.stdout.on('end', onStdoutClosed)
    child.stdout.on('close', onStdoutClosed)
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail += chunk
      if (this.stderrTail.length > MAX_STDERR_CHARS) {
        this.stderrTail = this.stderrTail.slice(-MAX_STDERR_CHARS)
      }
    })
    child.on('error', (error) => {
      this.exited = true
      this.retireWithError(new Error(`doro mcp process error: ${error.message}`))
    })
    child.on('exit', (code, exitSignal) => {
      this.exited = true
      const detail = this.stderrTail.trim()
      const suffix = detail ? `: ${detail}` : ''
      this.failAllPending(
        new Error(`doro mcp exited unexpectedly (code=${String(code)}, signal=${String(exitSignal)})${suffix}`),
      )
    })

    const timeoutMs = this.options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS
    const timeoutController = new AbortController()
    const timer = setTimeout(() => timeoutController.abort(new Error(`doro mcp startup timed out after ${timeoutMs}ms`)), timeoutMs)
    const startSignal = signal ? AbortSignal.any([signal, timeoutController.signal]) : timeoutController.signal

    try {
      const initResult = await this.sendRequest('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'dsh-doro-mode', version: '0.1.0' },
      }, startSignal) as Record<string, unknown>

      if (typeof initResult?.instructions === 'string') {
        this._serverInstructions = initResult.instructions
      }

      this.sendNotification('notifications/initialized')

      const listResult = await this.sendRequest('tools/list', {}, startSignal) as {
        tools?: Array<{ name?: string; description?: string }>
      }
      const runCodeTool = Array.isArray(listResult?.tools)
        ? listResult.tools.find(tool => tool?.name === 'run_code')
        : undefined
      if (!runCodeTool) {
        throw new Error('doro mcp did not expose the expected "run_code" tool')
      }
      this._toolDescription = typeof runCodeTool.description === 'string' ? runCodeTool.description : ''
      this.started = true
    } catch (error) {
      await this.close()
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  async callRunCode(args: DoroRunCodeCallArgs, signal?: AbortSignal): Promise<DoroRunCodeReceipt> {
    if (!this.alive) {
      throw new Error('doro mcp process is not running')
    }
    signal?.throwIfAborted()

    const id = this.nextId++
    const cancelGraceMs = this.options.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS
    const effectiveTimeoutMs = args.timeout_ms !== undefined ? args.timeout_ms : this.options.timeoutMs

    const payloadArgs: Record<string, unknown> = { code: args.code }
    if (args.session !== undefined && args.session.length > 0) payloadArgs.session = args.session
    if (args.inputs !== undefined) payloadArgs.inputs = args.inputs
    if (args.timeout_ms !== undefined) payloadArgs.timeout_ms = args.timeout_ms

    const result = await new Promise<unknown>((resolve, reject) => {
      let graceTimer: ReturnType<typeof setTimeout> | undefined
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined
      const cleanup = () => {
        if (graceTimer !== undefined) clearTimeout(graceTimer)
        if (deadlineTimer !== undefined) clearTimeout(deadlineTimer)
        signal?.removeEventListener('abort', onAbort)
      }
      const onAbort = () => {
        // Ask doro to trigger VM-level soft interrupt rather than killing the VM.
        try {
          this.sendNotification('notifications/cancelled', {
            requestId: id,
            reason: 'cancelled by host',
          })
        } catch {
          // If stdin is already gone, fall through to grace expiry.
        }
        graceTimer = setTimeout(() => {
          if (!this.pending.delete(id)) return
          cleanup()
          this.retired = true
          const abortErr = new Error('doro run_code aborted after soft-interrupt grace expired')
          abortErr.name = 'AbortError'
          void this.close()
          reject(abortErr)
        }, cancelGraceMs)
      }

      if (effectiveTimeoutMs > 0) {
        const hostDeadlineMs = effectiveTimeoutMs + cancelGraceMs
        deadlineTimer = setTimeout(() => {
          if (!this.pending.delete(id)) return
          cleanup()
          this.retired = true
          const timeoutErr = new Error(`doro run_code response timed out after ${hostDeadlineMs}ms`)
          void this.close()
          reject(timeoutErr)
        }, hostDeadlineMs)
      }

      this.pending.set(id, {
        resolve: (value) => {
          cleanup()
          resolve(value)
        },
        reject: (error) => {
          cleanup()
          reject(error)
        },
      })

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true })
      }

      try {
        this.writeJsonLine({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: {
            name: 'run_code',
            arguments: payloadArgs,
          },
        })
      } catch (error) {
        this.pending.delete(id)
        cleanup()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })

    return parseRunCodeReceipt(result)
  }

  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise
    this.closed = true
    this.closePromise = this.performClose()
    return this.closePromise
  }

  private async performClose(): Promise<void> {
    const child = this.child
    this.child = null
    this.failAllPending(new Error('doro mcp client closed'))
    if (!child) return
    if (this.exited || child.exitCode !== null || child.signalCode !== null) return

    await new Promise<void>((resolve) => {
      let finished = false
      const done = () => {
        if (finished) return
        finished = true
        clearTimeout(termTimer)
        clearTimeout(killTimer)
        resolve()
      }

      child.once('exit', done)
      child.once('close', done)

      // Closing stdin sends EOF so doro mcp gracefully flushes cold session archives.
      try {
        child.stdin.end()
      } catch {
        // Ignore broken pipe.
      }

      const termTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try { child.kill('SIGTERM') } catch { /* ignore */ }
        }
      }, SHUTDOWN_GRACE_MS)

      const killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try { child.kill('SIGKILL') } catch { /* ignore */ }
        }
        done()
      }, SHUTDOWN_GRACE_MS + 1_500)
    })
  }

  private sendRequest(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.delete(id)) return
        const reason = signal?.reason
        const err = reason instanceof Error ? reason : new Error(String(reason ?? 'request aborted'))
        reject(err)
      }
      this.pending.set(id, {
        resolve: (value) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(value)
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort)
          reject(error)
        },
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        this.writeJsonLine({ jsonrpc: '2.0', id, method, params })
      } catch (error) {
        this.pending.delete(id)
        signal?.removeEventListener('abort', onAbort)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private sendNotification(method: string, params?: Record<string, unknown>): void {
    const frame: Record<string, unknown> = { jsonrpc: '2.0', method }
    if (params !== undefined) frame.params = params
    this.writeJsonLine(frame)
  }

  private writeJsonLine(payload: Record<string, unknown>): void {
    if (!this.child || this.child.stdin.destroyed) {
      throw new Error('doro mcp stdin is not writable')
    }
    this.child.stdin.write(`${JSON.stringify(payload)}\n`, 'utf8')
  }

  private handleStdoutChunk(chunk: string): void {
    this.stdoutBuffer += chunk
    while (true) {
      const nl = this.stdoutBuffer.indexOf('\n')
      if (nl === -1) break
      const line = this.stdoutBuffer.slice(0, nl).trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(nl + 1)
      if (!line) continue
      this.handleJsonLine(line)
    }
  }

  private handleJsonLine(line: string): void {
    let msg: Record<string, unknown>
    try {
      const parsed = JSON.parse(line) as unknown
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        this.retireWithError(new Error(`doro mcp emitted non-object JSON-RPC frame: ${line.slice(0, 120)}`))
        return
      }
      msg = parsed as Record<string, unknown>
    } catch {
      this.retireWithError(new Error(`doro mcp emitted malformed JSON-RPC frame: ${line.slice(0, 120)}`))
      return
    }

    // Distinguish server-initiated JSON-RPC requests/notifications from responses
    // so an inbound server request with a colliding numeric id never settles a client call.
    if (typeof msg.method === 'string') {
      if ('id' in msg && msg.id !== undefined && msg.id !== null) {
        try {
          if (msg.method === 'ping') {
            this.writeJsonLine({ jsonrpc: '2.0', id: msg.id, result: {} })
          } else {
            this.writeJsonLine({
              jsonrpc: '2.0',
              id: msg.id,
              error: { code: -32601, message: `Method not found: ${msg.method}` },
            })
          }
        } catch {
          // Ignore write failures while shutting down.
        }
      }
      return
    }

    const id = msg.id
    if (typeof id !== 'number' || (!('result' in msg) && !('error' in msg))) return
    const waiter = this.pending.get(id)
    if (!waiter) return
    this.pending.delete(id)

    if (msg.error && typeof msg.error === 'object') {
      const errObj = msg.error as { code?: unknown; message?: unknown }
      const message = typeof errObj.message === 'string' ? errObj.message : 'MCP JSON-RPC error'
      waiter.reject(new Error(`doro mcp error (${String(errObj.code ?? 'unknown')}): ${message}`))
      return
    }
    waiter.resolve(msg.result)
  }

  private retireWithError(error: Error): void {
    this.retired = true
    this.failAllPending(error)
    if (!this.closed) {
      void this.close()
    }
  }

  private failAllPending(error: Error): void {
    for (const waiter of this.pending.values()) {
      waiter.reject(error)
    }
    this.pending.clear()
  }
}
