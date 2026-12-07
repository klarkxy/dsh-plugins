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

  it('normalises the box-plot median line so the draw animation covers it', async () => {
    const node = { type: 'chart', kind: 'boxplot', boxes: [{ label: 'A', min: 1, q1: 3, median: 5, q3: 7, max: 9 }, { label: 'B', min: 2, q1: 4, median: 6, q3: 8, max: 10 }] }
    expect(accepted(node)).toBe(true)
    const root = await render(node)
    const medians = [...document.querySelectorAll('.dvui-chart-line')]
    expect(medians).toHaveLength(2)
    // The stylesheet draws a line as one dash of length 1, so a line without a
    // normalised path length would show a single 1px dash instead of the median.
    for (const median of medians) expect(median.getAttribute('pathLength')).toBe('1')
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
      // A kind with no value axis cannot place a target line or an annotation.
      { type: 'chart', kind: 'donut', categories: ['A'], series: [{ values: [1] }], target: 1 },
      { type: 'chart', kind: 'funnel', categories: ['A'], series: [{ values: [1] }], annotations: [{ label: 'x', value: 1 }] },
    ]) expect(accepted(view), JSON.stringify(view).slice(0, 60)).toBe(false)
  })
})

describe('chart review fixes', () => {
  it('keeps a line series out of a stacked bar and draws it over the bars', async () => {
    const node = { type: 'chart', kind: 'bar', categories: ['A', 'B'], series: [
      { name: 'One', values: [10, 20] }, { name: 'Two', values: [5, 8] }, { name: 'Trend', values: [12, 15], type: 'line' },
    ], stacked: true }
    expect(accepted(node)).toBe(true)
    const root = await render(node)
    // Two categories x two stacked bar series: the line series adds no segment.
    expect(marks()).toHaveLength(4)
    expect(document.querySelectorAll('.dvui-chart-line')).toHaveLength(1)
    await act(async () => root.unmount())
  })

  it('fills each stacked area layer between its own line and the layer below', async () => {
    const node = { type: 'chart', kind: 'area', categories: ['A', 'B'], series: [{ name: 'One', values: [2, 4] }, { name: 'Two', values: [3, 1] }], stacked: true }
    const root = await render(node)
    const areas = [...document.querySelectorAll('.dvui-chart-area')].map(item => item.getAttribute('d')!)
    expect(areas).toHaveLength(2)
    const ys = (d: string) => d.replace('z', '').split('L').map(part => part.replace('M', '')).filter(part => part.includes(',')).map(part => Number(part.split(',')[1]))
    const closing = (d: string) => ys(d).slice(-2)
    // The first layer closes on the flat zero baseline; the second closes on the
    // first layer's line, which is not flat.
    expect(new Set(closing(areas[0]!)).size).toBe(1)
    expect(new Set(closing(areas[1]!)).size).toBe(2)
    await act(async () => root.unmount())
  })

  it('keeps a mixed-sign stack inside the value axis', async () => {
    const node = { type: 'chart', kind: 'bar', categories: ['A'], series: [
      { name: 'One', values: [6] }, { name: 'Two', values: [6] }, { name: 'Three', values: [-2] },
    ], stacked: true }
    const root = await render(node)
    // The positive stack reaches 12, past the algebraic total of 10.
    const gridTop = Math.min(...[...document.querySelectorAll('.dvui-chart-grid')].map(line => Number(line.getAttribute('y1'))))
    const markTop = Math.min(...[...marks()].map(mark => Number(mark.getAttribute('y'))))
    expect(markTop).toBeGreaterThanOrEqual(gridTop)
    await act(async () => root.unmount())
  })

  it('anchors the tooltip on the top of a stack', async () => {
    const node = { type: 'chart', kind: 'bar', categories: ['A'], series: [{ name: 'One', values: [10] }, { name: 'Two', values: [10] }], stacked: true }
    const root = await render(node)
    const svg = document.querySelector('.dvui-chart-svg')!
    await act(async () => { svg.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    // The Ask button sits beside the tip, so the box that holds both is what
    // the chart anchors on the stack.
    const box = document.querySelector('.dvui-chart-tip-box')!
    const top = Number((box as HTMLElement).style.top.replace('px', ''))
    const markTop = Math.min(...[...marks()].map(mark => Number(mark.getAttribute('y'))))
    // The stack reaches 20, so the tip sits on the bar top rather than on 10.
    expect(top).toBeCloseTo(markTop, 3)
    await act(async () => root.unmount())
  })

  it('draws a horizontal line series as a line and stacks the two signs apart', async () => {
    const node = { type: 'chart', kind: 'hbar', categories: ['A'], series: [
      { name: 'One', values: [-2] }, { name: 'Two', values: [3] }, { name: 'Trend', values: [1], type: 'line' },
    ], stacked: true }
    const root = await render(node)
    expect(marks()).toHaveLength(2)
    expect(document.querySelectorAll('.dvui-chart-line')).toHaveLength(1)
    // The second segment starts where the first one ends instead of running back over it.
    const rects = [...marks()].map(mark => ({ x: Number(mark.getAttribute('x')), w: Number(mark.getAttribute('width')) }))
    expect(rects[0]!.x + rects[0]!.w).toBeLessThanOrEqual(rects[1]!.x + 1e-6)
    const total = document.querySelector('.dvui-chart-value')!
    expect(total.textContent).toBe('1')
    expect(total.getAttribute('text-anchor')).toBeNull()
    await act(async () => root.unmount())
  })

  it('puts a negative stacked total outside the bar instead of on top of it', async () => {
    const root = await render({ type: 'chart', kind: 'hbar', categories: ['A'], series: [{ values: [-2] }, { values: [-3] }], stacked: true })
    const total = document.querySelector('.dvui-chart-value')!
    expect(total.textContent).toBe('-5')
    expect(total.getAttribute('text-anchor')).toBe('end')
    await act(async () => root.unmount())
  })

  it('draws the target line and the annotations on a horizontal bar and a waterfall', async () => {
    const root = await render({ type: 'chart', kind: 'hbar', categories: ['A'], series: [{ values: [2] }], target: 5, annotations: [{ label: 'Goal', value: 5, category: 'A' }] })
    expect(document.querySelectorAll('.dvui-chart-target')).toHaveLength(1)
    expect(document.querySelectorAll('.dvui-chart-annotation-dot')).toHaveLength(1)
    expect([...document.querySelectorAll('.dvui-chart-annotation')].map(item => item.textContent)).toContain('Goal')
    await act(async () => root.unmount())

    const fall = await render({ type: 'chart', kind: 'waterfall', categories: ['A'], series: [{ values: [2] }], target: 1, annotations: [{ label: 'Goal', value: 1 }] })
    expect(document.querySelectorAll('.dvui-chart-target')).toHaveLength(1)
    expect(document.querySelectorAll('.dvui-chart-annotation-dot')).toHaveLength(1)
    await act(async () => fall.unmount())
  })

  it('lets a sparkline follow its data instead of always starting at zero', async () => {
    const root = await render({ type: 'chart', kind: 'sparkline', categories: ['A', 'B', 'C', 'D', 'E'], series: [{ values: [980, 990, 1000, 1010, 1020] }] })
    const path = document.querySelector('.dvui-chart-line')!.getAttribute('d')!
    const ys = [...path.matchAll(/,(-?[\d.]+)/g)].map(match => Number(match[1]))
    // The 40-unit rise now fills the plot instead of about 4% of it.
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(20)
    await act(async () => root.unmount())
  })

  it('flips an annotation label away from the right edge', async () => {
    const node = { type: 'chart', kind: 'line', categories: Array.from({ length: 8 }, (_, at) => `C${at}`),
      series: [{ values: Array.from({ length: 8 }, () => 1) }], annotations: [{ label: '正式发布', value: 1, category: 'C7' }] }
    const root = await render(node)
    expect(document.querySelector('.dvui-chart-annotation')!.getAttribute('text-anchor')).toBe('end')
    await act(async () => root.unmount())
  })

  it('keeps large-flow sankey nodes inside the SVG height and handles hbar with all bar series hidden', async () => {
    const sankeyRoot = await render({
      type: 'chart',
      kind: 'sankey',
      links: [
        { source: 'In', target: 'A', value: 5000 },
        { source: 'In', target: 'B', value: 5000 },
        { source: 'In', target: 'C', value: 5000 },
        { source: 'In', target: 'D', value: 5000 },
        { source: 'In', target: 'E', value: 5000 },
        { source: 'In', target: 'F', value: 5000 },
      ],
    })
    const svgHeight = Number(document.querySelector('.dvui-chart-svg')!.getAttribute('height'))
    const rects = [...document.querySelectorAll('rect.dvui-chart-mark')]
    expect(rects.length).toBeGreaterThan(0)
    for (const rect of rects) {
      const bottom = Number(rect.getAttribute('y')) + Number(rect.getAttribute('height'))
      expect(bottom).toBeLessThanOrEqual(svgHeight)
    }
    await act(async () => sankeyRoot.unmount())

    const hbarRoot = await render({
      type: 'chart',
      kind: 'hbar',
      categories: ['Q1', 'Q2'],
      series: [{ name: 'Bars', values: [10, 20] }, { name: 'Trend', values: [15, 25], type: 'line' }],
    })
    const barLegendBtn = [...document.querySelectorAll<HTMLButtonElement>('.dvui-chart-key')][0]!
    await act(async () => barLegendBtn.click())
    expect(Number(document.querySelector('.dvui-chart-svg')!.getAttribute('height'))).toBeGreaterThan(50)
    await act(async () => hbarRoot.unmount())
  })
})
