// The DOM behaviour the review of the native component set (#80) asked for:
// answer controls, panels, captions, the entity picture and the chart kinds.
import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ChartTable, WidgetChart, chartCsv, chartData } from './chart.tsx'
import type { ViewNode } from './contracts.ts'
import { WidgetCard } from './widget.tsx'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => { createRoot = (await import('react-dom/client')).createRoot })
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const t = (key: string) => key
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
const LINE = String.fromCharCode(10)
const setValue = (field: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
  setter.call(field, value)
  field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}

async function renderCard(element: React.ReactElement) {
  const root = createRoot(document.getElementById('root')!)
  await act(async () => { root.render(element) })
  return root
}
async function renderChart(node: Record<string, unknown>) {
  const root = createRoot(document.getElementById('root')!)
  await act(async () => { root.render(<WidgetChart node={node as unknown as ViewNode} lookup={() => undefined} t={t} />) })
  return root
}
const press = async (target: Element, key: string) => {
  await act(async () => { target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true })) })
}

describe('native component set: follow-up chips', () => {
  const view = { type: 'suggestions' as const, id: 'next', items: [{ label: '生成脚本', prompt: '生成隔离验收脚本' }] }

  it('fills the composer instead of answering, even when the card can answer', async () => {
    const onSubmit = vi.fn()
    const onFillDraft = vi.fn()
    const root = await renderCard(<WidgetCard view={view} t={t} labels={labels} onSubmit={onSubmit} onFillDraft={onFillDraft} />)
    const chip = document.querySelector<HTMLButtonElement>('.dvui-suggestion')!
    expect(chip.disabled).toBe(false)
    await act(async () => { chip.click() })
    expect(onFillDraft).toHaveBeenCalledWith('next', { chosen: '生成隔离验收脚本' })
    expect(onSubmit).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('disables the chips when the card cannot fill the composer', async () => {
    const onSubmit = vi.fn()
    const root = await renderCard(<WidgetCard view={view} t={t} labels={labels} onSubmit={onSubmit} />)
    const chip = document.querySelector<HTMLButtonElement>('.dvui-suggestion')!
    expect(chip.disabled).toBe(true)
    await act(async () => { chip.click() })
    expect(onSubmit).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })
})

describe('native component set: quiz marking', () => {
  const view = { type: 'quiz' as const, id: 'quiz', questions: [
    { id: 'q1', label: 'Q', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], answer: 'b', explanation: '因为 B' },
  ] }

  it('reveals nothing on a card that cannot be answered', async () => {
    const root = await renderCard(<WidgetCard view={view} t={t} labels={labels} settled />)
    expect(document.querySelector('.dvui-option[data-right]')).toBeNull()
    expect(document.querySelector('.dvui-option[data-wrong]')).toBeNull()
    expect(document.querySelector('.dvui-quiz-explanation')).toBeNull()
    expect([...document.querySelectorAll<HTMLButtonElement>('.dvui-option')].every(option => option.disabled)).toBe(true)
    await act(async () => root.unmount())
  })

  it('marks the pick and shows the explanation once this quiz has its own answer', async () => {
    const answer = { id: 'v1', action: 'quiz', values: { answers: { q1: 'a' } } }
    const root = await renderCard(<WidgetCard view={view} t={t} labels={labels} settled answer={answer} />)
    expect(document.querySelector('.dvui-option[data-right]')!.textContent).toContain('B')
    expect(document.querySelector('.dvui-option[data-wrong]')!.textContent).toContain('A')
    expect(document.querySelector('.dvui-quiz-explanation')!.textContent).toBe('因为 B')
    await act(async () => root.unmount())
  })
})

describe('native component set: panels', () => {
  const tabsView = { type: 'tabs' as const, label: '方案', children: [
    { type: 'stack' as const, label: '概览', children: [{ type: 'text' as const, text: '一' }] },
    { type: 'stack' as const, label: '细节', children: [{ type: 'text' as const, text: '二' }] },
    { type: 'stack' as const, label: '附录', children: [{ type: 'text' as const, text: '三' }] },
  ] }

  it('moves between tabs with the arrow keys, Home and End', async () => {
    const root = await renderCard(<WidgetCard view={tabsView} t={t} labels={labels} />)
    const list = document.querySelector<HTMLElement>('[role=tablist]')!
    const tabs = () => [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')]
    await press(list, 'ArrowRight')
    expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false'])
    // The selection is the only tab in the Tab order, and focus follows it.
    expect(tabs().map(tab => tab.tabIndex)).toEqual([-1, 0, -1])
    expect(document.activeElement).toBe(tabs()[1])
    await press(list, 'End')
    expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true')
    await press(list, 'ArrowRight')
    expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true')
    await press(list, 'Home')
    expect(tabs()[0]!.getAttribute('aria-selected')).toBe('true')
    await act(async () => root.unmount())
  })

  it('keeps an unsent form draft when its panel is folded or its tab is left', async () => {
    const form = { type: 'form' as const, id: 'f', fields: [{ id: 'name', label: '姓名' }] }
    const view = { type: 'stack' as const, children: [
      { type: 'accordion' as const, children: [
        { type: 'stack' as const, label: '一', children: [form] },
        { type: 'stack' as const, label: '二', children: [{ type: 'text' as const, text: '第二段' }] },
      ] },
      { type: 'tabs' as const, children: [
        { type: 'stack' as const, label: '甲', children: [form] },
        { type: 'stack' as const, label: '乙', children: [{ type: 'text' as const, text: '乙内容' }] },
      ] },
    ] }
    // A form only renders its inputs on a card that can answer, so it needs handlers.
    const root = await renderCard(<WidgetCard view={view} t={t} labels={labels} onSubmit={vi.fn()} onFillDraft={vi.fn()} />)
    const accordionBody = document.querySelector<HTMLElement>('.dvui-accordion-body')!
    const tabPanel = document.querySelector<HTMLElement>('.dvui-tabpanel')!
    await act(async () => { setValue(accordionBody!.querySelector('input')!, '张三') })
    await act(async () => { setValue(tabPanel!.querySelector('input')!, '李四') })
    const heads = [...document.querySelectorAll<HTMLButtonElement>('.dvui-accordion-head')]
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')]
    await act(async () => { heads[0]!.click() })
    await act(async () => { tabs[1]!.click() })
    expect(accordionBody!.hidden).toBe(true)
    expect(tabPanel!.hidden).toBe(true)
    // The panels are only hidden, so what was typed in them is still there.
    expect(accordionBody!.querySelector('input')!.value).toBe('张三')
    expect(tabPanel!.querySelector('input')!.value).toBe('李四')
    await act(async () => root.unmount())
  })

  it('keeps a grid cell and an accordion row mounted when an earlier slot fills', async () => {
    const first = { type: 'stack' as const, children: [{ type: 'text' as const, text: 'A' }] }
    const second = { type: 'stack' as const, children: [{ type: 'text' as const, text: 'B' }] }
    const slot = [{ path: [] as number[], index: 0, shape: 'block' as const }]
    const root = createRoot(document.getElementById('root')!)
    // Only the second child has resolved; the first is still a streaming slot.
    await act(async () => { root.render(<WidgetCard view={{ type: 'grid', cols: 2, children: [second] }} t={t} labels={labels} skeletons={slot} />) })
    const cell = document.querySelectorAll<HTMLElement>('.dvui-grid-cell')[1]!
    expect(cell.textContent).toContain('B')
    await act(async () => { root.render(<WidgetCard view={{ type: 'grid', cols: 2, children: [first, second] }} t={t} labels={labels} skeletons={[]} />) })
    // The key follows the slot, so the cell already on screen is not remounted.
    expect(document.querySelectorAll<HTMLElement>('.dvui-grid-cell')[1]).toBe(cell)

    await act(async () => { root.render(<WidgetCard view={{ type: 'accordion', children: [second] }} t={t} labels={labels} skeletons={slot} />) })
    const row = document.querySelectorAll<HTMLElement>('.dvui-accordion-item')[1]!
    expect(row.textContent).toContain('B')
    await act(async () => { root.render(<WidgetCard view={{ type: 'accordion', children: [first, second] }} t={t} labels={labels} skeletons={[]} />) })
    expect(document.querySelectorAll<HTMLElement>('.dvui-accordion-item')[1]).toBe(row)
    await act(async () => root.unmount())
  })
})

describe('native component set: captions and the entity picture', () => {
  it('shows a caption written as a formula on the new display components', async () => {
    const view = { type: 'stack' as const, children: [
      { type: 'number' as const, id: 'n', label: 'N', value: 3 },
      { type: 'timeline' as const, items: [{ label: '起点' }], caption: { '=': 'n * 2' } },
      { type: 'tree' as const, items: [{ label: '根' }], caption: { '=': 'n * 3' } },
      { type: 'kanban' as const, columns: [{ label: '待办' }], caption: { '=': 'n * 4' } },
      { type: 'entity' as const, label: 'E', caption: { '=': 'n * 5' } },
      { type: 'diff' as const, original: 'a', modified: 'b', caption: { '=': 'n * 6' } },
    ] }
    const root = await renderCard(<WidgetCard view={view} t={t} labels={labels} />)
    expect([...document.querySelectorAll('.dvui-caption')].map(node => node.textContent)).toEqual(['6', '9', '12', '15', '18'])
    await act(async () => root.unmount())
  })

  it('shows the caption of a quiz, a flashcard and a stepper', async () => {
    const view = { type: 'stack' as const, children: [
      { type: 'quiz' as const, id: 'q', caption: '先作答再提交', questions: [{ id: 'q1', label: 'Q', options: [{ label: 'A' }, { label: 'B' }], answer: 'A' }] },
      { type: 'flashcard' as const, id: 'f', label: '卡片', caption: '先看正面再翻转', cards: [{ front: 'F', back: 'B' }] },
      { type: 'stepper' as const, id: 's', label: '步骤', caption: '一步一步来', items: [{ label: 'S1' }] },
    ] }
    const root = await renderCard(<WidgetCard view={view} t={t} labels={labels} />)
    expect([...document.querySelectorAll('.dvui-caption')].map(node => node.textContent)).toEqual(['先作答再提交', '先看正面再翻转', '一步一步来'])
    await act(async () => root.unmount())
  })

  it('tries a revised entity picture again after an earlier load failed', async () => {
    const root = await renderCard(<WidgetCard view={{ type: 'entity', label: '深度视图', image: { src: 'https://example.com/a.png', alt: 'A' } }} t={t} labels={labels} />)
    await act(async () => { document.querySelector('img.dvui-entity-img')!.dispatchEvent(new dom.window.Event('error')) })
    expect(document.querySelector('.dvui-entity-placeholder')).not.toBeNull()
    await act(async () => { root.render(<WidgetCard view={{ type: 'entity', label: '深度视图', image: { src: 'https://example.com/b.png', alt: 'B' } }} t={t} labels={labels} />) })
    const retried = document.querySelector<HTMLImageElement>('img.dvui-entity-img')
    expect(retried).not.toBeNull()
    expect(retried!.getAttribute('src')).toBe('https://example.com/b.png')
    await act(async () => root.unmount())
  })

  it('says a local-only card sends no answer for the new answer components', async () => {
    const views = [
      { type: 'suggestions' as const, id: 'next', items: [{ label: 'A' }, { label: 'B' }] },
      { type: 'quiz' as const, id: 'q', questions: [{ id: 'q1', label: 'Q', options: [{ label: 'A' }, { label: 'B' }], answer: 'A' }] },
      { type: 'flashcard' as const, id: 'f', label: 'F', cards: [{ front: 'F', back: 'B' }] },
      { type: 'stepper' as const, id: 's', label: 'S', items: [{ label: 'S1' }] },
    ]
    for (const view of views) {
      const root = await renderCard(<WidgetCard view={view} t={t} labels={labels} localOnly />)
      expect(document.querySelector('.dvui-local-note')!.textContent, view.type).toContain('Local preview only')
      await act(async () => root.unmount())
      document.body.innerHTML = '<div id="root"></div>'
    }
  })
})

describe('native component set: chart kinds', () => {
  const zh = (key: string) => ({ source: '来源', target: '目标', value: '值', label: '任务', start: '开始', end: '结束', detail: '详情' } as Record<string, string>)[key] ?? key

  it('keeps a sankey with a cycle inside the chart', async () => {
    const root = await renderChart({ type: 'chart', kind: 'sankey', links: [
      { source: 'A', target: 'B', value: 10 },
      { source: 'B', target: 'C', value: 10 },
      { source: 'C', target: 'A', value: 10 },
    ] })
    const svg = document.querySelector<SVGSVGElement>('.dvui-chart-svg')!
    const width = Number(svg.getAttribute('width'))
    const nodes = [...document.querySelectorAll<SVGRectElement>('rect.dvui-chart-mark')]
    expect(nodes).toHaveLength(3)
    // The loop is layered on its acyclic rest and the columns that occur are
    // renumbered, so no node is drawn past the right edge.
    for (const node of nodes) expect(Number(node.getAttribute('x')) + Number(node.getAttribute('width'))).toBeLessThanOrEqual(width)
    await act(async () => root.unmount())
  })

  it('fits the gantt date ticks inside the plot', async () => {
    const root = await renderChart({ type: 'chart', kind: 'gantt', tasks: [
      { label: '设计', start: '2026-01-01', end: '2026-01-10' },
      { label: '实现', start: '2026-01-11', end: '2026-02-01' },
    ] })
    const ticks = [...document.querySelectorAll<SVGTextElement>('.dvui-chart-tick')]
    expect(ticks.length).toBeGreaterThanOrEqual(2)
    // The end labels are anchored to the plot edges, so neither can hang outside.
    expect(ticks[0]!.getAttribute('text-anchor')).toBe('start')
    expect(ticks.at(-1)!.getAttribute('text-anchor')).toBe('end')
    // A full date is about 64px wide at this size, so the gaps have to clear it.
    const xs = ticks.map(tick => Number(tick.getAttribute('x')))
    for (let index = 1; index < xs.length; index += 1) expect(xs[index]! - xs[index - 1]!).toBeGreaterThanOrEqual(64)
    await act(async () => root.unmount())
  })

  it('hides a series from a radar and a heatmap when its legend key is off', async () => {
    const radar = await renderChart({ type: 'chart', kind: 'radar', categories: ['A', 'B', 'C'], series: [
      { name: 'One', values: [1, 2, 3] }, { name: 'Two', values: [3, 2, 1] },
    ] })
    expect(document.querySelectorAll('polygon.dvui-chart-mark')).toHaveLength(2)
    await act(async () => { document.querySelectorAll<HTMLButtonElement>('.dvui-chart-key')[1]!.click() })
    expect(document.querySelectorAll('polygon.dvui-chart-mark')).toHaveLength(1)
    await act(async () => radar.unmount())

    const heat = await renderChart({ type: 'chart', kind: 'heatmap', categories: ['A', 'B'], series: [
      { name: 'One', values: [1, 2] }, { name: 'Two', values: [3, 4] },
    ] })
    expect(document.querySelectorAll('rect.dvui-chart-mark')).toHaveLength(4)
    await act(async () => { document.querySelectorAll<HTMLButtonElement>('.dvui-chart-key')[1]!.click() })
    expect(document.querySelectorAll('rect.dvui-chart-mark')).toHaveLength(2)
    await act(async () => heat.unmount())
  })

  it('names an unnamed heatmap row the way the legend does', async () => {
    const root = await renderChart({ type: 'chart', kind: 'heatmap', categories: ['A'], series: [{ values: [1] }, { values: [2] }] })
    const labels = [...document.querySelectorAll('.dvui-chart-label')].map(node => node.textContent)
    expect(labels).toContain('Series 1')
    expect(labels).toContain('Series 2')
    await act(async () => root.unmount())
  })

  it('translates the sankey and gantt table heads and the CSV headers', async () => {
    const sankey = chartData({ type: 'chart', kind: 'sankey', links: [{ source: 'A', target: 'B', value: 3 }] } as unknown as ViewNode, () => undefined)
    expect(chartCsv(sankey, zh).split(LINE)[0]).toBe('来源,目标,值')
    const gantt = chartData({ type: 'chart', kind: 'gantt', tasks: [{ label: '设计', start: '2026-01-01', end: '2026-01-10', detail: '含评审' }] } as unknown as ViewNode, () => undefined)
    expect(chartCsv(gantt, zh).split(LINE)[0]).toBe('任务,开始,结束,详情')
    const root = createRoot(document.getElementById('root')!)
    await act(async () => { root.render(<ChartTable data={gantt} t={zh} />) })
    // The table also carries the task detail the prompt lets a model write.
    expect([...document.querySelectorAll('thead th')].map(head => head.textContent)).toEqual(['', '开始', '结束', '详情'])
    expect([...document.querySelectorAll('td')].map(cell => cell.textContent)).toEqual(['2026-01-01', '2026-01-10', '含评审'])
    await act(async () => root.unmount())
  })

  it('shows a gantt task detail in the hover tip', async () => {
    const root = await renderChart({ type: 'chart', kind: 'gantt', tasks: [
      { label: '设计', start: '2026-01-01', end: '2026-01-10', detail: '含评审' },
    ] })
    await press(document.querySelector('.dvui-chart-svg')!, 'ArrowRight')
    expect(document.querySelector('.dvui-chart-tip')!.textContent).toContain('含评审')
    await act(async () => root.unmount())
  })
})
