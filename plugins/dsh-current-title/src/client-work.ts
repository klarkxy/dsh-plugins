import {
  defaultTitlePrompt, isDefaultTitlePrompt, normalizePrompt,
  type RpcResult, type TitleCadence, type TitleStatus,
} from './contracts.ts'

export const titleCopy = {
  zh: {
    label: '自动标题',
    groupHint: '更新时机与标题提示词',
    cadence: '更新时机',
    cadenceAll: '每次对话更新',
    cadenceFirst: '仅首条消息',
    cadenceHint: '随当前任务变化自动更新；手动改名后不再覆盖。',
    prompt: '标题提示词',
    promptHint: '提示词直接决定标题输出格式；{{date}} 会自动替换为当天日期（如 1225）。',
    resetPrompt: '恢复默认',
    untitled: '当前会话尚未命名',
    pinned: '已手动命名',
    generating: '正在生成标题…',
    regenerate: '重新生成',
    loading: '正在读取标题设置…',
    saved: '已保存。',
    failed: '无法读取标题设置。',
    inactive: '标题服务未接管，新消息暂时不会自动更新。',
    retry: '重试',
    externalChange: '设置已在其他地方修改，已保留当前编辑内容。',
    syncUnavailable: '自动刷新不可用，请手动刷新。',
    reload: '刷新',
    discardAndReload: '放弃编辑并刷新',
  },
  en: {
    label: 'Auto Title',
    groupHint: 'Update timing and title prompt',
    cadence: 'Update timing',
    cadenceAll: 'Every message',
    cadenceFirst: 'First message only',
    cadenceHint: 'Updates as your task shifts; names you set by hand stay put.',
    prompt: 'Title prompt',
    promptHint: 'Edits directly control the title output; {{date}} expands to today\'s MMDD (e.g. 1225).',
    resetPrompt: 'Reset to default',
    untitled: 'Untitled session',
    pinned: 'Renamed manually',
    generating: 'Generating title…',
    regenerate: 'Regenerate',
    loading: 'Loading title settings…',
    saved: 'Saved.',
    failed: 'Could not read title settings.',
    inactive: 'Title generation is not active, so new messages will not rename this session.',
    retry: 'Retry',
    externalChange: 'Settings changed elsewhere; your draft is preserved.',
    syncUnavailable: 'Automatic refresh unavailable; refresh manually.',
    reload: 'Refresh',
    discardAndReload: 'Discard & refresh',
  },
} as const

/** Only plugin-owned defaults are translated; model output and remote diagnostics stay intact. */
const titleMessages = [
  ['标题设置无效。', 'Invalid title settings.'],
  ['设置已更新，请刷新后重试。', 'Settings changed. Refresh and try again.'],
  ['无法保存标题设置。', 'Could not save title settings.'],
  ['缺少会话。', 'A session is required.'],
  ['找不到该会话。', 'Session not found.'],
  ['标题服务未就绪。', 'Title service is not ready.'],
  ['已取消。', 'Cancelled.'],
  ['标题生成失败。', 'Title generation failed.'],
  ['未知操作。', 'Unknown operation.'],
  ['缺少所需的宿主服务。', 'required host services are missing'],
  ['原生标题服务位置已被占用。', 'native title provider slot is occupied'],
  ['其他标题服务已接管；先前的服务未恢复。', 'another title provider owns the slot; previous owner was not restored'],
  [titleCopy.zh.saved, titleCopy.en.saved],
  [titleCopy.zh.failed, titleCopy.en.failed],
] as const

export function titleMessage(message: string, locale: 'zh' | 'en'): string {
  const pair = titleMessages.find(pair => (pair as readonly string[]).includes(message))
  return pair?.[locale === 'zh' ? 0 : 1] ?? message
}

/**
 * Displayed textarea value:
 * - `draft` when the user is actively editing
 * - `saved` when a custom prompt is persisted
 * - the full built-in native default prompt for `locale` when `saved === ''`
 */
export function promptFieldValue(draft: string | undefined, saved: string, locale: 'zh' | 'en' = 'zh'): string {
  if (draft !== undefined) return draft
  return saved || defaultTitlePrompt(locale)
}

/** True when the prompt differs from the built-in default (either persisted or in the active draft). */
export function isPromptCustomized(draft: string | undefined, saved: string, locale: 'zh' | 'en' = 'zh'): boolean {
  if (saved !== '') return true
  if (draft === undefined) return false
  return normalizePrompt(draft) !== defaultTitlePrompt(locale)
}

