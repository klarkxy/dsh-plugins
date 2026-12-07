import { jsonrepair } from 'jsonrepair'
import { checkShownView, VIEW_BYTE_LIMIT } from './core/index.js'
import { compileDeepUiLang } from './lang/index.ts'
import type { LangSkeleton } from './lang/skeleton.ts'
import type { ShownView } from './contracts.ts'

/** Canonical Markdown fence language tags routed to Deep View in both Host/reply parsing and Web Client slots. */
export const DEEP_VIEW_FENCE_LANGUAGES = [
  'deepui',
  'deep-ui',
  'deep_ui',
  'deepview',
  'deep-view',
  'deep_view',
  'deepui-lang',
] as const

export type DeepViewFenceLanguage = (typeof DEEP_VIEW_FENCE_LANGUAGES)[number]

/**
 * Markdown fence language tags routed to the inline sandboxed HTML card. They
 * are deliberately not Deep View fences: `isDeepViewFenceLanguage` and
 * `parseDeepUi` leave them verbatim, and only the Host fence Slot renders them.
 */
export const DEEP_VIEW_HTML_FENCE_LANGUAGES = [
  'deepui-html',
] as const

export type DeepViewHtmlFenceLanguage = (typeof DEEP_VIEW_HTML_FENCE_LANGUAGES)[number]

/**
 * Check whether a raw Markdown fence info string names a Deep View fence in
 * standalone `parseDeepUi` text scanning. Host Markdown fence slots split on
 * the first whitespace token and strictly route the single-token aliases in
 * `DEEP_VIEW_FENCE_LANGUAGES`, `deepui-lang` among them.
 */
export function isDeepViewFenceLanguage(language: string): boolean {
  return /^deep[-_\s]*(?:ui|view)(?:[-_\s]?lang)?(?:\s|$)/i.test(language.trim())
}

export type TextPart = { kind: 'markdown' | 'view'; key: string; text: string; shown?: ShownView }
/**
 * Single-fence-body compile result. 'partial' means strict JSON parsing failed
 * on a non-final body, or that a streaming deepui-lang body still has names it
 * cannot resolve — which a streaming caller may keep waiting on, and which may
 * carry the part of a DSL card that already validates plus the client-only
 * `skeletons` for the slots it has not written yet; 'invalid' means a final
 * body could not be recovered or checkShownView rejected the parsed payload, a
 * definitive failure for the same text.
 */
export type DeepUiCompile =
  | { state: 'complete'; shown: ShownView }
  | { state: 'invalid'; error: string }
  | { state: 'partial'; shown?: ShownView; title?: string; skeletons?: readonly LangSkeleton[] }

/**
 * The body's first meaningful text: leading blank lines and `#` / `//` comment
 * lines are skipped together, so a body that opens with a blank line before its
 * comments is still recognised as JSON or deepui-lang.
 */
function fenceHead(body: string): string {
  let pos = 0
  while (pos < body.length) {
    const nl = body.indexOf('\n', pos)
    const end = nl === -1 ? body.length : nl
    let i = pos
    while (i < end && (body[i] === ' ' || body[i] === '\t' || body[i] === '\r')) i += 1
    if (i < end && body[i] !== '#' && !(body[i] === '/' && body[i + 1] === '/')) {
      return body.slice(i, Math.min(body.length, i + 128))
    }
    if (nl === -1) break
    pos = nl + 1
  }
  return ''
}

/**
 * Compile one deepui/deep-view fence body. A body that starts with `{` is
 * JSON; a body that starts with `name =` is deepui-lang. The default
 * `final = false` never repairs JSON — use it for streaming bodies (jsonrepair
 * auto-closes truncated JSON and would mount half-written cards) and for
 * callers that require strict JSON (prompt examples). Only a final JSON body is
 * repaired before giving up.
 */
