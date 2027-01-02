// Read-only summary extractor for historical Deep View cards that contain
// retired component types or chart kinds. Keeps past sessions calm and readable
// without maintaining legacy validators or renderers.
import { jsonrepair } from 'jsonrepair'
import { REMOVED_CHART_KIND_SET, REMOVED_COMPONENT_SET } from './core/index.js'
import { isRecord } from './contracts.ts'
import { literalValue, walkAST } from './lang/ast.ts'
import { parseDeepUiLang } from './lang/index.ts'

export type LegacyViewSummary = {
  readonly title: string
  readonly types: readonly string[]
  readonly summaryLines: readonly string[]
  readonly raw: string
}

const MAX_SCAN_NODES = 64
const MAX_SCAN_DEPTH = 8
const MAX_SUMMARY_LINES = 8
const MAX_LINE_CHARS = 160
const MAX_RAW_CHARS = 8000

function pushLine(lines: string[], seen: Set<string>, raw: unknown): void {
  if (lines.length >= MAX_SUMMARY_LINES || typeof raw !== 'string') return
  const clean = raw.replace(/\s+/g, ' ').trim()
  if (clean === '' || seen.has(clean)) return
  seen.add(clean)
  lines.push(clean.length <= MAX_LINE_CHARS ? clean : `${clean.slice(0, MAX_LINE_CHARS)}…`)
}

/**
 * Inspect a JSON view payload. Returns a legacy summary when it contains at
 * least one retired component type or retired chart kind, or `null` when
 * validation failed for an ordinary reason (missing/malformed active node).
 */
export function readLegacyView(title: unknown, sent: unknown): LegacyViewSummary | null {
  const types = new Set<string>()
  const lines: string[] = []
  const seenLines = new Set<string>()
  let visited = 0

  const visit = (node: unknown, depth: number) => {
    if (depth > MAX_SCAN_DEPTH || visited >= MAX_SCAN_NODES || node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth)
      return
    }
    visited += 1
    const record = node as Record<string, unknown>
    const rawType = typeof record.type === 'string' ? record.type.trim() : ''
    const lowerType = rawType.toLowerCase()
    if (lowerType !== '' && REMOVED_COMPONENT_SET.has(lowerType)) {
      types.add(rawType)
    } else if (lowerType === 'diff' && !Array.isArray(record.hunks)
      && (typeof record.original === 'string' || typeof record.modified === 'string')) {
      // Historical diff cards carried `original`/`modified` text instead of hunks.
      types.add(rawType)
    } else if (lowerType === 'chart' && typeof record.kind === 'string') {
      const kind = record.kind.trim().toLowerCase()
      if (REMOVED_CHART_KIND_SET.has(kind)) types.add(`chart:${kind}`)
    }
    for (const key of ['label', 'text', 'caption', 'subtitle', 'summary', 'front', 'back']) {
      pushLine(lines, seenLines, record[key])
    }
    for (const key of ['children', 'items', 'columns', 'questions', 'cards', 'actions', 'events', 'boxes', 'links', 'tasks']) {
      if (record[key] !== undefined) visit(record[key], depth + 1)
    }
  }

  visit(sent, 0)
  if (types.size === 0) return null
  const named = typeof title === 'string' && title.trim() !== ''
    ? title.trim()
    : isRecord(sent) && typeof sent.title === 'string' && sent.title.trim() !== ''
      ? sent.title.trim()
      : ''
  let raw = ''
  try {
    raw = JSON.stringify(sent, null, 2)?.slice(0, MAX_RAW_CHARS) ?? ''
  } catch {
    raw = ''
  }
  return {
    title: named,
    types: [...types],
    summaryLines: lines.filter(line => line !== named),
    raw,
  }
}

function fenceHead(body: string): string {
  const lines = body.split('\n')
  let index = 0
  while (index < lines.length && (lines[index]!.trim() === '' || /^\s*(?:#|\/\/)/.test(lines[index]!))) index += 1
  return lines.slice(index).join('\n').trimStart()
}

/** Inspect a failed `deepui` fence body for retired components or chart kinds. */
export function readLegacyFence(code: string): LegacyViewSummary | null {
  const head = fenceHead(code)
  if (head.startsWith('{')) {
    let payload: unknown
    try {
      payload = JSON.parse(code)
    } catch {
      if (code.length > MAX_RAW_CHARS * 4) return null
      try { payload = JSON.parse(jsonrepair(code)) } catch { return null }
    }
    const record = isRecord(payload) ? payload : undefined
    const sent = record && Object.hasOwn(record, 'view') ? record.view : payload
    const title = record && Object.hasOwn(record, 'view') ? record.title : undefined
    return readLegacyView(title, sent)
  }

  const parsed = parseDeepUiLang(code, true)
  const types = new Set<string>()
  const lines: string[] = []
  const seenLines = new Set<string>()
  let title = ''

  const titleStmt = parsed.statements.get('title')
  if (titleStmt) {
    const lit = literalValue(titleStmt.expr)
    if (typeof lit?.v === 'string') title = lit.v.trim()
  }

  for (const stmt of parsed.statements.values()) {
    if (stmt.id === 'title') continue
    walkAST(stmt.expr, node => {
      if (node.k === 'Comp') {
        const lower = node.name.trim().toLowerCase()
        if (REMOVED_COMPONENT_SET.has(lower)) types.add(node.name)
        else if (lower === 'diff' && node.args.length >= 2) {
          // Historical `Diff(original, modified, ...)` passes two text literals;
          // the current shape passes hunks and an optional trailing props object.
          const original = literalValue(node.args[0]!)
          const modified = literalValue(node.args[1]!)
          if (typeof original?.v === 'string' && typeof modified?.v === 'string') types.add(node.name)
        } else if (lower === 'chart' && node.args.length > 0) {
          const firstArg = node.args[0]!
          let rawKind: string | undefined
          const firstLit = literalValue(firstArg)
          if (typeof firstLit?.v === 'string') {
            rawKind = firstLit.v
          } else if (firstArg.k === 'Obj') {
            const kindEntry = firstArg.entries.find(([k]) => k === 'kind')
            const kindLit = kindEntry ? literalValue(kindEntry[1]) : undefined
            if (typeof kindLit?.v === 'string') rawKind = kindLit.v
          }
          if (rawKind !== undefined && REMOVED_CHART_KIND_SET.has(rawKind.trim().toLowerCase())) {
            types.add(`chart:${rawKind.trim().toLowerCase()}`)
          }
        }
      } else if (node.k === 'Str') {
        pushLine(lines, seenLines, node.v)
      }
    })
  }

  if (types.size === 0) return null
  return {
    title,
    types: [...types],
    summaryLines: lines.filter(line => line !== title),
    raw: code.slice(0, MAX_RAW_CHARS),
  }
}
