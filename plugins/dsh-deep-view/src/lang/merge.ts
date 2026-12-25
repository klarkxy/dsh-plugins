// Vendored from OpenUI Lang (https://github.com/thesysdev/openui), package
// @openuidev/lang-core@1.2.1 (commit 7802a6b2500f41f900fc60b530e7c9112227bf14),
// upstream path packages/lang-core/src/parser/merge.ts.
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
// Changes for Deep View: `stripFences` is not vendored — a tool argument is
// already a program, and `split` skips a fence line like any other line it
// cannot read; `RuntimeRef` and the `$state` keep-alive are gone with the
// syntax that produced them; `title` is seeded next to `root` because Deep
// View reads it as its own statement instead of through a reference; and a
// patch statement only deletes its name when it parses cleanly to `null`, so
// an unreadable line stays in the merged program and is reported with its
// line. `mergePatch` adds the patch-side check `mergeStatements` cannot
// report: a non-empty patch has to yield statements, and beside them no line
// may be dropped, so an unreadable name can never keep its old definition.
// Reformatted to the repository style.

import { compileFormula } from '../core/index.js'
import type { ASTNode } from './ast.ts'
import { walkAST } from './ast.ts'
import { parseExpressionChecked } from './expressions.ts'
import { tokenize } from './lexer.ts'
import { autoClose, split, type SkippedLine } from './statements.ts'

/** The statement Deep View reads on its own, next to `root`. */
const TITLE_ID = 'title'

interface ParsedStatement {
  id: string
  ast: ASTNode
  /** True when the statement reads cleanly as `null`, which deletes the name. */
  deletes: boolean
  /** Syntax or unclosed-delimiter problem on this statement, if any. */
  problem?: string
  start?: number
  raw: string
}

/** Split with the parser's own `split()` and keep each statement's source text. */
function parseStatements(input: string, skipped: SkippedLine[] = []): ParsedStatement[] {
  return split(tokenize(input), skipped).map(stmt => {
    const raw = input.slice(stmt.start ?? 0, stmt.end ?? input.length).trimEnd()
    const incomplete = autoClose(raw).wasIncomplete
    const parsed = parseExpressionChecked(stmt.tokens)
    const problem = incomplete ? 'unclosed string or bracket' : parsed.problem
    return {
      id: stmt.id,
      ast: parsed.node,
      deletes: problem === undefined && parsed.node.k === 'Null',
      ...(problem !== undefined ? { problem } : {}),
      start: stmt.start,
      raw,
    }
  })
}

/**
 * Recursively collect all Ref names (plus formula names inside Math curve strings and string `let` props) from an AST node.
 */
function collectRefs(node: ASTNode, out: Set<string>): void {
  const addFormula = (source: string) => {
    const compiled = compileFormula(source)
    if ('names' in compiled && Array.isArray(compiled.names)) {
      for (const name of compiled.names) out.add(name)
    }
  }
  walkAST(node, current => {
    if (current.k === 'Ref') out.add(current.n)
    else if (current.k === 'Obj') {
      for (const [key, value] of current.entries) {
        if ((key === 'expression' || key === 'x' || key === 'y') && value.k === 'Str') addFormula(value.v)
        else if (key === 'let' && value.k === 'Obj') {
          for (const [, entry] of value.entries) {
            if (entry.k === 'Str') addFormula(entry.v)
          }
        }
      }
    }
  })
}

/**
 * Remove statements unreachable from the roots (garbage collection).
 * Walks the AST graph from each root, collecting all referenced statement IDs.
 */
function gcUnreachable(
  order: string[],
  merged: Map<string, string>,
  asts: Map<string, ASTNode>,
  roots: readonly string[],
): void {
  // BFS from every root to find all reachable statements
  const reachable = new Set<string>()
  const queue: string[] = []
  for (const root of roots) {
    if (!asts.has(root) || reachable.has(root)) continue
    reachable.add(root)
    queue.push(root)
  }
  if (queue.length === 0) return // no root → can't GC

  while (queue.length > 0) {
    const id = queue.pop()!
    const ast = asts.get(id)
    if (!ast) continue

    const refs = new Set<string>()
    collectRefs(ast, refs)

    for (const ref of refs) {
      if (!reachable.has(ref) && asts.has(ref)) {
        reachable.add(ref)
        queue.push(ref)
      }
    }
  }

  // Remove unreachable statements
  for (const id of [...order]) {
    if (reachable.has(id)) continue
    merged.delete(id)
    order.splice(order.indexOf(id), 1)
  }
}

/**
 * Merge an existing program with a patch (partial update).
 * Patch statements override existing ones by name.
 * Unreachable statements are automatically garbage-collected.
 * Returns the merged program as a string.
 */
