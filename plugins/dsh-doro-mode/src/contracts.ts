/** Shared contracts, defaults, preset metadata, and validation for `@klarkxy/dsh-doro-mode`. */

export const PLUGIN_NAME = '@klarkxy/dsh-doro-mode'
export const PRESET_ID = 'doro'
export const CHANNEL = '/dsh-doro-mode'
export const DORO_RELEASES_REPO = 'klarkxy/doro'
export const SETTINGS_SECTION_ID = 'doro-mode'

export const PRESET_NAME_ZH = 'Doro 模式'
export const PRESET_NAME_EN = 'Doro mode'

export const PRESET_DESCRIPTION_ZH =
  '与 PTC 模式平级的常驻 JavaScript 窗口模式（doro mode）：保留跨轮变量、冷归档恢复与软中断保活，并将全部官方工具与已安装插件统一接入窗口内按需发现和调用。'

export const PRESET_DESCRIPTION_EN =
  'A standalone agent mode on par with PTC mode, powered by a persistent JavaScript window (doro mode) with cross-turn variables, cold archive recovery, soft interrupts, and on-demand discovery of all official DSH tools and installed plugins.'

export const PRESET_COPY = {
  zh: { name: PRESET_NAME_ZH, description: PRESET_DESCRIPTION_ZH },
  en: { name: PRESET_NAME_EN, description: PRESET_DESCRIPTION_EN },
} as const

export type DoroBuiltInPreset = 'none' | 'readonly' | 'coding'
export type DoroConfineWorkdir = 'auto' | 'always' | 'never'

export interface DoroModeConfig {
  /** Explicit path to the `doro` executable; empty string uses auto-detection. */
  binaryPath: string
  /** Optional doro built-in IO preset (`none` by default so all IO runs through DSH tools). */
  preset: DoroBuiltInPreset
  /** Workspace confinement policy when `preset` enables native doro file/exec access. */
  confineWorkdir: DoroConfineWorkdir
  /** Default per-call JS timeout in milliseconds (`0` disables timeout). */
  timeoutMs: number
  /** Whether to persist cold session archives on disk. */
  archiveEnabled: boolean
  /** Optional custom directory for cold session archives; empty uses doro's default (`~/.doro/sessions`). */
  archiveDir: string
  /** Optional local directory mounted as read-only virtual CommonJS modules (`--modules-dir`). */
  modulesDir: string
  /** Maximum serialized result/preview size in bytes (`--max-result-bytes`). */
  maxResultBytes: number
  /** Maximum foreground/background log buffer size in bytes (`--max-log-bytes`). */
  maxLogBytes: number
  /** Idle duration in milliseconds before demoting a hot VM to cold archive (`0` disables). */
  idleTtlMs: number
}

export const DEFAULT_DORO_CONFIG: Readonly<DoroModeConfig> = Object.freeze({
  binaryPath: '',
  preset: 'none',
  confineWorkdir: 'auto',
  timeoutMs: 120_000,
  archiveEnabled: true,
  archiveDir: '',
  modulesDir: '',
  maxResultBytes: 65_536,
  maxLogBytes: 32_768,
  idleTtlMs: 1_800_000,
})

export type DoroBinarySource = 'configured' | 'path' | 'local-bin' | 'managed' | 'missing'

export interface DoroBinaryStatus {
  found: boolean
  source: DoroBinarySource
  binaryPath: string | null
  managedPath: string
  version: string | null
  error: string | null
  platformAsset: string | null
}

export interface DoroInstallResult {
  version: string
  tag: string
  assetName: string
  sha256: string
  binaryPath: string
  status: DoroBinaryStatus
}

export interface DoroModeSnapshot {
  config: DoroModeConfig
  status: DoroBinaryStatus
  activeSessions: number
}

export interface DoroLogEntry {
  level?: string
  text?: string
  message?: string
  args?: unknown[]
  time?: string
  [key: string]: unknown
}

export interface DoroErrorPayload {
  status?: string
  message?: string
  stack?: string
  filename?: string
  line?: number
  column?: number
  [key: string]: unknown
}

export interface DoroRunCodeReceipt {
  session?: string
  session_id?: string
  vm_generation?: number
  turn_seq?: number
  session_rebuilt?: boolean
  notice?: string
  state_partial?: boolean
  session_closed?: boolean
  status: string
  has_result?: boolean
  result?: unknown
  preview?: boolean
  truncated?: boolean
  is_null?: boolean
  is_undefined?: boolean
  logs?: DoroLogEntry[]
  logs_truncated?: boolean
  logs_dropped?: number
  background_logs?: DoroLogEntry[]
  background_logs_truncated?: boolean
  background_logs_dropped?: number
  source_warnings?: unknown[]
  source_warnings_dropped?: number
  error?: DoroErrorPayload
}

const VALID_PRESETS = new Set<DoroBuiltInPreset>(['none', 'readonly', 'coding'])
const VALID_CONFINE = new Set<DoroConfineWorkdir>(['auto', 'always', 'never'])

function readTrimmedString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value.trim() : fallback
}

function readBoundedInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const rounded = Math.trunc(value)
  if (rounded < min || rounded > max) return fallback
  return rounded
}

