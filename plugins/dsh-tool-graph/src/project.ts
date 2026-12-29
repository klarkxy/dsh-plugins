/**
 * Read the host tool-call payload without inventing fields.
 * A settled result keeps `callTime` (start) and `time` (result) and often
 * drops turn/step; those inherit the parent, then the chat location.
 */

import { rowKind, type TimedCall } from './model.ts'

export interface ToolArgsView {
  keys?: () => readonly string[]
  text?: (key: string) => string | undefined
  value?: (key: string) => unknown
}

export interface ToolBlock {
  readonly callId?: string
  readonly name?: string
  readonly turn?: number
  readonly step?: number
  readonly time?: number
  readonly phase?: string
  readonly kind?: string
  readonly callTime?: number | null
  readonly parentCallId?: string
  readonly isError?: boolean
  readonly subCalls?: readonly ToolBlock[]
  readonly call?: { readonly name?: string; readonly argsRaw?: string } | null
  readonly argsRaw?: string
  readonly args?: ToolArgsView
  readonly content?: readonly unknown[]
  readonly error?: { readonly reason?: string; readonly code?: string }
}

export interface CallLocation {
  readonly turn?: number
  readonly step?: number
}

export interface ProjectRunMember {
  readonly key: string
  readonly root: ToolBlock
  readonly location: CallLocation
}

const LABEL_KEYS = ['title', 'description'] as const
const SUMMARY_KEYS = ['command', 'cmd', 'code', 'path', 'file_path', 'filePath', 'file', 'pattern', 'query', 'url', 'description', 'prompt', 'title', 'target']
const PATH_KEYS = ['path', 'file_path', 'filePath', 'file'] as const
const TEXT_LIMIT = 4000
const PRETTY_JSON_LIMIT = 200_000

function assignId(block: ToolBlock, fallback: string, seen: Map<string, number>): string {
  const raw = typeof block.callId === 'string' && block.callId !== '' ? block.callId : fallback
  const count = seen.get(raw) ?? 0
  seen.set(raw, count + 1)
  return count === 0 ? raw : `${raw}#${count}`
}

function failed(block: ToolBlock): boolean {
  return block.isError === true || (block.error != null && typeof block.error === 'object')
}

