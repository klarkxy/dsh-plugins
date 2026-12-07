// Vendored from OpenUI Lang (https://github.com/thesysdev/openui), package
// @openuidev/lang-core@1.2.1 (commit 7802a6b2500f41f900fc60b530e7c9112227bf14),
// upstream path packages/lang-core/src/parser/ast.ts.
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
// Changes for Deep View: only the nodes a view needs are kept. Runtime nodes
// (StateRef, RuntimeRef, Member, Index, Assign) and the typed statement model
// are dropped; `Call` is added for a lowercase formula function call.

/**
 * Every value that can appear in a deepui-lang expression. The `k` field is the
 * discriminant.
 *
 * - `Comp`     — a component call: `Metric("Total", 42)`
 * - `Call`     — a formula function call: `round(a / b, 2)`
 * - `Str`      — a string literal
 * - `Num`      — a number literal
 * - `Bool`     — `true` or `false`
 * - `Null`     — the null literal
 * - `Arr`      — an array: `[a, b, c]`
 * - `Obj`      — an object: `{ key: value }`
 * - `Ref`      — a reference to another statement: `quantity`
 * - `Ph`       — a placeholder for an unresolvable reference
 * - `BinOp`    — a binary operation: `a + b`, `x == y`, `a ** 2`
 * - `UnaryOp`  — a unary operation: `!flag`
 * - `Ternary`  — a conditional expression: `cond ? a : b`
 */
export type ASTNode =
  | { k: 'Comp'; name: string; args: ASTNode[] }
  | { k: 'Call'; name: string; args: ASTNode[] }
  | { k: 'Str'; v: string }
  | { k: 'Num'; v: number }
  | { k: 'Bool'; v: boolean }
  | { k: 'Null' }
  | { k: 'Arr'; els: ASTNode[] }
  | { k: 'Obj'; entries: [string, ASTNode][] }
  | { k: 'Ref'; n: string }
  | { k: 'Ph'; n: string }
  | { k: 'BinOp'; op: string; left: ASTNode; right: ASTNode }
  | { k: 'UnaryOp'; op: string; operand: ASTNode }
  | { k: 'Ternary'; cond: ASTNode; then: ASTNode; else: ASTNode }

export type CompNode = Extract<ASTNode, { k: 'Comp' }>
export type ObjNode = Extract<ASTNode, { k: 'Obj' }>
export type ArrNode = Extract<ASTNode, { k: 'Arr' }>

/** Visit `node` and every node below it, parents first (iterative so deep ASTs cannot overflow the stack). */
export function walkAST(node: ASTNode, visit: (node: ASTNode) => void): void {
  const stack: ASTNode[] = [node]
  while (stack.length > 0) {
    const current = stack.pop()!
    visit(current)
    switch (current.k) {
      case 'Comp':
      case 'Call':
        for (let i = current.args.length - 1; i >= 0; i -= 1) stack.push(current.args[i]!)
        break
      case 'Arr':
        for (let i = current.els.length - 1; i >= 0; i -= 1) stack.push(current.els[i]!)
        break
      case 'Obj':
        for (let i = current.entries.length - 1; i >= 0; i -= 1) stack.push(current.entries[i]![1])
        break
      case 'BinOp':
        stack.push(current.right, current.left)
        break
      case 'UnaryOp':
        stack.push(current.operand)
        break
      case 'Ternary':
        stack.push(current.else, current.then, current.cond)
        break
    }
  }
}

const MAX_LITERAL_DEPTH = 64

/** `{k:"Arr", els:[Num 1]}` -> `{v:[1]}`; a Ref or a call gives `undefined`. */
export function literalValue(node: ASTNode, depth = 0): { v: unknown } | undefined {
  if (depth > MAX_LITERAL_DEPTH) return undefined
  switch (node.k) {
    case 'Str':
    case 'Num':
    case 'Bool':
      return { v: node.v }
    case 'Null':
      return { v: null }
    case 'Arr': {
      const v: unknown[] = []
      for (const element of node.els) {
        const literal = literalValue(element, depth + 1)
        if (!literal) return undefined
        v.push(literal.v)
      }
      return { v }
    }
    case 'Obj': {
      const v: Record<string, unknown> = {}
      for (const [key, entry] of node.entries) {
        const literal = literalValue(entry, depth + 1)
        if (!literal) return undefined
        Object.defineProperty(v, key, { value: literal.v, writable: true, enumerable: true, configurable: true })
      }
      return { v }
    }
    default:
      return undefined
  }
}
