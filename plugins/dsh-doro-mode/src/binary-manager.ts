/**
 * Configuration persistence, local `doro` binary detection, version probing,
 * and SHA-256-verified GitHub Releases installation for `@klarkxy/dsh-doro-mode`.
 */
import { execFile } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { constants as fsConstants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, chmodSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  DEFAULT_DORO_CONFIG,
  DORO_RELEASES_REPO,
  normalizeDoroConfig,
  type DoroBinarySource,
  type DoroBinaryStatus,
  type DoroInstallResult,
  type DoroModeConfig,
} from './contracts.ts'

const execFileAsync = promisify(execFile)

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
])
const MAX_CHECKSUMS_BYTES = 1024 * 1024
const MAX_BINARY_BYTES = 128 * 1024 * 1024
const MAX_REDIRECTS = 6
const PROBE_TIMEOUT_MS = 5_000
const DOWNLOAD_TIMEOUT_MS = 120_000

export interface DoroPaths {
  readonly dataDir: string
  readonly configFile: string
  readonly binDir: string
  readonly managedBinaryPath: string
}

export function platformAssetName(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | null {
  if (platform === 'win32') {
    if (arch === 'x64') return 'doro-windows-amd64.exe'
    if (arch === 'arm64') return 'doro-windows-arm64.exe'
    return null
  }
  if (platform === 'darwin') {
    if (arch === 'arm64') return 'doro-darwin-arm64'
    if (arch === 'x64') return 'doro-darwin-amd64'
    return null
  }
  if (platform === 'linux') {
    if (arch === 'x64') return 'doro-linux-amd64'
    if (arch === 'arm64') return 'doro-linux-arm64'
    return null
  }
  return null
}

export function resolveDoroPaths(options?: {
  profileDir?: string
  env?: NodeJS.ProcessEnv
  homeDir?: string
  platform?: NodeJS.Platform
}): DoroPaths {
  const env = options?.env ?? process.env
  const home = options?.homeDir ?? homedir()
  const platform = options?.platform ?? process.platform
  const baseDir = options?.profileDir?.trim() || env.DSH_HOME?.trim() || join(home, '.dsh')
  const dataDir = join(baseDir, 'doro-mode')
  const binDir = join(dataDir, 'bin')
  const binaryName = platform === 'win32' ? 'doro.exe' : 'doro'
  return {
    dataDir,
    configFile: join(dataDir, 'config.json'),
    binDir,
    managedBinaryPath: join(binDir, binaryName),
  }
}

export function loadDoroConfig(configFile: string): DoroModeConfig {
  try {
    if (!existsSync(configFile)) return { ...DEFAULT_DORO_CONFIG }
    const raw = JSON.parse(readFileSync(configFile, 'utf8')) as unknown
    return normalizeDoroConfig(raw)
  } catch {
    return { ...DEFAULT_DORO_CONFIG }
  }
}

export function saveDoroConfig(configFile: string, config: DoroModeConfig): DoroModeConfig {
  const normalized = normalizeDoroConfig(config)
  mkdirSync(dirname(configFile), { recursive: true })
  const tempPath = `${configFile}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(tempPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
  renameSync(tempPath, configFile)
  return normalized
}

export function parseSha256Sums(content: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line)
    if (!match) continue
    const hash = match[1]!.toLowerCase()
    const file = match[2]!.trim()
    if (file) map.set(file, hash)
  }
  return map
}

export async function isRunnableBinaryFile(candidate: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  try {
    const stats = statSync(candidate)
    if (!stats.isFile()) return false
    await access(candidate, platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

const DORO_VERSION_PATTERN = /^doro\s+(?:version\s+)?(?:v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|dev\b)/i

export function isValidDoroVersionOutput(version: string): boolean {
  return DORO_VERSION_PATTERN.test(version.trim())
}

export async function runVersionProbe(
  binaryPath: string,
  timeoutMs = PROBE_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted()
  const { stdout, stderr } = await execFileAsync(binaryPath, ['--version'], {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 64 * 1024,
    ...(signal ? { signal } : {}),
  })
  const combined = `${stdout ?? ''}\n${stderr ?? ''}`
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(line => line.length > 0)
  if (!combined) {
    throw new Error('doro --version produced no output')
  }
  if (!isValidDoroVersionOutput(combined)) {
    throw new Error(`Executable is not a supported doro binary (--version returned: ${combined.slice(0, 120)})`)
  }
  return combined
}

export interface ProbeBinaryOptions {
  paths?: DoroPaths
  env?: NodeJS.ProcessEnv
  homeDir?: string
  platform?: NodeJS.Platform
  arch?: string
  signal?: AbortSignal
  versionProbe?: (binaryPath: string, signal?: AbortSignal) => Promise<string>
}

export async function probeDoroBinary(
  config: DoroModeConfig,
  options?: ProbeBinaryOptions,
): Promise<DoroBinaryStatus> {
  const platform = options?.platform ?? process.platform
  const arch = options?.arch ?? process.arch
  const env = options?.env ?? process.env
  const home = options?.homeDir ?? homedir()
  const paths = options?.paths ?? resolveDoroPaths({ env, homeDir: home, platform })
  const signal = options?.signal
  const versionProbe = options?.versionProbe ?? ((bin: string, probeSignal?: AbortSignal) => runVersionProbe(bin, PROBE_TIMEOUT_MS, probeSignal))
  const platformAsset = platformAssetName(platform, arch)
  const exeNames = platform === 'win32' ? ['doro.exe', 'doro'] : ['doro']

  const checkCandidate = async (candidate: string, source: DoroBinarySource): Promise<DoroBinaryStatus | null> => {
    signal?.throwIfAborted()
    if (!(await isRunnableBinaryFile(candidate, platform))) return null
    try {
      const version = (await versionProbe(candidate, signal)).trim()
      if (!isValidDoroVersionOutput(version)) {
        throw new Error(`Executable is not a supported doro binary (--version returned: ${version.slice(0, 120)})`)
      }
      return {
        found: true,
        source,
        binaryPath: candidate,
        managedPath: paths.managedBinaryPath,
        version,
        error: null,
        platformAsset,
      }
    } catch (error) {
      if (signal?.aborted) throw error
      return {
        found: false,
        source,
        binaryPath: candidate,
        managedPath: paths.managedBinaryPath,
        version: null,
        error: error instanceof Error ? error.message : String(error),
        platformAsset,
      }
    }
  }

  const configured = config.binaryPath.trim()
  if (configured.length > 0) {
    const result = await checkCandidate(configured, 'configured')
    if (result) return result
    return {
      found: false,
      source: 'configured',
      binaryPath: configured,
      managedPath: paths.managedBinaryPath,
      version: null,
      error: `Configured doro binary not found or not executable: ${configured}`,
      platformAsset,
    }
  }

  // 1. PATH lookup
  const pathEnv = env.PATH ?? env.Path ?? ''
  const visitedDirs = new Set<string>()
  for (const rawDir of pathEnv.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"|"$/g, '')
    if (!dir) continue
    const key = platform === 'win32' ? dir.toLowerCase() : dir
    if (visitedDirs.has(key)) continue
    visitedDirs.add(key)
    for (const exe of exeNames) {
      const hit = await checkCandidate(join(dir, exe), 'path')
      if (hit?.found) return hit
    }
  }

  // 2. ~/.local/bin
  const localBin = join(home, '.local', 'bin')
  for (const exe of exeNames) {
    const hit = await checkCandidate(join(localBin, exe), 'local-bin')
    if (hit?.found) return hit
  }

  // 3. Managed binary inside DSH data dir
  const managedHit = await checkCandidate(paths.managedBinaryPath, 'managed')
  if (managedHit) return managedHit

  return {
    found: false,
    source: 'missing',
    binaryPath: null,
    managedPath: paths.managedBinaryPath,
    version: null,
    error: 'doro binary not found on PATH, ~/.local/bin, or managed directory.',
    platformAsset,
  }
}

interface GithubReleaseAsset {
  name?: string
  browser_download_url?: string
  size?: number
}

interface GithubReleaseRecord {
  tag_name?: string
  draft?: boolean
  prerelease?: boolean
  assets?: GithubReleaseAsset[]
}

function assertAllowedDownloadUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`Invalid download URL: ${rawUrl}`)
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refusing non-HTTPS download URL: ${parsed.origin}`)
  }
  if (!ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Refusing download from untrusted host: ${parsed.hostname}`)
  }
  return parsed
}

async function cancelResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // Ignore stream cancellation errors.
  }
}

async function fetchBoundedBytes(
  fetchImpl: typeof fetch,
  initialUrl: string,
  maxBytes: number,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<{ status: number; bytes: Uint8Array }> {
  let currentUrl = assertAllowedDownloadUrl(initialUrl).toString()
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetchImpl(currentUrl, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal,
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      await cancelResponseBody(response)
      if (!location) throw new Error(`Redirect response (${response.status}) missing Location header.`)
      const next = new URL(location, currentUrl).toString()
      currentUrl = assertAllowedDownloadUrl(next).toString()
      continue
    }
    if (response.status === 404) {
      await cancelResponseBody(response)
      return { status: 404, bytes: new Uint8Array(0) }
    }
    if (!response.ok) {
      await cancelResponseBody(response)
      throw new Error(`GitHub download failed (${response.status} ${response.statusText}) for ${new URL(currentUrl).pathname}`)
    }
    const contentLength = Number(response.headers.get('content-length') ?? '0')
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await cancelResponseBody(response)
      throw new Error(`Download size (${contentLength} bytes) exceeds limit (${maxBytes} bytes).`)
    }
    if (!response.body) {
      const buf = new Uint8Array(await response.arrayBuffer())
      if (buf.byteLength > maxBytes) throw new Error(`Downloaded payload exceeds limit (${maxBytes} bytes).`)
      return { status: response.status, bytes: buf }
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new Error(`Downloaded payload exceeded limit (${maxBytes} bytes).`)
        }
        chunks.push(value)
      }
    } catch (error) {
      await reader.cancel().catch(() => {})
      throw error
    } finally {
      reader.releaseLock()
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { status: response.status, bytes: merged }
  }
  throw new Error(`Too many redirects while downloading ${initialUrl}`)
}

function selectMatchingRelease(
  releases: readonly GithubReleaseRecord[],
  assetName: string,
): { tag: string; assetUrl: string; checksumsUrl: string } | null {
  for (const rel of releases) {
    if (rel.draft) continue
    const tag = rel.tag_name?.trim() ?? ''
    if (!/^v/i.test(tag) || tag.startsWith('mode/')) continue
    const assets = Array.isArray(rel.assets) ? rel.assets : []
    const binary = assets.find(asset => asset.name === assetName && typeof asset.browser_download_url === 'string')
    const checksums = assets.find(asset => asset.name === 'SHA256SUMS.txt' && typeof asset.browser_download_url === 'string')
    if (binary?.browser_download_url && checksums?.browser_download_url) {
      return {
        tag,
        assetUrl: binary.browser_download_url,
        checksumsUrl: checksums.browser_download_url,
      }
    }
  }
  return null
}

export interface InstallDoroOptions {
  paths?: DoroPaths
  repo?: string
  platform?: NodeJS.Platform
  arch?: string
  fetchImpl?: typeof fetch
  versionProbe?: (binaryPath: string, signal?: AbortSignal) => Promise<string>
  beforeReplace?: () => Promise<void> | void
  signal?: AbortSignal
}

export async function installDoroFromGithubReleases(options?: InstallDoroOptions): Promise<DoroInstallResult> {
  const platform = options?.platform ?? process.platform
  const arch = options?.arch ?? process.arch
  const assetName = platformAssetName(platform, arch)
  if (!assetName) {
    throw new Error(`Unsupported platform/architecture for doro releases: ${platform}/${arch}`)
  }
  const paths = options?.paths ?? resolveDoroPaths({ platform })
  const repo = options?.repo ?? DORO_RELEASES_REPO
  const fetchImpl = options?.fetchImpl ?? fetch
  const versionProbe = options?.versionProbe ?? ((bin: string, probeSignal?: AbortSignal) => runVersionProbe(bin, PROBE_TIMEOUT_MS, probeSignal))

  const timeoutController = new AbortController()
  const timer = setTimeout(() => timeoutController.abort(new Error('doro download timed out')), DOWNLOAD_TIMEOUT_MS)
  const signal = options?.signal ? AbortSignal.any([options.signal, timeoutController.signal]) : timeoutController.signal

  const apiHeaders: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'user-agent': 'dsh-doro-mode/0.1.0',
  }
  const downloadHeaders: Record<string, string> = {
    accept: 'application/octet-stream',
    'user-agent': 'dsh-doro-mode/0.1.0',
  }

  try {
    let selected: { tag: string; assetUrl: string; checksumsUrl: string } | null = null

    const latestRes = await fetchBoundedBytes(
      fetchImpl,
      `https://api.github.com/repos/${repo}/releases/latest`,
      MAX_CHECKSUMS_BYTES,
      apiHeaders,
      signal,
    )
    if (latestRes.status === 200) {
      const parsed = JSON.parse(Buffer.from(latestRes.bytes).toString('utf8')) as GithubReleaseRecord
      selected = selectMatchingRelease([parsed], assetName)
    }

    if (!selected) {
      const listRes = await fetchBoundedBytes(
        fetchImpl,
        `https://api.github.com/repos/${repo}/releases?per_page=20`,
        MAX_CHECKSUMS_BYTES * 2,
        apiHeaders,
        signal,
      )
      if (listRes.status === 200) {
        const list = JSON.parse(Buffer.from(listRes.bytes).toString('utf8')) as unknown
        if (Array.isArray(list)) {
          selected = selectMatchingRelease(list as GithubReleaseRecord[], assetName)
        }
      }
    }

    if (!selected) {
      throw new Error(
        `No published ${repo} CLI release with ${assetName} and SHA256SUMS.txt was found on GitHub Releases. Install doro manually or build it locally and configure its path.`,
      )
    }

    const sumsRes = await fetchBoundedBytes(fetchImpl, selected.checksumsUrl, MAX_CHECKSUMS_BYTES, downloadHeaders, signal)
    if (sumsRes.status !== 200) {
      throw new Error(`Failed to fetch SHA256SUMS.txt for release ${selected.tag}.`)
    }
    const checksums = parseSha256Sums(Buffer.from(sumsRes.bytes).toString('utf8'))
    const expectedHash = checksums.get(assetName)
    if (!expectedHash) {
      throw new Error(`SHA256SUMS.txt for release ${selected.tag} does not list ${assetName}.`)
    }

    const binRes = await fetchBoundedBytes(fetchImpl, selected.assetUrl, MAX_BINARY_BYTES, downloadHeaders, signal)
    if (binRes.status !== 200 || binRes.bytes.byteLength === 0) {
      throw new Error(`Failed to download ${assetName} from release ${selected.tag}.`)
    }

    const actualHash = createHash('sha256').update(binRes.bytes).digest('hex').toLowerCase()
    const matches = timingSafeEqual(Buffer.from(actualHash, 'hex'), Buffer.from(expectedHash, 'hex'))
    if (!matches) {
      throw new Error(`SHA-256 verification failed for ${assetName}: expected ${expectedHash}, got ${actualHash}.`)
    }

    mkdirSync(paths.binDir, { recursive: true })
    const tempPath = join(
      paths.binDir,
      `${platform === 'win32' ? 'doro' : '.doro'}.${randomBytes(6).toString('hex')}.tmp${platform === 'win32' ? '.exe' : ''}`,
    )

    try {
      signal.throwIfAborted()
      writeFileSync(tempPath, binRes.bytes)
      if (platform !== 'win32') chmodSync(tempPath, 0o755)
      const version = (await versionProbe(tempPath, signal)).trim()
      if (!isValidDoroVersionOutput(version)) {
        throw new Error(`Downloaded asset is not a supported doro binary (--version returned: ${version.slice(0, 120)})`)
      }
      signal.throwIfAborted()
      await options?.beforeReplace?.()
      signal.throwIfAborted()

      try {
        renameSync(tempPath, paths.managedBinaryPath)
      } catch (renameErr) {
        if (platform === 'win32' && existsSync(paths.managedBinaryPath)) {
          const backupPath = join(paths.binDir, `doro.${randomBytes(6).toString('hex')}.bak.exe`)
          let backedUp = false
          try {
            renameSync(paths.managedBinaryPath, backupPath)
            backedUp = true
            renameSync(tempPath, paths.managedBinaryPath)
            try { rmSync(backupPath, { force: true }) } catch { /* ignore backup cleanup error */ }
          } catch (swapErr) {
            if (backedUp && !existsSync(paths.managedBinaryPath) && existsSync(backupPath)) {
              try { renameSync(backupPath, paths.managedBinaryPath) } catch { /* ignore restore error */ }
            }
            throw new Error(
              `Unable to replace running doro binary at ${paths.managedBinaryPath}; stop active Doro runs and retry. (${swapErr instanceof Error ? swapErr.message : String(swapErr)})`,
            )
          }
        } else {
          throw renameErr
        }
      }

      const status: DoroBinaryStatus = {
        found: true,
        source: 'managed',
        binaryPath: paths.managedBinaryPath,
        managedPath: paths.managedBinaryPath,
        version,
        error: null,
        platformAsset: assetName,
      }
      return {
        version,
        tag: selected.tag,
        assetName,
        sha256: actualHash,
        binaryPath: paths.managedBinaryPath,
        status,
      }
    } catch (error) {
      try { rmSync(tempPath, { force: true }) } catch { /* ignore cleanup error */ }
      throw error
    }
  } finally {
    clearTimeout(timer)
  }
}
