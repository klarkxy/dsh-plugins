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

export interface StreamParser {
  /** Feed the next chunk and get the latest parse. Pass `complete` once the stream has ended. */
  push(chunk: string, complete?: boolean): LangParse
  /** Set the full text — the cache is kept when the text only grew, and reset otherwise. */
  set(fullText: string, complete?: boolean): LangParse
  /** Get the latest parse without consuming new data. */
  getResult(complete?: boolean): LangParse
}

/** Strip // and # line comments outside of strings (handles both " and ' delimiters). */
function stripComments(input: string): string {
  return input
    .split('\n')
    .map(line => {
      // Strings in deepui-lang never span lines, so an unclosed quote on one
      // line must not invert quote parity on later lines (e.g. `https://`).
      let inStr: false | '"' | "'" = false
      for (let i = 0; i < line.length; i++) {
        const c = line[i]
        if (inStr) {
          if (c === '\\' && i + 1 < line.length) {
            i++ // skip escaped char
            continue
          }
          if (c === inStr) inStr = false
          continue
        }
        if (c === '"' || c === "'") {
          inStr = c
          continue
        }
        // // style comments
        if (c === '/' && line[i + 1] === '/') {
          return line.substring(0, i).trimEnd()
        }
        // # style comments (Python/YAML style — LLMs sometimes use these)
        if (c === '#') {
          return line.substring(0, i).trimEnd()
        }
      }
      return line
    })
    .join('\n')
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
  let buf = '' // raw accumulated input (kept for set() diffing)
  // Preprocessed view of `buf` (comments stripped, same as preprocess()).
  // The completed-statement scan runs over THIS, never the raw buffer.
  let cleaned = ''
  let completedEnd = 0 // watermark: how far into `cleaned` is already completed
  const completed = new Map<string, LangStatement>()
  let completedDropped: LangDropped[] = []

  function lineAt(offset: number): number {
    let line = 1
    for (let index = 0; index < offset && index < cleaned.length; index += 1) {
      if (cleaned[index] === '\n') line += 1
    }
    return line
  }

  /** Read every statement in `text` (a slice of `cleaned` starting at `base`). */
  function addStatements(text: string, base: number, into: Map<string, LangStatement>, dropped: LangDropped[]): void {
    if (text.trim() === '') return
    const skipped: SkippedLine[] = []
    for (const stmt of split(tokenize(text), skipped)) {
      const line = lineAt(base + (stmt.start ?? 0))
      const source = text.slice(stmt.start ?? 0, stmt.end ?? text.length)
      // A statement that still needs closing is either broken or still being
      // written; either way it is dropped rather than half-rendered.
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
    }
    for (const skip of skipped) dropped.push({ line: lineAt(base + (skip.start ?? 0)), reason: skip.reason })
  }

  // Recompute `cleaned` from `buf`. If the already-completed prefix is no longer
  // a prefix of the new cleaned text the watermark + cache are stale, so reset
  // and re-scan. When the prefix is stable (the common streaming case) the cache
  // is kept.
  function refreshCleaned(): void {
    const next = preprocess(buf)
    if (!next.startsWith(cleaned.slice(0, completedEnd))) {
      completedEnd = 0
      completed.clear()
      completedDropped = []
    }
    cleaned = next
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
        // An unclosed quote must not swallow the statements after it: cut the
        // string at a newline whose next non-empty line starts `name =`, the
        // same recovery an unclosed bracket already gets, and let the newline
        // below end the statement.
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
      // Track ternary ? and : at bracket depth 0 (colons inside {} are object key separators)
      else if (c === '?' && depth === 0) ternaryDepth++
      else if (c === ':' && depth === 0 && ternaryDepth > 0) ternaryDepth--
      else if (c === '\n' && depth <= 0 && ternaryDepth <= 0) {
        // Before splitting, look ahead past whitespace to see if the next
        // meaningful character is `?` or `:` — ternary continuation.
        let peek = i + 1
        while (
          peek < cleaned.length &&
          (cleaned[peek] === ' ' || cleaned[peek] === '\t' || cleaned[peek] === '\r' || cleaned[peek] === '\n')
        )
          peek++
        // While streaming, do not lock the watermark at a trailing newline with
        // nothing after it yet: the next chunk may begin with `?` or `:`.
        if (!complete && peek >= cleaned.length) {
          break
        }
        if (peek < cleaned.length && (cleaned[peek] === '?' || cleaned[peek] === ':')) {
          continue // ternary continuation — don't split
        }
        // Depth-0 newline = end of a statement
        addStatements(cleaned.slice(stmtStart, i), stmtStart, completed, completedDropped)
        stmtStart = i + 1 // next statement begins after this newline
        completedEnd = i + 1 // advance the "already processed" watermark
      }
    }

    return stmtStart // start of the current pending (incomplete) statement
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
      // The tail is the line still being written: dropping it must keep the
      // result partial so a streaming card never flashes a finished state.
      for (let index = before; index < dropped.length; index += 1) {
        if (dropped[index].reason === 'unclosed string or bracket') incomplete = true
      }
    }

    return { statements, dropped, incomplete, count: statements.size }
  }

  function reset(): void {
    buf = ''
    cleaned = ''
    completedEnd = 0
    completed.clear()
    completedDropped = []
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
  }
}
