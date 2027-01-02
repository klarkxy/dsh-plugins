/**
 * Browser client entry for `@klarkxy/dsh-doro-mode`.
 *
 * Responsibilities:
 * 1. Localize the published `Doro 模式` preset name and description to match the
 *    active DSH interface language across pickers, headers, tooltips, and cards.
 * 2. Register the plugin-page settings panel via `registerPluginPageSettings`
 *    with live binary probing, SHA-256-verified GitHub Releases installation,
 *    and runtime configuration controls styled with official DSH primitives
 *    and `--dsw-*` tokens.
 */
import type { Context } from '@deepseek-ai/cordis'
import { Button, Input, SegmentedControl, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { installClientPluginLogger } from '@klarkxy/dsh-plugin-kit/client-logger'
import { registerPluginPageSettings } from '@klarkxy/dsh-plugin-kit/client-utils'
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import {
  CHANNEL,
  DEFAULT_DORO_CONFIG,
  PLUGIN_NAME,
  PRESET_COPY,
  PRESET_ID,
  SETTINGS_SECTION_ID,
  type DoroBinarySource,
  type DoroBinaryStatus,
  type DoroBuiltInPreset,
  type DoroConfineWorkdir,
  type DoroInstallResult,
  type DoroModeConfig,
  type DoroModeSnapshot,
} from './contracts.ts'

export const name = 'dsh-doro-mode-client'
export const inject = ['slots', 'locale', 'connection'] as const

type LocaleKey = 'zh' | 'en'

interface LocaleService {
  getSnapshot(): { active: string }
  subscribe(listener: () => void): () => void
}

interface RpcResponse<T = unknown> {
  ok: boolean
  value?: T
  error?: { code?: string; message?: string }
}

export interface DoroModeApi {
  getSnapshot(): Promise<DoroModeSnapshot>
  probeBinary(): Promise<DoroBinaryStatus>
  updateConfig(patch: Partial<DoroModeConfig>): Promise<DoroModeSnapshot>
  installFromReleases(): Promise<DoroInstallResult>
}

interface ClientContextLike {
  locale: LocaleService
  slots: {
    inject(key: string, callback: () => unknown): () => void
    register(spec: Record<string, unknown>, render: unknown): () => void
  }
  connection: {
    rpc: {
      call(channel: string, endpoint: string, payload: unknown): Promise<RpcResponse>
    }
  }
  effect(callback: () => (() => void) | void, label?: string): () => void
}

const COPY = {
  zh: {
    sectionTitle: 'Doro 模式',
    sectionDesc: '与 PTC 模式平级的常驻 JavaScript 窗口运行时（doro mode）。默认零内置 IO，所有官方工具与已安装插件均通过 require("mcp/dsh") 走 DSH 原生执行流水线。',
    binaryCardTitle: 'doro 可执行文件',
    statusReady: '已就绪',
    statusMissing: '未检测到',
    sourceLabels: {
      configured: '手动指定',
      path: '系统 PATH',
      'local-bin': '~/.local/bin',
      managed: '插件托管目录',
      missing: '未找到',
    } as Record<DoroBinarySource, string>,
    versionLabel: '版本',
    pathLabel: '当前路径',
    managedLabel: '托管安装路径',
    activeSessionsLabel: '活跃窗口进程',
    recheck: '重新检测',
    rechecking: '检测中…',
    installRelease: '从 GitHub Releases 安装',
    installing: '正在下载并校验 SHA-256…',
    installSuccess: (tag: string, sha: string) => `已安装 doro ${tag}（SHA-256: ${sha.slice(0, 12)}…）`,
    configCardTitle: '运行配置',
    binaryPathLabel: 'doro 路径覆盖（可选）',
    binaryPathPlaceholder: '留空则按 PATH → ~/.local/bin → 托管目录自动检测',
    binaryPathHelp: '可指定本机任意 doro 可执行文件绝对路径；留空使用自动检测。',
    presetLabel: 'doro 内置 IO 预设',
    presetNone: '无（推荐）',
    presetReadonly: '只读（readonly）',
    presetCoding: '完整（coding）',
    presetHelp: '选「无」时所有文件与命令均经由 require("mcp/dsh") 走 DSH 原生工具与沙箱；开启 readonly/coding 会额外挂载 doro 原生 fs / $（不经过 DSH 审批与 OS 沙箱）。',
    confineLabel: '工作区目录约束（--confine-workdir）',
    confineAuto: '跟随权限模式',
    confineAlways: '始终限制',
    confineNever: '不限制',
    confineHelp: '仅在启用 readonly / coding 预设时生效；「跟随权限模式」会在非 danger-full-access 下自动限制在工作区目录内。',
    archiveLabel: '启用磁盘冷归档',
    archiveHelp: '空闲或重启后保留会话归档，下次调用触发两拍安全唤醒（session_archived）。',
    archiveDirLabel: '归档目录（可选）',
    archiveDirPlaceholder: '留空使用 doro 默认目录（~/.doro/sessions）',
    modulesDirLabel: '本地 CommonJS 模块目录（可选）',
    modulesDirPlaceholder: '例如 /path/to/modules（对应 --modules-dir）',
    timeoutLabel: '单次执行超时（毫秒）',
    timeoutHelp: '默认 120000（2 分钟）；填 0 表示不限制。',
    idleTtlLabel: '空闲归档时间（毫秒）',
    idleTtlHelp: '默认 1800000（30 分钟）；填 0 表示关闭自动降冷。',
    maxResultBytesLabel: '单次结果预览上限（字节）',
    maxLogBytesLabel: '单次日志缓冲上限（字节）',
    save: '保存设置',
    saving: '保存中…',
    resetDefaults: '恢复默认',
    savedNotice: '设置已保存，将在下一次新启动的窗口生效。',
    loading: '正在加载 Doro 模式状态…',
    loadFailed: '无法读取 Doro 模式状态',
    retryLoad: '重新加载',
    invalidInteger: (label: string, min: number, max: number) => `${label}必须是 ${min} 到 ${max} 之间的整数。`,
  },
  en: {
    sectionTitle: 'Doro mode',
    sectionDesc: 'Persistent JavaScript window runtime (doro mode) on par with PTC mode. Defaults to zero built-in IO so all official tools and installed plugins run through require("mcp/dsh") and the native DSH execution pipeline.',
    binaryCardTitle: 'doro binary',
    statusReady: 'Ready',
    statusMissing: 'Not found',
    sourceLabels: {
      configured: 'Configured path',
      path: 'System PATH',
      'local-bin': '~/.local/bin',
      managed: 'Managed install',
      missing: 'Missing',
    } as Record<DoroBinarySource, string>,
    versionLabel: 'Version',
    pathLabel: 'Resolved path',
    managedLabel: 'Managed install path',
    activeSessionsLabel: 'Active worker processes',
    recheck: 'Re-check',
    rechecking: 'Checking…',
    installRelease: 'Install from GitHub Releases',
    installing: 'Downloading & verifying SHA-256…',
    installSuccess: (tag: string, sha: string) => `Installed doro ${tag} (SHA-256: ${sha.slice(0, 12)}…)`,
    configCardTitle: 'Runtime configuration',
    binaryPathLabel: 'Custom doro binary path (optional)',
    binaryPathPlaceholder: 'Leave blank to auto-detect from PATH → ~/.local/bin → managed install',
    binaryPathHelp: 'Absolute path to a local doro binary; leave blank to use auto-detection.',
    presetLabel: 'doro built-in IO preset',
    presetNone: 'None (recommended)',
    presetReadonly: 'Read-only',
    presetCoding: 'Coding',
    presetHelp: 'With "None", all file and shell operations run through require("mcp/dsh") under DSH approvals and sandboxing. Enabling readonly/coding mounts native doro fs / $ outside DSH approvals and OS sandboxing.',
    confineLabel: 'Workspace confinement (--confine-workdir)',
    confineAuto: 'Follow permission mode',
    confineAlways: 'Always',
    confineNever: 'Never',
    confineHelp: 'Applies only when readonly/coding is enabled; "Follow permission mode" confines workdir unless the session is in danger-full-access.',
    archiveLabel: 'Enable disk cold archives',
    archiveHelp: 'Persist idle session archives on disk and resume via two-beat wake-up (session_archived).',
    archiveDirLabel: 'Archive directory (optional)',
    archiveDirPlaceholder: 'Leave blank for doro default (~/.doro/sessions)',
    modulesDirLabel: 'Local CommonJS modules directory (optional)',
    modulesDirPlaceholder: 'e.g. /path/to/modules (--modules-dir)',
    timeoutLabel: 'Per-call timeout (ms)',
    timeoutHelp: 'Default 120000 (2 min); 0 disables timeout.',
    idleTtlLabel: 'Idle archive TTL (ms)',
    idleTtlHelp: 'Default 1800000 (30 min); 0 disables auto-archiving.',
    maxResultBytesLabel: 'Max result preview (bytes)',
    maxLogBytesLabel: 'Max log buffer (bytes)',
    save: 'Save settings',
    saving: 'Saving…',
    resetDefaults: 'Reset defaults',
    savedNotice: 'Settings saved. Updated launch flags apply on the next worker start.',
    loading: 'Loading Doro mode status…',
    loadFailed: 'Failed to load Doro mode status',
    retryLoad: 'Retry',
    invalidInteger: (label: string, min: number, max: number) => `${label} must be an integer between ${min} and ${max}.`,
  },
} as const

const pageCss = `${officialUiCss('doro-root')}
.doro-root .doro-status-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  margin: 0;
}
@media (max-width: 560px) {
  .doro-root .doro-status-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
.doro-root .doro-mono {
  font-family: var(--ds-font-family-code);
  font-size: 12px;
  line-height: 18px;
}
`

function activeLocaleKey(locale: LocaleService): LocaleKey {
  return String(locale?.getSnapshot?.()?.active ?? 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

function useLocaleKey(locale: LocaleService): LocaleKey {
  const getSnapshot = useCallback(() => activeLocaleKey(locale), [locale])
  return useSyncExternalStore(
    useCallback(fn => locale.subscribe(fn), [locale]),
    getSnapshot,
    getSnapshot,
  )
}

/* ── Preset bilingual localization (mirrors dsh-unrestricted's proven surface watcher) ── */

const PRESET_COPIES = [PRESET_COPY.zh, PRESET_COPY.en] as const
const PRESET_NAMES: readonly string[] = PRESET_COPIES.map(entry => entry.name)
const PRESET_DESCRIPTIONS: readonly string[] = PRESET_COPIES.map(entry => entry.description)

const PRESET_SLOT = '[data-slot="conversation.hero.agentPreset"]'
const PRESET_BUTTON = `${PRESET_SLOT} button[aria-haspopup="menu"]`
const OWN_ROWS = `button[role="menuitem"],${PRESET_BUTTON},[data-agent-preset-id="${PRESET_ID}"]`
const TOOLTIPS = '[role="tooltip"]'
const TITLED = 'span[title]'

function hasPresetDescription(text: string): boolean {
  return PRESET_DESCRIPTIONS.some(entry => text.includes(entry))
}

function hasPresetName(text: string): boolean {
  return PRESET_NAMES.some(entry => text.includes(entry))
}

function isPresetMenuItem(element: Element): boolean {
  if (element.getAttribute('data-agent-preset-id') === PRESET_ID) return true
  const text = element.textContent ?? ''
  if (hasPresetDescription(text)) return true
  const title = element.getAttribute('title') ?? ''
  if (PRESET_DESCRIPTIONS.includes(title)) return true
  if (element.closest(PRESET_SLOT) !== null && hasPresetName(text)) return true
  // Only match a menuitem carrying the preset name if a sibling or child carries the preset description
  // or the menu itself is associated with a preset picker.
  const menu = element.closest('[role="menu"]')
  if (menu && hasPresetName(text) && (menu.closest(PRESET_SLOT) !== null || menu.querySelector('[data-agent-preset-id]') !== null)) {
    return true
  }
  return false
}

function findPresetTargets(): Element[] {
  const found: Element[] = []
  for (const element of document.querySelectorAll(OWN_ROWS)) {
    if (element.getAttribute('data-agent-preset-id') === PRESET_ID) {
      found.push(element)
      continue
    }
    if (element.matches(PRESET_BUTTON)) {
      if (hasPresetName(element.textContent ?? '')) found.push(element)
      continue
    }
    if (element.matches('button[role="menuitem"]') && isPresetMenuItem(element)) {
      found.push(element)
    }
  }
  for (const element of document.querySelectorAll(TITLED)) {
    if (PRESET_DESCRIPTIONS.includes(element.getAttribute('title') ?? '')) found.push(element)
  }
  for (const element of document.querySelectorAll(TOOLTIPS)) {
    // Require the distinctive preset description so unrelated tooltips (e.g. Deep View source previews
    // titled "Doro mode") are never rewritten.
    if (hasPresetDescription(element.textContent ?? '')) found.push(element)
  }
  return found
}

function localizePresetElement(root: Element, copy: { name: string; description: string }): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.nodeValue ?? ''
    if (PRESET_NAMES.includes(text) && text !== copy.name) {
      node.nodeValue = copy.name
    } else if (PRESET_DESCRIPTIONS.includes(text) && text !== copy.description) {
      node.nodeValue = copy.description
    }
  }
  for (const element of [root, ...root.querySelectorAll(TITLED)]) {
    const title = element.getAttribute('title') ?? ''
    if (PRESET_DESCRIPTIONS.includes(title) && title !== copy.description) {
      element.setAttribute('title', copy.description)
    }
  }
}

export function watchPresetLocalization(copyOf: () => { name: string; description: string }): { stop: () => void; rescan: () => void } {
  let frame: number | null = null
  let scheduled = false
  const scan = () => {
    scheduled = false
    frame = null
    const copy = copyOf()
    for (const root of findPresetTargets()) localizePresetElement(root, copy)
  }
  const rescan = () => {
    if (scheduled) return
    scheduled = true
    if (typeof requestAnimationFrame === 'function') {
      const id = requestAnimationFrame(scan)
      if (scheduled) frame = id
    } else {
      scan()
    }
  }
  const nearCopy = (node: Node): boolean => {
    const element = node.parentElement
    if (!element) return false
    return element.closest(`${OWN_ROWS},${TOOLTIPS}`) !== null
      || PRESET_DESCRIPTIONS.includes(element.getAttribute('title') ?? '')
  }
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') {
        if (nearCopy(record.target)) { rescan(); return }
        continue
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.TEXT_NODE) continue
        const text = node.textContent ?? ''
        if (hasPresetDescription(text)) {
          rescan()
          return
        }
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node as Element
          if (
            el.matches?.(`[data-agent-preset-id="${PRESET_ID}"]`)
            || el.querySelector?.(`[data-agent-preset-id="${PRESET_ID}"]`) !== null
            || (hasPresetName(text) && (el.closest(PRESET_SLOT) !== null || el.matches?.('[role="menu"]') || el.closest('[role="menu"]') !== null))
          ) {
            rescan()
            return
          }
        } else if (hasPresetName(text) && nearCopy(node)) {
          rescan()
          return
        }
      }
    }
  })
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  return {
    rescan,
    stop: () => {
      observer.disconnect()
      if (frame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
    },
  }
}

