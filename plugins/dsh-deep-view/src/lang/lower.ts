// Lowers a parsed deepui-lang program onto the ViewNode tree the existing
// validator, renderer and answer channel already read. Nothing here changes how
// a view is checked or drawn: the DSL only decides which JSON a fence body
// means.
//
// Rules, in the order the issue states them:
//  1. a component-call statement becomes a component node, and an input or
//     answer component without an explicit `id` takes the statement name;
//  2. a statement that references a literal statement inlines that literal;
//  3. a non-literal expression statement becomes a `let` name on the root
//     layout, wrapping a non-layout root in a `stack`;
//  4. an expression in a property position becomes `{ "=": "<formula>" }`;
//  5. a component reference in a child or array position is inlined once —
//     reusing it, or a cycle, is an error; data (a list, an object, a
//     `Series` / `Step` / `Col` item) may be reused and only a cycle is an error;
//  6. `Edge(a, b)` resolves its references to node ids;
//  7. an unresolved name is an error in a final body and is omitted while
//     streaming, where it also keeps its slot as a client-only skeleton
//     (see skeleton.ts); an unresolved root leaves the result partial;
//  8. a statement nothing reaches is ignored.

import {
  ANSWER_TYPES, compileFormula, DSL_COMPONENTS, FORMULA_FUNCTIONS, INPUT_SET, isName, MATH_CONSTANTS,
  REQUIRED_PROPS, SKELETON_SHAPES,
} from '../core/index.js'
import type { Scalar } from '../contracts.ts'
import { literalValue, walkAST, type ArrNode, type ASTNode, type CompNode, type ObjNode } from './ast.ts'
import { printFormula } from './formula-print.ts'
import type { LangDropped, LangParse, LangStatement } from './parser.ts'
import type { LangSkeleton, SkeletonShape } from './skeleton.ts'

/** A problem the DSL compiler itself reports; `line` is 1-based in the fence body. */
export type LangProblem = { line: number; message: string }

export type LoweredLang = {
  /** The lowered view, or `undefined` while `root` cannot be resolved. */
  view?: unknown
  title?: string
  errors: LangProblem[]
  unresolved: string[]
  dropped: LangDropped[]
  incomplete: boolean
  /** Slots a streaming body has not filled yet; always empty for a final body. */
  skeletons: LangSkeleton[]
}

/** PascalCase call -> view component and its positional parameters (derived from core registry). */
const COMPONENTS = DSL_COMPONENTS

/** Item constructors used inside an array property. */
const ITEMS: Record<string, readonly string[]> = {
  Step: ['label', 'status', 'detail', 'time'],
  Source: ['label', 'url'],
  Col: ['key', 'label', 'format', 'currency'],
  Series: ['name', 'values', 'type'],
  Node: ['label', 'detail', 'tone'],
  Edge: ['source', 'target', 'label'],
  Option: ['label', 'value'],
}

/** Item constructors whose `id` comes from the statement name. */
const ID_ITEMS = new Set(['Node'])

/** Components whose `id` a formula or an answer can read. */
const ID_TYPES = new Set([...INPUT_SET, ...ANSWER_TYPES])

/** The `kind` a chart call declares, positionally or in its trailing props. */
function chartKindOf(parse: LangParse, call: CompNode): string | undefined {
  const { positional, named } = splitArgs(parse, call.args)
  const entry = named.find(([key]) => key === 'kind')
  const literal = literalOf(parse, entry === undefined ? positional[0] : entry[1])
  return typeof literal?.v === 'string' ? literal.v.trim().toLowerCase() : undefined
}

/**
 * A chart publishes its selection only when it is a scatter plot, so only a
 * scatter chart takes its id from the statement name. Naming every chart would
 * collide with another component's id and let a formula read a bar chart as a
 * value instead of rejecting the reference.
 */
function isIdComponent(parse: LangParse, call: CompNode): boolean {
  const type = COMPONENTS[call.name]?.type
  if (type === undefined) return false
  if (ID_TYPES.has(type)) return true
  return type === 'chart' && chartKindOf(parse, call) === 'scatter'
}

/** Keys that must never reach an object literal the validator reads. */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const RESERVED_NAMES = new Set(['true', 'false'])
const isScalarValue = (value: unknown): value is Scalar =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))

const COMPONENT_HINTS: Readonly<Record<string, string>> = {
  button: 'Action (local state) or Submit (reply)',
  btn: 'Action (local state) or Submit (reply)',
  card: 'Stack',
  box: 'Stack',
  panel: 'Stack',
  vstack: 'Stack',
  column: 'Stack',
  container: 'Stack',
  section: 'Stack',
  hstack: 'Row',
  grid: 'Row',
  flex: 'Row',
  columns: 'Row',
  alert: 'Callout',
  banner: 'Callout',
  notice: 'Callout',
  note: 'Callout',
  select: 'Choice',
  dropdown: 'Choice',
  radio: 'Choice',
  segmented: 'Choice',
  switch: 'Toggle',
  checkbox: 'Toggle',
  textinput: 'Input',
  textfield: 'Input',
  textarea: 'Input',
  tag: 'Badge',
  pill: 'Badge',
  chip: 'Badge',
  status: 'Badge',
  heading: 'Text',
  title: 'Text',
  paragraph: 'Text',
  markdown: 'Text',
  kpi: 'Metric',
  stat: 'Metric',
  counter: 'Metric',
  progressbar: 'Progress',
  link: 'Sources',
  links: 'Sources',
  references: 'Sources',
  timeline: 'Steps',
  graph: 'Flow',
  diagram: 'Flow',
}

const FUNCTION_HINTS: Readonly<Record<string, string>> = {
  fmt: 'format',
  money: 'currency',
  usd: 'currency',
  price: 'currency',
  len: 'length',
  size: 'length',
  abbr: 'compact',
  short: 'compact',
  average: 'avg',
  pct: 'percent',
}

function levenshtein(left: string, right: string): number {
  const m = left.length
  const n = right.length
  if (m === 0) return n
  if (n === 0) return m
  let prev = Array.from({ length: n + 1 }, (_, i) => i)
  let curr = new Array<number>(n + 1)
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i
    for (let j = 1; j <= n; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost)
    }
    const swap = prev
    prev = curr
    curr = swap
  }
  return prev[n]!
}

