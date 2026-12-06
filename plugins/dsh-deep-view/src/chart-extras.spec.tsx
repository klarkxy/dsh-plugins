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
let WidgetChart: typeof import('./chart.tsx').WidgetChart
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ WidgetChart } = await import('./chart.tsx'))
})
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const t = (key: string) => key
const lookup = () => undefined
const accepted = (view: unknown) => !('error' in checkShownView(undefined, view))

async function render(node: Record<string, unknown>) {
  const root = createRoot(document.getElementById('root')!)
  await act(async () => { root.render(<WidgetChart node={node as unknown as ViewNode} lookup={lookup} t={t} />) })
  return root
}
const marks = () => document.querySelectorAll('.dvui-chart-mark')

describe('chart upgrades', () => {
  it('stacks the series of a bar chart into one column per category', async () => {
    const node = { type: 'chart', kind: 'bar', categories: ['A', 'B'], series: [{ name: 'One', values: [1, 2] }, { name: 'Two', values: [3, 4] }], stacked: true }
    expect(accepted(node)).toBe(true)
    const root = await render(node)
    // Two categories, two segments each; every segment shares its column x.
    expect(marks()).toHaveLength(4)
    const xs = [...marks()].map(mark => mark.getAttribute('x'))
    expect(new Set(xs).size).toBe(2)
    await act(async () => root.unmount())
  })

  it('keeps grouped bars side by side and draws a line series over them', async () => {
    const node = { type: 'chart', kind: 'bar', categories: ['A', 'B'], series: [{ name: 'Bars', values: [1, 2] }, { name: 'Trend', values: [3, 4], type: 'line' }] }
    expect(accepted(node)).toBe(true)
    const root = await render(node)
    // Only the bar series is drawn as a mark; the line series is a path.
    expect(marks()).toHaveLength(2)
    expect(document.querySelectorAll('.dvui-chart-line')).toHaveLength(1)
    await act(async () => root.unmount())
  })

  it('draws a sparkline without axes, ticks or hit targets', async () => {
    const node = { type: 'chart', kind: 'sparkline', categories: ['A', 'B', 'C'], series: [{ values: [1, 4, 2] }] }
    expect(accepted(node)).toBe(true)
    const root = await render(node)
    expect(document.querySelectorAll('.dvui-chart-line')).toHaveLength(1)
    expect(document.querySelectorAll('.dvui-chart-tick')).toHaveLength(0)
    expect(document.querySelectorAll('.dvui-chart-label')).toHaveLength(0)
    expect(document.querySelectorAll('.dvui-chart-hit')).toHaveLength(0)
    await act(async () => root.unmount())
  })

  it('draws the target line and the annotations', async () => {
    const node = { type: 'chart', kind: 'line', categories: ['A', 'B'], series: [{ values: [1, 2] }], target: 1.5,
      annotations: [{ label: 'Launch', value: 2, category: 'B' }, { label: 'Peak' }] }
    expect(accepted(node)).toBe(true)
    const root = await render(node)
    expect(document.querySelectorAll('.dvui-chart-target')).toHaveLength(1)
    expect(document.querySelectorAll('.dvui-chart-annotation-dot')).toHaveLength(2)
    expect([...document.querySelectorAll('.dvui-chart-annotation')].map(item => item.textContent)).toEqual(['1.5', 'Launch', 'Peak'])
    await act(async () => root.unmount())
  })

  it('stacks horizontal bars and labels the total', async () => {
    const node = { type: 'chart', kind: 'hbar', categories: ['A'], series: [{ name: 'One', values: [1] }, { name: 'Two', values: [2] }], stacked: true }
    expect(accepted(node)).toBe(true)
    const root = await render(node)
    expect(marks()).toHaveLength(2)
    expect([...document.querySelectorAll('.dvui-chart-value')].map(item => item.textContent)).toContain('3')
    await act(async () => root.unmount())
  })

  it('rejects the mistakes a model makes', () => {
    for (const view of [
      { type: 'chart', kind: 'bar', categories: ['A'], series: [{ values: [1], type: 'pie' }] },
      { type: 'chart', kind: 'bar', categories: ['A'], series: [{ values: [1] }], stacked: 'yes' },
      { type: 'chart', kind: 'bar', categories: ['A'], series: [{ values: [1] }], target: 'high' },
      { type: 'chart', kind: 'bar', categories: ['A'], series: [{ values: [1] }], annotations: [{ label: '' }] },
      { type: 'chart', kind: 'bar', categories: ['A'], series: [{ values: [1] }], annotations: [{ label: 'x', category: 'Z' }] },
      { type: 'chart', kind: 'bar', categories: ['A'], series: [{ values: [1] }], annotations: Array.from({ length: 9 }, () => ({ label: 'x' })) },
    ]) expect(accepted(view), JSON.stringify(view).slice(0, 60)).toBe(false)
  })
})