export function compileDeepUi(body: string, final = false): DeepUiCompile {
  const head = fenceHead(body)
  if (head.startsWith('{')) return compileDeepUiJson(body, final)
  if (/^[A-Za-z_]\w*\s*=/.test(head)) return compileDeepUiLang(body, final)
  return compileDeepUiJson(body, final)
}

function compileDeepUiJson(body: string, final: boolean): DeepUiCompile {
  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch (error) {
    if (!final) return { state: 'partial' }
    if (body.length > 4 * VIEW_BYTE_LIMIT) return { state: 'invalid', error: 'JSON: the body is too large to repair' }
    try {
      payload = JSON.parse(jsonrepair(body))
    } catch {
      // Discard the repair error on purpose: the original JSON.parse position
      // is the one the user can act on.
      const message = error instanceof Error ? error.message : String(error)
      return { state: 'invalid', error: `JSON: ${message}` }
    }
  }
  const record = payload !== null && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : undefined
  const sent = record && Object.hasOwn(record, 'view') ? record.view : payload
  const title = record && Object.hasOwn(record, 'view') ? record.title : undefined
  const shown = checkShownView(title, sent) as ShownView | { error: string }
  return 'error' in shown ? { state: 'invalid', error: shown.error } : { state: 'complete', shown }
}
type Fence = { at: number; marker: string; language: string; contentStart: number }
const OPEN = /(^|\n)(`{3,}|~{3,})([^\r\n`~]*)(?:\n|$)/g
function closeFence(source: string, from: number, marker: string): { at: number; next: number } | undefined {
  const pattern = new RegExp(`(^|\\n)${marker[0]}{${marker.length},}[ \\t]*(?:\\n|$)`, 'g')
  pattern.lastIndex = from
  const match = pattern.exec(source)
  if (!match) return undefined
  return { at: match.index + match[1].length, next: pattern.lastIndex }
}
function nextFence(source: string, from: number): Fence | undefined {
  OPEN.lastIndex = from
  const match = OPEN.exec(source)
  if (!match) return undefined
  const at = match.index + match[1].length
  return { at, marker: match[2], language: match[3].trim(), contentStart: at + match[0].length - match[1].length }
}
function plainFence(source: string, start: Fence): Fence {
  const closed = closeFence(source, start.contentStart, start.marker)
  return closed ? nextFence(source, closed.next) ?? { at: source.length, marker: '', language: '', contentStart: source.length } : { at: source.length, marker: '', language: '', contentStart: source.length }
}

/**
 * Scan all top-level fences, not just Deep View ones. This prevents a nested
 * ```deepui example inside an ordinary fence from becoming a live component.
 * Unknown, malformed and unfinished fences remain verbatim Markdown.
 */
export function parseDeepUi(source: string): TextPart[] {
  const parts: TextPart[] = []
  let offset = 0
  const markdown = (end: number) => {
    if (end <= offset) return
    parts.push({ kind: 'markdown', key: `m-${offset}`, text: source.slice(offset, end) })
  }
  while (offset < source.length) {
    const start = nextFence(source, offset)
    if (!start || start.at >= source.length) break
    if (!isDeepViewFenceLanguage(start.language)) {
      const next = plainFence(source, start)
      if (next.at >= source.length) break
      offset = next.at
      continue
    }
    markdown(start.at)
    const close = closeFence(source, start.contentStart, start.marker)
    if (!close) {
      parts.push({ kind: 'markdown', key: `m-${start.at}`, text: source.slice(start.at) })
      return parts
    }
    const body = source.slice(start.contentStart, close.at)
    // A closed fence's compile result is final here: 'partial' and 'invalid'
    // alike fall back to verbatim Markdown, only 'complete' becomes a view.
    const compiled = compileDeepUi(body, true)
    parts.push(compiled.state === 'complete'
      ? { kind: 'view', key: `v-${start.at}`, text: body, shown: compiled.shown }
      : { kind: 'markdown', key: `m-${start.at}`, text: source.slice(start.at, close.next) })
    offset = close.next
  }
  markdown(source.length)
  return parts
}
