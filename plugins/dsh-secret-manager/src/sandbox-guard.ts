/**
 * Host-side credential file masking and ambient token guards for `@klarkxy/dsh-secret-manager`.
 *
 * Complements `secret://<slot>` reference management with three defense-in-depth layers:
 * 1. Credential file masking (`maskCredentialFiles`):
 *    - Masks host credential files (`.dsh/.credentials.yaml`, cloud CLI configs, package
 *      registry tokens; `git` and `npm` remain opt-in so SSH/gh/npm workflows keep working)
 *      inside Linux `bwrap` sandboxes (`HIDDEN-BY-DSH.txt` bind-mounts) and macOS
 *      `sandbox-exec` Seatbelt profiles (`(deny file-read* ...)`), including WSL
 *      `/mnt/c/Users/*` profiles when present.
 *    - Blocks direct `read`, `read_image`, `write`, `edit`, `open_sidebar`, and `grep`
 *      access to masked paths in `tools/pre-execute`.
 * 2. Pre-execute credential solicitation & raw token guard (`guardToolSecrets`):
 *    - Blocks `ask_user_question` / `ask_view` prompts that ask the user to paste API keys,
 *      tokens, or passwords into chat, steering the model to `request_secret` or `gh`.
 *    - Blocks raw token literals (`github_pat_`, `gh[pousr]_`, `sk-`) in non-secret tool
 *      arguments and `gh auth token` shell extraction in `bash` / `pwsh`.
 * 3. Ambient token pattern redaction (`redactTokenPatterns`):
 *    - Masks `github_pat_*`, `gh[pousr]_*`, and `sk-*` tokens in `tools/post-execute`
 *      (`{ prepend: true }`) before tool results commit to session history.
 *
 * Adapted from `herenfor/dsh-runtime-tuning` (MIT License).
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { symbols, type Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { PostToolDecision, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import {
  ALL_SECRET_MASK_GROUPS,
  DEFAULT_SECRET_MASK_GROUPS,
  type SandboxGuardConfig,
  type SecretMaskGroup,
} from './contracts.ts'
import { SAFE_BLOCK_TEXT } from './redact.ts'

export interface MaskedTarget {
  readonly group: SecretMaskGroup | 'extra'
  readonly path: string
  readonly kind: 'file' | 'dir'
}

export interface SandboxCommandLike {
  readonly argv?: readonly string[]
  readonly [key: string]: unknown
}

export interface SandboxServiceLike {
  confine(command: SandboxCommandLike, options?: unknown): Promise<SandboxCommandLike> | SandboxCommandLike
}

export interface ResolvedSandboxGuardConfig {
  readonly maskCredentialFiles: boolean
  readonly maskGroups: readonly SecretMaskGroup[]
  readonly extraMaskedPaths: readonly string[]
  readonly guardToolSecrets: boolean
  readonly redactTokenPatterns: boolean
}

export const HIDDEN_NOTE_FILENAME = 'HIDDEN-BY-DSH.txt'
export const HIDDEN_NOTE_CONTENT =
  'Hidden by DeepSeek Harness (@klarkxy/dsh-secret-manager): host credential files are masked inside agent tool sandboxes. ' +
  'Use request_secret / secret_http or pre-configured CLI helpers instead.\n'

const WSL_SYSTEM_USERS = new Set(['Public', 'Default', 'Default User', 'All Users'])

export function resolveSandboxGuardConfig(config: SandboxGuardConfig = {}): ResolvedSandboxGuardConfig {
  const validGroups = new Set<string>(ALL_SECRET_MASK_GROUPS)
  const rawGroups = Array.isArray(config.maskGroups) ? config.maskGroups : DEFAULT_SECRET_MASK_GROUPS
  const maskGroups = [...new Set(rawGroups.filter((group): group is SecretMaskGroup => validGroups.has(group)))]
  const extraMaskedPaths = Array.isArray(config.extraMaskedPaths)
    ? config.extraMaskedPaths.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    : []
  return {
    maskCredentialFiles: config.maskCredentialFiles ?? true,
    maskGroups,
    extraMaskedPaths,
    guardToolSecrets: config.guardToolSecrets ?? true,
    redactTokenPatterns: config.redactTokenPatterns ?? true,
  }
}

function expandHome(rawPath: string, homeDir: string): string {
  if (rawPath === '~') return homeDir
  if (rawPath.startsWith('~/') || rawPath.startsWith('~\\')) {
    return path.join(homeDir, rawPath.slice(2))
  }
  return path.resolve(rawPath)
}

function stripWindowsExtendedPrefix(inputPath: string): string {
  if (/^\\\\\?\\unc\\/i.test(inputPath)) {
    return `\\\\${inputPath.slice(8)}`
  }
  if (inputPath.startsWith('\\\\?\\')) {
    return inputPath.slice(4)
  }
  return inputPath
}

function defaultRealpathSync(targetPath: string): string {
  const resolver = typeof fs.realpathSync.native === 'function'
    ? fs.realpathSync.native
    : fs.realpathSync
  return stripWindowsExtendedPrefix(resolver(targetPath))
}

function normalizeComparePath(inputPath: string, platform: NodeJS.Platform = process.platform): string {
  const cleaned = platform === 'win32' ? stripWindowsExtendedPrefix(inputPath) : inputPath
  const resolved = path.resolve(cleaned).replaceAll('\\', '/')
  const trimmed = resolved.length > 1 && resolved.endsWith('/') ? resolved.slice(0, -1) : resolved
  return platform === 'win32' ? trimmed.toLowerCase() : trimmed
}

function resolveRealOrLexical(inputPath: string, realpathSync: (p: string) => string): string {
  const lexical = path.resolve(inputPath)
  try {
    return stripWindowsExtendedPrefix(realpathSync(lexical))
  } catch {
    // Walk up to the nearest existing ancestor so missing leaves under symlinked
    // or junctioned directories still resolve to their canonical parent path.
  }

  const trailingSegments: string[] = []
  let current = lexical
  while (true) {
    const parent = path.dirname(current)
    if (parent === current) {
      return lexical
    }
    trailingSegments.push(path.basename(current))
    current = parent
    try {
      const resolvedAncestor = stripWindowsExtendedPrefix(realpathSync(current))
      return path.join(resolvedAncestor, ...trailingSegments.reverse())
    } catch {
      // Continue walking up until an ancestor resolves or the filesystem root is reached.
    }
  }
}

export function isWithinPath(
  candidate: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const normCandidate = normalizeComparePath(candidate, platform)
  const normRoot = normalizeComparePath(root, platform)
  return normCandidate === normRoot || normCandidate.startsWith(`${normRoot}/`)
}

function groupTargetsForHome(
  homeDir: string,
  groups: ReadonlySet<SecretMaskGroup>,
  options: { readonly dshHome?: string; readonly includeWindowsRoaming?: boolean },
): MaskedTarget[] {
  const out: MaskedTarget[] = []
  const add = (group: SecretMaskGroup, relOrAbs: string, kind: 'file' | 'dir', isAbs = false) => {
    if (!groups.has(group)) return
    out.push({ group, path: isAbs ? path.resolve(relOrAbs) : path.join(homeDir, relOrAbs), kind })
  }

  if (groups.has('dsh')) {
    const dshDir = options.dshHome && options.dshHome.trim().length > 0
      ? path.resolve(options.dshHome)
      : path.join(homeDir, '.dsh')
    add('dsh', path.join(dshDir, '.credentials.yaml'), 'file', true)
  }

  add('cloud', path.join('.aws', 'credentials'), 'file')
  add('cloud', path.join('.config', 'gcloud'), 'dir')
  if (options.includeWindowsRoaming) {
    add('cloud', path.join('AppData', 'Roaming', 'gcloud'), 'dir')
  }
  add('cloud', '.azure', 'dir')
  add('cloud', path.join('.kube', 'config'), 'file')
  add('cloud', path.join('.docker', 'config.json'), 'file')

  add('registry', path.join('.cargo', 'credentials.toml'), 'file')
  add('registry', path.join('.cargo', 'credentials'), 'file')
  add('registry', '.pypirc', 'file')

  add('git', '.ssh', 'dir')
  add('git', '.git-credentials', 'file')
  add('git', '.netrc', 'file')
  add('git', '_netrc', 'file')
  add('git', path.join('.config', 'gh', 'hosts.yml'), 'file')
  if (options.includeWindowsRoaming) {
    add('git', path.join('AppData', 'Roaming', 'GitHub CLI', 'hosts.yml'), 'file')
  }

  add('npm', '.npmrc', 'file')
  return out
}

export interface ResolveTargetsEnv {
  readonly homeDir?: string
  readonly dshHome?: string
  readonly platform?: NodeJS.Platform
  readonly wslUsersRoot?: string
  readonly readdirSync?: (dir: string, opts: { withFileTypes: true }) => fs.Dirent[]
  readonly statSync?: (p: string) => { isDirectory(): boolean }
  readonly realpathSync?: (p: string) => string
}

export function resolveMaskedTargets(
  config: ResolvedSandboxGuardConfig,
  env: ResolveTargetsEnv = {},
): MaskedTarget[] {
  if (!config.maskCredentialFiles) return []
  const homeDir = env.homeDir ?? os.homedir()
  const platform = env.platform ?? process.platform
  const dshHome = env.dshHome ?? process.env.DSH_HOME
  const readdirSync = env.readdirSync ?? ((dir, opts) => fs.readdirSync(dir, opts))
  const statSync = env.statSync ?? (p => fs.statSync(p))
  const realpathSync = env.realpathSync ?? defaultRealpathSync
  const groups = new Set<SecretMaskGroup>(config.maskGroups)

  const rawTargets: MaskedTarget[] = [
    ...groupTargetsForHome(homeDir, groups, {
      dshHome,
      includeWindowsRoaming: platform === 'win32',
    }),
  ]

  // WSL mounts Windows user profiles under `/mnt/c/Users/<name>`.
  if (platform === 'linux') {
    const wslRoot = env.wslUsersRoot ?? '/mnt/c/Users'
    try {
      for (const entry of readdirSync(wslRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || WSL_SYSTEM_USERS.has(entry.name)) continue
        const winHome = path.join(wslRoot, entry.name)
        rawTargets.push(...groupTargetsForHome(winHome, groups, { includeWindowsRoaming: true }))
      }
    } catch {
      /* not running under WSL or `/mnt/c/Users` unavailable */
    }
  }

  for (const extra of config.extraMaskedPaths) {
    const expanded = expandHome(extra, homeDir)
    let kind: 'file' | 'dir' = 'file'
    try {
      if (statSync(expanded).isDirectory()) kind = 'dir'
    } catch {
      /* default non-existent custom paths to file literal; directory check updates once created */
    }
    rawTargets.push({ group: 'extra', path: expanded, kind })
  }

  const dedup = new Map<string, MaskedTarget>()
  for (const target of rawTargets) {
    const lexicalKey = normalizeComparePath(target.path, platform)
    if (!dedup.has(lexicalKey)) dedup.set(lexicalKey, target)
    const real = resolveRealOrLexical(target.path, realpathSync)
    const realKey = normalizeComparePath(real, platform)
    if (!dedup.has(realKey)) {
      dedup.set(realKey, real === target.path ? target : { ...target, path: real })
    }
  }
  return [...dedup.values()]
}

