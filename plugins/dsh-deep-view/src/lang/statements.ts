// Vendored from OpenUI Lang (https://github.com/thesysdev/openui), package
// @openuidev/lang-core@1.2.1 (commit 7802a6b2500f41f900fc60b530e7c9112227bf14),
// upstream path packages/lang-core/src/parser/statements.ts.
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
// Changes for Deep View: `split` also records the lines it skips so a final
// body can report them with a line number, and it ends a statement whose
// bracket is still open when the next line starts a new `name =` statement, so
// one unbalanced line never swallows the lines after it. `$name` statement ids
// are gone. Reformatted to the repository style.

import { T, type Token } from './tokens.ts'

export interface RawStmt {
  id: string
  /** Token type of the LHS identifier — used to classify statement kind */
  idTokenType: T
  tokens: Token[]
  /** Source offsets: `start` at the identifier, `end` at the newline (or end of input) closing the statement. */
  start?: number
  end?: number
}

/** A line `split` could not read as a statement, with the offset it starts at. */
export type SkippedLine = { start?: number; reason: string }

/**
 * Auto-close unclosed strings and brackets so that partial/streaming input
 * can be parsed without syntax errors.
 */
export function autoClose(input: string): { text: string; wasIncomplete: boolean } {
  const stack: string[] = []
  let inStr: false | '"' | "'" = false
  let esc = false

  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (esc) {
      esc = false
      continue
    }
    if (c === '\\' && inStr) {
      esc = true
      continue
    }
    if (inStr) {
      if (c === inStr) inStr = false
      continue
    }
    if (c === '"' || c === "'") {
      inStr = c
      continue
    }
    if (c === '(' || c === '[' || c === '{') stack.push(c)
    else if (c === ')' && stack[stack.length - 1] === '(') stack.pop()
    else if (c === ']' && stack[stack.length - 1] === '[') stack.pop()
    else if (c === '}' && stack[stack.length - 1] === '{') stack.pop()
  }

  const wasIncomplete = !!inStr || stack.length > 0
  if (!wasIncomplete) return { text: input, wasIncomplete: false }

  let out = input
  if (inStr) {
    if (esc) out += '\\'
    out += inStr // close with matching quote
  }
  for (let j = stack.length - 1; j >= 0; j--)
    out += stack[j] === '(' ? ')' : stack[j] === '[' ? ']' : '}'

  return { text: out, wasIncomplete: true }
}

/** True when the tokens at `index` open a statement: `name =`. */
function startsStatement(tokens: Token[], index: number): boolean {
  const head = tokens[index]
  if (!head || (head.t !== T.Ident && head.t !== T.Type)) return false
  return tokens[index + 1]?.t === T.Equals
}

/**
 * Splits the flat token stream into individual statements.
 *
 * Each statement has the form `identifier = expression`. Statements are
 * separated by newlines at depth 0 (newlines inside brackets are ignored).
 *
 * Invalid lines (no `=`, or no identifier) are skipped and, when `skipped` is
 * given, recorded with the reason and the offset they start at.
 */
export function split(tokens: Token[], skipped: SkippedLine[] = []): RawStmt[] {
  const stmts: RawStmt[] = []
  let pos = 0

  while (pos < tokens.length) {
    // Skip blank lines
    while (pos < tokens.length && tokens[pos].t === T.Newline) pos++
    if (pos >= tokens.length || tokens[pos].t === T.EOF) break

    // Expect: Ident|Type = expression
    const tok = tokens[pos]
    const start = tok.start
    if (tok.t !== T.Ident && tok.t !== T.Type) {
      const jsx = tok.t === T.Less && (tokens[pos + 1]?.t === T.Type || tokens[pos + 1]?.t === T.Ident)
      while (pos < tokens.length && tokens[pos].t !== T.Newline && tokens[pos].t !== T.EOF) pos++
      skipped.push({
        start,
        reason: jsx
          ? 'JSX/HTML tags are not valid in deepui-lang; use call syntax like root = Stack([Text("Hi")])'
          : 'expected a statement that starts with a name',
      })
      continue
    }
    const id = tok.v as string
    const idTokenType = tok.t
    pos++

    // Must be followed by `=`
    if (pos >= tokens.length || tokens[pos].t !== T.Equals) {
      while (pos < tokens.length && tokens[pos].t !== T.Newline && tokens[pos].t !== T.EOF) pos++
      skipped.push({ start, reason: `expected "=" after ${id}` })
      continue
    }
    pos++

    // Collect expression tokens until a depth-0 newline or EOF.
    // Track both bracket depth and ternary depth so that multiline
    // ternary expressions (condition on one line, ? ... : on the next)
    // are not incorrectly split into separate statements.
    const expr: Token[] = []
    let depth = 0
    let ternaryDepth = 0
    while (pos < tokens.length && tokens[pos].t !== T.EOF) {
      const tt = tokens[pos].t
      if (tt === T.Newline) {
        // Before breaking, look ahead past whitespace/newlines to see if
        // the next meaningful token is `?` or `:` — if so, the ternary
        // continues on the next line and we should NOT split here.
        let peek = pos + 1
        while (peek < tokens.length && tokens[peek].t === T.Newline) peek++
        const nextT = peek < tokens.length ? tokens[peek].t : T.EOF
        if (depth <= 0 && ternaryDepth <= 0) {
          if (nextT === T.Question || (nextT === T.Colon && ternaryDepth > 0)) {
            // Ternary continuation — skip the newline and keep collecting
            pos++
            continue
          }
          break // statement boundary
        }
        // Still inside a bracket: an unclosed one is a broken statement, so a
        // following `name =` line starts a new statement instead of being
        // swallowed. Any other continuation keeps collecting.
        if (startsStatement(tokens, peek)) break
        pos++
        continue
      }
      if (tt === T.LParen || tt === T.LBrack || tt === T.LBrace) depth++
      else if ((tt === T.RParen || tt === T.RBrack || tt === T.RBrace) && depth > 0) depth--
      // Track ternary ? and : at bracket depth 0 (colons inside {} are object key separators)
      else if (tt === T.Question && depth === 0) ternaryDepth++
      else if (tt === T.Colon && depth === 0 && ternaryDepth > 0) ternaryDepth--
      expr.push(tokens[pos++])
    }

    if (expr.length)
      stmts.push({
        id,
        idTokenType,
        tokens: expr,
        start,
        end: tokens[pos]?.start,
      })
    else skipped.push({ start, reason: `${id} = has no expression` })
  }

  return stmts
}
