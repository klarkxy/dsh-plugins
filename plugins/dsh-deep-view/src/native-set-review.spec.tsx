// DOM behaviour tests for kept components (Tabs panel state preservation and chart interactions).
import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { WidgetChart } from './chart.tsx'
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

describe('kept component set: tabs and inputs', () => {
  const tabsView = {
    type: 'tabs' as const,
    label: '方案',
    children: [
      { type: 'stack' as const, label: '概览', children: [{ type: 'text' as const, text: '一' }] },
      { type: 'stack' as const, label: '细节', children: [{ type: 'text' as const, text: '二' }] },
      { type: 'stack' as const, label: '附录', children: [{ type: 'text' as const, text: '三' }] },
    ],
  }

  it('moves between tabs with the arrow keys, Home and End', async () => {
    const root = await renderCard(<WidgetCard view={tabsView} t={t} labels={labels} />)
    const list = document.querySelector<HTMLElement>('[role=tablist]')!
    const tabs = () => [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')]
    await press(list, 'ArrowRight')
    expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false'])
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

  it('keeps an unsent input draft when its tab is left', async () => {
    const view = {
      type: 'tabs' as const,
      children: [
        { type: 'stack' as const, label: '甲', children: [{ type: 'input' as const, id: 'name', label: '姓名', value: '' }] },
        { type: 'stack' as const, label: '乙', children: [{ type: 'text' as const, text: '乙内容' }] },
      ],
    }
    const root = await renderCard(<WidgetCard view={view} t={t} labels={labels} onSubmit={vi.fn()} />)
    const tabPanel = document.querySelector<HTMLElement>('.dvui-tabpanel')!
    await act(async () => { setValue(tabPanel.querySelector('input')!, '李四') })
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')]
    await act(async () => { tabs[1]!.click() })
    expect(tabPanel.hidden).toBe(true)
    expect(tabPanel.querySelector('input')!.value).toBe('李四')
    await act(async () => root.unmount())
  })
})

describe('kept component set: scatter click selection', () => {
  it('toggles scatter categories on click and clears on double click', async () => {
    const onInput = vi.fn()
    const view: ViewNode = {
      type: 'chart',
      kind: 'scatter',
      id: 'plot',
      data: [{ x: 1, y: 2, team: 'A' }, { x: 2, y: 4, team: 'B' }],
      xKey: 'x',
      yKey: 'y',
      colorKey: 'team',
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => {
      root.render(<WidgetChart node={view} lookup={() => undefined} selected={[]} setInput={onInput} editable t={t} />)
    })
    const dots = [...document.querySelectorAll('.dvui-chart-scatter-point')]
    expect(dots).toHaveLength(2)
    await act(async () => { dots[0]!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    expect(onInput).toHaveBeenCalledWith('plot', ['A'])
    await act(async () => {
      root.render(<WidgetChart node={view} lookup={() => undefined} selected={['A']} setInput={onInput} editable t={t} />)
    })
    const svg = document.querySelector('.dvui-chart-svg')!
    await act(async () => { svg.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true })) })
    expect(onInput).toHaveBeenLastCalledWith('plot', [])
    await act(async () => root.unmount())
  })
})
