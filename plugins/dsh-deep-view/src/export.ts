// Card Markdown table export: copies every table and chart on a card as
// GitHub-flavoured Markdown tables.
import { TABULAR_TYPES, asText, isNodeVisible, resolve, viewScope } from './core/index.js'
import { chartData, chartMarkdown } from './chart.tsx'
import type { ViewNode } from './contracts.ts'
import { english, type ViewT } from './ui.tsx'

/** Whether the card holds anything a Markdown table can carry. */
export function hasTabular(view: ViewNode): boolean {
  if (TABULAR_TYPES.has(view.type)) return true
  return (view.children ?? []).some(hasTabular)
}

const mdCell = (value: unknown): string => asText(value).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')

function cellMarkdownValue(cell: unknown, lookup: (name: string) => unknown): unknown {
  if (cell !== null && typeof cell === 'object' && !Array.isArray(cell) && (cell as { type?: unknown }).type === 'badge') {
    return isNodeVisible(cell, lookup) ? resolve((cell as { text?: unknown }).text, lookup, '') : ''
  }
  return resolve(cell, lookup, '')
}

function tableMarkdown(node: ViewNode, lookup: (name: string) => unknown): string | undefined {
  if (!isNodeVisible(node, lookup)) return undefined
  const columns = (Array.isArray(node.columns) ? node.columns : []) as { key?: string; label: string }[]
  const rows = (Array.isArray(node.rows) ? node.rows : []).map(row => (Array.isArray(row) ? row : []).map(cell => cellMarkdownValue(cell, lookup)))
  if (columns.length === 0 && rows.length === 0) return undefined
  const width = Math.max(columns.length, ...rows.map(row => row.length), 1)
  const line = (cells: string[]) => '| ' + Array.from({ length: width }, (_, index) => cells[index] ?? '').join(' | ') + ' |'
  return [
    line(columns.map(column => mdCell(column.label ?? column.key))),
    line(Array.from({ length: width }, () => '---')),
    ...rows.map(row => line(row.map(mdCell))),
  ].join('\n')
}

/**
 * Every table and chart of a card as GitHub-flavoured Markdown tables, in card
 * order. Charts read the same data the chart's own copy-data action copies.
 * @param view - the card's view.
 * @param t - widget translator, for the unnamed-series headings.
 * @param lookup - value scope; defaults to the declared inputs.
 */
export function cardMarkdown(view: ViewNode, t: ViewT = english, lookup: (name: string) => unknown = viewScope(view)): string {
  const sections: string[] = []
  const walk = (node: ViewNode) => {
    if (!isNodeVisible(node, lookup)) return
    if (node.type === 'table') {
      const table = tableMarkdown(node, lookup)
      if (table !== undefined) sections.push(table)
    } else if (node.type === 'chart') {
      const data = chartData(node, lookup)
      if (data.categories.length > 0 || (data.scatter !== undefined && data.scatter.points.length > 0)) {
        sections.push(chartMarkdown(data, t))
      }
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(view)
  return sections.join('\n\n')
}
