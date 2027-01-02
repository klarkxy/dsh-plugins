import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import { accountArgs, accountEnvironment, builtinCli, copyableLoginCommand, supportsAccounts } from './catalog.ts'
import { AcpAccountManager, extractLoginDetails, type StoredAcpAccount, type StoredCustomAgent } from './accounts.ts'

const tempRoots: string[] = []

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'acp-accounts-test-'))
  tempRoots.push(root)
  return root
}

afterEach(async () => {
  while (tempRoots.length) await rm(tempRoots.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 })
})

function table<T extends { id: string }>(): {
  get(key: string): T | undefined
  put(key: string, value: T): Promise<void>
  delete(key: string): Promise<boolean>
  entries(): IterableIterator<[string, T]>
  map: Map<string, T>
} {
  const map = new Map<string, T>()
  return {
    map,
    get: key => map.get(key),
    put: async (key, value) => { map.set(key, value) },
    delete: async key => map.delete(key),
    entries: () => map.entries(),
  }
}

function manager(root: string, patch: Record<string, unknown> = {}) {
  const calls: string[][] = []
  const engine = {
    login: async (_route: string, _id: string, _signal: AbortSignal) => false,
    updateRoutes: () => {},
    authenticate: async () => {},
    disposeRoute: async () => {},
    dispose: async () => {},
  }
  const manager = new AcpAccountManager({
    engine: engine as never,
    profileDir: root,
    accounts: table<StoredAcpAccount>(),
    customAgents: table<StoredCustomAgent>(),
    configCustomAgents: [],
    loginTimeoutMs: 1000,
    ...patch,
  })
  return { manager, engine, calls }
}

async function fakeNpmCli(root: string, command: string, script: string): Promise<void> {
  if (process.platform !== 'win32') {
    await writeFile(join(root, command), `#!${process.execPath}\n${script}`, { mode: 0o755 })
    return
  }
  await writeFile(join(root, `${command}.js`), script)
  await writeFile(join(root, `${command}.cmd`), `@ECHO off\r\n"%_prog%" "%~dp0${command}.js" %*\r\n`)
}

async function withPath<T>(path: string, run: () => Promise<T>): Promise<T> {
  const oldPath = process.env.PATH
  const oldPathExt = process.env.PATHEXT
  process.env.PATH = path
  process.env.PATHEXT = '.COM;.EXE;.BAT;.CMD'
  try { return await run() } finally {
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath
    if (oldPathExt === undefined) delete process.env.PATHEXT; else process.env.PATHEXT = oldPathExt
  }
}

async function eventually(check: () => boolean, timeoutMs = 1000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition did not become true')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

describe('built-in CLI catalog', () => {
  it('chooses isolation variables and marks session-per-process CLIs', () => {
    expect(accountEnvironment(builtinCli('claude')!, 'X:/acct')).toEqual({ CLAUDE_CONFIG_DIR: 'X:/acct' })
    expect(accountEnvironment(builtinCli('codex')!, 'X:/acct')).toEqual({ CODEX_HOME: 'X:/acct' })
    expect(accountEnvironment(builtinCli('grok')!, 'X:/acct')).toEqual({ GROK_HOME: 'X:/acct' })
    expect(builtinCli('devin')?.sessionPerProcess).toBe(true)
    expect(accountArgs(builtinCli('devin')!, 'X:/acct')).toEqual(['acp', '--process-model', 'in-process'])
    expect(accountArgs(builtinCli('grok')!, 'X:/acct')).toEqual(['agent', '--leader-socket', join('X:/acct', 'leader.sock'), 'stdio'])
    expect(accountArgs(builtinCli('opencode')!)).toEqual(['acp', '--print-logs', '--log-level', 'ERROR'])
    expect(builtinCli('opencode')?.stderrErrorMarker).toBe('stream error')
    expect(builtinCli('kimi')?.sessionPerProcess).toBe(true)
    expect(copyableLoginCommand(builtinCli('claude')!, 'X:/acct')).toContain('CLAUDE_CONFIG_DIR')
  })

  it('quotes isolated login directories and includes all isolation variables', () => {
    const line = copyableLoginCommand(builtinCli('cursor')!, "/a/b'c", 'linux')
    expect(line).toContain("'/a/b'\\''c'")
    expect(line).toContain("AGENT_CLI_CREDENTIAL_STORE='file'")
  })

  it('reports cursor multi-account support by platform', () => {
    const spec = builtinCli('cursor')!
    const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' })
      expect(supportsAccounts(spec)).toBe(false)
      Object.defineProperty(process, 'platform', { value: 'linux' })
      expect(supportsAccounts(spec)).toBe(true)
    } finally {
      Object.defineProperty(process, 'platform', descriptor)
    }
  })
})

