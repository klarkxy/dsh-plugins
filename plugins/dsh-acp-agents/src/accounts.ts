import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm, rmdir } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { cliEnvironment, runCli } from '@klarkxy/dsh-plugin-kit/cli-process'
import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import type { AccountState, AcpSettingsState, CliState, LoginOperationState, LoginStatus } from './protocol.ts'
import { accountArgs, accountEnvironment, accountIdValid, builtinCli, copyableLoginCommand, credentialPath, routeForAccount, supportsAccounts, type BuiltinCliSpec, BUILTIN_CLIS } from './catalog.ts'
import type { CustomAgentConfig } from './config.ts'
import { AcpEngine, type AcpAgentDefinition } from './engine.ts'
import { launchSpec, redactSecrets, resolveOnPath, validateCommand } from './spawn.ts'

export interface StoredAcpAccount {
  version: 1
  cli: string
  id: string
  name: string
  createdAt: number
}

export interface StoredCustomAgent {
  version: 1
  id: string
  name: string
  command: string
  args: string[]
  createdAt: number
  updatedAt: number
}

export interface AccountStoreTable {
  get(key: string): StoredAcpAccount | undefined
  put(key: string, value: StoredAcpAccount): Promise<void>
  delete(key: string): Promise<boolean>
  entries(): IterableIterator<[string, StoredAcpAccount]>
}

export interface CustomAgentStoreTable {
  get(key: string): StoredCustomAgent | undefined
  put(key: string, value: StoredCustomAgent): Promise<void>
  delete(key: string): Promise<boolean>
  entries(): IterableIterator<[string, StoredCustomAgent]>
}

const VERSION_TIMEOUT_MS = 5_000
const STATUS_TIMEOUT_MS = 10_000
const LOGIN_TIMEOUT_MS = 10 * 60_000

interface LoginOperation extends LoginOperationState {
  controller: AbortController
}

function accountIdFromName(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 32)
  return /^[a-z0-9]/.test(slug) ? slug : `acct-${randomUUID().slice(0, 8)}`
}

function accountKey(cli: string, id: string): string {
  return `${cli}/${id}`
}

function firstLine(value: string): string | undefined {
  return value.split(/\r?\n/).map(line => line.trim()).find(Boolean)
}