function closestMatch(name: string, candidates: readonly string[]): string | undefined {
  const folded = name.toLowerCase()
  const exact = candidates.find(candidate => candidate.toLowerCase() === folded)
  if (exact !== undefined) return exact
  const maxDist = folded.length <= 3 ? 1 : 2
  let best: string | undefined
  let bestDist = maxDist + 1
  for (const candidate of candidates) {
    const dist = levenshtein(folded, candidate.toLowerCase())
    if (dist < bestDist) {
      bestDist = dist
      best = candidate
    }
  }
  return bestDist <= maxDist ? best : undefined
}

function suggestComponent(name: string): string | undefined {
  const hint = COMPONENT_HINTS[name.toLowerCase()]
  if (hint !== undefined) return hint
  return closestMatch(name, Object.keys(COMPONENTS))
}

function suggestFunction(name: string): string | undefined {
  const hint = FUNCTION_HINTS[name.toLowerCase()]
  if (hint !== undefined) return hint
  return closestMatch(name, FORMULA_FUNCTIONS)
}

type Failed = { ok: false; placeholder?: SkeletonShape }
type Maybe = { ok: true; value: unknown } | Failed
const OK = (value: unknown): Maybe => ({ ok: true, value })
const SKIP: Maybe = { ok: false }
type Terminal = { id: string; expr: ASTNode; line: number }
type Kind = 'literal' | 'component' | 'item' | 'formula' | 'collection'

type Ctx = {
  parse: LangParse
  errors: LangProblem[]
  unresolved: string[]
  /** Statements already inlined; a component may only be used once. */
  used: Set<string>
  /** Statements being inlined right now, for cycle detection. */
  stack: string[]
  /** Names read by an emitted formula, so only reachable `let` names are kept. */
  referenced: Set<string>
  /** Input ids, declared state keys, and math point bindings a formula may read. */
  bindings: Set<string>
  /** Declared state keys from `State(...)` or root `{ state: ... }` props. */
  stateKeys: Set<string>
  /** Slots a streaming body has not filled yet, in lowering order. */
  skeletons: LangSkeleton[]
  /** False for a final body: an unresolved name stays an error, never a skeleton. */
  placeholders: boolean
}

function problem(ctx: Ctx, line: number, message: string): void {
  ctx.errors.push({ line, message })
}

function unresolvedRef(ctx: Ctx, name: string, line: number): Failed {
  ctx.unresolved.push(name)
  problem(ctx, line, `unknown name ${name}`)
  // The caller decides whether the slot can hold a skeleton: only a layout
  // child or a component standing in a layout child has somewhere to put one.
  return { ok: false, placeholder: 'block' }
}

function claim(ctx: Ctx, id: string, line: number): boolean {
  if (ctx.stack.includes(id)) {
    problem(ctx, line, `"${id}" refers to itself`)
    return false
  }
  if (ctx.used.has(id)) {
    problem(ctx, line, `"${id}" is used more than once`)
    return false
  }
  ctx.used.add(id)
  ctx.stack.push(id)
  return true
}

/**
 * Enter a data statement — a list, an object, a `Series` / `Step` / `Col` item.
 * The stack still stops a cycle, but the name is free again afterwards, so the
 * same data can feed a second chart or row.
 */
function enter(ctx: Ctx, id: string, line: number): boolean {
  if (ctx.stack.includes(id)) {
    problem(ctx, line, `"${id}" refers to itself`)
    return false
  }
  ctx.stack.push(id)
  return true
}

function release(ctx: Ctx, id: string): void {
  const at = ctx.stack.lastIndexOf(id)
  if (at >= 0) ctx.stack.splice(at, 1)
}

/** Follow `name = other` aliases to the statement that holds the value. */
function resolveTerminal(ctx: Ctx, name: string, line: number): Terminal | undefined {
  let current = name
  const seen = new Set<string>()
  for (;;) {
    const stmt = ctx.parse.statements.get(current)
    if (stmt === undefined) return undefined
    if (stmt.expr.k !== 'Ref') return { id: current, expr: stmt.expr, line: stmt.line }
    if (seen.has(current)) {
      problem(ctx, line, `"${name}" refers to itself`)
      return undefined
    }
    seen.add(current)
    current = stmt.expr.n
  }
}

/** The literal a node stands for, following a reference to a literal statement. */
function literalOf(parse: LangParse, node: ASTNode, seen = new Set<string>()): { v: unknown } | undefined {
  const direct = literalValue(node)
  if (direct !== undefined) return direct
  if (node.k !== 'Ref' || seen.has(node.n)) return undefined
  seen.add(node.n)
  const stmt = parse.statements.get(node.n)
  return stmt === undefined ? undefined : literalOf(parse, stmt.expr, seen)
}

/** The object a node stands for: an object literal, or a reference to one. */
function objectOf(parse: LangParse, node: ASTNode, seen = new Set<string>()): ObjNode | undefined {
  if (node.k === 'Obj') return node
  if (node.k !== 'Ref' || seen.has(node.n)) return undefined
  seen.add(node.n)
  const stmt = parse.statements.get(node.n)
  return stmt === undefined ? undefined : objectOf(parse, stmt.expr, seen)
}

/** The list a node stands for: an array literal, or a reference to one. */
function arrayOf(parse: LangParse, node: ASTNode, seen = new Set<string>()): ArrNode | undefined {
  if (node.k === 'Arr') return node
  if (node.k !== 'Ref' || seen.has(node.n)) return undefined
  seen.add(node.n)
  const stmt = parse.statements.get(node.n)
  return stmt === undefined ? undefined : arrayOf(parse, stmt.expr, seen)
}

function classify(expr: ASTNode): Kind {
  if (literalValue(expr) !== undefined) return 'literal'
  // An unknown PascalCase name stays a component so the caller reports it.
  if (expr.k === 'Comp') return ITEMS[expr.name] === undefined ? 'component' : 'item'
  if (expr.k === 'Call' || expr.k === 'BinOp' || expr.k === 'UnaryOp' || expr.k === 'Ternary') return 'formula'
  return 'collection'
}