/* ── Plugin Page Settings ── */

type NumericConfigKey = 'timeoutMs' | 'idleTtlMs' | 'maxResultBytes' | 'maxLogBytes'
type NumericInputs = Record<NumericConfigKey, string>

const NUMERIC_SPECS: ReadonlyArray<{
  key: NumericConfigKey
  min: number
  max: number
  label: (t: (typeof COPY)[LocaleKey]) => string
}> = [
  { key: 'timeoutMs', min: 0, max: 3_600_000, label: t => t.timeoutLabel },
  { key: 'idleTtlMs', min: 0, max: 86_400_000, label: t => t.idleTtlLabel },
  { key: 'maxResultBytes', min: 1024, max: 16_777_216, label: t => t.maxResultBytesLabel },
  { key: 'maxLogBytes', min: 1024, max: 4_194_304, label: t => t.maxLogBytesLabel },
]

function configToNumericInputs(config: DoroModeConfig): NumericInputs {
  return {
    timeoutMs: String(config.timeoutMs),
    idleTtlMs: String(config.idleTtlMs),
    maxResultBytes: String(config.maxResultBytes),
    maxLogBytes: String(config.maxLogBytes),
  }
}

function parseStrictBoundedInt(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  if (!Number.isSafeInteger(num) || num < min || num > max) return null
  return num
}