export function callFailed(block: ToolBlock): boolean {
  return failed(block)
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function toTimed(
  block: ToolBlock,
  id: string,
  parent: CallLocation | null,
  order: number,
  parentId: string | null,
  located: CallLocation,
): TimedCall {
  const settled = block.kind === 'tool-result'
  const preparing = !settled && block.phase === 'preparing'
  const name = toolNameOf(block)
  const turn = finite(block.turn) ?? parent?.turn ?? finite(located.turn) ?? 0
  const step = finite(block.step) ?? parent?.step ?? finite(located.step) ?? 0
  const start = settled ? finite(block.callTime) : preparing ? undefined : finite(block.time)
  const end = settled ? finite(block.time) : null
  return {
    id, name, turn, step,
    start: start ?? null, end: end ?? null,
    parentId, order, error: failed(block),
    ...preparing ? { preparing: true } : {},
  }
}

/**
 * Project every member of one chat-node run in a single walk. Timed calls and
 * the id-to-block index share one `seen` table, so a row id always opens the
 * exact block it was laid out from, including duplicate or missing call ids.
 */
export function projectRun(members: readonly ProjectRunMember[]): { calls: TimedCall[]; blocks: Map<string, ToolBlock> } {
  const calls: TimedCall[] = []
  const blocks = new Map<string, ToolBlock>()
  const seen = new Map<string, number>()
  for (const [memberIndex, member] of members.entries()) {
    let ordinal = 0
    const walk = (block: ToolBlock, parent: CallLocation | null, order: number, parentId: string | null) => {
      const id = assignId(block, `${member.key}:call:${ordinal}`, seen)
      ordinal += 1
      const call = toTimed(block, id, parent, parentId === null ? memberIndex : order, parentId, member.location)
      calls.push(call)
      blocks.set(id, block)
      block.subCalls?.forEach((child, index) => walk(child, { turn: call.turn, step: call.step }, index, id))
    }
    walk(member.root, null, memberIndex, null)
  }
  return { calls, blocks }
}

export interface CallText {
  readonly summary: string
  /** True when `summary` is a recorded title or description, not a command, path, or query. */
  readonly labeled: boolean
  readonly argumentsText: string
  readonly resultText: string
  readonly errorText: string
}

export interface CallTextOptions {
  readonly cwd?: string
}

export function callText(block: ToolBlock, options: CallTextOptions = {}): CallText {
  const raw = argsRawOf(block)
  const parsed = parseObject(raw)
  const picked = summaryOf(raw, parsed, block, options.cwd)
  const agent = picked.labeled && delegation(toolNameOf(block))
    ? agentName(parsed, block.args)
    : ''
  const summary = oneLine(agent && agent !== picked.text ? `${agent} · ${picked.text}` : picked.text, 120)
  return {
    summary,
    labeled: picked.labeled,
    argumentsText: cap(raw),
    resultText: cap(prettyResult(resultOf(block))),
    errorText: failed(block) ? (block.error?.reason || block.error?.code || '') : '',
  }
}

function cap(value: string): string {
  return value.length <= TEXT_LIMIT ? value : `${value.slice(0, TEXT_LIMIT - 1)}…`
}

export function argsRawOf(block: ToolBlock): string {
  if (block.kind === 'tool-result') return block.call?.argsRaw ?? ''
  if (typeof block.argsRaw === 'string') return block.argsRaw
  return ''
}

export function parseObject(raw: string): Record<string, unknown> | undefined {
  if (!raw) return undefined
  try {
    const value = JSON.parse(raw) as unknown
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    return undefined
  }
  return undefined
}

export function argsRecord(block: ToolBlock): Record<string, unknown> | undefined {
  const parsed = parseObject(argsRawOf(block))
  if (parsed) return parsed
  const view = block.args
  if (!view || typeof view.keys !== 'function') return undefined
  const record: Record<string, unknown> = {}
  for (const key of view.keys()) {
    const value = typeof view.value === 'function' ? view.value(key) : undefined
    if (value !== undefined) record[key] = value
    else if (typeof view.text === 'function') record[key] = view.text(key)
  }
  return Object.keys(record).length === 0 ? undefined : record
}

export function toolNameOf(block: ToolBlock): string {
  const settled = block.kind === 'tool-result'
  return (settled ? block.call?.name || block.name : block.name) || ''
}

function summaryOf(
  raw: string,
  parsed: Record<string, unknown> | undefined,
  block: ToolBlock,
  cwd: string | undefined,
): { text: string; labeled: boolean } {
  const label = firstLabel(parsed) || labelFromArgs(block.args)
  if (label) return { text: label, labeled: true }
  const args = argsRecord(block) ?? parsed
  const name = toolNameOf(block)
  if (args) {
    const path = displayPath(firstString(args, PATH_KEYS), cwd)
    if ((name === 'grep' || name === 'glob') && typeof args.pattern === 'string' && args.pattern.trim()) {
      return { text: path ? `${args.pattern} · ${path}` : args.pattern, labeled: false }
    }
    if (['read', 'read_image', 'edit', 'write', 'apply_patch'].includes(name) && path) {
      return { text: path, labeled: false }
    }
    if (name === 'apply_patch') {
      const patch = patchText(args)
      const targets = patchTargets(patch, cwd)
      if (targets.length > 0) return { text: targets.join(' · '), labeled: false }
      if (patch.trim()) return { text: patch, labeled: false }
    }
    if (['bash', 'pwsh', 'run_code'].includes(name)) {
      const command = firstString(args, ['command', 'cmd', 'code'] as const)
      if (command) return { text: command, labeled: false }
    }
    if (name === 'web_search' && typeof args.query === 'string' && args.query.trim()) return { text: args.query, labeled: false }
    if (name === 'web_fetch' && typeof args.url === 'string' && args.url.trim()) return { text: args.url, labeled: false }
  }
  const fromRaw = firstField(parsed)
  if (fromRaw) return { text: relativizeSummaryPath(fromRaw, parsed, cwd), labeled: false }
  if (!block.args || typeof block.args.text !== 'function' || typeof block.args.keys !== 'function') {
    return { text: raw, labeled: false }
  }
  const keys = block.args.keys()
  for (const key of SUMMARY_KEYS) {
    if (!keys.includes(key)) continue
    const text = block.args.text(key)
    if (text) return { text: (PATH_KEYS as readonly string[]).includes(key) ? displayPath(text, cwd) : text, labeled: false }
  }
  for (const key of keys) {
    const text = block.args.text(key)
    if (text) return { text, labeled: false }
  }
  return { text: '', labeled: false }
}

function relativizeSummaryPath(text: string, parsed: Record<string, unknown> | undefined, cwd: string | undefined): string {
  if (!parsed) return text
  for (const key of PATH_KEYS) if (parsed[key] === text) return displayPath(text, cwd)
  return text
}

function firstString(value: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const field = value[key]
    if (typeof field === 'string' && field.trim() !== '') return field.trim()
  }
  return ''
}