function splitArgs(parse: LangParse, args: readonly ASTNode[]): { positional: ASTNode[]; named: [string, ASTNode][] } {
  const last = args.at(-1)
  // A trailing object literal, or a reference to an object statement, holds the
  // call's named props.
  const object = last === undefined ? undefined : objectOf(parse, last)
  if (object !== undefined) return { positional: args.slice(0, -1), named: object.entries }
  return { positional: [...args], named: [] }
}

/** The `id` a component call declares in its trailing props object. */
function explicitIdOf(parse: LangParse, call: CompNode): string | undefined {
  const { named } = splitArgs(parse, call.args)
  const entry = named.find(([key]) => key === 'id')
  const literal = entry === undefined ? undefined : literalOf(parse, entry[1])
  return typeof literal?.v === 'string' ? literal.v : undefined
}

function mathPointIds(parse: LangParse, call: CompNode): string[] {
  const { named } = splitArgs(parse, call.args)
  const entry = named.find(([key]) => key === 'mathPoints')
  const points = entry === undefined ? undefined : arrayOf(parse, entry[1])
  if (points === undefined) return []
  const ids: string[] = []
  for (const element of points.els) {
    const point = objectOf(parse, element)
    const id = point?.entries.find(([key]) => key === 'id')
    const literal = id === undefined ? undefined : literalOf(parse, id[1])
    if (typeof literal?.v === 'string') ids.push(literal.v)
  }
  return ids
}

/** Collect declared local state keys from top-level `State(...)` statements and layout `{ state: ... }` props. */
function collectStateKeys(parse: LangParse): Set<string> {
  const keys = new Set<string>()
  const addObj = (expr: ASTNode | undefined) => {
    if (expr === undefined) return
    const obj = objectOf(parse, expr)
    if (obj === undefined) return
    for (const [key] of obj.entries) {
      if (isName(key) && !FORBIDDEN_KEYS.has(key) && !RESERVED_NAMES.has(key)) keys.add(key)
    }
  }
  for (const stmt of parse.statements.values()) {
    if (stmt.expr.k === 'Comp' && stmt.expr.name === 'State') {
      addObj(stmt.expr.args[0])
      continue
    }
    walkAST(stmt.expr, node => {
      if (node.k !== 'Comp' || (node.name !== 'Stack' && node.name !== 'Row')) return
      const { named } = splitArgs(parse, node.args)
      const entry = named.find(([key]) => key === 'state')
      if (entry !== undefined) addObj(entry[1])
    })
  }
  return keys
}

/** Names a formula may read without a statement of its own. */
function collectBindings(parse: LangParse, stateKeys: ReadonlySet<string>): Set<string> {
  const names = new Set<string>(stateKeys)
  for (const stmt of parse.statements.values()) {
    walkAST(stmt.expr, node => {
      if (node.k !== 'Comp') return
      const signature = COMPONENTS[node.name]
      if (signature === undefined) return
      const explicit = explicitIdOf(parse, node)
      if (isIdComponent(parse, node)) {
        if (explicit !== undefined) names.add(explicit)
        if (node === stmt.expr) names.add(stmt.id)
      }
      if (signature.type === 'math') {
        for (const point of mathPointIds(parse, node)) {
          names.add(`${point}X`)
          names.add(`${point}Y`)
        }
      }
    })
  }
  return names
}

function mapAst(node: ASTNode, fn: (node: ASTNode) => ASTNode): ASTNode {
  const mapped = fn(node)
  switch (mapped.k) {
    case 'BinOp':
      return { ...mapped, left: mapAst(mapped.left, fn), right: mapAst(mapped.right, fn) }
    case 'UnaryOp':
      return { ...mapped, operand: mapAst(mapped.operand, fn) }
    case 'Ternary':
      return { ...mapped, cond: mapAst(mapped.cond, fn), then: mapAst(mapped.then, fn), else: mapAst(mapped.else, fn) }
    case 'Comp':
    case 'Call':
      return { ...mapped, args: mapped.args.map(arg => mapAst(arg, fn)) }
    case 'Arr':
      return { ...mapped, els: mapped.els.map(element => mapAst(element, fn)) }
    case 'Obj':
      return { ...mapped, entries: mapped.entries.map(([key, value]) => [key, mapAst(value, fn)] as [string, ASTNode]) }
    default:
      return mapped
  }
}

/** Replace a reference with the literal it stands for, or with its canonical name. */
function substituteRef(ctx: Ctx, node: ASTNode, line: number): ASTNode {
  if (node.k !== 'Ref') return node
  if (ctx.stateKeys.has(node.n)) return node
  const terminal = resolveTerminal(ctx, node.n, line)
  if (terminal === undefined) return node
  switch (classify(terminal.expr)) {
    case 'literal':
      return terminal.expr
    case 'formula':
      return { k: 'Ref', n: terminal.id }
    case 'component': {
      const call = terminal.expr as CompNode
      if (isIdComponent(ctx.parse, call)) return { k: 'Ref', n: explicitIdOf(ctx.parse, call) ?? terminal.id }
      return { k: 'Ref', n: terminal.id }
    }
    default:
      return { k: 'Ref', n: terminal.id }
  }
}

/** The formula text for an expression, or `undefined` when it cannot be one. */
function formulaText(ctx: Ctx, expr: ASTNode, line: number): string | undefined {
  const substituted = mapAst(expr, node => substituteRef(ctx, node, line))
  const names = new Set<string>()
  let bad: string | undefined
  walkAST(substituted, node => {
    if (node.k === 'Ref') names.add(node.n)
    else if (node.k === 'Call' && !FORMULA_FUNCTIONS.includes(node.name)) {
      const suggestion = suggestFunction(node.name)
      bad ??= suggestion !== undefined
        ? `unknown function "${node.name}"; did you mean ${suggestion}?`
        : `unknown function "${node.name}"`
    }
  })
  if (bad !== undefined) {
    problem(ctx, line, bad)
    return undefined
  }
  for (const name of names) {
    if (ctx.bindings.has(name)) continue
    const stmt = ctx.parse.statements.get(name)
    if (stmt !== undefined && stmt.expr.k !== 'Ref' && classify(stmt.expr) === 'formula') {
      ctx.referenced.add(name)
      continue
    }
    // The formula interpreter resolves these built-in constants when no input or
    // let name shadows them, exactly as the JSON formula form does.
    if (MATH_CONSTANTS.has(name)) continue
    if (stmt !== undefined) {
      problem(ctx, line, `"${name}" is not a value a formula can read`)
      return undefined
    }
    unresolvedRef(ctx, name, line)
    return undefined
  }
  const text = printFormula(substituted)
  if (text === undefined) {
    problem(ctx, line, 'this expression cannot be a formula')
    return undefined
  }
  return text
}