export function DoroModeSettingsPage({ api, locale }: {
  readonly api: DoroModeApi
  readonly locale: LocaleService
}) {
  const lang = useLocaleKey(locale)
  const t = COPY[lang]
  const langRef = useRef<LocaleKey>(lang)
  langRef.current = lang
  const idPrefix = useId()

  const [snapshot, setSnapshot] = useState<DoroModeSnapshot | null>(null)
  const [draft, setDraft] = useState<DoroModeConfig>({ ...DEFAULT_DORO_CONFIG })
  const [numInputs, setNumInputs] = useState<NumericInputs>(() => configToNumericInputs(DEFAULT_DORO_CONFIG))
  const [loading, setLoading] = useState(true)
  const [probing, setProbing] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const mountedRef = useRef(true)
  const requestSeqRef = useRef(0)
  const dirtyFieldsRef = useRef<Set<keyof DoroModeConfig>>(new Set())

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const applySnapshot = useCallback((next: DoroModeSnapshot, options?: { preserveDirty?: boolean }) => {
    setSnapshot(next)
    if (!options?.preserveDirty || dirtyFieldsRef.current.size === 0) {
      dirtyFieldsRef.current.clear()
      setDraft({ ...next.config })
      setNumInputs(configToNumericInputs(next.config))
      return
    }
    const dirty = dirtyFieldsRef.current
    setDraft((prev) => {
      const merged: DoroModeConfig = { ...next.config }
      for (const key of dirty) {
        ;(merged as unknown as Record<string, unknown>)[key] = prev[key]
      }
      return merged
    })
    setNumInputs((prev) => {
      const nextNums = configToNumericInputs(next.config)
      return {
        timeoutMs: dirty.has('timeoutMs') ? prev.timeoutMs : nextNums.timeoutMs,
        idleTtlMs: dirty.has('idleTtlMs') ? prev.idleTtlMs : nextNums.idleTtlMs,
        maxResultBytes: dirty.has('maxResultBytes') ? prev.maxResultBytes : nextNums.maxResultBytes,
        maxLogBytes: dirty.has('maxLogBytes') ? prev.maxLogBytes : nextNums.maxLogBytes,
      }
    })
  }, [])

  const updateDraftField = <K extends keyof DoroModeConfig>(key: K, value: DoroModeConfig[K]) => {
    dirtyFieldsRef.current.add(key)
    setDraft(prev => ({ ...prev, [key]: value }))
  }

  const updateNumericInput = (key: NumericConfigKey, raw: string) => {
    dirtyFieldsRef.current.add(key)
    setNumInputs(prev => ({ ...prev, [key]: raw }))
  }

  const load = useCallback(async () => {
    const seq = ++requestSeqRef.current
    setLoading(true)
    try {
      const data = await api.getSnapshot()
      if (!mountedRef.current || seq !== requestSeqRef.current) return
      applySnapshot(data, { preserveDirty: true })
      setNotice(null)
    } catch (error) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return
      const currentT = COPY[langRef.current]
      setNotice({ kind: 'error', text: `${currentT.loadFailed}: ${error instanceof Error ? error.message : String(error)}` })
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setLoading(false)
      }
    }
  }, [api, applySnapshot])

  useEffect(() => {
    void load()
  }, [load])

  const onProbe = async () => {
    const seq = ++requestSeqRef.current
    setProbing(true)
    setNotice(null)
    try {
      const status = await api.probeBinary()
      if (!mountedRef.current || seq !== requestSeqRef.current) return
      setSnapshot(prev => prev ? { ...prev, status } : prev)
    } catch (error) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setProbing(false)
      }
    }
  }

  const onInstall = async () => {
    const seq = ++requestSeqRef.current
    setInstalling(true)
    setNotice(null)
    try {
      const installed = await api.installFromReleases()
      const fresh = await api.getSnapshot()
      if (!mountedRef.current || seq !== requestSeqRef.current) return
      applySnapshot(fresh, { preserveDirty: true })
      setNotice({ kind: 'success', text: COPY[langRef.current].installSuccess(installed.tag, installed.sha256) })
    } catch (error) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setInstalling(false)
      }
    }
  }

  const onSave = async () => {
    if (!snapshot) return
    const currentT = COPY[langRef.current]
    const parsedNumbers: Partial<Record<NumericConfigKey, number>> = {}
    for (const spec of NUMERIC_SPECS) {
      const parsed = parseStrictBoundedInt(numInputs[spec.key], spec.min, spec.max)
      if (parsed === null) {
        setNotice({ kind: 'error', text: currentT.invalidInteger(spec.label(currentT), spec.min, spec.max) })
        return
      }
      parsedNumbers[spec.key] = parsed
    }

    const candidate: DoroModeConfig = {
      ...draft,
      timeoutMs: parsedNumbers.timeoutMs!,
      idleTtlMs: parsedNumbers.idleTtlMs!,
      maxResultBytes: parsedNumbers.maxResultBytes!,
      maxLogBytes: parsedNumbers.maxLogBytes!,
    }
    const patch: Partial<DoroModeConfig> = {}
    for (const key of Object.keys(DEFAULT_DORO_CONFIG) as Array<keyof DoroModeConfig>) {
      if (dirtyFieldsRef.current.has(key) || candidate[key] !== snapshot.config[key]) {
        ;(patch as Record<string, unknown>)[key] = candidate[key]
      }
    }

    const seq = ++requestSeqRef.current
    setSaving(true)
    setNotice(null)
    try {
      const next = await api.updateConfig(patch)
      if (!mountedRef.current || seq !== requestSeqRef.current) return
      applySnapshot(next, { preserveDirty: false })
      setNotice({ kind: 'success', text: COPY[langRef.current].savedNotice })
    } catch (error) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setSaving(false)
      }
    }
  }

  const onResetDefaults = () => {
    if (!snapshot) return
    for (const key of Object.keys(DEFAULT_DORO_CONFIG) as Array<keyof DoroModeConfig>) {
      dirtyFieldsRef.current.add(key)
    }
    setDraft({ ...DEFAULT_DORO_CONFIG })
    setNumInputs(configToNumericInputs(DEFAULT_DORO_CONFIG))
    setNotice(null)
  }

  const busy = loading || probing || installing || saving
  const status = snapshot?.status ?? null

  return (
    <div className="doro-root dsh-ui-panel" data-testid="doro-mode-settings">
      <style>{pageCss}</style>

      <div className="dsh-ui-stack">
        <p className="dsh-ui-help">{t.sectionDesc}</p>
      </div>

      {loading && !snapshot ? (
        <div className="dsh-ui-loading">{t.loading}</div>
      ) : !snapshot ? (
        <div className="dsh-ui-card">
          {notice && (
            <div className="dsh-ui-banner dsh-ui-banner--danger" role="alert">
              <p>{notice.text}</p>
            </div>
          )}
          <div className="dsh-ui-actions">
            <Button variant="primary" size="sm" disabled={loading} onClick={() => { void load() }}>
              {t.retryLoad}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="dsh-ui-card">
            <div className="dsh-ui-row-wrap">
              <h4 className="dsh-ui-heading">{t.binaryCardTitle}</h4>
              <div className="dsh-ui-spacer" />
              {status && (
                <Tag tone={status.found ? 'success' : 'warning'}>
                  {status.found ? t.statusReady : t.statusMissing}
                </Tag>
              )}
              {status && (
                <Tag tone="neutral">{t.sourceLabels[status.source]}</Tag>
              )}
            </div>

            {status && (
              <dl className="doro-status-grid">
                <div className="dsh-ui-readonly">
                  <dt>{t.versionLabel}</dt>
                  <dd className="doro-mono">{status.version ?? '—'}</dd>
                </div>
                <div className="dsh-ui-readonly">
                  <dt>{t.activeSessionsLabel}</dt>
                  <dd>{String(snapshot.activeSessions ?? 0)}</dd>
                </div>
                <div className="dsh-ui-readonly">
                  <dt>{t.pathLabel}</dt>
                  <dd className="doro-mono">{status.binaryPath ?? '—'}</dd>
                </div>
                <div className="dsh-ui-readonly">
                  <dt>{t.managedLabel}</dt>
                  <dd className="doro-mono">{status.managedPath}</dd>
                </div>
              </dl>
            )}

            {status && !status.found && status.error && (
              <div className="dsh-ui-banner">
                <p>{status.error}</p>
              </div>
            )}

            <div className="dsh-ui-actions">
              <Button variant="primary" size="sm" disabled={busy || !status?.platformAsset} onClick={() => { void onInstall() }}>
                {installing ? t.installing : t.installRelease}
              </Button>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => { void onProbe() }}>
                {probing ? t.rechecking : t.recheck}
              </Button>
            </div>
          </div>

          <div className="dsh-ui-card">
            <h4 className="dsh-ui-heading">{t.configCardTitle}</h4>

            <div className="dsh-ui-form">
              <div className="dsh-ui-field">
                <label className="dsh-ui-label" htmlFor={`${idPrefix}-binary`}>{t.binaryPathLabel}</label>
                <Input
                  id={`${idPrefix}-binary`}
                  className="dsh-ui-control"
                  value={draft.binaryPath}
                  placeholder={t.binaryPathPlaceholder}
                  disabled={busy}
                  onChange={event => updateDraftField('binaryPath', event.target.value)}
                />
                <span className="dsh-ui-help">{t.binaryPathHelp}</span>
              </div>

              <div className="dsh-ui-field">
                <span className="dsh-ui-label">{t.presetLabel}</span>
                <SegmentedControl<DoroBuiltInPreset>
                  id={`${idPrefix}-preset`}
                  label={t.presetLabel}
                  value={draft.preset}
                  disabled={busy}
                  options={[
                    { value: 'none', label: t.presetNone },
                    { value: 'readonly', label: t.presetReadonly },
                    { value: 'coding', label: t.presetCoding },
                  ]}
                  onChange={next => updateDraftField('preset', next)}
                />
                <span className="dsh-ui-help">{t.presetHelp}</span>
              </div>

              <div className="dsh-ui-field">
                <span className="dsh-ui-label">{t.confineLabel}</span>
                <SegmentedControl<DoroConfineWorkdir>
                  id={`${idPrefix}-confine`}
                  label={t.confineLabel}
                  value={draft.confineWorkdir}
                  disabled={busy || draft.preset === 'none'}
                  options={[
                    { value: 'auto', label: t.confineAuto },
                    { value: 'always', label: t.confineAlways },
                    { value: 'never', label: t.confineNever },
                  ]}
                  onChange={next => updateDraftField('confineWorkdir', next)}
                />
                <span className="dsh-ui-help">{t.confineHelp}</span>
              </div>

              <div className="dsh-ui-toggle-row">
                <div className="dsh-ui-toggle-text">
                  <span className="dsh-ui-toggle-label">{t.archiveLabel}</span>
                  <span className="dsh-ui-help">{t.archiveHelp}</span>
                </div>
                <Switch
                  checked={draft.archiveEnabled}
                  label={t.archiveLabel}
                  disabled={busy}
                  onChange={next => updateDraftField('archiveEnabled', next)}
                />
              </div>

              {draft.archiveEnabled && (
                <div className="dsh-ui-field">
                  <label className="dsh-ui-label" htmlFor={`${idPrefix}-archive-dir`}>{t.archiveDirLabel}</label>
                  <Input
                    id={`${idPrefix}-archive-dir`}
                    className="dsh-ui-control"
                    value={draft.archiveDir}
                    placeholder={t.archiveDirPlaceholder}
                    disabled={busy}
                    onChange={event => updateDraftField('archiveDir', event.target.value)}
                  />
                </div>
              )}

              <div className="dsh-ui-field">
                <label className="dsh-ui-label" htmlFor={`${idPrefix}-modules-dir`}>{t.modulesDirLabel}</label>
                <Input
                  id={`${idPrefix}-modules-dir`}
                  className="dsh-ui-control"
                  value={draft.modulesDir}
                  placeholder={t.modulesDirPlaceholder}
                  disabled={busy}
                  onChange={event => updateDraftField('modulesDir', event.target.value)}
                />
              </div>

              <div className="dsh-ui-field">
                <div className="dsh-ui-fields-grid">
                  <div className="dsh-ui-field">
                    <label className="dsh-ui-label" htmlFor={`${idPrefix}-timeout`}>{t.timeoutLabel}</label>
                    <Input
                      id={`${idPrefix}-timeout`}
                      className="dsh-ui-control"
                      type="number"
                      step={1}
                      min={0}
                      max={3600000}
                      value={numInputs.timeoutMs}
                      disabled={busy}
                      onChange={event => updateNumericInput('timeoutMs', event.target.value)}
                    />
                    <span className="dsh-ui-help">{t.timeoutHelp}</span>
                  </div>

                  <div className="dsh-ui-field">
                    <label className="dsh-ui-label" htmlFor={`${idPrefix}-idle`}>{t.idleTtlLabel}</label>
                    <Input
                      id={`${idPrefix}-idle`}
                      className="dsh-ui-control"
                      type="number"
                      step={1}
                      min={0}
                      max={86400000}
                      value={numInputs.idleTtlMs}
                      disabled={busy}
                      onChange={event => updateNumericInput('idleTtlMs', event.target.value)}
                    />
                    <span className="dsh-ui-help">{t.idleTtlHelp}</span>
                  </div>

                  <div className="dsh-ui-field">
                    <label className="dsh-ui-label" htmlFor={`${idPrefix}-max-result`}>{t.maxResultBytesLabel}</label>
                    <Input
                      id={`${idPrefix}-max-result`}
                      className="dsh-ui-control"
                      type="number"
                      step={1}
                      min={1024}
                      max={16777216}
                      value={numInputs.maxResultBytes}
                      disabled={busy}
                      onChange={event => updateNumericInput('maxResultBytes', event.target.value)}
                    />
                  </div>

                  <div className="dsh-ui-field">
                    <label className="dsh-ui-label" htmlFor={`${idPrefix}-max-log`}>{t.maxLogBytesLabel}</label>
                    <Input
                      id={`${idPrefix}-max-log`}
                      className="dsh-ui-control"
                      type="number"
                      step={1}
                      min={1024}
                      max={4194304}
                      value={numInputs.maxLogBytes}
                      disabled={busy}
                      onChange={event => updateNumericInput('maxLogBytes', event.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="dsh-ui-form-footer">
                <Button variant="primary" size="sm" disabled={busy} onClick={() => { void onSave() }}>
                  {saving ? t.saving : t.save}
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={onResetDefaults}>
                  {t.resetDefaults}
                </Button>
                {notice && (
                  <span className={notice.kind === 'error' ? 'dsh-ui-notice dsh-ui-notice--error' : 'dsh-ui-notice'}>
                    {notice.text}
                  </span>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export function apply(ctx: Context): void {
  installClientPluginLogger(ctx, PLUGIN_NAME)
  const client = ctx as unknown as ClientContextLike

  const callRpc = async <T,>(endpoint: string, payload: unknown): Promise<T> => {
    const response = await client.connection.rpc.call(CHANNEL, endpoint, payload)
    if (!response?.ok) {
      throw new Error(response?.error?.message || `RPC ${endpoint} failed`)
    }
    return response.value as T
  }

  const api: DoroModeApi = Object.freeze({
    getSnapshot: () => callRpc<DoroModeSnapshot>('status.get', {}),
    probeBinary: () => callRpc<DoroBinaryStatus>('binary.probe', {}),
    updateConfig: (patch: Partial<DoroModeConfig>) => callRpc<DoroModeSnapshot>('config.update', patch),
    installFromReleases: () => callRpc<DoroInstallResult>('binary.install', {}),
  })

  // 1. Localize preset copy across pickers, tooltips, headers, and preset settings cards.
  ctx.effect(() => {
    if (typeof document === 'undefined' || !document.body || typeof MutationObserver === 'undefined') return () => {}
    const watch = watchPresetLocalization(() => PRESET_COPY[activeLocaleKey(client.locale)])
    watch.rescan()
    const stopLocale = client.locale.subscribe(watch.rescan)
    return () => {
      stopLocale()
      watch.stop()
    }
  }, 'doro-mode.preset-copy')

  // 2. Register settings on this plugin's own Plugins page via the kit helper.
  const register = () => registerPluginPageSettings(
    ctx,
    { bundle: PLUGIN_NAME, id: SETTINGS_SECTION_ID, order: 185 },
    () => <DoroModeSettingsPage api={api} locale={client.locale} />,
  )
  if (typeof client.effect === 'function') client.effect(register, 'doro-mode.settings')
  else register()
}