/** Show a path relative to cwd when it sits underneath it. Windows drive paths compare case-insensitively. */
export function displayPath(path: string, cwd?: string): string {
  if (!path || !cwd) return path
  const windows = /^[A-Za-z]:[\\/]/.test(cwd)
  const normalize = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '')
  let base = normalize(cwd)
  let target = normalize(path)
  if (windows) {
    base = base.toLowerCase()
    target = target.toLowerCase()
  }
  if (target === base) return '.'
  const prefix = `${base}/`
  if (!target.startsWith(prefix)) return path
  return normalize(path).slice(prefix.length)
}

/** Subagent rows, plus the external-agent tool that records the same `name` and `description`. */
function delegation(name: string): boolean {
  return rowKind(name) === 'subagent' || name === 'subagent_oar'
}

function agentName(parsed: Record<string, unknown> | undefined, args: ToolArgsView | undefined): string {
  return stringField(parsed, 'name') || argText(args, 'name')
}

function firstLabel(value: Record<string, unknown> | undefined): string {
  if (!value) return ''
  for (const key of LABEL_KEYS) {
    const text = stringField(value, key)
    if (text) return text
  }
  return ''
}

function labelFromArgs(args: ToolArgsView | undefined): string {
  for (const key of LABEL_KEYS) {
    const text = argText(args, key)
    if (text) return text
  }
  return ''
}

function argText(args: ToolArgsView | undefined, key: string): string {
  if (!args || typeof args.text !== 'function' || typeof args.keys !== 'function') return ''
  if (!args.keys().includes(key)) return ''
  return args.text(key)?.trim() ?? ''
}

function stringField(value: Record<string, unknown> | undefined, key: string): string {
  if (!value) return ''
  const field = value[key]
  return typeof field === 'string' ? field.trim() : ''
}

function firstField(value: Record<string, unknown> | undefined): string {
  if (!value) return ''
  for (const key of SUMMARY_KEYS) {
    const field = value[key]
    if (typeof field === 'string' && field.trim() !== '') return field
    if (typeof field === 'number' && Number.isFinite(field)) return String(field)
  }
  return ''
}

export function resultOf(block: ToolBlock): string {
  if (!Array.isArray(block.content)) return ''
  const parts: string[] = []
  for (const item of block.content) {
    if (typeof item === 'string') parts.push(item)
    else if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') parts.push(item.text)
  }
  return parts.join('\n')
}

export function prettyResult(text: string): string {
  if (text.length === 0 || text.length > PRETTY_JSON_LIMIT) return text
  try {
    const value = JSON.parse(text) as unknown
    if (value && typeof value === 'object') return JSON.stringify(value, null, 2)
  } catch {
    // Plain text stays plain.
  }
  return text
}