function notScalar(ctx: Ctx, line: number): Maybe {
  problem(ctx, line, 'expected a literal value here')
  return SKIP
}

/**
 * A literal value must not carry a forbidden key: the literal fast path never
 * reaches `setProp`, and `__proto__` would hit the prototype setter instead of
 * becoming a property the validator can see.
 */
function checkLiteralKeys(ctx: Ctx, node: ASTNode, line: number): boolean {
  let ok = true
  walkAST(node, current => {
    if (current.k !== 'Obj') return
    for (const [key] of current.entries) {
      if (!FORBIDDEN_KEYS.has(key)) continue
      problem(ctx, line, `"${key}" cannot be a property name`)
      ok = false
    }
  })
  return ok
}

function setProp(ctx: Ctx, target: Record<string, unknown>, key: string, value: unknown, line: number): void {
  if (FORBIDDEN_KEYS.has(key)) {
    problem(ctx, line, `"${key}" cannot be a property name`)
    return
  }
  target[key] = value
}

/** Lower a value in a property position: a literal, or a formula. */
function lowerValue(ctx: Ctx, expr: ASTNode, line: number, scalarOnly = false, itemIds = false): Maybe {
  const literal = literalValue(expr)
  if (literal !== undefined) return checkLiteralKeys(ctx, expr, line) ? OK(literal.v) : SKIP
  switch (expr.k) {
    case 'Ref': {
      if (ctx.stateKeys.has(expr.n)) {
        return scalarOnly ? notScalar(ctx, line) : OK({ '=': expr.n })
      }
      const terminal = resolveTerminal(ctx, expr.n, line)
      if (terminal === undefined) {
        // A name with no statement of its own can still be an input id, a math
        // point binding or a formula constant: read it as a formula, exactly as
        // the same name inside a larger expression would be.
        if (ctx.bindings.has(expr.n) || MATH_CONSTANTS.has(expr.n)) {
          return scalarOnly ? notScalar(ctx, line) : OK({ '=': expr.n })
        }
        return unresolvedRef(ctx, expr.n, line)
      }
      switch (classify(terminal.expr)) {
        case 'literal':
          return checkLiteralKeys(ctx, terminal.expr, line) ? OK(literalValue(terminal.expr)!.v) : SKIP
        case 'formula':
          ctx.referenced.add(terminal.id)
          return scalarOnly ? notScalar(ctx, line) : OK({ '=': terminal.id })
        case 'component': {
          const call = terminal.expr as CompNode
          const type = COMPONENTS[call.name]?.type
          if (isIdComponent(ctx.parse, call)) {
            return scalarOnly ? notScalar(ctx, line) : OK({ '=': explicitIdOf(ctx.parse, call) ?? terminal.id })
          }
          // A badge may stand in a value position (a table cell), so a named
          // badge statement is inlined exactly like an inline call.
          if (type === 'badge') {
            if (scalarOnly) return notScalar(ctx, line)
            if (!claim(ctx, terminal.id, line)) return SKIP
            const lowered = lowerComponent(ctx, call, terminal.line, terminal.id, [])
            release(ctx, terminal.id)
            return lowered
          }
          problem(ctx, line, `"${expr.n}" is a component; it cannot be used as a value`)
          return SKIP
        }
        case 'item':
          // A flow group names its member nodes the way an `Edge` does.
          if (itemIds) return lowerNodeId(ctx, expr, line)
          problem(ctx, line, `"${expr.n}" is an item; it belongs in a list`)
          return SKIP
        default: {
          if (!enter(ctx, terminal.id, line)) return SKIP
          const lowered = lowerValue(ctx, terminal.expr, terminal.line, scalarOnly, itemIds)
          release(ctx, terminal.id)
          return lowered
        }
      }
    }
    case 'Arr': {
      const out: unknown[] = []
      for (const element of expr.els) {
        const lowered = lowerValue(ctx, element, line, scalarOnly, itemIds)
        if (lowered.ok) out.push(lowered.value)
      }
      return OK(out)
    }
    case 'Obj': {
      const out: Record<string, unknown> = {}
      for (const [key, value] of expr.entries) {
        const lowered = lowerValue(ctx, value, line, scalarOnly, itemIds)
        if (lowered.ok) setProp(ctx, out, key, lowered.value, line)
      }
      return OK(out)
    }
    case 'Comp':
      // A badge may stand in a value position (a table cell); every other
      // component exists only as a node of its own.
      if (COMPONENTS[expr.name]?.type === 'badge') {
        if (scalarOnly) return notScalar(ctx, line)
        return lowerComponent(ctx, expr, line, undefined, [])
      }
      problem(ctx, line, 'a component cannot be used as a value')
      return SKIP
    case 'Call':
    case 'BinOp':
    case 'UnaryOp':
    case 'Ternary': {
      if (scalarOnly) return notScalar(ctx, line)
      const text = formulaText(ctx, expr, line)
      return text === undefined ? SKIP : OK({ '=': text })
    }
    default:
      problem(ctx, line, 'expected a value')
      return SKIP
  }
}

/** The elements of an array property, following a reference to a list statement. */
function arraySource(ctx: Ctx, expr: ASTNode, line: number): { ok: true; els: ASTNode[] } | Failed {
  if (expr.k === 'Arr') return { ok: true, els: expr.els }
  if (expr.k === 'Ref') {
    const terminal = resolveTerminal(ctx, expr.n, line)
    if (terminal === undefined) return unresolvedRef(ctx, expr.n, line)
    const kind = classify(terminal.expr)
    // A reference to a component or an item is one element, exactly like the
    // inline call it stands for.
    if (kind === 'component' || kind === 'item') return { ok: true, els: [expr] }
    if (kind !== 'literal' && kind !== 'collection') {
      problem(ctx, line, `"${expr.n}" is not a list`)
      return { ok: false }
    }
    const entered = kind === 'collection'
    if (entered && !enter(ctx, terminal.id, line)) return { ok: false }
    const inner = arraySource(ctx, terminal.expr, terminal.line)
    if (entered) release(ctx, terminal.id)
    return inner
  }
  return { ok: true, els: [expr] }
}

