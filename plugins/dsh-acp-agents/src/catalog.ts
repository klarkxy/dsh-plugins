import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export type CliPlatform = NodeJS.Platform | 'default'

export interface CliCommand {
  command: string
  args: string[]
}

export interface BuiltinCliSpec {
  id: string
  name: string
  command: string
  args: string[]
  installHint?: string
  login?: CliCommand
  status?: CliCommand
  versionArgs: string[]
  env?: Record<string, string>
  passthroughEnv?: string[]
  isolationEnv?: Partial<Record<'win32' | 'linux' | 'darwin' | 'default', string>>
  defaultConfigDir?: Partial<Record<'win32' | 'linux' | 'darwin' | 'default', string[]>>
  credentialFile?: string[] | Partial<Record<'win32' | 'linux' | 'darwin' | 'default', string[]>>
  sessionPerProcess?: boolean
  multiAccount?: boolean
  stderrErrorMarker?: string
}

function command(command: string, ...args: string[]): CliCommand {
  return { command, args }
}

/** Built-in ACP CLI table. Args are launch arguments only; discovery never starts these processes. */
export const BUILTIN_CLIS: BuiltinCliSpec[] = [
  {
    id: 'claude', name: 'Claude Code', command: 'claude-agent-acp', args: [], versionArgs: ['--version'],
    installHint: 'npm i -g @agentclientprotocol/claude-agent-acp',
    login: command('claude'), status: command('claude', 'auth', 'status'),
    isolationEnv: { default: 'CLAUDE_CONFIG_DIR' }, defaultConfigDir: { default: ['.claude'] }, credentialFile: ['.credentials.json'],
    passthroughEnv: ['CLAUDE_CONFIG_DIR'], multiAccount: true,
  },
  {
    id: 'codex', name: 'Codex CLI', command: 'codex-acp', args: [], versionArgs: ['--version'],
    installHint: 'npm i -g @agentclientprotocol/codex-acp',
    login: command('codex', 'login'), status: command('codex', 'login', 'status'),
    isolationEnv: { default: 'CODEX_HOME' }, defaultConfigDir: { default: ['.codex'] }, credentialFile: ['auth.json'],
    passthroughEnv: ['CODEX_HOME'], multiAccount: true,
  },
  {
    id: 'devin', name: 'Devin CLI', command: 'devin', args: ['acp'], versionArgs: ['--version'],
    login: command('devin', 'auth', 'login'), status: command('devin', 'auth', 'status'),
    isolationEnv: { win32: 'APPDATA', default: 'XDG_DATA_HOME' },
    defaultConfigDir: { win32: ['AppData', 'Roaming'], default: ['.local', 'share'] },
    credentialFile: ['devin', 'credentials.toml'], sessionPerProcess: true, multiAccount: true,
  },
  {
    id: 'cursor', name: 'Cursor CLI', command: 'cursor-agent', args: ['acp'], versionArgs: ['--version'],
    login: command('cursor-agent', 'login'), status: command('cursor-agent', 'status'),
    isolationEnv: { win32: 'APPDATA', linux: 'XDG_CONFIG_HOME' },
    defaultConfigDir: { darwin: ['.cursor'], win32: ['AppData', 'Roaming'], default: ['.config'] },
    credentialFile: { darwin: ['auth.json'], win32: ['Cursor', 'auth.json'], default: ['cursor', 'auth.json'] },
    multiAccount: true,
  },
  {
    id: 'grok', name: 'Grok CLI', command: 'grok', args: ['agent', 'stdio'], versionArgs: ['--version'],
    login: command('grok'), isolationEnv: { default: 'GROK_HOME' }, defaultConfigDir: { default: ['.grok'] },
    credentialFile: ['auth.json'], passthroughEnv: ['GROK_HOME'], multiAccount: true,
  },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', args: ['--acp'], versionArgs: ['--version'], login: command('gemini'), credentialFile: ['oauth_creds.json'], defaultConfigDir: { default: ['.gemini'] } },
  { id: 'kimi', name: 'Kimi CLI', command: 'kimi', args: ['acp'], versionArgs: ['--version'], login: command('kimi', 'login'), sessionPerProcess: true },
  { id: 'qwen', name: 'Qwen Code', command: 'qwen', args: ['--acp'], versionArgs: ['--version'], login: command('qwen'), credentialFile: ['oauth_creds.json'], defaultConfigDir: { default: ['.qwen'] } },
  { id: 'opencode', name: 'OpenCode', command: 'opencode', args: ['acp', '--print-logs', '--log-level', 'ERROR'], versionArgs: ['--version'], login: command('opencode', 'auth', 'login'), stderrErrorMarker: 'stream error', sessionPerProcess: true },
  { id: 'copilot', name: 'GitHub Copilot', command: 'copilot', args: ['--acp'], versionArgs: ['--version'], login: command('copilot') },
  { id: 'minimax', name: 'MiniMax Code', command: 'mcode', args: ['acp'], versionArgs: ['--version'], login: command('mcode', 'login') },
  { id: 'goose', name: 'Goose', command: 'goose', args: ['acp'], versionArgs: ['--version'], login: command('goose', 'configure') },
  { id: 'qoder', name: 'Qoder CLI', command: 'qodercli', args: ['--acp'], versionArgs: ['--version'], login: command('qodercli') },
  { id: 'cline', name: 'Cline', command: 'cline', args: ['--acp'], versionArgs: ['--version'], login: command('cline', 'auth'), env: { CLINE_SESSION_BACKEND_MODE: 'local' } },
  { id: 'kilo', name: 'Kilo CLI', command: 'kilo', args: ['acp'], versionArgs: ['--version'], login: command('kilo', 'auth') },
  { id: 'auggie', name: 'Auggie CLI', command: 'auggie', args: ['--acp'], versionArgs: ['--version'], login: command('auggie', 'login') },
  { id: 'iflow', name: 'iFlow CLI', command: 'iflow', args: ['--experimental-acp'], versionArgs: ['--version'], login: command('iflow') },
]