describe('login detail extraction', () => {
  it('removes credential query parameters and extracts device codes', () => {
    const details = extractLoginDetails('Open https://example.com/auth?state=abc&code=secret&access_token=tok to continue. Device code: ABCD-EFGH')
    expect(details.url).toBe('https://example.com/auth?state=abc')
    expect(details.deviceCode).toBe('ABCD-EFGH')
    expect(extractLoginDetails('Enter the code shown in your browser').deviceCode).toBeUndefined()
    expect(details.url).not.toContain('secret')
    expect(extractLoginDetails('https://example.com/login?code=ABCD-1234').deviceCode).toBeUndefined()
    expect(details.url).not.toContain('access_token')
  })
})

describe('ACP account manager', () => {
  it('requires explicit edits, preserving arguments and refusing missing targets', async () => {
    const { manager: mgr } = manager(await tempRoot())
    const input = { name: 'My CLI', command: process.execPath, args: [' a ', '', '"b"'] }
    await mgr.upsertCustomAgent(input)
    await expect(mgr.upsertCustomAgent(input)).rejects.toThrow(/already exists/)
    await expect(mgr.upsertCustomAgent({ ...input, id: 'my-cli' })).rejects.toThrow(/already exists/)
    await expect(mgr.upsertCustomAgent({ ...input, id: 'missing', edit: true })).rejects.toThrow(/not found/)
    await mgr.upsertCustomAgent({ ...input, id: 'my-cli', edit: true, name: 'New' })
    expect(mgr.state().customAgents[0]).toMatchObject({ name: 'New', args: input.args })
    await expect(mgr.upsertCustomAgent({ ...input, edit: true, args: [1] })).rejects.toThrow(/arguments/)
  })

  it('cancels pending authentication and removes stale login state during deletion', async () => {
    const root = await tempRoot()
    await fakeNpmCli(root, 'claude-agent-acp', '')
    await withPath(root, async () => {
      const { manager: mgr, engine } = manager(root)
      let started = false
      let cancelled = false
      engine.login = async (_route: string, _id: string, signal: AbortSignal) => {
        started = true
        await new Promise<void>(resolve => signal.addEventListener('abort', () => { cancelled = true; resolve() }))
        return false
      }
      await mgr.refresh()
      await mgr.addAccount({ cli: 'claude', id: 'work' })
      await mgr.refresh()
      const account = { cli: 'claude', accountId: 'work' }
      await mgr.startLogin(account)
      await eventually(() => started)
      const deletion = mgr.deleteAccount(account)
      await expect(mgr.startLogin(account)).rejects.toThrow()
      await deletion
      expect(cancelled).toBe(true)
      expect(mgr.state().logins).toEqual([])
      expect(existsSync(mgr.accountDir('claude', 'work'))).toBe(false)
      await mgr.dispose()
      await expect(mgr.refresh()).rejects.toThrow(/closing/)
    })
  })

  it('discovers commands on PATH without launching them and probes versions on demand', async () => {
    const root = await tempRoot()
    const bin = join(root, 'bin')
    await mkdir(bin)
    await fakeNpmCli(bin, 'claude-agent-acp', 'if(process.argv.includes("--version"))console.log("claude-agent-acp 1.2.3")\n')
    await withPath(bin, async () => {
      const { manager: mgr } = manager(root)
      const routes = await mgr.refresh()
      expect(routes).toContain('acp-claude')
      expect(mgr.state().clis.find(cli => cli.id === 'claude')?.version).toBeUndefined()
      await mgr.refresh({ probeVersions: true })
      expect(mgr.state().clis.find(cli => cli.id === 'claude')?.version).toBe('claude-agent-acp 1.2.3')
    })
  })

  it('creates account routes with isolated environments and deletes their directories', async () => {
    const root = await tempRoot()
    const bin = join(root, 'bin')
    await mkdir(bin)
    await fakeNpmCli(bin, 'claude-agent-acp', 'console.log("ok")\n')
    await withPath(bin, async () => {
      const dir = join(root, 'acp-agents', 'accounts', 'claude', 'work')
      let disposeSawExistingDirectory = false
      const engine = {
        capabilities: async () => ({ authMethods: [] }),
        updateRoutes: () => {},
        authenticate: async () => {},
        disposeRoute: async () => { disposeSawExistingDirectory = existsSync(dir) },
        dispose: async () => {},
      }
      const { manager: mgr } = manager(root, { engine })
      await mgr.refresh()
      await mgr.addAccount({ cli: 'claude', name: 'Work', id: 'work' })
      const routes = await mgr.refresh({ rescan: false })
      expect(routes).toContain('acp-claude@work')
      const definition = mgr.definitionsSnapshot().find(item => item.route === 'acp-claude@work')
      expect(definition?.env.CLAUDE_CONFIG_DIR).toContain(join('acp-agents', 'accounts', 'claude', 'work'))
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'sentinel'), 'x')
      await mgr.deleteAccount({ cli: 'claude', accountId: 'work' })
      expect(disposeSawExistingDirectory).toBe(true)
      expect(existsSync(dir)).toBe(false)
      await mkdir(dir)
      await expect(mgr.addAccount({ cli: 'claude', id: 'work' })).rejects.toThrow(/directory already exists/)
      expect((await mgr.refresh({ rescan: false })).some(route => route.includes('@work'))).toBe(false)
    })
  })


  it('restores the account directory if deleting the stored record fails', async () => {
    const root = await tempRoot()
    const accounts = table<StoredAcpAccount>()
    const { manager: mgr } = manager(root, { accounts })
    const dir = mgr.accountDir('claude', 'work')
    await accounts.put('claude/work', { version: 1, cli: 'claude', id: 'work', name: 'Work', createdAt: 1 })
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'marker'), 'test')
    accounts.delete = async () => { throw new Error('storage write failed') }
    await expect(mgr.deleteAccount({ cli: 'claude', accountId: 'work' })).rejects.toThrow(/storage write/)
    expect(existsSync(join(dir, 'marker'))).toBe(true)
    expect(accounts.get('claude/work')).toBeDefined()
  })

  it('refuses a stored account path that escapes the accounts root', async () => {
    const root = await tempRoot()
    const accounts = table<StoredAcpAccount>()
    const { manager: mgr } = manager(root, { accounts })
    await accounts.put('claude/../../outside', { version: 1, cli: 'claude', id: '../../outside', name: 'Outside', createdAt: 1 })
    await expect(mgr.deleteAccount({ cli: 'claude', accountId: '../../outside' })).rejects.toThrow(/outside the plugin accounts directory/)
  })

  it('rejects invalid account ids, custom agent ids and shell-like commands', async () => {
    const root = await tempRoot()
    const { manager: mgr } = manager(root)
    await expect(mgr.addAccount({ cli: 'claude', id: '../bad', name: 'Bad' })).rejects.toThrow(/Account id/)
    await expect(mgr.upsertCustomAgent({ id: 'BAD ID', name: 'Bad', command: 'node' })).rejects.toThrow(/Custom agent id/)
    await expect(mgr.upsertCustomAgent({ name: 'Bad', command: 'node -e evil' })).rejects.toThrow(/bare command/)
  })

  it('captures login URLs and device codes, then honours cancellation', async () => {
    const root = await tempRoot()
    const bin = join(root, 'bin')
    await mkdir(bin)
    await fakeNpmCli(bin, 'kimi', `
      if(process.argv.includes('login')){
        console.log('Open https://example.com/login?code=secret&state=ok')
        process.stderr.write('Device code: ABCD-EFGH')
        setInterval(()=>{},1000)
      }
    `)
    await fakeNpmCli(bin, 'claude-agent-acp', 'console.log("ok")\n')
    await withPath(bin, async () => {
      const { manager: mgr } = manager(root)
      await mgr.refresh()
      const operation = await mgr.startLogin({ cli: 'kimi' })
      await eventually(() => {
        const state = mgr.state().logins.find(login => login.id === operation.id)
        return Boolean(state?.url && state.deviceCode)
      })
      const running = mgr.state().logins.find(login => login.id === operation.id)!
      expect(running.url).toBe('https://example.com/login?state=ok')

      expect(running.deviceCode).toBe('ABCD-EFGH')
      const ended = mgr.cancelLogin({ id: operation.id })
      expect(ended.url).toBeUndefined()
      expect(ended.deviceCode).toBeUndefined()
      await eventually(() => mgr.state().logins.find(login => login.id === operation.id)?.status === 'cancelled')
    })
  }, 5000)

  it('times out a login process instead of leaving it running forever', async () => {
    const root = await tempRoot()
    const bin = join(root, 'bin')
    await mkdir(bin)
    await fakeNpmCli(bin, 'kimi', 'if(process.argv.includes("login"))setInterval(()=>{},1000)\n')
    await withPath(bin, async () => {
      const { manager: mgr } = manager(root, { loginTimeoutMs: 50 })
      await mgr.refresh()
      const operation = await mgr.startLogin({ cli: 'kimi' })
      await eventually(() => mgr.state().logins.find(login => login.id === operation.id)?.status === 'failed', 2000)
      const finished = mgr.state().logins.find(login => login.id === operation.id)!
      expect(finished.message).toMatch(/timed out/i)
    })
  }, 5000)

  it('stores custom agents and protects configured agents from mutation', async () => {
    const root = await tempRoot()
    const customAgents = table<StoredCustomAgent>()
    const configured = { id: 'mine', name: 'Configured', command: process.execPath, args: ['--version'] }
    const { manager: mgr } = manager(root, { customAgents, configCustomAgents: [configured] })
    await mgr.upsertCustomAgent({ id: 'local', name: 'Local', command: process.execPath, args: ['--version'] })
    expect(customAgents.map.has('local')).toBe(true)
    expect((await mgr.refresh({ rescan: false })).sort()).toEqual(['acp-custom-local', 'acp-custom-mine'])
    await expect(mgr.upsertCustomAgent({ id: 'mine', name: 'Override', command: process.execPath })).rejects.toThrow(/configuration/)
    await mgr.deleteCustomAgent({ id: 'local' })
    expect(customAgents.map.has('local')).toBe(false)
    expect(await mgr.refresh({ rescan: false })).toEqual(['acp-custom-mine'])
  })
})