/** Lower a component node in a child or root position; `path` is its slot in the validated tree. */
function lowerNode(ctx: Ctx, expr: ASTNode, line: number, self: string | undefined, path: readonly number[]): Maybe {
  if (expr.k === 'Comp') return lowerComponent(ctx, expr, line, self, path)
  if (expr.k === 'Ref') {
    const terminal = resolveTerminal(ctx, expr.n, line)
    if (terminal === undefined) return unresolvedRef(ctx, expr.n, line)
    if (classify(terminal.expr) !== 'component') {
      problem(ctx, line, `"${expr.n}" is not a component`)
      return SKIP
    }
    if (!claim(ctx, terminal.id, line)) return SKIP
    const lowered = lowerComponent(ctx, terminal.expr as CompNode, terminal.line, terminal.id, path)
    release(ctx, terminal.id)
    return lowered
  }
  problem(ctx, line, 'expected a component')
  return SKIP
}

function lowerComponent(ctx: Ctx, call: CompNode, line: number, self: string | undefined, path: readonly number[]): Maybe {
  if (call.name === 'State') {
    problem(ctx, line, 'State() declares local state at top level (e.g. state = State({ count: 0 })), not inside a layout')
    return SKIP
  }
  const signature = COMPONENTS[call.name]
  if (signature === undefined) {
    if (ITEMS[call.name] !== undefined) {
      problem(ctx, line, `${call.name}() is an item, not a component`)
    } else {
      const suggestion = suggestComponent(call.name)
      problem(ctx, line, suggestion !== undefined
        ? `unknown component ${call.name}; did you mean ${suggestion}?`
        : `unknown component ${call.name}`)
    }
    return SKIP
  }
  const { positional, named } = splitArgs(ctx.parse, call.args)
  if (positional.length > signature.params.length) {
    const most = signature.params.length
    problem(ctx, line, `${call.name}() takes at most ${most} argument${most === 1 ? '' : 's'}; got ${positional.length}`)
    return SKIP
  }
  const mark = ctx.skeletons.length
  const node: Record<string, unknown> = { type: signature.type }
  let pending: SkeletonShape | undefined
  const read = (key: string, arg: ASTNode) => {
    const before = ctx.unresolved.length
    const lowered = lowerProp(ctx, signature.type, key, arg, line, path)
    // A property the body has not written yet leaves the component unable to
    // render, so one skeleton of the component's own shape takes its slot. A
    // list can also come back short: the element it lost was a name the body
    // has not written yet, so the property counts as unwritten all the same
    // and never reaches the validator half-filled. `children` is the one
    // exception while it still comes back ok — a layout keeps a skeleton per
    // slot it has not filled — and collapses only when every slot is one.
    // The chart kinds that bring their own list hold the whole chart as a
    // skeleton while that list still misses a name, exactly like a box plot.
    const kind = signature.type === 'chart' ? chartKindOf(ctx.parse, call) : undefined
    const ownList = kind === 'scatter' && (key === 'data' || key === 'xKey' || key === 'yKey')
    const required = REQUIRED_PROPS[signature.type]?.includes(key) === true || ownList
    if (ctx.placeholders && ctx.unresolved.length > before && required && (!lowered.ok || key !== 'children')) {
      pending ??= SKELETON_SHAPES[signature.type] ?? 'block'
      return
    }
    if (lowered.ok) setProp(ctx, node, key, lowered.value, line)
  }
  positional.forEach((arg, index) => read(signature.params[index]!, arg))
  for (const [key, arg] of named) read(key, arg)
  if (pending !== undefined) {
    // The slots this component's own children claimed belong to a node that is
    // now one skeleton, so they go back with it.
    ctx.skeletons.length = mark
    return { ok: false, placeholder: pending }
  }
  if (self !== undefined && isIdComponent(ctx.parse, call) && node.id === undefined) node.id = self
  return OK(node)
}

function lowerProp(ctx: Ctx, type: string, key: string, expr: ASTNode, line: number, path: readonly number[]): Maybe {
  switch (key) {
    case 'children':
      // Tabs need two panels, so while a panel name is still unwritten the whole
      // container collapses into one skeleton instead of handing the validator
      // a card it refuses.
      return lowerChildren(ctx, expr, line, path, type === 'tabs' ? 2 : 1)
    case 'rows':
      return lowerRows(ctx, expr, line)
    case 'items':
      return lowerItems(ctx, type === 'sources' ? 'Source' : 'Step', expr, line)
    case 'nodes':
      return lowerItems(ctx, 'Node', expr, line)
    case 'groups':
      // A flow group names its member nodes the way an `Edge` does, so a
      // reference to a node statement lowers to that node's id.
      return type === 'flow' ? lowerValue(ctx, expr, line, false, true) : lowerValue(ctx, expr, line)
    case 'edges':
      return lowerItems(ctx, 'Edge', expr, line)
    case 'options':
      return lowerItems(ctx, 'Option', expr, line, type === 'options' ? 'description' : 'value')
    case 'curves': {
      const lowered = lowerValue(ctx, expr, line)
      if (lowered.ok && type === 'math') recordCurveRefs(ctx, lowered.value)
      return lowered
    }
    case 'columns':
      return lowerItems(ctx, 'Col', expr, line)
    case 'series':
      return lowerItems(ctx, 'Series', expr, line)
    case 'categories':
      return lowerScalars(ctx, expr, line)
    case 'let':
      return lowerLetProp(ctx, expr, line)
    case 'state':
      return lowerStateProp(ctx, expr, line)
    case 'id':
      return lowerId(ctx, expr, line)
    default:
      return lowerValue(ctx, expr, line)
  }
}

