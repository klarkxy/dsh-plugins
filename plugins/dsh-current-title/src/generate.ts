import type { AuxiliarySelection, AuxiliarySlot } from '@deepseek-ai/dsh-auxiliary-model'
import { callLlmText, type LlmTextCaller } from '@klarkxy/dsh-plugin-kit'
import { buildAuxiliaryUserText } from '@klarkxy/dsh-plugin-kit/auxiliary-context'
import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/log-shared'
import type { ModelRoute } from '@klarkxy/dsh-model-route'
import type { GenerateConfig, TitleMessage, TitleModelRoute } from './contracts.ts'
import { DEFAULT_TIMEOUT_MS, PLUGIN_NAME, TITLE_CALL_FEATURE, defaultTitlePrompt, normalizePrompt } from './contracts.ts'
import { FRAME_PREFIX, frameMessages, selectRecentMessages, utf8Bytes } from './input.ts'
import { localMonthDay, resolveTitleLocale, sanitizeModelTitle, type TitleLocale, type TitleLocaleMode } from './output.ts'
import { sourceVersionOf } from './messages.ts'

// DSH 0.2.2 replaced free-form `purpose` strings with a declaration-merged map
// (LlmRequestPurposeMap, empty by default). Declare the title purpose so the
// typed call still forwards `purpose: 'session-title'` to the LLM runtime.
declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'session-title': true
  }
}

/**
 * Fixed bytes the auxiliary-context envelope adds around the selected
 * messages, so maxInputBytes keeps bounding the wire text. The stable block
 * carries the framing rule and the request block the JSON message list —
 * selectRecentMessages measures that same pair through frameMessages, so
 * only the constant envelope overhead is new.
 */
const ENVELOPE_OVERHEAD_BYTES = utf8Bytes(
  buildAuxiliaryUserText({ feature: TITLE_CALL_FEATURE, context: FRAME_PREFIX, text: '[]' }),
) - utf8Bytes(frameMessages([]))

export interface GeneratedTitle {
  readonly title: string
  readonly messageSeqs: readonly number[]
  readonly model?: { readonly provider: string; readonly model: string }
  readonly sourceVersion: string
}

type SessionModelsHost = {
  agents?: { get(sessionId: string): { session?: { requestHeader?: () => { config?: ModelRoute; adapterDefaults?: { reasoningEffort?: unknown } } | undefined } } | undefined }
  sessionProjections?: { stateOf(session: unknown, key: string): { pending?: ModelRoute | null } | undefined }
  agentDefaultModel?: { currentSelection(): ModelRoute | undefined }
}

function routePair(value: { provider?: unknown; model?: unknown } | undefined | null): { provider: string; model: string } | undefined {
  if (typeof value?.provider !== 'string' || !value.provider.trim()) return undefined
  if (typeof value.model !== 'string' || !value.model.trim()) return undefined
  return { provider: value.provider.trim(), model: value.model.trim() }
}

/**
 * Resolve the active conversation model: request.route (captured from the
 * session turn's request/header) -> current session model (pending selection or
 * recorded request header) -> host default chat model. Used as the lazy primary
 * fallback for the native `session-title` auxiliary slot.
 */
export function resolveConversationModel(
  host: unknown,
  sessionId?: string,
  requestRoute?: { provider?: unknown; model?: unknown },
): { provider: string; model: string } | undefined {
  const fromRequest = routePair(requestRoute)
  if (fromRequest) return fromRequest
  const face = host as SessionModelsHost | undefined
  if (sessionId && face?.agents) {
    const session = face.agents.get(sessionId)?.session
    if (session) {
      if (face.sessionProjections) {
        try {
          const pending = face.sessionProjections.stateOf(session, 'modelSelection')?.pending
          const selected = routePair(pending)
          if (selected) return selected
        } catch { /* fall through to the recorded route */ }
      }
      const recorded = routePair(session.requestHeader?.()?.config)
      if (recorded) return recorded
    }
  }
  return routePair(face?.agentDefaultModel?.currentSelection())
}

/** Render the effective system prompt, expanding `{{date}}` to local `MMDD`. */
export function renderTitlePrompt(customPrompt: string, locale: TitleLocale, now = new Date()): string {
  const template = normalizePrompt(customPrompt) || defaultTitlePrompt(locale)
  return template.replace(/\{\{\s*date\s*\}\}/gu, localMonthDay(now))
}

export function systemPrompt(config: GenerateConfig, customPrompt = '', locale: TitleLocale = config.locale === 'zh' ? 'zh' : 'en', now = new Date()): string {
  return renderTitlePrompt(customPrompt, locale, now)
}