export function mergeStatements(existing: string, patch: string, rootId = 'root'): string {
  const existingStmts = parseStatements(existing)
  const patchStmts = parseStatements(patch)

  if (!existingStmts.length) {
    return patchStmts.map(stmt => stmt.raw).join('\n')
  }
  if (!patchStmts.length) return existing

  // Merge: patch statements override existing by name
  const merged = new Map<string, string>()
  const asts = new Map<string, ASTNode>()
  const order: string[] = []

  for (const stmt of existingStmts) {
    if (!merged.has(stmt.id)) order.push(stmt.id)
    merged.set(stmt.id, stmt.raw)
    asts.set(stmt.id, stmt.ast)
  }

  for (const stmt of patchStmts) {
    if (stmt.deletes) {
      // `name = null` in a patch means "delete this statement"
      merged.delete(stmt.id)
      asts.delete(stmt.id)
      const index = order.indexOf(stmt.id)
      if (index !== -1) order.splice(index, 1)
      continue
    }
    if (!merged.has(stmt.id)) {
      order.push(stmt.id)
    }
    merged.set(stmt.id, stmt.raw)
    asts.set(stmt.id, stmt.ast)
  }

  // GC: remove statements unreachable from root, title, or top-level State() declarations
  const stateRoots: string[] = []
  for (const [id, ast] of asts) {
    if (ast.k === 'Comp' && ast.name === 'State') stateRoots.push(id)
  }
  gcUnreachable(order, merged, asts, [rootId, TITLE_ID, ...stateRoots])

  return order
    .filter(id => merged.has(id))
    .map(id => merged.get(id)!)
    .join('\n')
}

/** A merged program, or the line of the patch that cannot be merged. */
export type MergeResult = { source: string } | { error: string }

/** 1-based line of `offset` in `input`. */
function lineAt(input: string, offset: number | undefined): number {
  if (offset === undefined) return 1
  let line = 1
  for (let index = 0; index < offset && index < input.length; index += 1) {
    if (input[index] === '\n') line += 1
  }
  return line
}

/** True when the line holding `offset` is a fence line wrapping the patch. */
function isFenceLine(input: string, offset: number | undefined): boolean {
  if (offset === undefined) return false
  const lineStart = input.lastIndexOf('\n', Math.max(0, offset - 1)) + 1
  return input.slice(lineStart).trimStart().startsWith('`')
}

/**
 * Merge a patch into an existing program and refuse one a statement merge
 * cannot read. A line `split` drops never reaches the statement table, so its
 * name would silently keep its old definition: a non-empty patch therefore has
 * to yield at least one statement, and beside its statements no line may be
 * dropped. Only a fence line wrapping a patch that does parse stays ignorable.
 */
export function mergePatch(existing: string, patch: string, rootId = 'root'): MergeResult {
  const skipped: SkippedLine[] = []
  const patchStmts = parseStatements(patch, skipped)
  if (patchStmts.length === 0 && patch.trim() !== '') {
    const first = skipped[0]
    if (first !== undefined) return { error: `${first.reason} (line ${lineAt(patch, first.start)})` }
    const index = patch.split('\n').findIndex(line => line.trim() !== '')
    return { error: `expected at least one "name = expression" statement (line ${index === -1 ? 1 : index + 1})` }
  }
  const dropped = skipped.find(line => !isFenceLine(patch, line.start))
  if (dropped !== undefined) return { error: `${dropped.reason} (line ${lineAt(patch, dropped.start)})` }
  // `title` is not referenced by `root`, so a broken `title` patch would be dropped silently and wipe the card title.
  const brokenTitle = patchStmts.find(stmt => stmt.id === TITLE_ID && stmt.problem !== undefined)
  if (brokenTitle !== undefined) return { error: `title: ${brokenTitle.problem} (line ${lineAt(patch, brokenTitle.start)})` }
  return { source: mergeStatements(existing, patch, rootId) }
}

/** True when the patch itself rewrites or deletes the `title` statement. */
export function patchRewritesTitle(patch: string): boolean {
  return parseStatements(patch).some(stmt => stmt.id === TITLE_ID)
}

/** The program with its `title` statement set to the heading a card actually showed. */
export function withTitleStatement(source: string, title: string): string {
  const statement = `${TITLE_ID} = ${JSON.stringify(title)}`
  const parsed = parseStatements(source)
  const rows = parsed.map(stmt => (stmt.id === TITLE_ID ? statement : stmt.raw))
  return parsed.some(stmt => stmt.id === TITLE_ID) ? rows.join('\n') : [statement, ...rows].join('\n')
}
