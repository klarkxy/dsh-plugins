import { accessSync, constants, statSync, readFileSync, readdirSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, resolve as resolvePath } from 'node:path'
import { homedir } from 'node:os'
import { cliEnvironment, cliNodeEnvironment } from '@klarkxy/dsh-plugin-kit/cli-process'

export interface LaunchSpec {
  command: string
  args: string[]
  env: NodeJS.ProcessEnv
  displayPath: string
}

export class LaunchError extends Error {
  constructor(message: string) { super(message); this.name = 'LaunchError' }
}

const BS = String.fromCharCode(92)

function windowsAbsolute(command: string): boolean {
  return /^[A-Za-z]:\//.test(command) || (command.length > 2 && /^[A-Za-z]:/.test(command) && command[2] === BS) || command.startsWith(BS + BS)
}

export function validateCommand(command: string): void {
  if (!command) throw new LaunchError('The ACP command must be a bare command name, an absolute path, or a ~/ path.')
  if (command.includes('/') || command.includes(BS) || windowsAbsolute(command) || isAbsolute(command)) {
    const expanded = expandHome(command)
    if (!isAbsolute(expanded) && !windowsAbsolute(expanded)) throw new LaunchError('Relative command paths are not allowed.')
    return
  }
  if (/\s/.test(command)) throw new LaunchError('The ACP command must be a bare command name, an absolute path, or a ~/ path.')
  if (!/^[A-Za-z0-9._-]+(?:[.](?:exe|cmd|bat|ps1|js))?$/.test(command)) throw new LaunchError('Bare command names may contain only letters, digits, dot, underscore, and dash.')
}

function expandHome(command: string): string {
  if (command === '~') return homedir()
  if (command.startsWith('~/') || command.startsWith('~' + BS)) return join(homedir(), command.slice(2))
  return command
}

function pathExtensions(env: NodeJS.ProcessEnv): string[] {
  if (process.platform !== 'win32') return ['']
  const raw = env.PATHEXT ?? process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD'
  return raw.split(';').map(ext => ext.toLowerCase())
}

function hasExtension(command: string): boolean {
  return /[.][a-z0-9]+$/i.test(command)
}

function executableExists(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false
    const script = /\.(?:[cm]?js|cmd|bat|ps1)$/i.test(path)
    accessSync(path, process.platform === 'win32' || script ? constants.R_OK : constants.X_OK)
    return true
  } catch { return false }
}

export function resolveOnPath(command: string, env: NodeJS.ProcessEnv): string | undefined {
  if (command.includes('/') || command.includes(BS) || isAbsolute(command) || windowsAbsolute(command)) {
    const direct = expandHome(command)
    return isAbsolute(direct) && executableExists(direct) ? direct : undefined
  }
  const path = env.PATH ?? env.Path ?? env.path ?? Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? ''
  const extensions = [...new Set([...(hasExtension(command) ? [''] : []), ...pathExtensions(env)])]
  for (const directory of path.split(delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const root = process.platform === 'win32' ? directory.replace(/^"(.+)"$/, '$1') : directory
      const candidate = resolvePath(root, command + extension)
      if (executableExists(candidate)) return candidate
    }
  }
  return undefined
}

function expandShimVariable(text: string, shimPath: string): string {
  const base = dirname(shimPath)
  const sep = process.platform === 'win32' ? BS : '/'
  return text
    .replaceAll(/%~dp0%?|%dp0%|%script_dir%/giu, () => base + sep)
    .replaceAll('$basedir/', () => base + '/')
    .replaceAll('$basedir' + BS, () => base + BS)
}

type ShimTarget = { path: string; kind: 'node-script' | 'executable'; fixed?: string[] }

