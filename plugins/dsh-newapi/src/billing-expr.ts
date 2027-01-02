/**
 * Parser for New API `billing_mode: "tiered_expr"` expressions (v1 syntax).
 *
 * Upstream evaluates expressions with expr-lang/expr (see pkg/billingexpr in
 * QuantumNous/new-api): token variables hold raw token counts and coefficients
 * are USD per 1M tokens, so `tier("base", p * 2 + c * 10)` means $2/1M input
 * and $10/1M output before the group ratio. `fixed(amount)` is USD per request.
 *
 * The catalog only needs display prices, so this module extracts the fixed
 * coefficients of unconditional token expressions and otherwise reports why a
 * model has no stable list price (tiered by context length, dynamic conditions,
 * per-request pricing, or an undisclosed expression).
 */

export type BillingExprResult =
  | {
      kind: 'token'
      inputUsdPer1M?: number
      outputUsdPer1M?: number
      cacheReadUsdPer1M?: number
    }
  | { kind: 'per_call'; perCallUsd: number }
  | { kind: 'dynamic' }
  | { kind: 'unavailable' }

const TOKEN_VARS = new Set(['p', 'c', 'len', 'cr', 'cc', 'cc1h', 'cc12h', 'img', 'img_cr', 'img_o', 'ai', 'ao', 'image_count'])
const EXTRA_NON_CACHE_VARS = new Set(['img', 'img_cr', 'img_o', 'ai', 'ao', 'image_count'])

function stripVersion(expr: string): string {
  const trimmed = expr.trim()
  return trimmed.startsWith('v1:') ? trimmed.slice(3).trim() : trimmed
}

function needsSpaceBetween(left: string, right: string): boolean {
  if (!left || !right) return false
  if (/[A-Za-z0-9_.$]/.test(left) && /[A-Za-z0-9_.$]/.test(right)) return true
  if ((left === '+' && right === '+') || (left === '-' && right === '-')) return true
  return false
}

/** Normalize optional whitespace outside string literals so formatting-only diffs compare equal. */
export function normalizeBillingExpr(expr: string): string {
  const body = stripVersion(expr)
  let out = ''
  let quote = ''
  let pendingSpace = false
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!
    if (quote) {
      out += ch
      if (ch === '\\' && i + 1 < body.length) {
        i += 1
        out += body[i]!
        continue
      }
      if (ch === quote) quote = ''
      continue
    }
    if (/\s/.test(ch)) {
      pendingSpace = out.length > 0
      continue
    }
    if (pendingSpace) {
      const prev = out[out.length - 1] ?? ''
      if (needsSpaceBetween(prev, ch)) out += ' '
      pendingSpace = false
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      out += ch
      continue
    }
    out += ch
  }
  return out.trim()
}

function splitTopLevel(text: string, sep: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) { i += 1; continue }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '(' || ch === '[' || ch === '{') { depth += 1; continue }
    if (ch === ')' || ch === ']' || ch === '}') { depth -= 1; continue }
    if (depth === 0 && text.startsWith(sep, i)) {
      parts.push(text.slice(start, i))
      start = i + sep.length
      i += sep.length - 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

function splitAdditiveTerms(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) { i += 1; continue }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '(' || ch === '[' || ch === '{') { depth += 1; continue }
    if (ch === ')' || ch === ']' || ch === '}') { depth -= 1; continue }
    if (depth === 0 && ch === '+') {
      // Do not split on scientific-notation exponent signs like `2e+0` or unary `+`.
      const beforeRaw = text.slice(start, i)
      if (/(?:^|[^A-Za-z0-9_])(?:\d+(?:\.\d*)?|\.\d+)[eE]$/.test(beforeRaw)) continue
      const beforeTrim = beforeRaw.trimEnd()
      const last = beforeTrim[beforeTrim.length - 1]
      if (!last || !/[A-Za-z0-9_.)\]]/.test(last)) continue
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

function matchingParen(text: string, openIndex: number): number {
  let depth = 0
  let quote = ''
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i]!
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) { i += 1; continue }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** Unwrap `tier("name", value)` to its value; returns undefined for other shapes. */
function unwrapTier(expr: string): string | undefined {
  const trimmed = expr.trim()
  if (!trimmed.startsWith('tier(')) return undefined
  const close = matchingParen(trimmed, 4)
  if (close !== trimmed.length - 1) return undefined
  const args = splitTopLevel(trimmed.slice(5, close), ',')
  if (args.length !== 2) return undefined
  return args[1]!.trim()
}

/** Parse a numeric literal or simple unary sign, returning undefined for anything else. */
function parseNumberLiteral(text: string): number | undefined {
  const trimmed = text.trim()
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) return undefined
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : undefined
}

/**
 * Extract linear coefficients for token variables from `sum(coeff * var)` terms.
 * Returns undefined when any term is not a plain non-negative linear token coefficient,
 * so callers fall back to reporting the expression as dynamic instead of guessing.
 */