function splitLines(value: unknown): string[] {
  if (typeof value !== 'string' || value.length === 0) return []
  const lines = value.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  return lines
}

function lineCount(value: unknown): number {
  return splitLines(value).length
}

export interface EditLine {
  readonly text: string
  readonly kind: 'remove' | 'add' | 'context'
}

// Match unchanged lines between disjoint edits. Bound work per projection:
// for large replacements keep the previous prefix/suffix-only behavior.
const EDIT_LCS_CELL_LIMIT = 40_000

function lcsMatches(oldMid: readonly string[], newMid: readonly string[]): Array<readonly [number, number]> {
  const m = oldMid.length
  const n = newMid.length
  if (m === 0 || n === 0 || m * n > EDIT_LCS_CELL_LIMIT) return []
  const width = n + 1
  const dp = new Int32Array((m + 1) * width)
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i * width + j] = oldMid[i] === newMid[j]
        ? dp[(i + 1) * width + (j + 1)]! + 1
        : Math.max(dp[(i + 1) * width + j]!, dp[i * width + (j + 1)]!)
    }
  }
  const matches: Array<readonly [number, number]> = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (oldMid[i] === newMid[j]) {
      matches.push([i, j])
      i++
      j++
    } else if (dp[(i + 1) * width + j]! >= dp[i * width + (j + 1)]!) {
      i++
    } else {
      j++
    }
  }
  return matches
}

export function compareEdit(oldText: unknown, newText: unknown) {
  const oldLines = splitLines(oldText)
  const newLines = splitLines(newText)
  let start = 0
  while (start < oldLines.length && oldLines[start] === newLines[start]) start++
  let oldEnd = oldLines.length
  let newEnd = newLines.length
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--
    newEnd--
  }
  const before = oldLines.slice(start, oldEnd)
  const after = newLines.slice(start, newEnd)
  const matches = lcsMatches(before, after)
  return { before, after, matches, added: after.length - matches.length, removed: before.length - matches.length }
}

export function editDiff({ before, after, matches }: ReturnType<typeof compareEdit>): EditLine[] {
  const lines: EditLine[] = []
  let i = 0
  let j = 0
  for (const [oldIndex, newIndex] of [...matches, [before.length, after.length] as const]) {
    while (i < oldIndex) lines.push({ kind: 'remove', text: before[i++]! })
    while (j < newIndex) lines.push({ kind: 'add', text: after[j++]! })
    if (oldIndex < before.length) {
      lines.push({ kind: 'context', text: before[oldIndex]! })
      i++
      j++
    }
  }
  return lines
}

export interface ChangeStats {
  readonly added: number
  readonly removed: number
}

export interface PatchLine {
  readonly text: string
  readonly kind: 'header' | 'hunk' | 'add' | 'remove' | 'context'
}

/** Classify apply_patch / unified diff lines so hunk lines starting with `--` or `++` stay counted as edits. */
export function classifyPatchLines(patch: string): PatchLine[] {
  const rawLines = patch === '' ? [] : patch.split(/\r?\n/)
  const out: PatchLine[] = []
  let inHunk = false
  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i]!
    if (text.startsWith('diff --git ') || text.startsWith('*** Begin Patch') || text.startsWith('*** End Patch')
      || text.startsWith('*** Update File:') || text.startsWith('*** Delete File:') || text.startsWith('*** Move to:')) {
      inHunk = false
      out.push({ text, kind: 'header' })
      continue
    }
    if (text.startsWith('*** Add File:')) {
      inHunk = true
      out.push({ text, kind: 'header' })
      continue
    }
    if (text.startsWith('@@')) {
      inHunk = true
      out.push({ text, kind: 'hunk' })
      continue
    }
    const next = rawLines[i + 1]
    const afterNext = rawLines[i + 2]
    const startsUnifiedHeaderPair = text.startsWith('--- ')
      && next?.startsWith('+++ ')
      && (!inHunk || afterNext?.startsWith('@@') || i + 2 >= rawLines.length)
    if (startsUnifiedHeaderPair) {
      inHunk = false
      out.push({ text, kind: 'header' })
      out.push({ text: next!, kind: 'header' })
      i += 1
      continue
    }
    if (!inHunk && (text.startsWith('--- ') || text.startsWith('+++ ') || text === '---' || text === '+++')) {
      out.push({ text, kind: 'header' })
      continue
    }
    if (text.startsWith('+')) out.push({ text, kind: 'add' })
    else if (text.startsWith('-')) out.push({ text, kind: 'remove' })
    else out.push({ text, kind: 'context' })
  }
  return out
}