function lowerChildren(ctx: Ctx, expr: ASTNode, line: number, path: readonly number[], minChildren = 1): Maybe {
  const source = arraySource(ctx, expr, line)
  if (!source.ok) return SKIP
  const mark = ctx.skeletons.length
  const children: unknown[] = []
  pushChildren(ctx, source.els, line, path, children, { at: 0 })
  // A layout whose every child is still a skeleton cannot be validated on its
  // own, so the parent shows one skeleton for the whole group instead.
  // A wizard needs two pages: while a page name is still unwritten, hand the
  // parent one skeleton for the whole wizard instead of a card validation rejects.
  if (ctx.skeletons.length > mark && children.length < minChildren) {
    ctx.skeletons.length = mark
    return { ok: false, placeholder: 'block' }
  }
  return OK(children)
}

/**
 * Flatten one level of a children array into `out`. A slot the body has not
 * written yet keeps its place as a skeleton: `drawn.at` counts the slots this
 * parent already holds, so a skeleton and the child after it never share one.
 * A resolved child keeps its index in `out`, which is what `path` walks.
 */
function pushChildren(ctx: Ctx, els: readonly ASTNode[], line: number, path: readonly number[], out: unknown[], drawn: { at: number }): void {
  for (const element of els) {
    if (element.k === 'Arr') { pushChildren(ctx, element.els, line, path, out, drawn); continue }
    const lowered = lowerNode(ctx, element, line, undefined, [...path, out.length])
    if (lowered.ok) { out.push(lowered.value); drawn.at += 1 }
    else if (ctx.placeholders && lowered.placeholder !== undefined) {
      ctx.skeletons.push({ path, index: drawn.at, shape: lowered.placeholder })
      drawn.at += 1
    }
  }
}

function lowerItems(ctx: Ctx, itemName: string, expr: ASTNode, line: number, valueKey?: string): Maybe {
  const source = arraySource(ctx, expr, line)
  if (!source.ok) return SKIP
  const items: unknown[] = []
  source.els.forEach((element, index) => {
    const lowered = lowerItemElement(ctx, itemName, element, line, index, valueKey)
    if (lowered.ok) items.push(lowered.value)
  })
  return OK(items)
}

function lowerItemElement(ctx: Ctx, itemName: string, element: ASTNode, line: number, index: number, valueKey?: string): Maybe {
  if (element.k === 'Comp') {
    if (element.name !== itemName) {
      problem(ctx, line, `expected ${itemName}() here`)
      return SKIP
    }
    return lowerItem(ctx, itemName, element, line, undefined, valueKey)
  }
  if (element.k === 'Obj') {
    const out: Record<string, unknown> = {}
    for (const [key, value] of element.entries) {
      const lowered = key === 'id' ? lowerId(ctx, value, line) : lowerValue(ctx, value, line)
      if (lowered.ok) setProp(ctx, out, key, lowered.value, line)
    }
    return OK(out)
  }
  if (element.k === 'Str' && itemName === 'Col') return OK({ key: `c${index}`, label: element.v })
  if (element.k === 'Str' && itemName === 'Option') return OK(element.v)
  if (element.k === 'Ref') {
    const terminal = resolveTerminal(ctx, element.n, line)
    if (terminal === undefined) return unresolvedRef(ctx, element.n, line)
    const kind = classify(terminal.expr)
    if (kind === 'literal') return checkLiteralKeys(ctx, terminal.expr, line) ? OK(literalValue(terminal.expr)!.v) : SKIP
    if (kind === 'item') {
      const call = terminal.expr as CompNode
      if (call.name !== itemName) {
        problem(ctx, line, `expected ${itemName}() here`)
        return SKIP
      }
      // An item that carries an id may only appear once; every other item is
      // data a second list may reuse.
      const once = ID_ITEMS.has(itemName)
      if (!(once ? claim(ctx, terminal.id, line) : enter(ctx, terminal.id, line))) return SKIP
      const lowered = lowerItem(ctx, itemName, call, terminal.line, terminal.id, valueKey)
      release(ctx, terminal.id)
      return lowered
    }
    problem(ctx, line, `expected ${itemName}() where "${element.n}" is used`)
    return SKIP
  }
  const lowered = lowerValue(ctx, element, line)
  return lowered
}

function lowerItem(ctx: Ctx, itemName: string, call: CompNode, line: number, self: string | undefined, valueKey?: string): Maybe {
  const params = ITEMS[itemName]!
  const { positional, named } = splitArgs(ctx.parse, call.args)
  if (positional.length > params.length) {
    const most = params.length
    problem(ctx, line, `${itemName}() takes at most ${most} argument${most === 1 ? '' : 's'}; got ${positional.length}`)
    return SKIP
  }
  const item: Record<string, unknown> = {}
  const read = (key: string, arg: ASTNode): Maybe => {
    if (key === 'source' || key === 'target') return lowerNodeId(ctx, arg, line)
    if (key === 'id') return lowerId(ctx, arg, line)
    return lowerValue(ctx, arg, line)
  }
  positional.forEach((arg, index) => {
    const key = params[index]!
    const mapped = key === 'value' && valueKey !== undefined ? valueKey : key
    const lowered = read(key, arg)
    if (lowered.ok) setProp(ctx, item, mapped, lowered.value, line)
  })
  for (const [key, arg] of named) {
    // A named `value` follows the same rename the positional one gets.
    const mapped = key === 'value' && valueKey !== undefined ? valueKey : key
    const lowered = read(key, arg)
    if (lowered.ok) setProp(ctx, item, mapped, lowered.value, line)
  }
  if (item.id === undefined && self !== undefined && ID_ITEMS.has(itemName)) item.id = self
  if (ID_ITEMS.has(itemName) && item.id === undefined) {
    // Plain concatenation: a template literal holding `{ id: "..." }` reads as CSS to the stylesheet scope guard.
    problem(ctx, line, itemName + '() needs an id: name the statement or pass { id: "..." }')
    return SKIP
  }
  return OK(item)
}