export function normalizeDoroConfig(raw: unknown): DoroModeConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_DORO_CONFIG }
  }
  const record = raw as Record<string, unknown>
  const preset = typeof record.preset === 'string' && VALID_PRESETS.has(record.preset as DoroBuiltInPreset)
    ? (record.preset as DoroBuiltInPreset)
    : DEFAULT_DORO_CONFIG.preset
  const confineWorkdir = typeof record.confineWorkdir === 'string' && VALID_CONFINE.has(record.confineWorkdir as DoroConfineWorkdir)
    ? (record.confineWorkdir as DoroConfineWorkdir)
    : DEFAULT_DORO_CONFIG.confineWorkdir
  return {
    binaryPath: readTrimmedString(record.binaryPath, DEFAULT_DORO_CONFIG.binaryPath),
    preset,
    confineWorkdir,
    timeoutMs: readBoundedInt(record.timeoutMs, DEFAULT_DORO_CONFIG.timeoutMs, 0, 3_600_000),
    archiveEnabled: typeof record.archiveEnabled === 'boolean' ? record.archiveEnabled : DEFAULT_DORO_CONFIG.archiveEnabled,
    archiveDir: readTrimmedString(record.archiveDir, DEFAULT_DORO_CONFIG.archiveDir),
    modulesDir: readTrimmedString(record.modulesDir, DEFAULT_DORO_CONFIG.modulesDir),
    maxResultBytes: readBoundedInt(record.maxResultBytes, DEFAULT_DORO_CONFIG.maxResultBytes, 1024, 16_777_216),
    maxLogBytes: readBoundedInt(record.maxLogBytes, DEFAULT_DORO_CONFIG.maxLogBytes, 1024, 4_194_304),
    idleTtlMs: readBoundedInt(record.idleTtlMs, DEFAULT_DORO_CONFIG.idleTtlMs, 0, 86_400_000),
  }
}

export function validateDoroConfigPatch(raw: unknown): { ok: true; value: Partial<DoroModeConfig> } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Configuration payload must be a JSON object.' }
  }
  const record = raw as Record<string, unknown>
  const patch: Partial<DoroModeConfig> = {}

  if ('binaryPath' in record) {
    if (typeof record.binaryPath !== 'string') return { ok: false, error: 'binaryPath must be a string.' }
    patch.binaryPath = record.binaryPath.trim()
  }
  if ('preset' in record) {
    if (typeof record.preset !== 'string' || !VALID_PRESETS.has(record.preset as DoroBuiltInPreset)) {
      return { ok: false, error: 'preset must be one of "none", "readonly", or "coding".' }
    }
    patch.preset = record.preset as DoroBuiltInPreset
  }
  if ('confineWorkdir' in record) {
    if (typeof record.confineWorkdir !== 'string' || !VALID_CONFINE.has(record.confineWorkdir as DoroConfineWorkdir)) {
      return { ok: false, error: 'confineWorkdir must be one of "auto", "always", or "never".' }
    }
    patch.confineWorkdir = record.confineWorkdir as DoroConfineWorkdir
  }
  if ('timeoutMs' in record) {
    if (typeof record.timeoutMs !== 'number' || !Number.isFinite(record.timeoutMs) || record.timeoutMs < 0 || record.timeoutMs > 3_600_000) {
      return { ok: false, error: 'timeoutMs must be an integer between 0 and 3600000.' }
    }
    patch.timeoutMs = Math.trunc(record.timeoutMs)
  }
  if ('archiveEnabled' in record) {
    if (typeof record.archiveEnabled !== 'boolean') return { ok: false, error: 'archiveEnabled must be a boolean.' }
    patch.archiveEnabled = record.archiveEnabled
  }
  if ('archiveDir' in record) {
    if (typeof record.archiveDir !== 'string') return { ok: false, error: 'archiveDir must be a string.' }
    patch.archiveDir = record.archiveDir.trim()
  }
  if ('modulesDir' in record) {
    if (typeof record.modulesDir !== 'string') return { ok: false, error: 'modulesDir must be a string.' }
    patch.modulesDir = record.modulesDir.trim()
  }
  if ('maxResultBytes' in record) {
    if (typeof record.maxResultBytes !== 'number' || !Number.isFinite(record.maxResultBytes) || record.maxResultBytes < 1024 || record.maxResultBytes > 16_777_216) {
      return { ok: false, error: 'maxResultBytes must be between 1024 and 16777216.' }
    }
    patch.maxResultBytes = Math.trunc(record.maxResultBytes)
  }
  if ('maxLogBytes' in record) {
    if (typeof record.maxLogBytes !== 'number' || !Number.isFinite(record.maxLogBytes) || record.maxLogBytes < 1024 || record.maxLogBytes > 4_194_304) {
      return { ok: false, error: 'maxLogBytes must be between 1024 and 4194304.' }
    }
    patch.maxLogBytes = Math.trunc(record.maxLogBytes)
  }
  if ('idleTtlMs' in record) {
    if (typeof record.idleTtlMs !== 'number' || !Number.isFinite(record.idleTtlMs) || record.idleTtlMs < 0 || record.idleTtlMs > 86_400_000) {
      return { ok: false, error: 'idleTtlMs must be between 0 and 86400000.' }
    }
    patch.idleTtlMs = Math.trunc(record.idleTtlMs)
  }

  return { ok: true, value: patch }
}