function patchText(args: Record<string, unknown>): string {
  return typeof args.patch === 'string' ? args.patch
    : typeof args.content === 'string' ? args.content
      : typeof args.input === 'string' ? args.input
        : ''
}

function unifiedDiffPath(raw: string, stripPrefix: 'a/' | 'b/'): string {
  let value = raw.split('\t')[0]?.trim() ?? ''
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
  if (!value || value === '/dev/null') return ''
  if (value.startsWith(stripPrefix)) value = value.slice(stripPrefix.length)
  return value
}

function patchTargets(patch: string, cwd: string | undefined): string[] {
  const targets: string[] = []
  const seen = new Set<string>()
  const push = (target: string) => {
    if (!target || seen.has(target)) return
    seen.add(target)
    targets.push(target)
  }
  const lines = classifyPatchLines(patch)
  let updateIndex = -1
  for (let i = 0; i < lines.length; i++) {
    const entry = lines[i]!
    const line = entry.text
    const match = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line)
    if (match) {
      const target = displayPath(match[1].trim(), cwd)
      if (target && !seen.has(target)) {
        seen.add(target)
        targets.push(target)
        updateIndex = line.startsWith('*** Update File:') ? targets.length - 1 : -1
      } else {
        updateIndex = -1
      }
      continue
    }
    if (updateIndex >= 0 && line.startsWith('*** Move to:')) {
      const moved = displayPath(line.slice('*** Move to:'.length).trim(), cwd)
      const prev = targets[updateIndex]!
      seen.delete(prev)
      const combined = `${prev} → ${moved}`
      targets[updateIndex] = combined
      seen.add(combined)
      updateIndex = -1
      continue
    }
    if (entry.kind === 'header' && line.startsWith('--- ')) {
      const next = lines[i + 1]
      if (next?.kind === 'header' && next.text.startsWith('+++ ')) {
        const oldPath = unifiedDiffPath(line.slice(4), 'a/')
        const newPath = unifiedDiffPath(next.text.slice(4), 'b/')
        if (oldPath && newPath && oldPath !== newPath) push(`${displayPath(oldPath, cwd)} → ${displayPath(newPath, cwd)}`)
        else if (newPath) push(displayPath(newPath, cwd))
        else if (oldPath) push(displayPath(oldPath, cwd))
        i += 1
      }
    }
  }
  return targets
}

/** Small edit statistics shown on the row; zero sides are omitted by the renderer. */
export function changeStats(block: ToolBlock, edit?: ReturnType<typeof compareEdit>): ChangeStats | undefined {
  const name = toolNameOf(block)
  const args = argsRecord(block)
  if (!args) return undefined
  if (name === 'edit') {
    const { added, removed } = edit ?? compareEdit(args.old_string ?? args.oldString, args.new_string ?? args.newString)
    return added || removed ? { added, removed } : undefined
  }
  if (name === 'write') {
    const added = lineCount(args.content)
    return added ? { added, removed: 0 } : undefined
  }
  if (name === 'apply_patch') {
    const patch = patchText(args)
    if (!patch) return undefined
    let added = 0
    let removed = 0
    for (const line of classifyPatchLines(patch)) {
      if (line.kind === 'add') added++
      else if (line.kind === 'remove') removed++
    }
    return added || removed ? { added, removed } : undefined
  }
  return undefined
}

function oneLine(value: string, max: number): string {
  const line = value.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  return `${line.slice(0, max - 1)}…`
}
