// deepui-lang: the line-by-line DSL a \`\`\`deepui fence accepts next to JSON.
// The grammar, lexer, statement splitter, Pratt parser and streaming watermark
// are vendored from OpenUI Lang; this barrel adds the view lowering and the
// compile entry `parser.ts` calls.

import { checkShownView, VIEW_BYTE_LIMIT } from '../core/index.js'
import type { ShownView } from '../contracts.ts'
import type { DeepUiCompile } from '../parser.ts'
import { lowerDeepUiLang, type LangProblem, type LoweredLang } from './lower.ts'
import { createStreamParser, type LangParse } from './parser.ts'

/** Upper bound on raw deepui-lang input accepted before parsing (4× the compiled view byte cap). */
export const LANG_SOURCE_MAX_CHARS = VIEW_BYTE_LIMIT * 4

export { literalValue, walkAST, type ASTNode, type ArrNode, type CompNode, type ObjNode } from './ast.ts'
export { mergeStatements, mergePatch, patchRewritesTitle, withTitleStatement, type MergeResult } from './merge.ts'
export { parseExpression, parseExpressionChecked, type ParsedExpression } from './expressions.ts'
export { printFormula } from './formula-print.ts'
export { tokenize } from './lexer.ts'
export { lowerDeepUiLang, type LangProblem, type LoweredLang } from './lower.ts'
export { SKELETON_BARS, SKELETON_MIN_HEIGHT, type LangSkeleton, type SkeletonShape } from './skeleton.ts'
export {
  createStreamParser, preprocess,
  type LangDropped, type LangParse, type LangStatement, type StreamParser,
} from './parser.ts'
export { autoClose, split, type RawStmt, type SkippedLine } from './statements.ts'
export { T, type Token } from './tokens.ts'

const stream = createStreamParser()
let streamCompileCache: { version: number; incomplete: boolean; pendingKey: string; result: DeepUiCompile } | undefined

/** Parse a fence body into its statement table. */
export function parseDeepUiLang(source: string, strict = false): LangParse {
  if (strict) return createStreamParser().set(source, true)
  streamCompileCache = undefined
  return stream.set(source, false)
}

function uniqueProblems(problems: readonly LangProblem[]): LangProblem[] {
  const seen = new Set<string>()
  const out: LangProblem[] = []
  for (const problem of problems) {
    const key = `${problem.line}: ${problem.message}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(problem)
  }
  return out
}

function finalizeCompiled(parse: LangParse, strict: boolean): DeepUiCompile {
  const lowered: LoweredLang = lowerDeepUiLang(parse, !strict)
  const problems = uniqueProblems(lowered.errors)
  const message = problems.map(problem => `${problem.message} (line ${problem.line})`).join('; ')
  if (lowered.view === undefined) {
    if (strict) return { state: 'invalid', error: message === '' ? 'no root statement' : message }
    return { state: 'partial', title: lowered.title }
  }
  const checked = checkShownView(lowered.title, lowered.view) as ShownView | { error: string }
  if ('error' in checked) {
    if (strict) return { state: 'invalid', error: message === '' ? checked.error : `${message}; ${checked.error}` }
    return { state: 'partial', title: lowered.title }
  }
  if (strict) return problems.length > 0 ? { state: 'invalid', error: message } : { state: 'complete', shown: checked }
  if (problems.length > 0 || lowered.unresolved.length > 0 || lowered.incomplete) {
    return { state: 'partial', shown: checked, title: checked.title, skeletons: lowered.skeletons }
  }
  return { state: 'complete', shown: checked }
}

/**
 * Compile one deepui-lang fence body. `strict` marks a final body: an
 * unresolved name or a rejected view is then an error with its line, while a
 * streaming body keeps the part that already resolves as `partial` and never
 * renders a half-written node.
 */
export function compileDeepUiLang(source: string, strict: boolean): DeepUiCompile {
  if (source.length > LANG_SOURCE_MAX_CHARS) {
    return strict
      ? { state: 'invalid', error: `Deep View Lang source exceeds limit of ${LANG_SOURCE_MAX_CHARS} characters` }
      : { state: 'partial' }
  }
  if (strict || !stream.stepStreaming) {
    return finalizeCompiled(parseDeepUiLang(source, strict), strict)
  }
  const step = stream.stepStreaming(
    source,
    streamCompileCache ? streamCompileCache.version : -1,
    streamCompileCache ? streamCompileCache.incomplete : false,
    streamCompileCache ? streamCompileCache.pendingKey : '\0',
  )
  if (step.unchanged && streamCompileCache !== undefined) {
    return streamCompileCache.result
  }
  if (step.unchanged) {
    return finalizeCompiled(stream.set(source, false), false)
  }
  const result = finalizeCompiled(step.parse, false)
  streamCompileCache = step.cacheable
    ? { version: step.version, incomplete: step.incomplete, pendingKey: step.pendingKey, result }
    : undefined
  return result
}