const NOFOLLOW_FLAG = fs.constants.O_NOFOLLOW ?? 0
const MASK_DIR_PREFIX = 'dsh-secret-manager-mask-'

function verifyPrivateDir(dirPath: string): void {
  const stat = fs.lstatSync(dirPath)
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`Credential mask directory is not a regular directory: ${dirPath}`)
  }
  if (typeof process.getuid === 'function') {
    const uid = process.getuid()
    if (stat.uid !== uid) {
      throw new Error(`Credential mask directory is not owned by the current user: ${dirPath}`)
    }
    if ((stat.mode & 0o022) !== 0) {
      throw new Error(`Credential mask directory must not be group- or world-writable: ${dirPath}`)
    }
  }
}

function readRegularFileNoFollow(filePath: string): { stat: fs.Stats; content: string } {
  const lstat = fs.lstatSync(filePath)
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new Error(`Credential mask file is not a regular file: ${filePath}`)
  }
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | NOFOLLOW_FLAG)
  try {
    const fstat = fs.fstatSync(fd)
    if (!fstat.isFile()) {
      throw new Error(`Credential mask file is not a regular file: ${filePath}`)
    }
    if (typeof process.getuid === 'function') {
      const uid = process.getuid()
      if (lstat.uid !== uid || fstat.uid !== uid) {
        throw new Error(`Credential mask file is not owned by the current user: ${filePath}`)
      }
      if ((lstat.mode & 0o022) !== 0 || (fstat.mode & 0o022) !== 0) {
        throw new Error(`Credential mask file must not be group- or world-writable: ${filePath}`)
      }
    }
    const content = fs.readFileSync(fd, 'utf8')
    return { stat: fstat, content }
  } finally {
    fs.closeSync(fd)
  }
}

