// Vendored from OpenUI Lang (https://github.com/thesysdev/openui), package
// @openuidev/lang-core@1.2.1 (commit 7802a6b2500f41f900fc60b530e7c9112227bf14),
// upstream path packages/lang-core/src/parser/tokens.ts.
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
// Changes for Deep View: `$state` (StateVar) and `@Builtin` (BuiltinCall) are
// gone, `**` (Pow) and `^` (Caret) are added, and `T` is a plain const object
// instead of a `const enum` so bundlers and vitest need no inlining.

/** Token type discriminant for the deepui-lang lexer. */
export const T = {
  Newline: 0,
  LParen: 1, // (
  RParen: 2, // )
  LBrack: 3, // [
  RBrack: 4, // ]
  LBrace: 5, // {
  RBrace: 6, // }
  Comma: 7, // ,
  Colon: 8, // :
  Equals: 9, // =
  True: 10,
  False: 11,
  Null: 12,
  EOF: 13,
  Str: 14, // carries string value
  Num: 15, // carries numeric value
  Ident: 16, // lowercase identifier — a reference or a formula function name
  Type: 17, // PascalCase identifier — a component name or a reference
  Dot: 18, // .
  Plus: 19, // +
  Minus: 20, // -
  Star: 21, // *
  Slash: 22, // /
  Percent: 23, // %
  EqEq: 24, // ==
  NotEq: 25, // !=
  Greater: 26, // >
  Less: 27, // <
  GreaterEq: 28, // >=
  LessEq: 29, // <=
  And: 30, // &&
  Or: 31, // ||
  Not: 32, // !
  Question: 33, // ?
  Pow: 34, // **
  Caret: 35, // ^
} as const

export type T = (typeof T)[keyof typeof T]

export type Token = {
  t: T
  v?: string | number
  /** Source offset of the token's first character. */
  start?: number
}
