// Vendored from OpenUI Lang (https://github.com/thesysdev/openui), package
// @openuidev/lang-core@1.2.1 (commit 7802a6b2500f41f900fc60b530e7c9112227bf14),
// upstream path packages/lang-core/src/parser/expressions.ts.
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
// Changes for Deep View: `StateRef`, `Assign`, `Member`, `Index` and `@` calls
// are removed; `**` and `^` are added with the same precedence the view formula
// interpreter uses (right-associative, tighter than unary minus); a lowercase
// identifier followed by `(` parses as a formula function call; and the parser
// reports the first syntax problem instead of only skipping it, so a final body
// can name the line. Reformatted to the repository style.

import type { ASTNode } from './ast.ts'
import { T, type Token } from './tokens.ts'

// ── Precedence levels ──────────────────────────────────────────────────────
const PREC_TERNARY = 1
const PREC_OR = 2
const PREC_AND = 3
const PREC_EQ = 4
const PREC_CMP = 5
const PREC_ADD = 6
const PREC_MUL = 7
const MAX_EXPR_DEPTH = 64

export type ParsedExpression = { node: ASTNode; problem?: string }

/** True for the two exponentiation tokens (`**` and `^`). */
const isPower = (tok: Token | undefined): boolean => tok?.t === T.Pow || tok?.t === T.Caret

const PUNCTUATION: Partial<Record<T, string>> = {
  [T.LParen]: '"("',
  [T.RParen]: '")"',
  [T.LBrack]: '"["',
  [T.RBrack]: '"]"',
  [T.LBrace]: '"{"',
  [T.RBrace]: '"}"',
  [T.Comma]: '","',
  [T.Colon]: '":"',
  [T.Equals]: '"="',
  [T.Dot]: '"."',
  [T.Plus]: '"+"',
  [T.Minus]: '"-"',
  [T.Star]: '"*"',
  [T.Slash]: '"/"',
  [T.Percent]: '"%"',
  [T.EqEq]: '"=="',
  [T.NotEq]: '"!="',
  [T.Greater]: '">"',
  [T.Less]: '"<"',
  [T.GreaterEq]: '">="',
  [T.LessEq]: '"<="',
  [T.And]: '"&&"',
  [T.Or]: '"||"',
  [T.Not]: '"!"',
  [T.Question]: '"?"',
  [T.Pow]: '"**"',
  [T.Caret]: '"^"',
}

function tokenText(tok: Token): string {
  if (tok.t === T.Newline || tok.t === T.EOF) return 'end of line'
  if (tok.t === T.Str) return JSON.stringify(tok.v)
  if (tok.t === T.Num) return String(tok.v)
  if (tok.t === T.Ident || tok.t === T.Type) return String(tok.v)
  if (tok.t === T.True) return 'true'
  if (tok.t === T.False) return 'false'
  if (tok.t === T.Null) return 'null'
  return PUNCTUATION[tok.t] ?? 'token'
}

/**
 * Parse a token array into an AST node using a Pratt (top-down operator
 * precedence) parser. Never throws: an unreadable statement comes back with
 * the first `problem` the caller can report.
 */
