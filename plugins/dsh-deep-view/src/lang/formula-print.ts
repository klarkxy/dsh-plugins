// Serializes a deepui-lang expression into the string a view formula reads.
// Every subexpression is parenthesized so no result depends on operator
// precedence; the redundant outermost pair is left off, which keeps a DSL
// formula byte-identical to the hand-written JSON formula it replaces.

import type { ASTNode } from './ast.ts'

/**
 * `a + b * c` -> `a + (b * c)`. Returns `undefined` for a node no formula can
 * hold (an array, an object, a component call or null).
 */
export function printFormula(node: ASTNode): string | undefined {
  return print(node, true)
}

function print(node: ASTNode, root: boolean): string | undefined {
  switch (node.k) {
    case 'Str':
      return quote(node.v)
    case 'Num':
      return String(node.v)
    case 'Bool':
      return node.v ? 'true' : 'false'
    case 'Ref':
      return node.n
    case 'Call': {
      const args: string[] = []
      for (const arg of node.args) {
        const text = print(arg, false)
        if (text === undefined) return undefined
        args.push(text)
      }
      return `${node.name}(${args.join(', ')})`
    }
    case 'BinOp': {
      let left = print(node.left, false)
      const right = print(node.right, false)
      if (left === undefined || right === undefined) return undefined
      // The formula interpreter binds unary minus looser than `**`, so a
      // negative literal base has to keep its parentheses or the sign flips.
      if ((node.op === '**' || node.op === '^') && node.left.k === 'Num' && node.left.v < 0) left = `(${left})`
      return wrap(`${left} ${node.op} ${right}`, root)
    }
    case 'UnaryOp': {
      const operand = print(node.operand, false)
      if (operand === undefined) return undefined
      return wrap(`${node.op}${operand}`, root)
    }
    case 'Ternary': {
      const cond = print(node.cond, false)
      const yes = print(node.then, false)
      const no = print(node.else, false)
      if (cond === undefined || yes === undefined || no === undefined) return undefined
      return wrap(`${cond} ? ${yes} : ${no}`, root)
    }
    default:
      return undefined
  }
}

function wrap(text: string, root: boolean): string {
  return root ? text : `(${text})`
}

/**
 * A formula string literal. The formula tokenizer reads a backslash escape as
 * the next character, so only the backslash and the quote are escaped and
 * every other character (a newline included) stays as it is.
 */
function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}