/** `Edge(a, b)`: a reference resolves to the node id it names. */
function lowerNodeId(ctx: Ctx, expr: ASTNode, line: number): Maybe {
  if (expr.k === 'Str') return OK(expr.v)
  if (expr.k === 'Ref') {
    const terminal = resolveTerminal(ctx, expr.n, line)
    if (terminal === undefined) return unresolvedRef(ctx, expr.n, line)
    const kind = classify(terminal.expr)
    if (kind === 'literal') {
      const value = literalValue(terminal.expr)!.v
      if (typeof value === 'string') return OK(value)
      problem(ctx, line, `"${expr.n}" is not a node name`)
      return SKIP
    }
    if (kind === 'item' || kind === 'component') {
      return OK(explicitIdOf(ctx.parse, terminal.expr as CompNode) ?? terminal.id)
    }
    problem(ctx, line, `"${expr.n}" is not a node name`)
    return SKIP
  }
  problem(ctx, line, 'expected a node name')
  return SKIP
}

function lowerRows(ctx: Ctx, expr: ASTNode, line: number): Maybe {
  const source = arraySource(ctx, expr, line)
  if (!source.ok) return SKIP
  const rows: unknown[] = []
  for (const row of source.els) {
    if (row.k === 'Arr') {
      rows.push(cellsOf(ctx, row.els, line))
      continue
    }
    if (row.k === 'Ref') {
      const terminal = resolveTerminal(ctx, row.n, line)
      if (terminal === undefined) {
        unresolvedRef(ctx, row.n, line)
        continue
      }
      const kind = classify(terminal.expr)
      if (kind === 'literal') {
        if (!checkLiteralKeys(ctx, terminal.expr, line)) continue
        const value = literalValue(terminal.expr)!.v
        if (Array.isArray(value)) rows.push(value)
        else problem(ctx, line, `"${row.n}" is not a row`)
        continue
      }
      if (kind === 'collection' && terminal.expr.k === 'Arr') {
        if (!enter(ctx, terminal.id, line)) continue
        rows.push(cellsOf(ctx, terminal.expr.els, terminal.line))
        release(ctx, terminal.id)
        continue
      }
    }
    problem(ctx, line, 'expected a row of cells')
  }
  return OK(rows)
}

function cellsOf(ctx: Ctx, cells: readonly ASTNode[], line: number): unknown[] {
  const out: unknown[] = []
  for (const cell of cells) {
    const lowered = lowerValue(ctx, cell, line)
    if (lowered.ok) out.push(lowered.value)
  }
  return out
}

function lowerScalars(ctx: Ctx, expr: ASTNode, line: number): Maybe {
  const source = arraySource(ctx, expr, line)
  if (!source.ok) return SKIP
  const out: unknown[] = []
  for (const element of source.els) {
    const lowered = lowerValue(ctx, element, line, true)
    if (lowered.ok) out.push(lowered.value)
  }
  return OK(out)
}

/** Record formula identifier references inside math curve expressions or string let entries. */
function recordFormulaStringRefs(ctx: Ctx, source: unknown): void {
  if (typeof source !== 'string' || source.trim() === '') return
  const compiled = compileFormula(source)
  if ('names' in compiled && Array.isArray(compiled.names)) {
    for (const name of compiled.names) {
      if (ctx.parse.statements.has(name)) ctx.referenced.add(name)
    }
  }
}

function recordCurveRefs(ctx: Ctx, curves: unknown): void {
  const list = Array.isArray(curves) ? curves : [curves]
  for (const item of list) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const curve = item as Record<string, unknown>
    recordFormulaStringRefs(ctx, curve.expression)
    if (curve.parametric !== null && typeof curve.parametric === 'object' && !Array.isArray(curve.parametric)) {
      const parametric = curve.parametric as Record<string, unknown>
      recordFormulaStringRefs(ctx, parametric.x)
      recordFormulaStringRefs(ctx, parametric.y)
    }
  }
}

/** `let` written as a property: every value is a formula string. */
function lowerLetProp(ctx: Ctx, expr: ASTNode, line: number): Maybe {
  if (expr.k !== 'Obj') {
    problem(ctx, line, 'let expects an object of names to formulas')
    return SKIP
  }
  const out: Record<string, string> = {}
  for (const [name, value] of expr.entries) {
    const literal = literalValue(value)
    if (typeof literal?.v === 'string') {
      if (FORBIDDEN_KEYS.has(name)) problem(ctx, line, `"${name}" cannot be a let name`)
      else {
        out[name] = literal.v
        recordFormulaStringRefs(ctx, literal.v)
      }
      continue
    }
    const text = formulaText(ctx, value, line)
    if (text !== undefined) {
      if (FORBIDDEN_KEYS.has(name)) problem(ctx, line, `"${name}" cannot be a let name`)
      else out[name] = text
    }
  }
  return OK(out)
}

function lowerStateObject(ctx: Ctx, expr: ASTNode, line: number, into: Map<string, Scalar>): void {
  const obj = objectOf(ctx.parse, expr)
  if (obj === undefined) {
    problem(ctx, line, 'State() expects an object of names to scalar values')
    return
  }
  for (const [name, value] of obj.entries) {
    if (FORBIDDEN_KEYS.has(name)) {
      problem(ctx, line, `"${name}" cannot be a state name`)
      continue
    }
    if (!isName(name) || RESERVED_NAMES.has(name)) {
      problem(ctx, line, `"${name}" is not a valid state name`)
      continue
    }
    const literal = literalOf(ctx.parse, value)
    if (literal === undefined || !isScalarValue(literal.v)) {
      problem(ctx, line, `State() initial value for "${name}" must be a string, number or boolean`)
      continue
    }
    if (into.has(name)) {
      problem(ctx, line, `duplicate state name "${name}"`)
      continue
    }
    const existing = ctx.parse.statements.get(name)
    if (existing !== undefined) {
      const terminal = existing.expr.k === 'Ref'
        ? resolveTerminal(ctx, existing.expr.n, existing.line)
        : { id: existing.id, expr: existing.expr, line: existing.line }
      if (terminal !== undefined && classify(terminal.expr) === 'formula') {
        problem(ctx, existing.line, `"${name}" is already a state name`)
        continue
      }
    }
    into.set(name, literal.v)
  }
}

/** `state` written as a property on the outermost layout. */
function lowerStateProp(ctx: Ctx, expr: ASTNode, line: number): Maybe {
  const states = new Map<string, Scalar>()
  lowerStateObject(ctx, expr, line, states)
  const out: Record<string, Scalar> = {}
  for (const [key, value] of states) Object.defineProperty(out, key, { value, writable: true, enumerable: true, configurable: true })
  return OK(out)
}