export function parseExpressionChecked(tokens: Token[]): ParsedExpression {
  let pos = 0
  let problem: string | undefined
  const fail = (message: string): void => {
    problem ??= message
  }

  const cur = (): Token => tokens[pos] ?? { t: T.EOF }
  const adv = (): Token => {
    const tok = cur()
    pos++
    return tok
  }

  // ── Infix precedence lookup ─────────────────────────────────────────────
  function getInfixPrec(tok: Token): number {
    switch (tok.t) {
      case T.Question:
        return PREC_TERNARY
      case T.Or:
        return PREC_OR
      case T.And:
        return PREC_AND
      case T.EqEq:
      case T.NotEq:
        return PREC_EQ
      case T.Greater:
      case T.Less:
      case T.GreaterEq:
      case T.LessEq:
        return PREC_CMP
      case T.Plus:
      case T.Minus:
        return PREC_ADD
      case T.Star:
      case T.Slash:
      case T.Percent:
        return PREC_MUL
      default:
        return 0
    }
  }

  let depth = 0
  // ── Main Pratt loop ─────────────────────────────────────────────────────
  function parseExpr(minPrec = 0): ASTNode {
    if (depth >= MAX_EXPR_DEPTH) {
      fail(`expression nesting exceeds limit of ${MAX_EXPR_DEPTH}`)
      pos = tokens.length
      return { k: 'Null' }
    }
    depth += 1
    try {
      let left = parsePrefix()
      while (getInfixPrec(cur()) > minPrec) {
        left = parseInfix(left)
      }
      return left
    } finally {
      depth -= 1
    }
  }

  // ── Prefix / atoms ─────────────────────────────────────────────────────
  function parsePrefix(): ASTNode {
    return parseUnary()
  }

  // Unary binds looser than exponentiation, as in the formula interpreter:
  // `-x ^ 2` is `-(x ^ 2)` while `2 ^ -3` still accepts a signed exponent.
  function parseUnary(): ASTNode {
    if (depth >= MAX_EXPR_DEPTH) {
      fail(`expression nesting exceeds limit of ${MAX_EXPR_DEPTH}`)
      pos = tokens.length
      return { k: 'Null' }
    }
    const tok = cur()
    if (tok.t === T.Not || tok.t === T.Minus || tok.t === T.Plus) {
      const op = tok.t === T.Not ? '!' : tok.t === T.Minus ? '-' : '+'
      adv()
      depth += 1
      try {
        return { k: 'UnaryOp', op, operand: parseUnary() }
      } finally {
        depth -= 1
      }
    }
    // The lexer folds a leading `-` into the number literal, so `-1 ** n` arrives
    // as a single token. In a unary position it still reads as `-(1 ** n)`, the
    // same as `-x ** n`; a parenthesised `(-1)` is followed by `)` here and
    // stays the base of the power.
    if (tok.t === T.Num && (tok.v as number) < 0 && isPower(tokens[pos + 1])) {
      const base = adv()
      const op = adv()
      const power: ASTNode = {
        k: 'BinOp',
        op: op.t === T.Pow ? '**' : '^',
        left: { k: 'Num', v: -(base.v as number) },
        right: parseUnary(),
      }
      return { k: 'UnaryOp', op: '-', operand: power }
    }
    return parsePower()
  }

  function parsePower(): ASTNode {
    const left = parsePrimary()
    const tok = cur()
    if (tok.t === T.Pow || tok.t === T.Caret) {
      adv()
      return { k: 'BinOp', op: tok.t === T.Pow ? '**' : '^', left, right: parseUnary() }
    }
    return left
  }

  function parsePrimary(): ASTNode {
    const tok = cur()

    // String literal
    if (tok.t === T.Str) {
      adv()
      return { k: 'Str', v: tok.v as string }
    }

    // Number literal
    if (tok.t === T.Num) {
      adv()
      return { k: 'Num', v: tok.v as number }
    }

    // Boolean literals
    if (tok.t === T.True) {
      adv()
      return { k: 'Bool', v: true }
    }
    if (tok.t === T.False) {
      adv()
      return { k: 'Bool', v: false }
    }

    // Null literal
    if (tok.t === T.Null) {
      adv()
      return { k: 'Null' }
    }

    // Array
    if (tok.t === T.LBrack) return parseArr()

    // Object
    if (tok.t === T.LBrace) return parseObj()

    // PascalCase — component call or reference
    if (tok.t === T.Type) {
      const name = tok.v as string
      if (tokens[pos + 1]?.t === T.LParen) return parseCall('Comp')
      adv()
      return { k: 'Ref', n: name }
    }

    // Lowercase identifier — formula function call or reference
    if (tok.t === T.Ident) {
      const name = tok.v as string
      if (tokens[pos + 1]?.t === T.LParen) return parseCall('Call')
      adv()
      return { k: 'Ref', n: name }
    }

    // Grouped expression
    if (tok.t === T.LParen) {
      adv() // skip (
      const inner = parseExpr(0)
      if (cur().t === T.RParen) adv()
      else fail('unclosed "("')
      return inner
    }

    // JSX/HTML tag in expression position (e.g. `root = <Stack>...</Stack>`)
    if (tok.t === T.Less && (tokens[pos + 1]?.t === T.Type || tokens[pos + 1]?.t === T.Ident)) {
      fail('JSX/HTML tags are not valid in deepui-lang; use call syntax like Stack([Text("Hi")])')
      adv()
      return { k: 'Null' }
    }

    // Unknown token — record it and keep going so one line never throws
    fail(`unexpected ${tokenText(tok)}`)
    adv()
    return { k: 'Null' }
  }

  // ── Infix / postfix ────────────────────────────────────────────────────
  function parseInfix(left: ASTNode): ASTNode {
    const tok = cur()

    // Arithmetic: + -
    if (tok.t === T.Plus) {
      adv()
      return { k: 'BinOp', op: '+', left, right: parseExpr(PREC_ADD) }
    }
    if (tok.t === T.Minus) {
      adv()
      return { k: 'BinOp', op: '-', left, right: parseExpr(PREC_ADD) }
    }

    // Arithmetic: * / %
    if (tok.t === T.Star) {
      adv()
      return { k: 'BinOp', op: '*', left, right: parseExpr(PREC_MUL) }
    }
    if (tok.t === T.Slash) {
      adv()
      return { k: 'BinOp', op: '/', left, right: parseExpr(PREC_MUL) }
    }
    if (tok.t === T.Percent) {
      adv()
      return { k: 'BinOp', op: '%', left, right: parseExpr(PREC_MUL) }
    }

    // Equality: == !=
    if (tok.t === T.EqEq) {
      adv()
      return { k: 'BinOp', op: '==', left, right: parseExpr(PREC_EQ) }
    }
    if (tok.t === T.NotEq) {
      adv()
      return { k: 'BinOp', op: '!=', left, right: parseExpr(PREC_EQ) }
    }

    // Comparison: > < >= <=
    if (tok.t === T.Greater) {
      adv()
      return { k: 'BinOp', op: '>', left, right: parseExpr(PREC_CMP) }
    }
    if (tok.t === T.Less) {
      adv()
      return { k: 'BinOp', op: '<', left, right: parseExpr(PREC_CMP) }
    }
    if (tok.t === T.GreaterEq) {
      adv()
      return { k: 'BinOp', op: '>=', left, right: parseExpr(PREC_CMP) }
    }
    if (tok.t === T.LessEq) {
      adv()
      return { k: 'BinOp', op: '<=', left, right: parseExpr(PREC_CMP) }
    }

    // Logical AND
    if (tok.t === T.And) {
      adv()
      return { k: 'BinOp', op: '&&', left, right: parseExpr(PREC_AND) }
    }

    // Logical OR
    if (tok.t === T.Or) {
      adv()
      return { k: 'BinOp', op: '||', left, right: parseExpr(PREC_OR) }
    }

    // Ternary: cond ? then : else (right-associative)
    if (tok.t === T.Question) {
      adv() // consume ?
      const then = parseExpr(0)
      if (cur().t === T.Colon) adv()
      else fail('expected ":" in the conditional expression')
      const els = parseExpr(0) // right-assoc: parse at lowest prec
      return { k: 'Ternary', cond: left, then, else: els }
    }

    // Fallback — should not be reached if getInfixPrec is correct
    return left
  }

  // ── Compound parsers ───────────────────────────────────────────────────

  /** Parse `Name(arg1, arg2, ...)` as a component call or a formula call. */
  function parseCall(kind: 'Comp' | 'Call'): ASTNode {
    const name = cur().v as string
    adv() // consume Name
    if (cur().t !== T.LParen) {
      fail(`expected "(" after ${name}`)
      return kind === 'Comp' ? { k: 'Comp', name, args: [] } : { k: 'Call', name, args: [] }
    }
    adv() // consume (
    const args: ASTNode[] = []
    while (cur().t !== T.RParen && cur().t !== T.EOF) {
      args.push(parseExpr(0))
      if (cur().t === T.Comma) {
        adv()
        continue
      }
      if (cur().t !== T.RParen) {
        fail(`unexpected ${tokenText(cur())}`)
        break
      }
    }
    if (cur().t === T.RParen) adv()
    else fail('unclosed "("')
    return kind === 'Comp' ? { k: 'Comp', name, args } : { k: 'Call', name, args }
  }

  /** Parse `[elem1, elem2, ...]` */
  function parseArr(): ASTNode {
    adv() // skip [
    const els: ASTNode[] = []
    while (cur().t !== T.RBrack && cur().t !== T.EOF) {
      els.push(parseExpr(0))
      if (cur().t === T.Comma) {
        adv()
        continue
      }
      if (cur().t !== T.RBrack) {
        fail(`unexpected ${tokenText(cur())}`)
        break
      }
    }
    if (cur().t === T.RBrack) adv()
    else fail('unclosed "["')
    return { k: 'Arr', els }
  }

  /** Parse `{ key: value, ... }` */
  function parseObj(): ASTNode {
    adv() // skip {
    const entries: [string, ASTNode][] = []
    while (cur().t !== T.RBrace && cur().t !== T.EOF) {
      const kt = cur()
      if (kt.t === T.Ident || kt.t === T.Str || kt.t === T.Type || kt.t === T.Num) {
        adv()
        const key = String(kt.v)
        if (cur().t === T.Colon) adv()
        else fail(`expected ":" after ${key}`)
        entries.push([key, parseExpr(0)])
      } else {
        fail(`unexpected ${tokenText(kt)} where an object key belongs`)
        adv()
        break
      }
      if (cur().t === T.Comma) {
        adv()
        continue
      }
      if (cur().t !== T.RBrace) {
        fail(`unexpected ${tokenText(cur())}`)
        break
      }
    }
    if (cur().t === T.RBrace) adv()
    else fail('unclosed "{"')
    return { k: 'Obj', entries }
  }

  const node = parseExpr(0)
  if (problem === undefined && pos < tokens.length) fail(`unexpected ${tokenText(cur())}`)
  return problem === undefined ? { node } : { node, problem }
}

/** Parse a token array into an AST node; unreadable input gives a Null-ish tree. */
export function parseExpression(tokens: Token[]): ASTNode {
  return parseExpressionChecked(tokens).node
}
