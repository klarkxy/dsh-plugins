import { defaultModelRoute, normalizeModelRoute, type ModelRoute } from '@klarkxy/dsh-model-route'
export { defaultModelRoute, normalizeModelRoute }

/** Browser-safe contracts. Shared RPC/result types stay on @klarkxy/dsh-plugin-kit. */
export type { RpcResult } from '@klarkxy/dsh-plugin-kit/contracts'

export const PLUGIN_NAME = '@klarkxy/dsh-current-title'
export const FEATURE_ID = 'current-title'
export const PROVIDER_ID = '@klarkxy/dsh-current-title'
export const PURPOSE_ID = 'current-title.generate'
export const RPC_CHANNEL = '/dsh-current-title'
export const TITLE_CLIENT_SERVICE = 'dshCurrentTitleClient'
export const PROMPT_VERSION = 'current-title.v3'
/** Feature id stamped on the auxiliary-context envelope for this call. */
export const TITLE_CALL_FEATURE = 'session-title'
export const SCHEMA_VERSION = 'title-json.v1'
export const CONTRACT_VERSION = 1
export const SETTINGS_KEY = 'current'
export const MAX_PROMPT_CHARS = 4000

export const DEFAULT_TITLE_PROMPTS = {
  zh: [
    '为当前 AI 编程会话生成一个简洁的标题。',
    '重点反映最新用户消息对应的当前任务，较早消息仅作背景参考。',
    '请直接输出一行纯文本标题，格式为：{{date}} | 类型 | 简短摘要',
    '- 可选类型：功能、修复、优化、重构、测试、文档、发布、配置、探索、讨论',
    '- 使用与近期消息一致的语言；若消息为英文，请使用对应的英文类型（Feature/Fix/Optimize/Refactor/Test/Docs/Release/Config/Explore/Discussion）',
    '- 摘要控制在 10 个汉字或 5 个英文词以内',
    '- 只输出标题本身，不要加引号、Markdown 或任何解释',
  ].join('\n'),
  en: [
    'Write a concise title for the current AI coding-assistant session.',
    'Focus on the newest human messages so the title reflects the active task, using older messages only for background context.',
    'Output a single plain-text line in this format: {{date}} | Type | Short summary',
    '- Allowed types: Feature, Fix, Optimize, Refactor, Test, Docs, Release, Config, Explore, Discussion',
    '- Match the language of the recent messages (for Chinese messages, use: 功能/修复/优化/重构/测试/文档/发布/配置/探索/讨论)',
    '- Keep the summary within 5 English words or 10 CJK characters',
    '- Output only the title line with no quotes, Markdown, or extra explanation',
  ].join('\n'),
} as const

export function defaultTitlePrompt(locale: 'zh' | 'en'): string {
  return DEFAULT_TITLE_PROMPTS[locale]
}

export const DEFAULT_MAX_RECENT_MESSAGES = 8
export const DEFAULT_TARGET_WORDS = 5
export const DEFAULT_TARGET_CJK = 10
export const DEFAULT_MAX_INPUT_BYTES = 4096
export const DEFAULT_MAX_OUTPUT_TOKENS = 256
export const DEFAULT_TIMEOUT_MS = 60_000
export const DEFAULT_MAX_TITLE_BYTES = 80

export type TitleLocaleMode = 'auto' | 'zh' | 'en'
export type TitleSourceKind = 'fallback' | 'provider' | 'user'
/** Automatic generation cadence: every eligible message, or only the first. */
export type TitleCadence = 'all-prompts' | 'first-prompt'

export interface TitleMessage {
  readonly seq: number
  readonly text: string
}

export interface TitleSnapshot {
  readonly title: string
  readonly messageSeqs: readonly number[]
  readonly source: { readonly kind: TitleSourceKind; readonly provider?: string }
  readonly eventSeq: number
  readonly updatedAt: number
}

/**
 * Empty provider and model means the shared weak role. Both must be set together.
 * No title-only fields: the stored value is the shared ModelRoute (250/80 caps
 * live in @klarkxy/dsh-model-route). The alias keeps the title-specific name.
 */
export type TitleModelRoute = ModelRoute

export interface TitleSettings {
  revision: number
  locale: TitleLocaleMode
  /** Empty keeps the built-in title instruction. */
  prompt: string
  model: TitleModelRoute
  cadence: TitleCadence
}

export interface TitleSupport {
  nativeOwner: string | null
  weOwn: boolean
  limitation?: string
}

export interface TitleStatus {
  settings: TitleSettings
  support: TitleSupport
  session?: {
    sessionId: string
    title?: string
    sourceKind?: TitleSourceKind
    generating: boolean
    pinned: boolean
  }
}

export interface TitleClientMarker {
  active: boolean
}

export interface GenerateConfig {
  readonly maxRecentMessages: number
  readonly locale: TitleLocaleMode
  readonly targetWords: number
  readonly targetCjkCharacters: number
  readonly maxInputBytes: number
  readonly maxOutputTokens: number
  readonly timeoutMs: number
  readonly maxTitleBytes: number
}

export function defaultSettings(locale: TitleLocaleMode = 'auto'): TitleSettings {
  return { revision: 0, locale, prompt: '', model: defaultModelRoute(), cadence: 'all-prompts' }
}

export function normalizeCadence(value: unknown): TitleCadence {
  return value === 'first-prompt' ? 'first-prompt' : 'all-prompts'
}

export function normalizePrompt(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\u0000/gu, '').replace(/\r\n?/gu, '\n').trim().slice(0, MAX_PROMPT_CHARS)
}

export function isDefaultTitlePrompt(value: string, locale?: 'zh' | 'en'): boolean {
  const normalized = normalizePrompt(value)
  if (normalized === '') return true
  if (locale !== undefined) return normalized === DEFAULT_TITLE_PROMPTS[locale]
  return normalized === DEFAULT_TITLE_PROMPTS.zh || normalized === DEFAULT_TITLE_PROMPTS.en
}

export function defaultGenerateConfig(locale: TitleLocaleMode = 'auto'): GenerateConfig {
  return {
    maxRecentMessages: DEFAULT_MAX_RECENT_MESSAGES,
    locale,
    targetWords: DEFAULT_TARGET_WORDS,
    targetCjkCharacters: DEFAULT_TARGET_CJK,
    maxInputBytes: DEFAULT_MAX_INPUT_BYTES,
    maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxTitleBytes: DEFAULT_MAX_TITLE_BYTES,
  }
}

export function isTitleLocaleMode(value: unknown): value is TitleLocaleMode {
  return value === 'auto' || value === 'zh' || value === 'en'
}