/** Collect every top-level `name = State({ ... })` declaration. */
function readStates(ctx: Ctx): Map<string, Scalar> {
  const states = new Map<string, Scalar>()
  for (const stmt of ctx.parse.statements.values()) {
    if (stmt.expr.k !== 'Comp' || stmt.expr.name !== 'State') continue
    if (stmt.expr.args.length !== 1) {
      problem(ctx, stmt.line, 'State() expects one object of initial values, e.g. State({ count: 0 })')
      continue
    }
    lowerStateObject(ctx, stmt.expr.args[0]!, stmt.line, states)
  }
  return states
}

function lowerId(ctx: Ctx, expr: ASTNode, line: number): Maybe {
  const literal = literalOf(ctx.parse, expr)
  if (typeof literal?.v === 'string') return OK(literal.v)
  problem(ctx, line, 'id must be a string')
  return SKIP
}

function readTitle(ctx: Ctx): string | undefined {
  const stmt = ctx.parse.statements.get('title')
  if (stmt === undefined) return undefined
  const terminal = stmt.expr.k === 'Ref' ? resolveTerminal(ctx, stmt.expr.n, stmt.line) : { id: 'title', expr: stmt.expr, line: stmt.line }
  const literal = terminal === undefined ? undefined : literalValue(terminal.expr)
  if (typeof literal?.v === 'string') return literal.v
  problem(ctx, stmt.line, 'title must be a string')
  return undefined
}

/** Every reachable expression statement, as a `let` name to formula source. */
function collectLets(ctx: Ctx): Map<string, string> {
  const lets = new Map<string, string>()
  const seen = new Set<string>()
  const queue = [...ctx.referenced]
  while (queue.length > 0) {
    const name = queue.pop()!
    if (seen.has(name)) continue
    seen.add(name)
    const stmt = ctx.parse.statements.get(name)
    if (stmt === undefined || stmt.expr.k === 'Ref') continue
    if (classify(stmt.expr) !== 'formula') continue
    const text = formulaText(ctx, stmt.expr, stmt.line)
    if (text !== undefined) lets.set(name, text)
    for (const next of ctx.referenced) if (!seen.has(next)) queue.push(next)
  }
  return lets
}

/** `state` and `let` belong to the outermost layout; anything else is wrapped in a single stack. */
function withRootBindings(
  ctx: Ctx,
  view: unknown,
  states: Map<string, Scalar>,
  lets: Map<string, string>,
  skeletons: LangSkeleton[],
): unknown {
  if (states.size === 0 && lets.size === 0) return view
  const node = view as Record<string, unknown>
  const stateEntries: Record<string, Scalar> = {}
  for (const [key, value] of states) Object.defineProperty(stateEntries, key, { value, writable: true, enumerable: true, configurable: true })
  const letEntries = Object.fromEntries(lets)

  if (node.type === 'stack' || node.type === 'row') {
    if (states.size > 0) {
      const existing = typeof node.state === 'object' && node.state !== null && !Array.isArray(node.state)
        ? node.state as Record<string, Scalar>
        : {}
      const merged: Record<string, Scalar> = {}
      for (const [key, value] of Object.entries(existing)) {
        Object.defineProperty(merged, key, { value, writable: true, enumerable: true, configurable: true })
      }
      for (const [key, value] of Object.entries(stateEntries)) {
        if (Object.hasOwn(merged, key)) problem(ctx, 1, `duplicate state name "${key}"`)
        else Object.defineProperty(merged, key, { value, writable: true, enumerable: true, configurable: true })
      }
      node.state = merged
    }
    if (lets.size > 0) {
      const existing = typeof node.let === 'object' && node.let !== null && !Array.isArray(node.let)
        ? node.let as Record<string, unknown>
        : {}
      node.let = { ...existing, ...letEntries }
    }
    return node
  }
  // Wrapping the root moves every previously recorded skeleton one level deeper under children[0].
  for (let i = 0; i < skeletons.length; i += 1) {
    skeletons[i] = { ...skeletons[i]!, path: [0, ...skeletons[i]!.path] }
  }
  return {
    type: 'stack',
    ...(states.size > 0 ? { state: stateEntries } : {}),
    ...(lets.size > 0 ? { let: letEntries } : {}),
    children: [view],
  }
}

/**
 * Lower a parsed program; `view` is `undefined` while `root` is unresolved.
 * `placeholders` is for a streaming body only: an unresolved name then keeps
 * its slot as a skeleton, and a final body (`placeholders` false) lowers
 * exactly as before.
 */
export function lowerDeepUiLang(parse: LangParse, placeholders = false): LoweredLang {
  const stateKeys = collectStateKeys(parse)
  const ctx: Ctx = {
    parse,
    errors: [],
    unresolved: [],
    used: new Set<string>(),
    stack: [],
    referenced: new Set<string>(),
    bindings: collectBindings(parse, stateKeys),
    stateKeys,
    skeletons: [],
    placeholders,
  }
  const title = readTitle(ctx)
  const states = readStates(ctx)
  let view: unknown | undefined
  const root = parse.statements.get('root')
  if (root !== undefined && claim(ctx, 'root', root.line)) {
    const lowered = lowerNode(ctx, root.expr, root.line, 'root', [])
    release(ctx, 'root')
    if (lowered.ok) view = lowered.value
  } else if (root === undefined && !placeholders && ctx.errors.length === 0 && parse.dropped.length > 0) {
    const actionable = parse.dropped.find(entry => entry.id === 'root')
      ?? parse.dropped.find(entry => entry.reason.includes('JSX/HTML'))
    if (actionable !== undefined) problem(ctx, actionable.line, actionable.reason)
  }
  if (view !== undefined) view = withRootBindings(ctx, view, states, collectLets(ctx), ctx.skeletons)
  return {
    view,
    title,
    errors: ctx.errors,
    unresolved: [...new Set(ctx.unresolved)],
    dropped: parse.dropped,
    incomplete: parse.incomplete,
    skeletons: ctx.skeletons,
  }
}
