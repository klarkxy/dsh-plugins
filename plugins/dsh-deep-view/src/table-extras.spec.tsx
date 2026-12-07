import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { checkShownView } from './core/index.js'
import type { ViewNode } from './contracts.ts'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let createRoot: typeof import('react-dom/client').createRoot
let WidgetCard: typeof import('./widget.tsx').WidgetCard
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ WidgetCard } = await import('./widget.tsx'))
})
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const t = (key: string) => key
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
const accepted = (view: unknown) => !('error' in checkShownView(undefined, view))

async function render(view: Record<string, unknown>) {
  const root = createRoot(document.getElementById('root')!)
  await act(async () => { root.render(<WidgetCard view={view as unknown as ViewNode} t={t} labels={labels} localOnly />) })
  return root
}
const firstColumn = () => [...document.querySelectorAll('.dvui-table tbody tr')].map(row => row.querySelector('td')!.textContent)

const SORTABLE = { type: 'table', sortable: true,
  columns: [{ key: 'name', label: 'Name' }, { key: 'score', label: 'Score' }],
  rows: [['Beta', 2], ['Alpha', 3], ['Gamma', 1]] }

describe('table upgrades', () => {
  it('renders every column format', async () => {
    const root = await render({ type: 'table', columns: [
      { key: 'n', label: 'N', format: 'number' },
      { key: 'c', label: 'C', format: 'currency', currency: 'EUR' },
      { key: 'p', label: 'P', format: 'percent' },
      { key: 'b', label: 'B', format: 'badge' },
      { key: 'r', label: 'R', format: 'bar' },
      { key: 's', label: 'S', format: 'sparkline' },
    ], rows: [[1234.5, 20, 12.5, 'At risk', 30, [1, 4, 2]]] })
    const cells = [...document.querySelectorAll('.dvui-table tbody td')]
    expect(cells[0]!.textContent).toBe('1,235')
    expect(cells[1]!.textContent).toContain('20.00')
    expect(cells[2]!.textContent).toBe('12.5%')
    expect(cells[3]!.querySelector('.dvui-badge')?.textContent).toBe('At risk')
    expect(cells[4]!.querySelector('.dvui-table-bar i')?.getAttribute('style')).toContain('100%')
    expect(cells[5]!.querySelector('svg.dvui-table-spark .dvui-chart-line')).not.toBeNull()
    await act(async () => root.unmount())
  })

  it('sorts by a clicked header through ascending, descending and the model order', async () => {
    const root = await render(SORTABLE)
    const headers = document.querySelectorAll('.dvui-table-sort')
    expect(headers).toHaveLength(2)
    expect(firstColumn()).toEqual(['Beta', 'Alpha', 'Gamma'])
    const score = headers[1] as HTMLButtonElement
    await act(async () => { score.click() })
    expect(firstColumn()).toEqual(['Gamma', 'Beta', 'Alpha'])
    expect(document.querySelectorAll('.dvui-table thead th')[1]!.getAttribute('aria-sort')).toBe('ascending')
    await act(async () => { score.click() })
    expect(firstColumn()).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(document.querySelectorAll('.dvui-table thead th')[1]!.getAttribute('aria-sort')).toBe('descending')
    await act(async () => { score.click() })
    expect(firstColumn()).toEqual(['Beta', 'Alpha', 'Gamma'])
    await act(async () => root.unmount())
  })

  it('highlights the declared rows and freezes the first column', async () => {
    const root = await render({ ...SORTABLE, highlightRows: [1], freezeFirstColumn: true })
    expect(document.querySelector('.dvui-table-wrap')!.className).toContain('dvui-table-frozen')
    expect([...document.querySelectorAll('.dvui-table tbody tr')].map(row => row.hasAttribute('data-highlight'))).toEqual([false, true, false])
    expect(document.querySelectorAll('.dvui-table-sticky')).toHaveLength(4)
    await act(async () => root.unmount())
  })

  it('leaves an existing table exactly as it was', async () => {
    const root = await render({ type: 'table', columns: [{ key: 'a', label: 'A' }], rows: [['plain']] })
    expect(document.querySelector('.dvui-table-wrap')!.className).toBe('dvui-table-wrap')
    expect(document.querySelectorAll('.dvui-table-sort')).toHaveLength(0)
    expect(document.querySelectorAll('.dvui-table-sticky')).toHaveLength(0)
    expect(document.querySelectorAll('[data-highlight]')).toHaveLength(0)
    expect(document.querySelector('.dvui-table thead th')!.textContent).toBe('A')
    await act(async () => root.unmount())
  })

  it('accepts the new props and rejects the mistakes a model makes', () => {
    expect(accepted({ ...SORTABLE, highlightRows: [0, 2], freezeFirstColumn: true })).toBe(true)
    expect(accepted({ type: 'table', columns: [{ key: 's', label: 'S', format: 'sparkline' }], rows: [[[1, 2, 3]]] })).toBe(true)
    for (const view of [
      { type: 'table', columns: [{ key: 'a', label: 'A', format: 'pie' }], rows: [[1]] },
      { type: 'table', columns: [{ key: 'a', label: 'A', format: 'currency', currency: 'EU' }], rows: [[1]] },
      { type: 'table', columns: [{ key: 'a', label: 'A' }], rows: [[1]], highlightRows: [5] },
      { type: 'table', columns: [{ key: 'a', label: 'A', format: 'sparkline' }], rows: [[1]] },
      { type: 'table', columns: [{ key: 'a', label: 'A', format: 'sparkline' }], rows: [[[1, 'x']]] },
      { type: 'table', columns: [{ key: 'a', label: 'A' }], rows: [[1]], sortable: 'yes' },
    ]) expect(accepted(view), JSON.stringify(view).slice(0, 60)).toBe(false)
  })

  it('sorts a numeric column by value, not by dictionary order', async () => {
    const root = await render({ type: 'table', sortable: true,
      columns: [{ key: 'n', label: 'N' }], rows: [['10'], ['2'], ['3']] })
    const header = document.querySelector('.dvui-table-sort') as HTMLButtonElement
    await act(async () => { header.click() })
    expect(firstColumn()).toEqual(['2', '3', '10'])
    await act(async () => { header.click() })
    expect(firstColumn()).toEqual(['10', '3', '2'])
    await act(async () => root.unmount())
  })

  it('announces the series a sparkline cell draws', async () => {
    const root = await render({ type: 'table', columns: [{ key: 's', label: 'S', format: 'sparkline' }], rows: [[[1, 4, 2]]] })
    const spark = document.querySelector('svg.dvui-table-spark')!
    expect(spark.getAttribute('role')).toBe('img')
    expect(spark.getAttribute('aria-label')).toBe('1, 4, 2')
    await act(async () => root.unmount())
  })
})