/**
 * Kept for contract compatibility; title model selection is owned by the native
 * `session-title` auxiliary slot rather than a plugin-stored override.
 */
export function titleModelRoute(route: TitleModelRoute | undefined): ModelRoute | undefined {
  if (!route?.provider || !route.model) return undefined
  return route.reasoningEffort
    ? { provider: route.provider, model: route.model, reasoningEffort: route.reasoningEffort }
    : { provider: route.provider, model: route.model }
}

function fallbackSelection(
  host: unknown,
  sessionId: string,
  requestRoute?: { provider: string; model: string },
): Pick<AuxiliarySelection, 'route' | 'configure'> {
  const route = resolveConversationModel(host, sessionId, requestRoute)
  if (!route) throw new Error('dsh-current-title: 未找到可用对话模型，请先在当前会话或设置中选择模型。')
  return {
    route,
    configure: (controls, model) => {
      const effort = model.reasoning?.efforts[0]?.id
      return { ...controls, ...(effort === undefined ? {} : { reasoningEffort: effort }) }
    },
  }
}

export async function generateCurrentTitle(options: {
  llm: LlmTextCaller
  slot?: AuxiliarySlot
  host: unknown
  config: GenerateConfig
  sessionId: string
  messages: readonly TitleMessage[]
  prompt?: string
  route?: { provider: string; model: string }
  localePreference?: string
  localeMode?: TitleLocaleMode
  signal: AbortSignal
  isCurrent: () => boolean
  now?: Date
  logger?: PluginLogger
}): Promise<GeneratedTitle> {
  options.signal.throwIfAborted()
  if (!options.isCurrent()) {
    throw Object.assign(new Error('dsh-current-title: generation is no longer current'), { code: 'superseded' })
  }
  const selected = selectRecentMessages(
    options.messages,
    options.config.maxRecentMessages,
    options.config.maxInputBytes - ENVELOPE_OVERHEAD_BYTES,
  )
  if (selected.length === 0) throw new Error('dsh-current-title: at least one source message is required')

  // The wire text carries the stable framing line inside the labelled
  // auxiliary-context block (fixed rules first) and the message list —
  // already ordered oldest to newest — inside the request block.
  const framedInput = JSON.stringify(selected)
  const locale = resolveTitleLocale(
    options.localeMode ?? options.config.locale,
    selected.map(message => message.text),
    options.localePreference,
  )
  const now = options.now ?? new Date()
  const sourceVersion = sourceVersionOf(options.sessionId, selected)
  const deadline = new AbortController()
  const timeoutMs = Number.isFinite(options.config.timeoutMs) && options.config.timeoutMs > 0
    ? options.config.timeoutMs : DEFAULT_TIMEOUT_MS
  const timer = setTimeout(() => deadline.abort(new DOMException('Title generation timed out.', 'TimeoutError')), timeoutMs)
  const signal = AbortSignal.any([options.signal, deadline.signal])
  let result
  try {
    const selection = options.slot
      ? await options.slot.resolve(
        () => Promise.resolve(resolveConversationModel(options.host, options.sessionId, options.route)),
        signal,
      )
      : fallbackSelection(options.host, options.sessionId, options.route)
    signal.throwIfAborted()
    if (!options.isCurrent()) {
      throw Object.assign(new Error('dsh-current-title: generation is no longer current'), { code: 'superseded' })
    }
    result = await callLlmText(options.llm, {
      plugin: PLUGIN_NAME,
      route: selection.route,
      system: renderTitlePrompt(options.prompt ?? '', locale, now),
      feature: TITLE_CALL_FEATURE,
      context: FRAME_PREFIX,
      text: framedInput,
      maxTokens: options.config.maxOutputTokens,
      purpose: 'session-title',
      configure: selection.configure,
      signal,
      sessionId: options.sessionId,
      isCurrent: options.isCurrent,
      ...(options.logger ? { logger: options.logger } : {}),
    })
    signal.throwIfAborted()
  } catch (error) {
    // The shared caller translates stream cancellation to AbortError. Retain
    // the originating deadline or lifecycle reason at this feature boundary.
    signal.throwIfAborted()
    throw error
  } finally {
    clearTimeout(timer)
  }
  options.signal.throwIfAborted()
  if (!options.isCurrent()) {
    throw Object.assign(new Error('dsh-current-title: generation is no longer current'), { code: 'superseded' })
  }
  const title = sanitizeModelTitle(result.text, options.config.maxTitleBytes)
  return {
    title,
    messageSeqs: selected.map(message => message.seq),
    model: { provider: result.provider, model: result.model },
    sourceVersion,
  }
}