export function builtinCli(id: string): BuiltinCliSpec | undefined {
  return BUILTIN_CLIS.find(spec => spec.id === id)
}

export function isolationKey(spec: BuiltinCliSpec, platform: NodeJS.Platform = process.platform): string | undefined {
  return spec.isolationEnv?.[platform as 'win32' | 'linux' | 'darwin'] ?? spec.isolationEnv?.default
}

export function supportsAccounts(spec: BuiltinCliSpec, platform: NodeJS.Platform = process.platform): boolean {
  return spec.multiAccount === true && isolationKey(spec, platform) !== undefined
}

export function accountEnvironment(spec: BuiltinCliSpec, accountDir?: string, platform: NodeJS.Platform = process.platform, parent: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...spec.env }
  for (const key of spec.passthroughEnv ?? []) {
    if (parent[key]) env[key] = key === isolationKey(spec, platform) ? resolve(parent[key]) : parent[key]
  }
  if (accountDir) {
    const key = isolationKey(spec, platform)
    if (!key) throw new Error(`${spec.name} does not support isolated accounts on this platform.`)
    env[key] = accountDir
    if (spec.id === 'devin') {
      if (platform === 'win32') env.LOCALAPPDATA = accountDir
      else env.XDG_CONFIG_HOME = accountDir
    }
    if (spec.id === 'cursor' && platform !== 'darwin') env.AGENT_CLI_CREDENTIAL_STORE = 'file'
  }
  return env
}

/** Account launch arguments for CLIs whose backend otherwise shares a daemon or leader across profiles. */
export function accountArgs(spec: BuiltinCliSpec, accountDir?: string): string[] {
  if (!accountDir) return [...spec.args]
  if (spec.id === 'devin') return [...spec.args, '--process-model', 'in-process']
  if (spec.id === 'grok') return ['agent', '--leader-socket', join(accountDir, 'leader.sock'), 'stdio']
  return [...spec.args]
}

export function defaultConfigDir(spec: BuiltinCliSpec, platform: NodeJS.Platform = process.platform, home = homedir()): string | undefined {
  const parts = spec.defaultConfigDir?.[platform as 'win32' | 'linux' | 'darwin'] ?? spec.defaultConfigDir?.default
  return parts ? join(home, ...parts) : undefined
}

export function credentialPath(spec: BuiltinCliSpec, accountDir?: string, platform: NodeJS.Platform = process.platform, home = homedir()): string | undefined {
  if (!spec.credentialFile) return undefined
  const key = isolationKey(spec, platform)
  const override = key && (accountEnvironment(spec, undefined, platform)[key] ?? (key === 'APPDATA' ? process.env.APPDATA : undefined))
  const root = accountDir ?? (override || defaultConfigDir(spec, platform, home))
  const file = Array.isArray(spec.credentialFile) ? spec.credentialFile : spec.credentialFile[platform as 'win32' | 'linux' | 'darwin'] ?? spec.credentialFile.default
  return root && file ? join(root, ...file) : undefined
}

export function accountIdValid(id: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(id)
}

export function routeForAccount(cli: string, account?: string): string {
  return account ? `acp-${cli}@${account}` : `acp-${cli}`
}

export function copyableLoginCommand(spec: BuiltinCliSpec, accountDir: string | undefined, platform: NodeJS.Platform = process.platform): string | undefined {
  if (!spec.login) return undefined
  const commandLine = [spec.login.command, ...spec.login.args].join(' ')
  const key = isolationKey(spec, platform)
  if (!key) return commandLine
  const overrides = accountDir ? accountEnvironment(spec, accountDir, platform, {}) : accountEnvironment(spec, undefined, platform)
  if (!Object.keys(overrides).length) return commandLine
  const assignments = Object.entries(overrides).map(([name, value]) => {
    const escaped = (value ?? '').replaceAll("'", platform === 'win32' ? "''" : "'\\''")
    return (platform === 'win32' ? '$env:' : '') + name + "='" + escaped + "'"
  })
  if (platform !== 'win32') return [...assignments, commandLine].join(' ')
  const keys = Object.keys(overrides)
  const save = keys.map(key => '$prior_' + key + '=$env:' + key)
  const restore = keys.map(key => '$env:' + key + '=$prior_' + key)
  return '& { ' + save.join('; ') + '; try { ' + [...assignments, commandLine].join('; ') + ' } finally { ' + restore.join('; ') + ' } }'
}
