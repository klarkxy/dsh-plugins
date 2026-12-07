// Vendored from OpenUI Lang (https://github.com/thesysdev/openui), package
// @openuidev/lang-core@1.2.1 (commit 7802a6b2500f41f900fc60b530e7c9112227bf14),
// upstream path packages/lang-core/src/parser/parser.ts.
//
// The MIT License (MIT)
//
// Copyright (c) 2011-2024 Thesys Inc.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
//
// Changes for Deep View: `preprocess` strips comments only — `compileDeepUi`
// already receives a fence body, and the line count is kept so a dropped line
// reports its real line. `createStreamParser` keeps the completed-statement
// watermark and parses each finished statement once, but returns the statement
// table the Deep View lowering reads instead of a library ParseResult; a
// statement still being written is dropped rather than rendered, and query,
// mutation, state, telemetry and library code is gone. Reformatted to the
// repository style.

import type { ASTNode } from './ast.ts'
import { parseExpressionChecked } from './expressions.ts'
import { tokenize } from './lexer.ts'
import { autoClose, split, type SkippedLine } from './statements.ts'

/** One `name = expression` statement, already parsed. */
export type LangStatement = { id: string; expr: ASTNode; line: number }

/** A line the parser could not read as a statement. */
export type LangDropped = { line: number; id?: string; reason: string }

export type LangParse = {
  /** Parsed statements by name; a later statement replaces an earlier one. */
  statements: Map<string, LangStatement>
  dropped: LangDropped[]
  /** True while the tail of the source is still an unclosed string or bracket. */
  incomplete: boolean
  count: number
}

export type StreamStep =
  | { unchanged: true }
  | { unchanged: false; parse: LangParse; cacheable: boolean; version: number; incomplete: boolean; pendingKey: string }

export interface StreamParser {
  /** Feed the next chunk and get the latest parse. Pass `complete` once the stream has ended. */
  push(chunk: string, complete?: boolean): LangParse
  /** Set the full text — the cache is kept when the text only grew, and reset otherwise. */
  set(fullText: string, complete?: boolean): LangParse
  /** Get the latest parse without consuming new data. */
  getResult(complete?: boolean): LangParse
  /** Incremental streaming step that skips rebuilding when the pending tail changes no statements. */
  stepStreaming?(fullText: string, cachedVersion: number, cachedIncomplete: boolean, cachedPendingKey: string): StreamStep
}

function stripLineComment(line: string): string {
  let inStr: false | '"' | "'" = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (inStr) {
      if (c === '\\' && i + 1 < line.length) {
        i++
        continue
      }
      if (c === inStr) inStr = false
      continue
    }
    if (c === '"' || c === "'") {
      inStr = c
      continue
    }
    if (c === '/' && line[i + 1] === '/') {
      return line.substring(0, i).trimEnd()
    }
    if (c === '#') {
      return line.substring(0, i).trimEnd()
    }
  }
  return line
}

/** Strip // and # line comments outside of strings (handles both " and ' delimiters). */
function stripComments(input: string): string {
  let out = ''
  let pos = 0
  while (pos <= input.length) {
    const nl = input.indexOf('\n', pos)
    if (nl === -1) {
      out += stripLineComment(input.slice(pos))
      break
    }
    out += stripLineComment(input.slice(pos, nl)) + '\n'
    pos = nl + 1
  }
  return out
}

/** True when the next non-empty line of `text` from `from` opens a `name =` statement. */
function nextLineStartsStatement(text: string, from: number): boolean {
  let at = from
  while (at < text.length) {
    const end = text.indexOf('\n', at)
    const line = text.slice(at, end === -1 ? text.length : end)
    if (line.trim() !== '') return /^[ \t]*[A-Za-z_][A-Za-z0-9_]*[ \t]*=/.test(line)
    if (end === -1) return false
    at = end + 1
  }
  return false
}

/**
 * Clean a fence body: strip comments. Line breaks are kept one for one so a
 * reported line number is the line the model wrote.
 */
export function preprocess(input: string): string {
  return stripComments(input)
}