export function verifyHiddenNoteFile(notePath: string): void {
  if (!notePath || notePath.trim().length === 0) {
    throw new Error('Credential mask file path is missing.')
  }
  verifyPrivateDir(path.dirname(notePath))
  const { content } = readRegularFileNoFollow(notePath)
  if (content !== HIDDEN_NOTE_CONTENT) {
    throw new Error(`Credential mask file contents do not match expected marker: ${notePath}`)
  }
}

function writeExclusiveHiddenNoteFile(dirPath: string): string {
  verifyPrivateDir(dirPath)
  const notePath = path.join(dirPath, HIDDEN_NOTE_FILENAME)
  const flags = fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | NOFOLLOW_FLAG
  const fd = fs.openSync(notePath, flags, 0o400)
  try {
    fs.writeFileSync(fd, HIDDEN_NOTE_CONTENT, 'utf8')
  } finally {
    fs.closeSync(fd)
  }
  verifyHiddenNoteFile(notePath)
  return notePath
}

export function createPrivateHiddenNoteFile(): { notePath: string; ownedDir: string } {
  const dshBase = process.env.DSH_HOME && process.env.DSH_HOME.trim().length > 0
    ? path.resolve(process.env.DSH_HOME)
    : path.join(os.homedir(), '.dsh')
  const candidateRoots: Array<{ root: string; ensureRoot: boolean }> = [
    { root: os.tmpdir(), ensureRoot: false },
    { root: dshBase, ensureRoot: true },
  ]
  if (process.env.XDG_RUNTIME_DIR && process.env.XDG_RUNTIME_DIR.trim().length > 0) {
    candidateRoots.push({ root: path.resolve(process.env.XDG_RUNTIME_DIR), ensureRoot: false })
  }

  const errors: string[] = []
  for (const candidate of candidateRoots) {
    let createdDir: string | undefined
    try {
      if (candidate.ensureRoot) {
        fs.mkdirSync(candidate.root, { recursive: true, mode: 0o700 })
      }
      createdDir = fs.mkdtempSync(path.join(candidate.root, MASK_DIR_PREFIX))
      if (process.platform !== 'win32') {
        fs.chmodSync(createdDir, 0o700)
      }
      const notePath = writeExclusiveHiddenNoteFile(createdDir)
      return { notePath, ownedDir: createdDir }
    } catch (error) {
      removeDirBestEffort(createdDir)
      errors.push(`${candidate.root}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  throw new Error(`Unable to create private credential mask directory (${errors.join('; ')})`)
}

function escapeSeatbeltString(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
}

/**
 * Inject credential file masks into Linux `bwrap` or macOS `sandbox-exec` command lines.
 */
export function maskSandboxArgv(
  argv: readonly string[],
  targets: readonly MaskedTarget[],
  notePath: string,
  existsSync: (p: string) => boolean = p => fs.existsSync(p),
  statSync: (p: string) => { isDirectory(): boolean } = p => fs.statSync(p),
): string[] {
  if (argv.length === 0 || targets.length === 0) return [...argv]
  const bin = path.basename(argv[0]).toLowerCase()

  // Linux bubblewrap: `bwrap ... --ro-bind / / ... -- <cmd>`
  if (bin === 'bwrap' || bin === 'bubblewrap') {
    const sepIndex = argv.indexOf('--')
    if (sepIndex < 0) return [...argv]
    const activeTargets: Array<{ path: string; isDir: boolean }> = []
    for (const target of targets) {
      if (!existsSync(target.path)) continue
      let isDir = target.kind === 'dir'
      try { isDir = statSync(target.path).isDirectory() } catch { /* keep declared kind */ }
      activeTargets.push({ path: target.path, isDir })
    }
    if (activeTargets.length === 0) return [...argv]
    verifyHiddenNoteFile(notePath)
    const extraArgs: string[] = []
    for (const target of activeTargets) {
      if (target.isDir) {
        extraArgs.push(
          '--tmpfs', target.path,
          '--ro-bind', notePath, path.posix.join(target.path.replaceAll('\\', '/'), HIDDEN_NOTE_FILENAME),
          '--remount-ro', target.path,
        )
      } else {
        extraArgs.push('--ro-bind', notePath, target.path)
      }
    }
    return [...argv.slice(0, sepIndex), ...extraArgs, ...argv.slice(sepIndex)]
  }

  // macOS Seatbelt: `sandbox-exec -p "(version 1)..." ...`
  if (bin === 'sandbox-exec') {
    const flagIndex = argv.indexOf('-p')
    if (flagIndex < 0 || flagIndex + 1 >= argv.length) return [...argv]
    const profile = argv[flagIndex + 1]
    if (typeof profile !== 'string' || !profile.trimStart().startsWith('(version 1)')) return [...argv]
    const rules = targets.map(target => {
      const escaped = escapeSeatbeltString(target.path)
      return target.kind === 'dir'
        ? `(deny file-read* (subpath "${escaped}"))`
        : `(deny file-read* (literal "${escaped}"))`
    })
    const next = [...argv]
    next[flagIndex + 1] = `${profile}\n${rules.join('\n')}`
    return next
  }

  return [...argv]
}

const DIRECT_FILE_TOOLS = new Set(['read', 'read_image', 'write', 'edit'])

export function findBlockedTargetForTool(
  toolName: string,
  args: unknown,
  targets: readonly MaskedTarget[],
  options: {
    readonly cwd?: string
    readonly homeDir?: string
    readonly platform?: NodeJS.Platform
    readonly realpathSync?: (p: string) => string
  } = {},
): MaskedTarget | undefined {
  if (targets.length === 0 || args === null || typeof args !== 'object') return undefined
  const rec = args as Record<string, unknown>
  const homeDir = options.homeDir ?? os.homedir()
  const cwd = options.cwd ?? process.cwd()
  const platform = options.platform ?? process.platform
  const realpathSync = options.realpathSync ?? defaultRealpathSync

  const resolveInput = (raw: unknown): string | undefined => {
    if (typeof raw !== 'string' || raw.trim().length === 0) return undefined
    const trimmed = raw.trim()
    const lexical = trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\')
      ? expandHome(trimmed, homeDir)
      : path.resolve(cwd, trimmed)
    return resolveRealOrLexical(lexical, realpathSync)
  }

  if (DIRECT_FILE_TOOLS.has(toolName)) {
    const candidate = resolveInput(rec.file_path ?? rec.path)
    if (!candidate) return undefined
    return targets.find(target => isWithinPath(candidate, target.path, platform))
  }

  if (toolName === 'open_sidebar') {
    const candidate = resolveInput(rec.path)
    if (!candidate) return undefined
    return targets.find(target => isWithinPath(candidate, target.path, platform))
  }

  if (toolName === 'grep') {
    const candidate = resolveInput(rec.path ?? cwd)
    if (!candidate) return undefined
    return targets.find(
      target => isWithinPath(candidate, target.path, platform) || isWithinPath(target.path, candidate, platform),
    )
  }

  return undefined
}

/* -------------------------------------------------------------------------- */
/* Secret Solicitation, Raw Token Arguments & Ambient Token Redaction         */
/* -------------------------------------------------------------------------- */

export interface SecretPatternSpec {
  readonly label: 'github-token' | 'api-key'
  readonly pattern: RegExp
}

export const AMBIENT_SECRET_PATTERNS: readonly SecretPatternSpec[] = [
  { label: 'github-token', pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}/g },
  { label: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}/g },
  { label: 'api-key', pattern: /\bsk-[A-Za-z0-9_-]{20,}/g },
]

const CREDENTIAL_NOUN_RE =
  /\b(?:pat|personal\s+access\s+token|access\s+token|auth(?:entication)?\s+token|bearer\s+token|github\s+token|gh_token|github_token|api[-_\s]?key|secret[-_\s]?key|private[-_\s]?key|client[-_\s]?secret|password|passphrase)\b|(?:访问令牌|个人令牌|密钥|密码|口令)/i

const CREDENTIAL_SOLICIT_RE =
  /\b(?:paste|enter|provide|input|supply|share|send|give|type)\b|(?:粘贴|输入|提供|填写|发送|发给|贴出|填入)/i

const GH_AUTH_TOKEN_CMD_RE = /(?:^|[\s;&|(`$])gh\s+auth\s+token\b/

const SHELL_TOOL_NAMES = new Set(['bash', 'pwsh', 'powershell', 'shell'])
const QUESTION_TOOL_NAMES = new Set(['ask_user_question', 'ask_view'])

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value)
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out)
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) collectStrings(item, out)
  }
  return out
}

