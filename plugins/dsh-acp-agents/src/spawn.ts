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
    return executableExists(direct) ? direct : undefined
  }
  const path = env.PATH ?? env.Path ?? env.path ?? ''
  const extensions = hasExtension(command) ? [''] : pathExtensions(env)
  for (const directory of path.split(delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const candidate = resolvePath(directory, command + extension)
      if (executableExists(candidate)) return candidate
    }
  }
  return undefined
}

function expandShimVariable(text: string, shimPath: string): string {
  const base = dirname(shimPath)
  const sep = process.platform === 'win32' ? BS : '/'
  return text
    .replaceAll(/%~dp0%?|%dp0%|%script_dir%/giu, base + sep)
    .replaceAll('$basedir/', base + '/')
    .replaceAll('$basedir' + BS, base + BS)
}

type ShimTarget = { path: string; kind: 'node-script' | 'executable' }

function shimTargetFromCmdShim(shimPath: string, depth = 0): ShimTarget | undefined {
  if (depth > 2) return undefined
  const text = readFileSync(shimPath, 'utf8')
  const ps1 = /-File\s+"([^"]+[.]ps1)"/i.exec(text)
  if (ps1) {
    const delegated = resolvePath(expandShimVariable(ps1[1], shimPath))
    if (executableExists(delegated)) return shimTargetFromPs1Shim(delegated, depth + 1)
  }
  const targets = [...text.matchAll(/"([^"\r\n]+[.](?:[cm]?js|exe))"/giu)]
    .map(match => resolvePath(expandShimVariable(match[1], shimPath)))
  const script = targets.find(candidate => /\.[cm]?js$/i.test(candidate) && executableExists(candidate))
  if (script) return { path: script, kind: 'node-script' }
  const executable = targets.find(candidate => /\.exe$/i.test(candidate)
    && !/(?:^|[\\/])(?:node|powershell|pwsh)\.exe$/i.test(candidate) && executableExists(candidate))
  return executable ? { path: executable, kind: 'executable' } : undefined
}

function shimTargetFromPs1Shim(shimPath: string, depth = 0): ShimTarget | undefined {
  if (depth > 2) return undefined
  const text = readFileSync(shimPath, 'utf8')
  const match = /&\s+["']?\$(?:exe|nodePath)["']?\s+"([^"\r\n]+[.][cm]?js)"/i.exec(text)
    ?? /node(?:[.]exe)?"?\s+"([^"\r\n]+[.][cm]?js)"/i.exec(text)
  if (match) {
    const expanded = expandShimVariable(match[1], shimPath)
    if (!expanded.includes('$') && isAbsolute(expanded) && executableExists(expanded)) return { path: resolvePath(expanded), kind: 'node-script' }
  }
  if (/versions/i.test(text) && /index[.]js/i.test(text)) {
    const versionsDir = join(dirname(shimPath), 'versions')
    try {
      const pinned = /\$versionName\s*=\s*['"]([\w.-]+)['"]/i.exec(text)?.[1]
      const versions = readdirSync(versionsDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && /^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{2}-\d{2}-\d{2})?-[a-f0-9]+$/i.test(entry.name))
        .map(entry => entry.name)
      const version = pinned ? versions.find(v => v === pinned) : versions.length === 1 ? versions[0] : undefined
      if (version) {
        const script = join(versionsDir, version, 'index.js')
        if (executableExists(script)) return { path: script, kind: 'node-script' }
      }
    } catch {}
  }
  return undefined
}

function targetLaunch(target: ShimTarget, args: readonly string[], envOverrides: NodeJS.ProcessEnv, displayPath: string): LaunchSpec {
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
    .replaceAll(/Bearer\s+[A-Za-z0-9._~+/=-]+/giu, 'Bearer [redacted]')
    .replaceAll(/\b(?:sk|pk|api|key|token|secret|password)[-_]?[A-Za-z0-9]*\s*[:=]\s*[^\s,;]+/giu, match => match.replace(/[:=]\s*[^\s,;]+/u, '=[redacted]'))
    .replaceAll(/\b(?:sk|xox[baprs]|ghp|github_pat|npm|AIza)[A-Za-z0-9_-]{8,}\b/gu, '[redacted]')
}