// Only translate literal arguments before the caller's argument list.
function literalArgs(text: string): string[] | undefined {
  const args: string[] = []
  let rest = text.trim()
  while (rest) {
    const match = /^(?:"([^"$%^`\r\n]*)"|([\w./:=+-]+))(?:\s+|$)/.exec(rest)
    if (!match) return undefined
    args.push(match[1] ?? match[2])
    rest = rest.slice(match[0].length)
  }
  return args
}

function shimTargetFromCmdShim(shimPath: string, depth = 0): ShimTarget | undefined {
  if (depth > 2) return undefined
  const text = readFileSync(shimPath, 'utf8')
  const targets = new Map<string, ShimTarget>()
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*@?if\s.*%\*/i.test(line)) return
    if (/^\s*@?(?:rem\b|::|set\s|if\s|echo\s)/i.test(line)) continue
    const ps1 = /^\s*@?(?:powershell|pwsh)(?:\.exe)?\s+[^&|]*-File\s+"([^"]+[.]ps1)"\s+%\*\s*$/i.exec(line)
    if (ps1) {
      const delegated = expandShimVariable(ps1[1], shimPath)
      if (!isAbsolute(delegated) || !executableExists(delegated)) return
      const target = shimTargetFromPs1Shim(delegated, depth + 1)
      if (!target) return
      targets.set(JSON.stringify(target), target)
      continue
    }
    const call = /(?:^|&)\s*@?(?:(?:"(?:%_prog%|[^"]*node(?:\.exe)?)"|node(?:\.exe)?)\s+)?"([^"\r\n]+\.(?:[cm]?js|exe))"\s+(.*?)%\*\s*$/i.exec(line)
    if (!call) continue
    const expanded = expandShimVariable(call[1], shimPath)
    const fixed = literalArgs(call[2])
    if (!fixed || !isAbsolute(expanded) || !executableExists(expanded)) return
    const path = resolvePath(expanded)
    if (/(?:^|[\\/])(?:node|powershell|pwsh)\.exe$/i.test(path)) return
    const target: ShimTarget = { path, kind: /\.exe$/i.test(path) ? 'executable' : 'node-script', fixed }
    targets.set(JSON.stringify(target), target)
  }
  return targets.size === 1 ? [...targets.values()][0] : undefined
}

function shimTargetFromPs1Shim(shimPath: string, depth = 0): ShimTarget | undefined {
  if (depth > 2) return undefined
  const text = readFileSync(shimPath, 'utf8')
  const calls = [...text.matchAll(/^\s*(?:\$input\s*\|\s*)?&\s*["']?(?:\$(?:exe|nodePath)|(?:\$basedir[\\/])?node(?:\$exe|\.exe)?)["']?\s+"([^"\r\n]+[.][cm]?js)"\s+(.*?)\$args\s*$/gim)]
  const match = calls[0]
  if (!match || calls.some(call => call[1] !== match[1] || call[2] !== match[2])) return
  const fixed = literalArgs(match[2])
  if (!fixed) return
  const expanded = expandShimVariable(match[1], shimPath)
  if (!expanded.includes('$') && isAbsolute(expanded) && executableExists(expanded)) {
    return { path: resolvePath(expanded), kind: 'node-script', fixed }
  }
  if (/^\$scriptPath[\\/]versions[\\/]\$versionName[\\/]index[.]js$/i.test(match[1])) {
    const versionsDir = join(dirname(shimPath), 'versions')
    try {
      const versionsSet = [...text.matchAll(/^\s*\$versionName\s*=\s*['"]([\w.-]+)['"]\s*$/gim)]
      if (versionsSet.length > 1) return
      const pinned = versionsSet[0]?.[1]
      const versions = readdirSync(versionsDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && /^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{2}-\d{2}-\d{2})?-[a-f0-9]+$/i.test(entry.name))
        .map(entry => entry.name)
      const version = pinned ? versions.find(v => v === pinned) : versions.length === 1 ? versions[0] : undefined
      if (version) {
        const script = join(versionsDir, version, 'index.js')
        if (executableExists(script)) return { path: script, kind: 'node-script', fixed }
      }
    } catch {}
  }
  return undefined
}

function targetLaunch(target: ShimTarget, args: readonly string[], envOverrides: NodeJS.ProcessEnv, displayPath: string): LaunchSpec {
  args = [...(target.fixed ?? []), ...args]
  if (target.kind === 'node-script') return { command: process.execPath, args: [target.path, ...args], env: { ...cliNodeEnvironment(), ...envOverrides }, displayPath }
  return { command: target.path, args: [...args], env: { ...cliEnvironment(), ...envOverrides }, displayPath }
}

/** Resolve a CLI executable without a shell. npm .cmd/.ps1 shims are launched through Node like the shell would. */
export function launchSpec(command: string, args: readonly string[], envOverrides: NodeJS.ProcessEnv = {}): LaunchSpec {
  validateCommand(command)
  const baseEnvironment = cliEnvironment()
  const executable = resolveOnPath(command, baseEnvironment)
  if (!executable) throw new LaunchError(`Unable to find ACP command "${command}" on PATH.`)
  const lower = executable.toLowerCase()
  if (lower.endsWith('.cmd') || lower.endsWith('.bat')) {
    const target = shimTargetFromCmdShim(executable)
    if (!target) throw new LaunchError(`Unable to resolve the executable inside shell shim "${executable}".`)
    return targetLaunch(target, args, envOverrides, executable)
  }
  if (lower.endsWith('.ps1')) {
    const target = shimTargetFromPs1Shim(executable)
    if (!target) throw new LaunchError(`Unable to resolve the executable inside PowerShell shim "${executable}".`)
    return targetLaunch(target, args, envOverrides, executable)
  }
  if (/\.[cm]?js$/.test(lower)) return { command: process.execPath, args: [executable, ...args], env: { ...cliNodeEnvironment(), ...envOverrides }, displayPath: executable }
  return { command: executable, args: [...args], env: { ...baseEnvironment, ...envOverrides }, displayPath: executable }
}

export function redactSecrets(text: string): string {
  return text
    .replaceAll(/(["'](?:access_token|refresh_token|api[_-]?key|token|secret|authorization)["']\s*:\s*["'])[^"'\r\n]*/giu, '$1[redacted]')
    .replaceAll(/Bearer\s+[A-Za-z0-9._~+/=-]+/giu, 'Bearer [redacted]')
    .replaceAll(/\b(?:sk|pk|api|key|token|secret|password)[-_]?[A-Za-z0-9]*\s*[:=]\s*[^\s,;]+/giu, match => match.replace(/[:=]\s*[^\s,;]+/u, '=[redacted]'))
    .replaceAll(/\b(?:sk|xox[baprs]|ghp|github_pat|npm|AIza)[A-Za-z0-9_-]{8,}\b/gu, '[redacted]')
}