export function detectAmbientTokenLabels(value: unknown): string[] {
  const found = new Set<string>()
  for (const text of collectStrings(value)) {
    for (const { label, pattern } of AMBIENT_SECRET_PATTERNS) {
      pattern.lastIndex = 0
      if (pattern.test(text)) found.add(label)
    }
  }
  return [...found]
}

export function maskAmbientTokenText(text: string): string {
  if (typeof text !== 'string' || text.length === 0) return text
  let out = text
  for (const { label, pattern } of AMBIENT_SECRET_PATTERNS) {
    out = out.replace(pattern, `[REDACTED:${label}]`)
  }
  return out
}

function sanitizeJsonTokens<T>(value: T): T {
  if (typeof value === 'string') return maskAmbientTokenText(value) as unknown as T
  if (Array.isArray(value)) return value.map(item => sanitizeJsonTokens(item)) as unknown as T
  if (value !== null && typeof value === 'object') {
    const next: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      next[maskAmbientTokenText(key)] = sanitizeJsonTokens(item)
    }
    return next as unknown as T
  }
  return value
}

function sanitizeBlocksTokens(blocks: readonly ContentBlock[]): ContentBlock[] {
  return blocks.map(block => {
    if (block.type === 'text') {
      const text = maskAmbientTokenText(block.text)
      return text === block.text ? block : { ...block, text }
    }
    return sanitizeJsonTokens(block)
  })
}

