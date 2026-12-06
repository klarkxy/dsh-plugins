// Vendored from OpenUI Lang (https://github.com/thesysdev/openui), package
// @openuidev/lang-core@1.2.1 (commit 7802a6b2500f41f900fc60b530e7c9112227bf14),
// upstream path packages/lang-core/src/parser/lexer.ts.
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
// Changes for Deep View: `$state` and `@Builtin` are no longer lexed (their
// characters are skipped like any other unknown character), `**` and `^` are
// lexed, and every token carries its source offset so a dropped line can be
// reported with its line number. Reformatted to the repository style.

import { T, type Token } from './tokens.ts'

const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y

/**
 * End offset of a number literal starting at `from`, or -1 when there is none.
 * The rule is the one `src/core/formula.js` uses, so a number a view formula
 * accepts is a number here too: `10.` and `.5` are literals, and an exponent
 * belongs to the number only when digits follow it (`1e` is `1` then `e`).
 */
function numberEnd(src: string, from: number): number {
  NUMBER.lastIndex = from
  const match = NUMBER.exec(src)
  return match === null ? -1 : from + match[0].length
}

/**
 * Tokenize a deepui-lang source string into a flat token array. Newlines are
 * significant; horizontal whitespace is not.
 */
export function tokenize(src: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  const n = src.length

  while (i < n) {
    // Skip horizontal whitespace (not newlines — they're significant)
    while (i < n && (src[i] === ' ' || src[i] === '\t' || src[i] === '\r')) i++
    if (i >= n) break

    const c = src[i]

    // ── Newline ────────────────────────────────────────────────────────
    if (c === '\n') {
      tokens.push({ t: T.Newline, start: i })
      i++
      continue
    }

    // ── Single-character punctuation (brackets, comma, colon) ─────────
    if (c === '(') { tokens.push({ t: T.LParen, start: i }); i++; continue }
    if (c === ')') { tokens.push({ t: T.RParen, start: i }); i++; continue }
    if (c === '[') { tokens.push({ t: T.LBrack, start: i }); i++; continue }
    if (c === ']') { tokens.push({ t: T.RBrack, start: i }); i++; continue }
    if (c === '{') { tokens.push({ t: T.LBrace, start: i }); i++; continue }
    if (c === '}') { tokens.push({ t: T.RBrace, start: i }); i++; continue }
    if (c === ',') { tokens.push({ t: T.Comma, start: i }); i++; continue }
    if (c === ':') { tokens.push({ t: T.Colon, start: i }); i++; continue }

    // ── Equals / EqEq ─────────────────────────────────────────────────
    if (c === '=') {
      if (i + 1 < n && src[i + 1] === '=') { tokens.push({ t: T.EqEq, start: i }); i += 2 }
      else { tokens.push({ t: T.Equals, start: i }); i++ }
      continue
    }

    // ── Not / NotEq ───────────────────────────────────────────────────
    if (c === '!') {
      if (i + 1 < n && src[i + 1] === '=') { tokens.push({ t: T.NotEq, start: i }); i += 2 }
      else { tokens.push({ t: T.Not, start: i }); i++ }
      continue
    }

    // ── Greater / GreaterEq ───────────────────────────────────────────
    if (c === '>') {
      if (i + 1 < n && src[i + 1] === '=') { tokens.push({ t: T.GreaterEq, start: i }); i += 2 }
      else { tokens.push({ t: T.Greater, start: i }); i++ }
      continue
    }

    // ── Less / LessEq ────────────────────────────────────────────────
    if (c === '<') {
      if (i + 1 < n && src[i + 1] === '=') { tokens.push({ t: T.LessEq, start: i }); i += 2 }
      else { tokens.push({ t: T.Less, start: i }); i++ }
      continue
    }

    // ── And (&&) ──────────────────────────────────────────────────────
    // A lone `&` is not an operator: the formula lexer rejects it, so it is
    // skipped like any other unknown character and the line fails to parse.
    if (c === '&') {
      if (i + 1 < n && src[i + 1] === '&') { tokens.push({ t: T.And, start: i }); i += 2 } else i++
      continue
    }

    // ── Or (||) ───────────────────────────────────────────────────────
    if (c === '|') {
      if (i + 1 < n && src[i + 1] === '|') { tokens.push({ t: T.Or, start: i }); i += 2 } else i++
      continue
    }

    // ── Dot (a dot that starts a number belongs to the number) ───────
    if (c === '.' && numberEnd(src, i) < 0) { tokens.push({ t: T.Dot, start: i }); i++; continue }

    // ── Question ──────────────────────────────────────────────────────
    if (c === '?') { tokens.push({ t: T.Question, start: i }); i++; continue }

    // ── Plus ──────────────────────────────────────────────────────────
    if (c === '+') { tokens.push({ t: T.Plus, start: i }); i++; continue }

    // ── Star / Pow (**) ───────────────────────────────────────────────
    if (c === '*') {
      if (i + 1 < n && src[i + 1] === '*') { tokens.push({ t: T.Pow, start: i }); i += 2 }
      else { tokens.push({ t: T.Star, start: i }); i++ }
      continue
    }

    // ── Caret (^) ─────────────────────────────────────────────────────
    if (c === '^') { tokens.push({ t: T.Caret, start: i }); i++; continue }

    // ── Line comment: // or # to the end of the line ─────────────────
    if (c === '#' || (c === '/' && src[i + 1] === '/')) {
      while (i < n && src[i] !== '\n') i++
      continue
    }

    // ── Slash ─────────────────────────────────────────────────────────
    if (c === '/') { tokens.push({ t: T.Slash, start: i }); i++; continue }

    // ── Percent ───────────────────────────────────────────────────────
    if (c === '%') { tokens.push({ t: T.Percent, start: i }); i++; continue }

    // ── String literal: "..." ─────────────────────────────────────────
    if (c === '"') {
      const start = i
      i++ // skip opening quote
      let isClosed = false
      // Fast-forward to the closing quote, respecting escapes. An unclosed
      // string stops at the end of its line: a missing quote must not swallow
      // the newline and the statements after it, so the newline is left for
      // the Newline token and `split` can cut at the next `name =`.
      while (i < n) {
        if (src[i] === '\n') break
        if (src[i] === '\\') {
          // A backslash before the newline does not extend the line either.
          if (i + 1 < n && src[i + 1] === '\n') break
          i += 2 // skip backslash and the escaped character
        } else if (src[i] === '"') {
          i++ // include the closing quote
          isClosed = true
          break
        } else {
          i++
        }
      }
      const rawString = src.slice(start, i)
      try {
        // Let JavaScript's native JSON parser handle all unescaping.
        // An incomplete (streaming) string gets a closing quote so what has
        // arrived so far still lexes.
        const validJsonString = isClosed ? rawString : rawString + '"'
        tokens.push({ t: T.Str, v: JSON.parse(validJsonString), start })
      } catch {
        // Fallback when JSON.parse fails (a malformed escape mid-stream):
        // keep the raw text so a streaming line never throws.
        const stripped = rawString.replace(/^"|"$/g, '')
        tokens.push({ t: T.Str, v: stripped, start })
      }
      continue
    }

    // ── String literal: '...' (single quotes) ────────────────────────
    if (c === "'") {
      const start = i
      i++ // skip opening quote
      let result = ''
      // As with the double quote: the string ends at an unescaped newline.
      while (i < n) {
        if (src[i] === '\n') break
        if (src[i] === '\\') {
          if (i + 1 < n && src[i + 1] === '\n') break
          i++ // skip backslash
          if (i < n) {
            const esc = src[i]
            if (esc === "'") result += "'"
            else if (esc === '\\') result += '\\'
            else if (esc === 'n') result += '\n'
            else if (esc === 't') result += '\t'
            else result += esc // pass through other escaped chars
            i++
          }
        } else if (src[i] === "'") {
          i++ // skip closing quote
          break
        } else {
          result += src[i]
          i++
        }
      }
      tokens.push({ t: T.Str, v: result, start })
      continue
    }

    // ── Minus: negative number literal or subtraction operator ────────
    if (c === '-') {
      const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null
      const afterValue =
        prev != null &&
        (prev.t === T.Num ||
          prev.t === T.Str ||
          prev.t === T.Ident ||
          prev.t === T.Type ||
          prev.t === T.RParen ||
          prev.t === T.RBrack ||
          prev.t === T.True ||
          prev.t === T.False ||
          prev.t === T.Null)

      if (!afterValue && numberEnd(src, i + 1) >= 0) {
        // Negative number literal — fall through to number parsing below
      } else {
        // Binary subtraction operator (or unary minus handled by the parser)
        tokens.push({ t: T.Minus, start: i })
        i++
        continue
      }
    }

    // ── Number literal: 42, -3, 1.5, .5, 10., 1e10 ──────────────────
    const start = i
    const end = numberEnd(src, c === '-' ? i + 1 : i)
    if (end >= 0) {
      i = end
      const value = +src.slice(start, end)
      // A literal that overflows to Infinity is not a number a view can hold:
      // emit no Num token, so the line is dropped instead of showing NaN.
      if (Number.isFinite(value)) tokens.push({ t: T.Num, v: value, start })
      continue
    }

    // ── Keyword or identifier ─────────────────────────────────────────
    const isAlpha = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_'
    if (isAlpha) {
      const start = i
      while (
        i < n &&
        ((src[i] >= 'a' && src[i] <= 'z') ||
          (src[i] >= 'A' && src[i] <= 'Z') ||
          (src[i] >= '0' && src[i] <= '9') ||
          src[i] === '_')
      )
        i++
      const word = src.slice(start, i)
      if (word === 'true') { tokens.push({ t: T.True, start }); continue }
      if (word === 'false') { tokens.push({ t: T.False, start }); continue }
      if (word === 'null') { tokens.push({ t: T.Null, start }); continue }
      // PascalCase → component type name; lowercase → variable reference
      const kind = c >= 'A' && c <= 'Z' ? T.Type : T.Ident
      tokens.push({ t: kind, v: word, start })
      continue
    }

    i++ // skip any other character (e.g. emojis)
  }

  tokens.push({ t: T.EOF, start: n })
  return tokens
}