/**
 * The prompt to persist on blur, or `undefined` when nothing changed.
 * Editing back to exact equality with the active UI locale's built-in default
 * (or clearing) stores `''`.
 */
export function promptToSave(draft: string | undefined, saved: string, locale: 'zh' | 'en' = 'zh'): string | undefined {
  if (draft === undefined) return undefined
  const normalized = normalizePrompt(draft)
  const next = isDefaultTitlePrompt(normalized, locale) ? '' : normalized
  return next === saved ? undefined : next
}

export function shouldSkipTitleRefresh(input: { busy: boolean }): boolean {
  return input.busy
}

export function createTitleClientWork() {
  let generation = 0
  let request = 0
  let disposed = false
  return {
    get disposed() { return disposed },
    beginLoad() {
      generation += 1
      request += 1
      return generation
    },
    captureLoad() {
      return generation
    },
    beginRequest() {
      request += 1
      return { generation, request }
    },
    isLoad(generationToken: number) {
      return !disposed && generation === generationToken
    },
    isRequest(token: { generation: number; request: number }) {
      return !disposed && generation === token.generation && request === token.request
    },
    dispose() {
      disposed = true
      generation += 1
      request += 1
    },
  }
}

export type TitleClientWork = ReturnType<typeof createTitleClientWork>
export type TitleClientCall = (endpoint: string, payload?: unknown) => Promise<unknown>

function unwrap<T>(result: RpcResult<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

async function invoke<T>(call: TitleClientCall, endpoint: string, payload?: unknown): Promise<T> {
  return unwrap(await call(endpoint, payload) as RpcResult<T>)
}

export async function runTitleStatusLoad(input: {
  call: TitleClientCall
  sessionId?: string
  isCurrent: () => boolean
  failedMessage: string
  onStatus: (status: TitleStatus) => void
  onError: (message: string) => void
  onMarker: (status: TitleStatus | undefined) => void
}): Promise<void> {
  try {
    const status = await invoke<TitleStatus>(
      input.call,
      'status',
      input.sessionId ? { sessionId: input.sessionId } : {},
    )
    if (!input.isCurrent()) return
    input.onStatus(status)
    input.onMarker(status)
  } catch {
    if (!input.isCurrent()) return
    input.onMarker(undefined)
    input.onError(input.failedMessage)
  }
}

export async function runTitleRegenerateFlow(input: {
  call: TitleClientCall
  sessionId: string
  isCurrent: () => boolean
  failedMessage: string
  onBusy: (busy: boolean) => void
  onStatus: (status: TitleStatus) => void
  onError: (message: string) => void
  onMarker: (status: TitleStatus | undefined) => void
}): Promise<void> {
  if (!input.sessionId || !input.isCurrent()) return
  input.onBusy(true)
  try {
    await invoke(input.call, 'regenerate', { sessionId: input.sessionId })
    if (!input.isCurrent()) return
    const status = await invoke<TitleStatus>(input.call, 'status', { sessionId: input.sessionId })
    if (!input.isCurrent()) return
    input.onStatus(status)
    input.onMarker(status)
  } catch (cause) {
    if (!input.isCurrent()) return
    input.onError(cause instanceof Error ? cause.message : input.failedMessage)
  } finally {
    if (!input.isCurrent()) return
    input.onBusy(false)
  }
}

export async function runTitleSettingsSave(input: {
  call: TitleClientCall
  prompt?: string
  cadence?: TitleCadence
  expectedRevision: number
  isCurrent: () => boolean
  savedMessage: string
  failedMessage: string
  onBusy: (busy: boolean) => void
  onSettings: (settings: TitleStatus['settings']) => void
  onNote: (note: string) => void
  onError: (message: string) => void
}): Promise<void> {
  input.onBusy(true)
  try {
    const settings = await invoke<TitleStatus['settings']>(input.call, 'settings', {
      ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
      ...(input.cadence !== undefined ? { cadence: input.cadence } : {}),
      expectedRevision: input.expectedRevision,
    })
    if (!input.isCurrent()) return
    input.onSettings(settings)
    input.onNote(input.savedMessage)
  } catch (cause) {
    if (!input.isCurrent()) return
    input.onError(cause instanceof Error ? cause.message : input.failedMessage)
  } finally {
    if (!input.isCurrent()) return
    input.onBusy(false)
  }
}