export function guardToolSecretCall(toolName: string, args: unknown): string | undefined {
  if (QUESTION_TOOL_NAMES.has(toolName)) {
    const combined = collectStrings(args).join('\n')
    if (CREDENTIAL_NOUN_RE.test(combined) && CREDENTIAL_SOLICIT_RE.test(combined)) {
      return (
        'Blocked credential solicitation in chat: never ask the user to paste tokens, API keys, or passwords into conversation prompts. ' +
        'Call `request_secret` (from @klarkxy/dsh-secret-manager) so the user can enter the secret in a masked local dialog, or run `gh` CLI subcommands directly for GitHub operations.'
      )
    }
  }

  if (SHELL_TOOL_NAMES.has(toolName) && args !== null && typeof args === 'object') {
    const rec = args as Record<string, unknown>
    const command = typeof rec.command === 'string' ? rec.command : ''
    if (GH_AUTH_TOKEN_CMD_RE.test(command)) {
      return (
        'Blocked `gh auth token`: printing keyring tokens into command output exposes plaintext credentials. ' +
        'Run `gh api`, `gh pr`, or `gh issue` directly so `gh` authenticates internally, or request a scoped token via `request_secret`.'
      )
    }
  }

  if (toolName !== 'request_secret') {
    const labels = detectAmbientTokenLabels(args)
    if (labels.length > 0) {
      return (
        `Blocked literal credential (${labels.join(', ')}) in \`${toolName}\` arguments. ` +
        'Store secrets with `request_secret` and pass `secret://<slot>` to `secret_http` or reference granted `$DSH_SECRET_*` environment variables instead of hardcoding tokens.'
      )
    }
  }

  return undefined
}

