// deepui-lang: the line-by-line DSL a \`\`\`deepui fence accepts next to JSON.
// The grammar, lexer, statement splitter, Pratt parser and streaming watermark
// are vendored from OpenUI Lang; this barrel adds the view lowering and the
// compile entry `parser.ts` calls.

import { checkShownView } from '../core/index.js'
import type { ShownView } from '../contracts.ts'
import type { DeepUiCompile } from '../parser.ts'
import { lowerDeepUiLang, type LangProblem, type LoweredLang } from './lower.ts'
import { createStreamParser, type LangParse } from './parser.ts'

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

// One parser for the module: `set` keeps the completed-statement cache while a
// fence grows and resets it when the text is replaced, so streaming a card
// parses each finished line once.
const stream = createStreamParser()

/** Parse a fence body into its statement table. */
export function parseDeepUiLang(source: string, strict = false): LangParse {
  return stream.set(source, strict)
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

/**
 * Compile one deepui-lang fence body. `strict` marks a final body: an
 * unresolved name or a rejected view is then an error with its line, while a
 * streaming body keeps the part that already resolves as `partial` and never
 * renders a half-written node.
 */
export function compileDeepUiLang(source: string, strict: boolean): DeepUiCompile {
  // Only a streaming body gets placeholders: a final body must keep #75's
  // rules exactly, so an unresolved name stays an error with its line.
  const lowered: LoweredLang = lowerDeepUiLang(parseDeepUiLang(source, strict), !strict)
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
