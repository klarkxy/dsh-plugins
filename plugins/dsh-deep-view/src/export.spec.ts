import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { buildExportSvg, cardMarkdown, exportFileName, hasTabular, prepareExportNode, sanitizeViewForExport } from './export.ts'
import { chartData, chartMarkdown } from './chart.tsx'
import { viewScope } from './core/index.js'
import type { ViewNode } from './contracts.ts'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })

describe('sanitizeViewForExport', () => {
  it('drops every answer control and keeps the declared display and local inputs', () => {
    const view: ViewNode = { type: 'stack', children: [
      { type: 'metric', label: 'Total', value: 42 },
      { type: 'number', id: 'price', label: 'Price', value: 2 },
      { type: 'options', id: 'pick', options: [{ label: 'One' }] },
      { type: 'form', id: 'ask', fields: [{ id: 'token', label: 'Token', value: 'sk-secret-value' }] },
      { type: 'row', children: [{ type: 'confirm', id: 'go' }, { type: 'text', text: 'kept' }] },
    ] }
    const clean = sanitizeViewForExport(view)
    expect(JSON.stringify(clean)).not.toContain('sk-secret-value')
    expect(JSON.stringify(clean)).not.toContain('options')
    expect(JSON.stringify(clean)).not.toContain('confirm')
    expect(JSON.stringify(clean)).not.toContain('form')
    expect(clean.children?.map(child => child.type)).toEqual(['metric', 'number', 'row'])
    expect(clean.children?.[2]?.children?.map(child => child.type)).toEqual(['text'])
    // The declared view is never mutated.
    expect(view.children).toHaveLength(5)
  })
  it('exports a card that is nothing but an answer control as an empty stack', () => {
    expect(sanitizeViewForExport({ type: 'confirm', id: 'go' })).toEqual({ type: 'stack', children: [] })
  })
})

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
})

describe('PNG export markup', () => {
  it('wraps markup with the stylesheet and the resolved theme declarations', () => {
    const svg = buildExportSvg({
      markup: '<p class="dvui-title">Card</p>',
      css: '.dvui-root { color: red }',
      declarations: 'color-scheme:dark;--dsw-alias-bg-base:#121418',
      scheme: 'dark',
      width: 640,
      height: 320,
    })
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320"')).toBe(true)
    expect(svg).toContain('<foreignObject x="0" y="0" width="640" height="320">')
    expect(svg).toContain('class="dvui-root" data-dvui-scheme="dark"')
    expect(svg).toContain('style="color-scheme:dark;--dsw-alias-bg-base:#121418"')
    expect(svg).toContain('<style><![CDATA[.dvui-root { color: red }]]></style>')
    expect(svg).toContain('<p class="dvui-title">Card</p>')
  })
  it('keeps the sheet and the declarations inside their own syntax', () => {
    const svg = buildExportSvg({
      markup: '<p>x</p>',
      css: 'a::after { content: "]]>" }',
      declarations: 'color-scheme:light;--dsw-alias-label-primary:rgb(1 2 3)',
      scheme: 'light',
      width: 10,
      height: 10,
    })
    expect(svg).toContain(']] >')
    expect(svg.match(/<!\[CDATA\[/g)).toHaveLength(1)
    expect(svg).toContain('style="color-scheme:light;--dsw-alias-label-primary:rgb(1 2 3)"')
  })
  it('names the download after the card title', () => {
    expect(exportFileName('Sales by Region')).toBe('sales-by-region.png')
    expect(exportFileName('  营收  ')).toBe('deep-view-card.png')
    expect(exportFileName('')).toBe('deep-view-card.png')
  })
})

describe('prepareExportNode', () => {
  it('replaces a canvas with a note, drops remote images and keeps declared control values', () => {
    const doc = dom.window.document
    doc.body.innerHTML = '<div id="host"><canvas></canvas><img src="https://tiles.example/1.png" alt="tile"><img src="data:image/png;base64,AAA" alt="inline"><input type="number" value="2"><textarea>typed</textarea></div>'
    const host = doc.getElementById('host') as HTMLElement
    const number = host.querySelector('input') as HTMLInputElement
    number.value = '5'
    const clone = prepareExportNode(host, doc, 'not included')
    expect(clone.querySelector('canvas')).toBeNull()
    expect(clone.querySelector('.dvui-export-note')?.textContent).toBe('not included')
    expect(clone.querySelectorAll('img')).toHaveLength(1)
    expect(clone.querySelector('img')?.getAttribute('alt')).toBe('inline')
    expect(clone.querySelector('input')?.getAttribute('value')).toBe('5')
    expect(clone.querySelector('textarea')?.textContent).toBe('typed')
    // The live card is left alone.
    expect(host.querySelector('canvas')).not.toBeNull()
  })

  it('strips offscreen hiding styles and local preview notes, sanitizes quiz/flashcard/stepper, and exports badge cells and scatter tables', () => {
    const doc = dom.window.document
    doc.body.innerHTML = '<div id="offscreen" aria-hidden="true" style="position:fixed;left:-10000px;opacity:0"><p>Visible</p><p class="dvui-local-note">Local only</p></div>'
    const clone = prepareExportNode(doc.getElementById('offscreen') as HTMLElement, doc, 'not included')
    expect(clone.getAttribute('style')).toBeNull()
    expect(clone.getAttribute('aria-hidden')).toBeNull()
    expect(clone.querySelector('.dvui-local-note')).toBeNull()
    expect(clone.textContent).toContain('Visible')

    const withInteractive: ViewNode = {
      type: 'stack',
      children: [
        { type: 'text', text: 'Summary' },
        { type: 'quiz', id: 'q', questions: [{ id: 'a', label: 'Q', options: [{ label: 'X' }, { label: 'Y' }], answer: 'X' }] },
        { type: 'flashcard', id: 'f', cards: [{ front: 'A', back: 'B' }] },
        { type: 'stepper', id: 's', items: [{ label: 'Step 1' }] },
      ],
    }
    expect(sanitizeViewForExport(withInteractive).children?.map(c => c.type)).toEqual(['text'])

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
})