export function redactAmbientTokensInDecision(
  decision: PostToolDecision,
  result: Readonly<ToolExecutionResult>,
): PostToolDecision {
  const hasToken = (value: unknown) => detectAmbientTokenLabels(value).length > 0

  const errorLeak = result.isError && (
    hasToken(result.content) || hasToken(result.value) || hasToken(result.error)
  )
  if (errorLeak || hasToken(result.meta) || hasToken(result.additionalContexts)) {
    return { kind: 'block', feedback: [{ type: 'text', text: SAFE_BLOCK_TEXT }] }
  }

  if (decision.kind === 'block') {
    const feedback = sanitizeBlocksTokens(decision.feedback)
    const contexts = decision.additionalContexts === undefined
      ? undefined
      : sanitizeJsonTokens(decision.additionalContexts) as UserMessage[]
    if (feedback === decision.feedback && contexts === decision.additionalContexts) return decision
    return {
      kind: 'block',
      feedback,
      ...(contexts === undefined ? {} : { additionalContexts: contexts }),
    }
  }

  const sanitizedContexts = decision.additionalContexts === undefined
    ? undefined
    : sanitizeJsonTokens(decision.additionalContexts) as UserMessage[]

  if (decision.value !== undefined) {
    if (!hasToken(decision.value) && !hasToken(decision.additionalContexts)) return decision
    return {
      kind: 'accept',
      value: sanitizeJsonTokens(decision.value),
      ...(sanitizedContexts === undefined ? {} : { additionalContexts: sanitizedContexts }),
    }
  }

  if (hasToken(result.value)) {
    return {
      kind: 'accept',
      value: sanitizeJsonTokens(result.value),
      ...(sanitizedContexts === undefined ? {} : { additionalContexts: sanitizedContexts }),
    }
  }

  const source = decision.content ?? result.content
  if (!hasToken(source) && !hasToken(decision.additionalContexts)) return decision
  return {
    kind: 'accept',
    content: sanitizeBlocksTokens(source),
    ...(sanitizedContexts === undefined ? {} : { additionalContexts: sanitizedContexts }),
  }
}

/* -------------------------------------------------------------------------- */
/* Host Wiring                                                                */
/* -------------------------------------------------------------------------- */

function resolveExecutionCwd(exec: unknown): string | undefined {
  const rec = exec as {
    cwd?: unknown
    workingDirectory?: unknown
    agent?: { session?: { workingDirectory?: unknown; cwd?: unknown } }
  } | undefined
  for (const candidate of [
    rec?.cwd,
    rec?.workingDirectory,
    rec?.agent?.session?.workingDirectory,
    rec?.agent?.session?.cwd,
  ]) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate
  }
  return undefined
}