function containedPath(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function extractLoginDetails(text: string): { url?: string; deviceCode?: string } {
  const out: { url?: string; deviceCode?: string } = {}
  const urlMatch = text.match(/https?:\/\/[^\s<>"'`]+/i)
  if (urlMatch) {
    try {
      const url = new URL(urlMatch[0])
      for (const key of [...url.searchParams.keys()]) {
        if (/^(code|token|access_token|refresh_token|id_token|session_token|auth_token)$/i.test(key)) url.searchParams.delete(key)
      }
      out.url = url.toString()
    } catch {
      // Never expose an unparsed authorization URL.
    }
  }
  const devicePatterns = [
    /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/,
    /(?:device code|user code|verification code|one-time code|设备码|验证码|\bcode)\s*[:：]\s*([A-Z0-9][A-Z0-9-]{3,19})\b/i,
  ]
  for (const pattern of devicePatterns) {
    const match = text.replace(/https?:\/\/\S+/gi, '').match(pattern)
    if (match) { out.deviceCode = match[1]; break }
  }
  return out
}

function operationPublic(operation: LoginOperation): LoginOperationState {
  const { controller: _controller, ...state } = operation
  if (state.status !== 'running') {
    delete state.url
    delete state.deviceCode
  }
  return state
}

function abortError(): Error {
  return Object.assign(new Error('The login was cancelled.'), { name: 'AbortError' })
}

export class AcpAccountManager {
  private discovered = new Map<string, string>()
  private versions = new Map<string, { version?: string; error?: string }>()
  private statuses = new Map<string, LoginStatus>()
  private logins = new Map<string, LoginOperation>()
  private definitions: AcpAgentDefinition[] = []
  private readonly checks = new Map<string, AbortController>()
  private stopped = false
  private readonly mutations = new Map<string, Promise<void>>()
  private readonly operations = new Map<AbortController, { route: string; task: Promise<unknown> }>()
  private readonly deleting = new Set<string>()

  private assertOpen(route = ''): void {
    if (this.stopped || this.deleting.has(route)) throw new Error('ACP account or plugin is closing.')
  }

  private async mutate(key: string, work: () => Promise<void>): Promise<void> {
    this.assertOpen()
    if (this.mutations.has(key)) throw new Error('An update is already in progress.')
    const task = work()
    this.mutations.set(key, task)
    try { await task } finally { this.mutations.delete(key) }
  }

  private async track<T>(route: string, controller: AbortController, work: () => Promise<T>): Promise<T> {
    this.assertOpen(route)
    const task = work()
    this.operations.set(controller, { route, task })
    try { return await task } finally { this.operations.delete(controller) }
  }

  private async stopOperations(route?: string): Promise<void> {
    const tasks = []
    for (const [controller, operation] of this.operations) {
      if (route && operation.route !== route) continue
      controller.abort()
      tasks.push(operation.task)
    }
    await Promise.allSettled(tasks)
  }

  async dispose(): Promise<void> {
    this.stopped = true
    await this.stopOperations()
    await Promise.allSettled(this.mutations.values())
    this.logins.clear()
  }

  constructor(readonly options: {
    engine: AcpEngine
    profileDir: string
    accounts: AccountStoreTable
    customAgents: CustomAgentStoreTable
    configCustomAgents: CustomAgentConfig[]
    logger?: PluginLogger
    versionTimeoutMs?: number
    statusTimeoutMs?: number
    loginTimeoutMs?: number
  }) {}

  definitionsSnapshot(): AcpAgentDefinition[] { return [...this.definitions] }

  get dataDir(): string { return join(this.options.profileDir, 'acp-agents') }
  get accountsRoot(): string { return join(this.dataDir, 'accounts') }

  accountDir(cli: string, id: string): string {
    return join(this.accountsRoot, cli, id)
  }

  scan(): Map<string, string> {
    const env = cliEnvironment()
    this.discovered = new Map()
    for (const spec of BUILTIN_CLIS) {
      const path = resolveOnPath(spec.command, env)
      if (path) this.discovered.set(spec.id, path)
    }
    return new Map(this.discovered)
  }

  storedAccounts(): StoredAcpAccount[] {
    return [...this.options.accounts.entries()].map(([, account]) => account)
  }

  storedCustomAgents(): StoredCustomAgent[] {
    return [...this.options.customAgents.entries()].map(([, agent]) => agent)
  }

  async refresh(input: { probeVersions?: boolean; signal?: AbortSignal; rescan?: boolean } = {}): Promise<string[]> {
    this.assertOpen()
    if (input.rescan !== false) this.scan()
    const definitions: AcpAgentDefinition[] = []
    for (const spec of BUILTIN_CLIS) {
      if (!this.discovered.has(spec.id)) continue
      definitions.push({
        route: routeForAccount(spec.id),
        name: spec.name,
        command: this.discovered.get(spec.id)!,
        args: accountArgs(spec),
        env: accountEnvironment(spec),
        sessionPerProcess: spec.sessionPerProcess,
        stderrErrorMarker: spec.stderrErrorMarker,
      })
      if (!supportsAccounts(spec)) continue
      for (const account of this.storedAccounts().filter(row => row.cli === spec.id)) {
        if (this.deleting.has(routeForAccount(spec.id, account.id))) continue
        const dir = this.accountDir(spec.id, account.id)
        definitions.push({
          route: routeForAccount(spec.id, account.id),
          generation: account.createdAt,
          name: `${spec.name} (${account.name})`,
          command: this.discovered.get(spec.id)!,
          args: accountArgs(spec, dir),
          env: accountEnvironment(spec, dir),
          sessionPerProcess: spec.sessionPerProcess,
          stderrErrorMarker: spec.stderrErrorMarker,
        })
      }
    }
    const configured = new Set<string>()
    for (const agent of this.options.configCustomAgents) {
      configured.add(agent.id)
      definitions.push({ route: `acp-custom-${agent.id}`, name: agent.name || agent.id, command: agent.command, args: agent.args ?? [] })
    }
    for (const agent of this.storedCustomAgents()) {
      if (configured.has(agent.id)) continue
      definitions.push({ route: `acp-custom-${agent.id}`, name: agent.name, command: agent.command, args: agent.args, generation: agent.updatedAt })
    }
    for (const definition of definitions) {
      validateCommand(definition.command)
      definition.command = resolveOnPath(definition.command, cliEnvironment()) ?? definition.command
    }
    this.definitions = definitions
    this.options.engine.updateRoutes(definitions)
    if (input.probeVersions) {
      const controller = new AbortController()
      const signal = input.signal ? AbortSignal.any([controller.signal, input.signal]) : controller.signal
      await this.track('', controller, () => this.probeVersions(signal))
    }
    return this.routes()
  }

  routes(): string[] {
    return this.definitions.map(definition => definition.route)
  }

  private async probeVersions(signal?: AbortSignal): Promise<void> {
    await mkdir(this.dataDir, { recursive: true })
    signal?.throwIfAborted()
    await Promise.all(BUILTIN_CLIS.map(async spec => {
      if (!this.discovered.has(spec.id)) {
        this.versions.delete(spec.id)
        return
      }
      try {
        const executable = launchSpec(this.discovered.get(spec.id)!, spec.versionArgs, accountEnvironment(spec))
        const output = await runCli(executable, [], {
          cwd: this.dataDir,
          signal: signal ?? new AbortController().signal,
          timeoutMs: this.options.versionTimeoutMs ?? VERSION_TIMEOUT_MS,
          maxOutputBytes: 64 * 1024,
        })
        const text = firstLine(output.stdout) ?? firstLine(output.stderr)
        if (output.exitCode === 0 && text) this.versions.set(spec.id, { version: text.slice(0, 160) })
        else this.versions.set(spec.id, { error: `exit code ${output.exitCode}` })
      } catch (error) {
        this.versions.set(spec.id, { error: error instanceof Error ? error.message : String(error) })
      }
    }))
  }

  async addAccount(input: { cli?: unknown; id?: unknown; name?: unknown }): Promise<void> {
    const cli = String(input.cli ?? '')
    const rawName = String(input.name ?? '').trim()
    const id = String(input.id ?? '').trim() || accountIdFromName(rawName)
    const name = rawName || id
    const spec = builtinCli(cli)
    if (!spec) throw new Error('Unknown built-in CLI.')
    if (!accountIdValid(id)) throw new Error('Account id must use lowercase letters, digits, dash, or underscore, and be at most 32 characters.')
    if (!supportsAccounts(spec)) throw new Error(`${spec.name} does not support isolated accounts on this platform.`)
    if (!this.discovered.has(cli)) throw new Error(`${spec.name} was not found on PATH.`)
    if (!name || name.length > 80) throw new Error('Account name is required and must be at most 80 characters.')
    const key = accountKey(cli, id)
    await this.mutate(key, async () => {
      if (this.options.accounts.get(key)) throw new Error('That account id already exists for this CLI.')
      const dir = this.accountDir(cli, id)
      await mkdir(join(this.accountsRoot, cli), { recursive: true })
      try { await mkdir(dir) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('This account directory already exists. Choose another ID or move the old directory first.')
        throw error
      }
      try { await this.options.accounts.put(key, { version: 1, cli, id, name, createdAt: Date.now() }) }
      catch (error) {
        await rmdir(dir).catch(() => {}) // Never remove files created by another process.
        throw error
      }
    })
  }

  async deleteAccount(input: { cli?: unknown; id?: unknown; accountId?: unknown }): Promise<void> {
    const cli = String(input.cli ?? '')
    const id = String(input.accountId ?? input.id ?? '')
    const key = accountKey(cli, id)
    if (!this.options.accounts.get(key)) throw new Error('Account not found.')
    const target = this.accountDir(cli, id)
    if (!containedPath(this.accountsRoot, target)) throw new Error('Refusing to delete an account directory outside the plugin accounts directory.')
    await this.mutate(key, async () => {
      const route = routeForAccount(cli, id)
      this.deleting.add(route)
      try {
        this.definitions = this.definitions.filter(item => item.route !== route)
        this.options.engine.updateRoutes(this.definitions)
        await Promise.all([this.stopOperations(route), this.options.engine.disposeRoute(route)])
        for (const [key, login] of this.logins) {
          if (login.cli === cli && login.accountId === id) this.logins.delete(key)
        }
        this.statuses.delete(route)
        const backup = target + '.deleting-' + randomUUID()
        const moved = existsSync(target)
        if (moved) await rename(target, backup)
        try {
          if (!await this.options.accounts.delete(key)) throw new Error('Account not found.')
        } catch (error) {
          if (moved) await rename(backup, target)
          throw error
        }
        if (moved) {
          try { await rm(backup, { recursive: true, force: true, maxRetries: 3 }) }
          catch { throw new Error('Account removed. Close the CLI and remove the remaining account files at ' + backup) }
        }
      } finally {
        this.deleting.delete(route)
        if (!this.stopped && this.options.accounts.get(key)) await this.refresh({ rescan: false })
      }
    })
  }

  async upsertCustomAgent(input: { id?: unknown; name?: unknown; command?: unknown; args?: unknown; edit?: unknown }): Promise<void> {
    const id = String(input.id ?? '').trim() || accountIdFromName(String(input.name ?? '').trim())
    if (!/^[a-z0-9][a-z0-9_-]{0,48}$/.test(id)) throw new Error('Custom agent id must use lowercase letters, digits, dash, or underscore.')
    if (this.options.configCustomAgents.some(agent => agent.id === id)) throw new Error('This custom agent id is already used by plugin configuration.')
    const name = String(input.name ?? '').trim() || id
    const command = String(input.command ?? '').trim()
    validateCommand(command)
    if (name.length > 80) throw new Error('Custom agent name must be at most 80 characters.')
    const args = input.args === undefined ? [] : input.args
    if (!Array.isArray(args) || args.length > 32 || args.some(arg => typeof arg !== 'string' || arg.length > 1000)) {
      throw new Error('Expected up to 32 arguments of at most 1000 characters each.')
    }
    await this.mutate('custom/' + id, async () => {
      const existing = this.options.customAgents.get(id)
      if (input.edit === true && !existing) throw new Error('Custom agent not found.')
      if (input.edit !== true && existing) throw new Error('Custom agent id already exists.')
      const now = Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1)
      await this.options.customAgents.put(id, { version: 1, id, name, command, args, createdAt: existing?.createdAt ?? now, updatedAt: now })
    })
  }

  async deleteCustomAgent(input: { id?: unknown }): Promise<void> {
    const id = String(input.id ?? '')
    if (this.options.configCustomAgents.some(agent => agent.id === id)) throw new Error('Custom agents from plugin configuration are read-only.')
    await this.mutate('custom/' + id, async () => {
      if (!await this.options.customAgents.delete(id)) throw new Error('Custom agent not found.')
    })
  }

  markRouteAuth(route: string, status: LoginStatus): void {
    if (this.stopped || this.deleting.has(route)) return
    this.checks.delete(route)
    if (status === 'signed-in') {
      for (const [id, login] of this.logins) {
        if (['manual', 'failed', 'cancelled'].includes(login.status) && routeForAccount(login.cli, login.accountId) === route) this.logins.delete(id)
      }
    }
    this.statuses.set(route, status)
  }

  markRouteSuccess(route: string): void {
    if (builtinCli(route.replace(/^acp-/, '').split('@')[0])) this.markRouteAuth(route, 'signed-in')
  }

  private async commandOutput(spec: BuiltinCliSpec, command: { command: string; args: string[] }, accountId: string | undefined, timeoutMs: number, signal: AbortSignal, onOutput?: (line: string) => void): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    const dir = accountId ? this.accountDir(spec.id, accountId) : undefined
    await mkdir(dir ?? this.dataDir, { recursive: true })
    signal.throwIfAborted()
    const executable = launchSpec(command.command === spec.command ? this.discovered.get(spec.id) ?? command.command : command.command, command.args, accountEnvironment(spec, dir))
    return await runCli(executable, [], {
      cwd: dir ?? this.dataDir,
      signal,
      timeoutMs,
      maxOutputBytes: 256 * 1024,
      // Keep runCli's lifetime and byte limits. Some CLIs wait for
      // authorization after printing a partial line to stderr.
      spawnChild: onOutput ? ((...args: Parameters<typeof spawn>) => {
        const child = spawn(...args)
        for (const pipe of [child.stdout, child.stderr]) {
          const decoder = new StringDecoder('utf8')
          let tail = ''
          pipe?.on('data', (chunk: Buffer) => {
            tail = (tail + decoder.write(chunk)).slice(-8192)
            const lines = tail.split(/\r?\n/)
            tail = lines.at(-1) ?? ''
            for (const line of lines) onOutput(line)
          })
        }
        return child
      }) as typeof spawn : undefined,
    })
  }

  async checkStatus(input: { cli?: unknown; accountId?: unknown }): Promise<LoginStatus> {
    const cli = String(input.cli ?? '')
    const accountId = input.accountId === undefined || input.accountId === null || input.accountId === '' ? undefined : String(input.accountId)
    const spec = builtinCli(cli)
    if (!spec) throw new Error('Unknown built-in CLI.')
    if (accountId && !this.options.accounts.get(accountKey(cli, accountId))) throw new Error('Account not found.')
    const route = routeForAccount(cli, accountId)
    if (accountId && !supportsAccounts(spec)) throw new Error('Account isolation is unavailable on this platform.')
    const controller = new AbortController()
    this.checks.set(route, controller)
    return this.track(route, controller, async () => {
      let status: LoginStatus = 'unknown'
      if (spec.status) {
        try {
          const output = await this.commandOutput(spec, spec.status, accountId, this.options.statusTimeoutMs ?? STATUS_TIMEOUT_MS, controller.signal)
          status = output.exitCode === 0 ? 'signed-in' : 'signed-out'
        } catch {
          status = 'unknown'
        }
      }
      if (status === 'unknown' && spec.credentialFile) {
        const file = credentialPath(spec, accountId ? this.accountDir(cli, accountId) : undefined)
        if (file) status = existsSync(file) ? 'signed-in' : 'signed-out'
      }
      if (status === 'unknown') status = this.statuses.get(route) ?? 'unknown'
      controller.signal.throwIfAborted()
      if (this.checks.get(route) !== controller) return this.statuses.get(route) ?? 'unknown'
      this.markRouteAuth(route, status)
      return status
    }).finally(() => {
      if (this.checks.get(route) === controller) this.checks.delete(route)
    })
  }

  async startLogin(input: { cli?: unknown; accountId?: unknown }): Promise<LoginOperationState> {
    const cli = String(input.cli ?? '')
    const accountId = input.accountId === undefined || input.accountId === null || input.accountId === '' ? undefined : String(input.accountId)
    const spec = builtinCli(cli)
    if (!spec) throw new Error('Unknown built-in CLI.')
    if (!this.discovered.has(cli)) throw new Error(`${spec.name} was not found on PATH.`)
    if (accountId) {
      if (!supportsAccounts(spec)) throw new Error(`${spec.name} does not support isolated accounts on this platform.`)
      if (!this.options.accounts.get(accountKey(cli, accountId))) throw new Error('Account not found.')
      this.assertOpen(routeForAccount(cli, accountId))
    }
    this.assertOpen()
    const existing = [...this.logins.values()].find(login => login.cli === cli && login.accountId === accountId && login.status === 'running')
    if (existing) return operationPublic(existing)
    for (const [id, old] of this.logins) {
      if (old.cli !== cli || old.accountId !== accountId) continue
      if (this.operations.has(old.controller)) throw new Error('The previous login is still closing. Try again shortly.')
      this.logins.delete(id)
    }
    const operation: LoginOperation = {
      id: randomUUID(), cli, accountId, mode: 'manual', status: 'running', startedAt: Date.now(), controller: new AbortController(),
    }
    this.logins.set(operation.id, operation)
    const route = routeForAccount(cli, accountId)
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      operation.controller.abort()
    }, this.options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS)
    timeout.unref?.()
    void this.track(route, operation.controller, () => this.runLogin(operation, spec)).catch(error => {
      operation.status = !timedOut && operation.controller.signal.aborted ? 'cancelled' : 'failed'
      operation.message = timedOut ? 'Login timed out.' : redactSecrets(error instanceof Error ? error.message : String(error))
      operation.endedAt = Date.now()
    }).finally(() => {
      clearTimeout(timeout)
      delete operation.url
      delete operation.deviceCode
    })
    return operationPublic(operation)
  }

  private async runLogin(operation: LoginOperation, spec: BuiltinCliSpec): Promise<void> {
    const route = routeForAccount(spec.id, operation.accountId)
    const signal = operation.controller.signal
    if (operation.accountId) await mkdir(this.accountDir(spec.id, operation.accountId), { recursive: true })
    signal.throwIfAborted()
    operation.mode = 'acp'
    operation.command = copyableLoginCommand(spec, operation.accountId ? this.accountDir(spec.id, operation.accountId) : undefined)
    const authenticated = await this.options.engine.login(route, operation.id, signal)
    signal.throwIfAborted()
    if (!authenticated && spec.login) {
      operation.mode = 'command'
      await this.runCommandLogin(operation, spec)
      signal.throwIfAborted()
    } else if (!authenticated) {
      operation.mode = 'manual'
      operation.status = 'manual'
      operation.command = copyableLoginCommand(spec, operation.accountId ? this.accountDir(spec.id, operation.accountId) : undefined)
      operation.endedAt = Date.now()
      return
    }
    if (operation.status !== 'running') return
    operation.status = 'completed'
    operation.endedAt = Date.now()
    this.markRouteAuth(route, 'signed-in')
  }

  private async runCommandLogin(operation: LoginOperation, spec: BuiltinCliSpec): Promise<void> {
    if (!spec.login) throw new Error('This CLI has no login command.')
    operation.command = copyableLoginCommand(spec, operation.accountId ? this.accountDir(spec.id, operation.accountId) : undefined)
    const consume = (line: string): void => {
      const details = extractLoginDetails(line)
      if (details.url) operation.url = details.url
      if (details.deviceCode) operation.deviceCode = details.deviceCode
    }
    try {
      const output = await this.commandOutput(spec, spec.login, operation.accountId, this.options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS, operation.controller.signal, consume)
      // Both streams were consumed as the command produced them.
      if (output.exitCode !== 0) throw new Error(`The login command exited with code ${output.exitCode}.`)
    } catch (error) {
      if (operation.controller.signal.aborted) throw abortError()
      throw error
    }
  }

  cancelLogin(input: { id?: unknown }): LoginOperationState {
    const id = String(input.id ?? '')
    const operation = this.logins.get(id)
    if (!operation) throw new Error('Login not found.')
    if (operation.status === 'running') {
      operation.status = 'cancelled'
      operation.endedAt = Date.now()
      operation.controller.abort()
    }
    return operationPublic(operation)
  }

  state(): AcpSettingsState {
    const accounts = this.storedAccounts()
    return {
      clis: BUILTIN_CLIS.map(spec => {
        const rows: AccountState[] = []
        if (this.discovered.has(spec.id) || [...this.logins.values()].some(login =>
          login.cli === spec.id && !login.accountId && login.status === 'running')) {
          const route = routeForAccount(spec.id)
          rows.push({ name: 'Default', route, defaultAccount: true, status: this.statuses.get(route) ?? this.initialStatus(spec), canDelete: false })
        }
        for (const account of accounts.filter(row => row.cli === spec.id)) {
          const route = routeForAccount(spec.id, account.id)
          rows.push({ id: account.id, name: account.name, route, defaultAccount: false, status: this.statuses.get(route) ?? this.initialStatus(spec, this.accountDir(spec.id, account.id)), canDelete: true })
        }
        const version = this.versions.get(spec.id)
        return {
          id: spec.id,
          name: spec.name,
          found: this.discovered.has(spec.id),
          ...(this.discovered.get(spec.id) ? { path: this.discovered.get(spec.id) } : {}),
          ...(version?.version ? { version: version.version } : {}),
          ...(version?.error ? { versionError: version.error } : {}),
          ...(spec.installHint ? { installHint: spec.installHint } : {}),
          multiAccount: supportsAccounts(spec),
          accounts: rows,
        }
      }),
      customAgents: [
        ...this.options.configCustomAgents.map(agent => ({ id: agent.id, name: agent.name || agent.id, command: agent.command, args: agent.args ?? [], route: `acp-custom-${agent.id}`, source: 'config' as const })),
        ...this.storedCustomAgents().filter(agent => !this.options.configCustomAgents.some(configured => configured.id === agent.id))
          .map(agent => ({ id: agent.id, name: agent.name, command: agent.command, args: agent.args, route: `acp-custom-${agent.id}`, source: 'storage' as const })),
      ],
      logins: [...this.logins.values()].map(operationPublic),
    }
  }

  private initialStatus(spec: BuiltinCliSpec, accountDir?: string): LoginStatus {
    const file = credentialPath(spec, accountDir)
    return file ? (existsSync(file) ? 'signed-in' : 'signed-out') : 'unknown'
  }
}