function parseLinearTokens(value: string): Record<string, number> | undefined {
  const terms = splitAdditiveTerms(value)
  const coefficients: Record<string, number> = {}
  for (const rawTerm of terms) {
    const term = rawTerm.trim()
    if (!term) return undefined
    const pieces = splitTopLevel(term, '*').map(piece => piece.trim())
    if (pieces.length !== 2) return undefined
    let variable: string | undefined
    let coefficient: number | undefined
    for (const piece of pieces) {
      const numberValue = parseNumberLiteral(piece)
      if (numberValue !== undefined) {
        if (coefficient !== undefined || numberValue < 0) return undefined
        coefficient = numberValue
        continue
      }
      if (!TOKEN_VARS.has(piece)) return undefined
      if (variable !== undefined) return undefined
      variable = piece
    }
    if (!variable || coefficient === undefined) return undefined
    coefficients[variable] = (coefficients[variable] ?? 0) + coefficient
  }
  return coefficients
}

function parseFixedCall(value: string): number | undefined {
  const trimmed = value.trim()
  if (!trimmed.startsWith('fixed(')) return undefined
  const close = matchingParen(trimmed, 5)
  if (close !== trimmed.length - 1) return undefined
  return parseNumberLiteral(trimmed.slice(6, close))
}

/** Replace quoted literals with placeholders so keyword scans ignore them. */
function maskStringLiterals(text: string): string {
  let out = ''
  let quote = ''
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) { i += 1; continue }
      if (ch === quote) { quote = ''; out += ' ' }
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; out += ' '; continue }
    out += ch
  }
  return out
}
/**
 * Parse a disclosed `billing_expr` into displayable pricing.
 *
 * - Unconditional `tier(...)` wrapping linear token terms → fixed token prices.
 * - Unconditional `fixed(amount)` → fixed per-request price.
 * - Anything conditional (context-length tiers, time windows, request params,
 *   service tiers) or unparseable → `dynamic` (price varies per request).
 */
export function parseBillingExpr(expr: string | undefined): BillingExprResult {
  if (typeof expr !== 'string' || !expr.trim()) return { kind: 'unavailable' }
  const body = stripVersion(expr)
  // Conditionals and request probes make the price vary per request; scan the
  // expression with string literals masked so tier names cannot trip the check.
  const code = maskStringLiterals(body)
  if (splitTopLevel(code, '?').length > 1 || /(?:^|[^A-Za-z0-9_])(?:len|weekday|hour|minute|month|day|holiday|service_tier|param|header|u|has)(?![A-Za-z0-9_])/.test(code)) {
    return { kind: 'dynamic' }
  }
  const inner = unwrapTier(body) ?? body
  const fixed = parseFixedCall(inner)
  if (fixed !== undefined) {
    return fixed >= 0 ? { kind: 'per_call', perCallUsd: fixed } : { kind: 'unavailable' }
  }
  // A bare numeric literal is a flat per-request charge in v1 units: the
  // expression result is USD * 1M, so `tier("per_call", 60000)` = $0.06/request.
  const constant = parseNumberLiteral(inner)
  if (constant !== undefined) {
    return constant >= 0 ? { kind: 'per_call', perCallUsd: constant / 1_000_000 } : { kind: 'unavailable' }
  }
  const coefficients = parseLinearTokens(inner)
  if (!coefficients) return { kind: 'dynamic' }
  const input = coefficients.p
  const output = coefficients.c
  if (input === undefined && output === undefined) return { kind: 'dynamic' }
  // Expressions with non-zero non-text modality surcharges (e.g. image_count) cannot be
  // faithfully reduced to a fixed text-token price.
  for (const [variable, coeff] of Object.entries(coefficients)) {
    if (coeff > 0 && EXTRA_NON_CACHE_VARS.has(variable)) return { kind: 'dynamic' }
  }
  // If both input and output rates are zero while cache/auxiliary charges remain positive,
  // do not reduce the model to a fixed $0/free badge.
  const hasOtherPositiveCharge = Object.entries(coefficients).some(
    ([variable, coeff]) => variable !== 'p' && variable !== 'c' && coeff > 0,
  )
  if ((input ?? 0) === 0 && (output ?? 0) === 0 && hasOtherPositiveCharge) {
    return { kind: 'dynamic' }
  }
  return {
    kind: 'token',
    ...(input !== undefined ? { inputUsdPer1M: input } : {}),
    ...(output !== undefined ? { outputUsdPer1M: output } : {}),
    ...(coefficients.cr !== undefined ? { cacheReadUsdPer1M: coefficients.cr } : {}),
  }
}

/** Whether an expression can be reduced to a single fixed list price. */
export function isFixedBillingExpr(expr: string | undefined): boolean {
  const parsed = parseBillingExpr(expr)
  return parsed.kind === 'token' || parsed.kind === 'per_call'
}