interface SandboxMaskRegistration {
  readonly config: ResolvedSandboxGuardConfig
  readonly logger?: PluginLogger
}

interface SharedSandboxMaskController {
  readonly rawSandbox: SandboxServiceLike
  readonly descriptor: PropertyDescriptor | undefined
  readonly originalConfine: SandboxServiceLike['confine']
  readonly wrappedConfine: SandboxServiceLike['confine']
  readonly registrations: Set<SandboxMaskRegistration>
  active: boolean
  inFlight: number
  notePath: string | undefined
  ownedMaskDir: string | undefined
}

const sandboxMaskControllers = new WeakMap<object, SharedSandboxMaskController>()

function removeDirBestEffort(dirPath: string | undefined): void {
  if (!dirPath) return
  try {
    fs.rmSync(dirPath, { recursive: true, force: true })
  } catch {
    try {
      fs.chmodSync(path.join(dirPath, HIDDEN_NOTE_FILENAME), 0o600)
      fs.rmSync(dirPath, { recursive: true, force: true })
    } catch {
      /* best-effort cleanup of per-process mask directory */
    }
  }
}

function isMissingMaskFileError(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
}

function collectMergedTargets(registrations: Iterable<SandboxMaskRegistration>): MaskedTarget[] {
  const dedup = new Map<string, MaskedTarget>()
  for (const reg of registrations) {
    for (const target of resolveMaskedTargets(reg.config)) {
      const key = normalizeComparePath(target.path)
      if (!dedup.has(key)) dedup.set(key, target)
    }
  }
  return [...dedup.values()]
}

function logControllerError(
  registrations: Iterable<SandboxMaskRegistration>,
  code: string,
  message: string,
  error: unknown,
): void {
  const errObj = error instanceof Error ? error : undefined
  const details = { reason: error instanceof Error ? error.message : String(error) }
  for (const reg of registrations) {
    reg.logger?.error(code, message, errObj, details)
  }
}

function refreshControllerMaskFile(controller: SharedSandboxMaskController): void {
  const previousDir = controller.ownedMaskDir
  const created = createPrivateHiddenNoteFile()
  controller.notePath = created.notePath
  controller.ownedMaskDir = created.ownedDir
  if (previousDir && previousDir !== created.ownedDir) {
    removeDirBestEffort(previousDir)
  }
}

function cleanupControllerDirIfIdle(controller: SharedSandboxMaskController): void {
  if (controller.active || controller.inFlight > 0) return
  const dir = controller.ownedMaskDir
  controller.ownedMaskDir = undefined
  controller.notePath = undefined
  removeDirBestEffort(dir)
}

function attachSandboxMask(
  sandbox: SandboxServiceLike,
  registration: SandboxMaskRegistration,
): () => void {
  const rawSandbox =
    (sandbox as unknown as Record<symbol, SandboxServiceLike | undefined>)[symbols.original] ?? sandbox
  let controller = sandboxMaskControllers.get(rawSandbox)

  if (!controller) {
    const descriptor = Object.getOwnPropertyDescriptor(rawSandbox, 'confine')
    const originalConfine = rawSandbox.confine
    const registrations = new Set<SandboxMaskRegistration>([registration])

    const nextController: SharedSandboxMaskController = {
      rawSandbox,
      descriptor,
      originalConfine,
      registrations,
      active: true,
      inFlight: 0,
      notePath: undefined,
      ownedMaskDir: undefined,
      wrappedConfine: async function (this: unknown, command: SandboxCommandLike, options?: unknown) {
        if (!nextController.active) {
          return originalConfine.call(this ?? rawSandbox, command, options)
        }
        const activeRegistrations = [...nextController.registrations]
        nextController.inFlight += 1
        try {
          const confined = await originalConfine.call(this ?? rawSandbox, command, options)
          if (!confined || !Array.isArray(confined.argv)) return confined
          const targets = collectMergedTargets(activeRegistrations)
          if (targets.length === 0) return confined

          let nextArgv: string[]
          try {
            nextArgv = maskSandboxArgv(confined.argv, targets, nextController.notePath ?? '')
          } catch (firstError) {
            const canHeal = !nextController.notePath || isMissingMaskFileError(firstError)
            if (!canHeal || !nextController.active) {
              logControllerError(
                activeRegistrations,
                'sandbox-guard.mask-failed',
                'Failed to enforce bwrap credential file masking; blocking sandboxed command.',
                firstError,
              )
              throw firstError
            }
            try {
              refreshControllerMaskFile(nextController)
              nextArgv = maskSandboxArgv(confined.argv, targets, nextController.notePath ?? '')
            } catch (retryError) {
              logControllerError(
                activeRegistrations,
                'sandbox-guard.mask-failed',
                'Failed to enforce bwrap credential file masking; blocking sandboxed command.',
                retryError,
              )
              throw retryError
            }
          }

          return nextArgv.length === confined.argv.length && nextArgv.every((arg, idx) => arg === confined.argv![idx])
            ? confined
            : { ...confined, argv: nextArgv }
        } finally {
          nextController.inFlight -= 1
          cleanupControllerDirIfIdle(nextController)
        }
      },
    }

    try {
      refreshControllerMaskFile(nextController)
    } catch (error) {
      logControllerError(
        registrations,
        'sandbox-guard.mask-init-failed',
        'Failed to initialize private credential mask file; bwrap masking will fail closed.',
        error,
      )
    }

    Object.defineProperty(rawSandbox, 'confine', {
      value: nextController.wrappedConfine,
      configurable: true,
      writable: true,
    })
    sandboxMaskControllers.set(rawSandbox, nextController)
    controller = nextController
  } else {
    controller.registrations.add(registration)
  }

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    controller.registrations.delete(registration)
    if (controller.registrations.size > 0) return

    controller.active = false
    if (sandboxMaskControllers.get(rawSandbox) === controller) {
      sandboxMaskControllers.delete(rawSandbox)
    }
    if (rawSandbox.confine === controller.wrappedConfine) {
      if (controller.descriptor) {
        Object.defineProperty(rawSandbox, 'confine', controller.descriptor)
      } else {
        delete (rawSandbox as Partial<SandboxServiceLike>).confine
      }
    }
    cleanupControllerDirIfIdle(controller)
  }
}