/**
 * Create the streaming parser: finished statements are parsed once and cached
 * behind a watermark, so a growing fence only re-parses its tail.
 */
export function createStreamParser(): StreamParser {
  let buf = ''
  let rawCleanedEnd = 0
  let cleanedPrefix = ''
  let cleaned = ''
  let completedEnd = 0
  let completedLine = 1
  let completedVersion = 0
  const completed = new Map<string, LangStatement>()
  let completedDropped: LangDropped[] = []

  function lineAt(offset: number): number {
    const start = offset >= completedEnd ? completedEnd : 0
    let line = offset >= completedEnd ? completedLine : 1
    const limit = offset < cleaned.length ? offset : cleaned.length
    for (let index = start; index < limit; index += 1) {
      if (cleaned[index] === '\n') line += 1
    }
    return line
  }

  /** Read every statement in `text` (a slice of `cleaned` starting at `base`). */
  function addStatements(text: string, base: number, into: Map<string, LangStatement>, dropped: LangDropped[]): number {
    if (text.trim() === '') return 0
    let added = 0
    const skipped: SkippedLine[] = []
    for (const stmt of split(tokenize(text), skipped)) {
      const line = lineAt(base + (stmt.start ?? 0))
      const source = text.slice(stmt.start ?? 0, stmt.end ?? text.length)
      if (autoClose(source).wasIncomplete) {
        dropped.push({ line, id: stmt.id, reason: 'unclosed string or bracket' })
        continue
      }
      const parsed = parseExpressionChecked(stmt.tokens)
      if (parsed.problem !== undefined) {
        dropped.push({ line, id: stmt.id, reason: parsed.problem })
        continue
      }
      into.set(stmt.id, { id: stmt.id, expr: parsed.node, line })
      added += 1
    }
    for (const skip of skipped) dropped.push({ line: lineAt(base + (skip.start ?? 0)), reason: skip.reason })
    return added
  }

  function refreshCleaned(): void {
    const lastNl = buf.lastIndexOf('\n')
    if (lastNl >= rawCleanedEnd) {
      let pos = rawCleanedEnd
      while (pos <= lastNl) {
        const nl = buf.indexOf('\n', pos)
        cleanedPrefix += stripLineComment(buf.slice(pos, nl)) + '\n'
        pos = nl + 1
      }
      rawCleanedEnd = lastNl + 1
    }
    const tail = rawCleanedEnd < buf.length ? stripLineComment(buf.slice(rawCleanedEnd)) : ''
    cleaned = tail === '' ? cleanedPrefix : cleanedPrefix + tail
  }

  function advanceCompletedWatermark(nextEnd: number): void {
    for (let index = completedEnd; index < nextEnd; index += 1) {
      if (cleaned[index] === '\n') completedLine += 1
    }
    completedEnd = nextEnd
  }

  function scanNewCompleted(complete: boolean): number {
    let depth = 0
    let ternaryDepth = 0
    let inStr: false | '"' | "'" = false
    let esc = false
    let stmtStart = completedEnd

    for (let i = completedEnd; i < cleaned.length; i++) {
      const c = cleaned[i]
      const wasEscaped = esc
      esc = false
      if (inStr) {
        if (!wasEscaped && c === inStr) {
          inStr = false
          continue
        }
        if (c === '\n' && nextLineStartsStatement(cleaned, i + 1)) {
          inStr = false
        } else {
          if (!wasEscaped && c === '\\') esc = true
          continue
        }
      } else if (c === '"' || c === "'") {
        inStr = c
        continue
      }

      if (c === '(' || c === '[' || c === '{') depth++
      else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1)
      else if (c === '?' && depth === 0) ternaryDepth++
      else if (c === ':' && depth === 0 && ternaryDepth > 0) ternaryDepth--
      else if (c === '\n' && depth <= 0 && ternaryDepth <= 0) {
        let peek = i + 1
        while (
          peek < cleaned.length &&
          (cleaned[peek] === ' ' || cleaned[peek] === '\t' || cleaned[peek] === '\r' || cleaned[peek] === '\n')
        )
          peek++
        if (!complete && peek >= cleaned.length) {
          break
        }
        if (peek < cleaned.length && (cleaned[peek] === '?' || cleaned[peek] === ':')) {
          continue
        }
        const droppedBefore = completedDropped.length
        const added = addStatements(cleaned.slice(stmtStart, i), stmtStart, completed, completedDropped)
        if (added > 0 || completedDropped.length !== droppedBefore) completedVersion += 1
        stmtStart = i + 1
        advanceCompletedWatermark(i + 1)
      }
    }

    return stmtStart
  }

  function currentResult(complete = false): LangParse {
    refreshCleaned()
    const pendingStart = scanNewCompleted(complete)
    const statements = new Map(completed)
    const dropped = [...completedDropped]
    let incomplete = false

    const pendingText = cleaned.slice(pendingStart)
    if (pendingText.trim() !== '') {
      if (autoClose(pendingText).wasIncomplete) incomplete = true
      const before = dropped.length
      addStatements(pendingText, pendingStart, statements, dropped)
      for (let index = before; index < dropped.length; index += 1) {
        if (dropped[index].reason === 'unclosed string or bracket') incomplete = true
      }
    }

    return { statements, dropped, incomplete, count: statements.size }
  }

  function reset(): void {
    buf = ''
    rawCleanedEnd = 0
    cleanedPrefix = ''
    cleaned = ''
    completedEnd = 0
    completedLine = 1
    completedVersion += 1
    completed.clear()
    completedDropped = []
  }

  function stepStreaming(fullText: string, cachedVersion: number, cachedIncomplete: boolean, cachedPendingKey: string): StreamStep {
    if (fullText.length < buf.length || !fullText.startsWith(buf)) reset()
    buf = fullText
    refreshCleaned()
    const pendingStart = scanNewCompleted(false)
    const pendingText = cleaned.slice(pendingStart)
    const pendingTrimmed = pendingText.trim()
    if (pendingTrimmed === '') {
      if (completedVersion === cachedVersion && !cachedIncomplete && cachedPendingKey === '') return { unchanged: true }
      const statements = new Map(completed)
      return {
        unchanged: false,
        parse: { statements, dropped: [...completedDropped], incomplete: false, count: statements.size },
        cacheable: true,
        version: completedVersion,
        incomplete: false,
        pendingKey: '',
      }
    }
    const closed = autoClose(pendingText)
    if (closed.wasIncomplete && pendingText.indexOf('\n') === -1) {
      if (completedVersion === cachedVersion && cachedIncomplete && cachedPendingKey === '') return { unchanged: true }
      const statements = new Map(completed)
      return {
        unchanged: false,
        parse: { statements, dropped: [...completedDropped], incomplete: true, count: statements.size },
        cacheable: true,
        version: completedVersion,
        incomplete: true,
        pendingKey: '',
      }
    }
    if (completedVersion === cachedVersion && pendingTrimmed === cachedPendingKey) {
      return { unchanged: true }
    }
    const statements = new Map(completed)
    const dropped = [...completedDropped]
    let incomplete = closed.wasIncomplete
    const before = dropped.length
    const added = addStatements(pendingText, pendingStart, statements, dropped)
    for (let index = before; index < dropped.length; index += 1) {
      if (dropped[index].reason === 'unclosed string or bracket') incomplete = true
    }
    if (added === 0 && completedVersion === cachedVersion && incomplete === cachedIncomplete && cachedPendingKey === '') {
      return { unchanged: true }
    }
    return {
      unchanged: false,
      parse: { statements, dropped, incomplete, count: statements.size },
      cacheable: true,
      version: completedVersion,
      incomplete,
      pendingKey: added === 0 ? '' : pendingTrimmed,
    }
  }

  return {
    push(chunk, complete) {
      buf += chunk
      return currentResult(complete)
    },
    set(fullText, complete) {
      if (fullText.length < buf.length || !fullText.startsWith(buf)) reset()
      buf = fullText
      return currentResult(complete)
    },
    getResult: currentResult,
    stepStreaming,
  }
}
