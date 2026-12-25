import { describe, expect, it } from 'vitest'
import { cardMarkdown, hasTabular } from './export.ts'
import { chartData, chartMarkdown } from './chart.tsx'
import { viewScope } from './core/index.js'
import type { ViewNode } from './contracts.ts'

describe('cardMarkdown', () => {
  const lookup = viewScope({ type: 'stack', children: [{ type: 'number', id: 'count', label: 'Count', value: 3 }] })
  it('writes a table as a Markdown table with escaped cells', () => {
    const view: ViewNode = { type: 'table', columns: [{ key: 'team', label: 'Team' }, { key: 'note', label: 'Note' }], rows: [['Core', 'a|b'], ['Edge', 'two\nlines']] }
    expect(cardMarkdown(view)).toBe(
      '| Team | Note |\n| --- | --- |\n| Core | a\\|b |\n| Edge | two<br>lines |',
    )
  })
  it('reuses the chart data path for a chart card', () => {
    const view: ViewNode = { type: 'chart', kind: 'bar', categories: ['Q1', 'Q2'], series: [{ name: 'Revenue', values: [1, 2] }] }
    const data = chartData(view, lookup)
    expect(cardMarkdown(view)).toBe(chartMarkdown(data))
    expect(cardMarkdown(view)).toBe('|  | Revenue |\n| --- | --- |\n| Q1 | 1 |\n| Q2 | 2 |')
  })
  it('reads live values through a supplied scope and joins sections in card order', () => {
    const view: ViewNode = { type: 'stack', children: [
      { type: 'number', id: 'count', label: 'Count', value: 3 },
      { type: 'table', columns: [{ key: 'n', label: 'N' }], rows: [[{ '=': 'count' }]] },
      { type: 'chart', categories: ['A'], series: [{ values: [{ '=': 'count * 2' }] }] },
    ] }
    // The same card at declared defaults reads 3, and at live values reads 7.
    expect(cardMarkdown(view)).toBe('| N |\n| --- |\n| 3 |\n\n|  | Value |\n| --- | --- |\n| A | 6 |')
    const live = viewScope(view, { count: 7 })
    expect(cardMarkdown(view, undefined, live)).toBe('| N |\n| --- |\n| 7 |\n\n|  | Value |\n| --- | --- |\n| A | 14 |')
  })
  it('reports whether a card holds anything tabular', () => {
    expect(cardMarkdown({ type: 'text', text: 'plain' })).toBe('')
    expect(hasTabular({ type: 'text', text: 'plain' })).toBe(false)
    expect(hasTabular({ type: 'stack', children: [{ type: 'table', columns: [], rows: [] }] })).toBe(true)
    expect(hasTabular({ type: 'chart', categories: ['A'], series: [{ values: [1] }] })).toBe(true)
  })
  it('exports badge cells and scatter charts as Markdown tables', () => {
    const tableWithBadge: ViewNode = {
      type: 'table',
      columns: [{ key: 'service', label: 'Service' }, { key: 'status', label: 'Status' }],
      rows: [['API', { type: 'badge', text: 'Healthy', tone: 'good' } as unknown as string]],
    }
    expect(cardMarkdown(tableWithBadge)).toContain('| API | Healthy |')

    const scatter: ViewNode = {
      type: 'chart',
      kind: 'scatter' as never,
      xKey: 'day',
      yKey: 'cost',
      colorKey: 'team',
      data: [{ day: 1, cost: 12, team: 'A' }],
    }
    expect(hasTabular(scatter)).toBe(true)
    expect(cardMarkdown(scatter)).toContain('| day | cost | team |')
    expect(cardMarkdown(scatter)).toContain('| 1 | 12 | A |')
  })
  it('skips tables, charts, containers, and inline badge cells hidden by when', () => {
    const view: ViewNode = {
      type: 'stack',
      state: { showTable: false, showBadge: false },
      children: [
        {
          type: 'table',
          when: { '=': 'showTable' },
          columns: [{ key: 'k', label: 'HiddenTable' }],
          rows: [['secret']],
        },
        {
          type: 'stack',
          when: false,
          children: [{ type: 'chart', categories: ['X'], series: [{ name: 'HiddenChart', values: [99] }] }],
        },
        {
          type: 'table',
          columns: [{ key: 'svc', label: 'Service' }, { key: 'st', label: 'Status' }],
          rows: [['API', { type: 'badge', text: 'Secret', tone: 'warn', when: { '=': 'showBadge' } } as unknown as string]],
        },
      ],
    }
    const hiddenMd = cardMarkdown(view)
    expect(hiddenMd).not.toContain('HiddenTable')
    expect(hiddenMd).not.toContain('HiddenChart')
    expect(hiddenMd).not.toContain('Secret')
    expect(hiddenMd).toContain('| API |  |')

    const revealedMd = cardMarkdown(view, undefined, viewScope(view, { showTable: true, showBadge: true }))
    expect(revealedMd).toContain('HiddenTable')
    expect(revealedMd).toContain('| API | Secret |')
    expect(revealedMd).not.toContain('HiddenChart')
  })
})