export function installSandboxAndSecretGuard(
  ctx: Context,
  config: SandboxGuardConfig = {},
  logger?: PluginLogger,
): void {
  const resolved = resolveSandboxGuardConfig(config)
  const host = ctx as unknown as {
    inject(deps: string[], callback: (inner: Context) => void): unknown
    effect(fn: () => void | (() => void), label?: string): void
    on(event: string, listener: (...args: any[]) => unknown, options?: { prepend?: boolean }): () => void
  }

  if (resolved.maskCredentialFiles) {
    host.inject(['sandbox'], inner => {
      const sandbox = (inner as unknown as { sandbox?: SandboxServiceLike }).sandbox
      if (!sandbox || typeof sandbox.confine !== 'function') return
      inner.effect(
        () => attachSandboxMask(sandbox, { config: resolved, logger }),
        'secret-manager.sandbox-mask',
      )
    })
  }

  if (resolved.maskCredentialFiles || resolved.guardToolSecrets) {
    host.effect(() => host.on('tools/pre-execute', async (
      exec: { name?: unknown; args?: unknown; input?: unknown },
      next: () => Promise<unknown>,
    ) => {
      const toolName = typeof exec?.name === 'string' ? exec.name : ''
      const toolArgs = exec?.args !== undefined ? exec.args : exec?.input

      if (resolved.maskCredentialFiles && toolName !== '') {
        const targets = resolveMaskedTargets(resolved)
        const blocked = findBlockedTargetForTool(toolName, toolArgs, targets, {
          cwd: resolveExecutionCwd(exec),
        })
        if (blocked) {
          logger?.info('sandbox-guard.file-blocked', 'Blocked direct tool access to masked credential path.', {
            tool: toolName,
            group: blocked.group,
          })
          return {
            kind: 'block',
            reason:
              `Access to host credential path (${blocked.group}) is blocked by @klarkxy/dsh-secret-manager. ` +
              'Use `request_secret` / `secret_http` or pre-configured CLI helpers instead of reading credential files directly.',
          }
        }
      }

      if (resolved.guardToolSecrets && toolName !== '') {
        const reason = guardToolSecretCall(toolName, toolArgs)
        if (reason !== undefined) {
          logger?.info('sandbox-guard.call-blocked', 'Blocked unsafe credential usage in tool call.', { tool: toolName })
          return { kind: 'block', reason }
        }
      }

      return await next()
    }), 'secret-manager.pre-guard')
  }

  if (resolved.redactTokenPatterns) {
    host.effect(() => host.on(
      'tools/post-execute',
      async (
        _exec: unknown,
        result: Readonly<ToolExecutionResult>,
        next: () => Promise<PostToolDecision>,
      ): Promise<PostToolDecision> => {
        const decision = await next()
        return redactAmbientTokensInDecision(decision, result)
      },
      { prepend: true },
    ), 'secret-manager.ambient-redact')
  }
}
