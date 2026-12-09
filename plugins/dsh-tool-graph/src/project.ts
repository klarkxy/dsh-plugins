/**
 * Read the host tool-call payload without inventing fields.
 * A settled result keeps `callTime` (start) and `time` (result) and often
 * drops turn/step; those inherit the parent, then the chat location.
 */

import type { TimedCall } from './model.ts'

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

const SUMMARY_KEYS = ['command', 'cmd', 'path', 'file_path', 'filePath', 'file', 'pattern', 'query', 'url', 'description', 'prompt', 'title', 'target']
const TEXT_LIMIT = 4000

function assignId(block: ToolBlock, fallback: string, seen: Map<string, number>): string {
  const raw = typeof block.callId === 'string' && block.callId !== '' ? block.callId : fallback
  const count = seen.get(raw) ?? 0
  seen.set(raw, count + 1)
  return count === 0 ? raw : `${raw}#${count}`
}

function failed(block: ToolBlock): boolean {
  return block.isError === true || (block.error != null && typeof block.error === 'object')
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
  const name = (settled ? block.call?.name || block.name : block.name) || ''
  const turn = finite(block.turn) ?? parent?.turn ?? finite(located.turn) ?? 0
  const step = finite(block.step) ?? parent?.step ?? finite(located.step) ?? 0
  const start = settled ? finite(block.callTime) : finite(block.time)
  const end = settled ? finite(block.time) : null
  return {
    id,
    name,
    turn,
    step,
    start: start ?? null,
    end: end ?? null,
    parentId,
    order,
    error: failed(block),
  }
}

/** The root call only. Sibling placement does not need the nested tree. */
export function rootTimedCall(root: ToolBlock, located: CallLocation = {}): TimedCall {
  return toTimed(root, assignId(root, 'call:0', new Map()), null, 0, null, located)
}

export function timedCallsFromRoot(root: ToolBlock, located: CallLocation = {}): TimedCall[] {
  const out: TimedCall[] = []
  const seen = new Map<string, number>()
  const walk = (block: ToolBlock, parent: CallLocation | null, order: number, parentId: string | null) => {
    const id = assignId(block, `call:${out.length}`, seen)
    const call = toTimed(block, id, parent, order, parentId, located)
    out.push(call)
    block.subCalls?.forEach((child, index) => walk(child, { turn: call.turn, step: call.step }, index, id))
  }
  walk(root, null, 0, null)
  return out
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export interface CallText {
  readonly summary: string
  readonly argumentsText: string
  readonly resultText: string
}

export function callText(block: ToolBlock): CallText {
  const raw = argsRawOf(block)
  const summary = oneLine(summaryOf(raw, block.args), 120)
  const result = resultOf(block)
  const failure = failed(block) ? (block.error?.reason || block.error?.code || '') : ''
  const resultText = cap([failure, result].filter(part => part !== '').join('\n'))
  return { summary, argumentsText: cap(raw), resultText }
}

export function indexBlocks(root: ToolBlock): Map<string, ToolBlock> {
  const map = new Map<string, ToolBlock>()
  const seen = new Map<string, number>()
  let ordinal = 0
  const visit = (block: ToolBlock) => {
    const id = assignId(block, `call:${ordinal}`, seen)
    ordinal += 1
    map.set(id, block)
    for (const child of block.subCalls ?? []) visit(child)
  }
  visit(root)
  return map
}

function cap(value: string): string {
  return value.length <= TEXT_LIMIT ? value : `${value.slice(0, TEXT_LIMIT - 1)}…`
}

function argsRawOf(block: ToolBlock): string {
  if (block.kind === 'tool-result') return block.call?.argsRaw ?? ''
  if (typeof block.argsRaw === 'string') return block.argsRaw
  return ''
}

function summaryOf(raw: string, args: ToolArgsView | undefined): string {
  const parsed = parseObject(raw)
  const fromRaw = firstField(parsed)
  if (fromRaw) return fromRaw
  if (!args || typeof args.text !== 'function' || typeof args.keys !== 'function') return oneLine(raw, 120)
  const keys = args.keys()
  for (const key of SUMMARY_KEYS) {
    if (!keys.includes(key)) continue
    const text = args.text(key)
    if (text) return text
  }
  for (const key of keys) {
    const text = args.text(key)
    if (text) return text
  }
  return ''
}

function parseObject(raw: string): Record<string, unknown> | undefined {
  if (!raw) return undefined
  try {
    const value = JSON.parse(raw) as unknown
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    return undefined
  }
  return undefined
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

function resultOf(block: ToolBlock): string {
  if (!Array.isArray(block.content)) return ''
  const parts: string[] = []
  for (const item of block.content) {
    if (typeof item === 'string') parts.push(item)
    else if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') parts.push(item.text)
  }
  return parts.join('\n').slice(0, 4000)
}

function oneLine(value: string, max: number): string {
  const line = value.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  return `${line.slice(0, max - 1)}…`
}
