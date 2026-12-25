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

// English keys, with the same placeholder substitution the real translator does.
const t = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
const accepted = (view: unknown) => !('error' in checkShownView(undefined, view))

async function render(view: Record<string, unknown>) {
  const root = createRoot(document.getElementById('root')!)
  await act(async () => { root.render(<WidgetCard view={view as unknown as ViewNode} t={t} labels={labels} localOnly />) })
  return root
}

describe('metric upgrades', () => {
  it('shows the delta with an arrow, its size and its label', async () => {
    const root = await render({ type: 'metric', label: 'Revenue', value: 120, unit: 'k', delta: -8, deltaLabel: 'vs last month' })
    const delta = document.querySelector('.dvui-metric-delta')!
    expect(delta.getAttribute('data-tone')).toBe('bad')
    expect(delta.textContent).toContain('▼')
    expect(delta.textContent).toContain('8')
    expect(delta.textContent).toContain('vs last month')
    await act(async () => root.unmount())
  })

  it('colours a rise as good, a flat move as neutral, and honours the tone override', async () => {
    for (const [delta, extra, tone] of [[5, {}, 'good'], [0, {}, 'neutral'], [-5, { deltaTone: 'good' }, 'good']] as const) {
      const root = await render({ type: 'metric', label: 'Latency', value: 10, delta, ...extra })
      expect(document.querySelector('.dvui-metric-delta')!.getAttribute('data-tone'), String(delta)).toBe(tone)
      await act(async () => root.unmount())
    }
  })

  it('draws the trend as a mini sparkline', async () => {
    const root = await render({ type: 'metric', label: 'Signups', value: 40, trend: [10, 30, 20, 40] })
    const trend = document.querySelector('.dvui-metric-trend')!
    expect(trend.querySelector('svg')?.getAttribute('aria-label')).toBe('Trend: rising, from 10 to 40, range 10 to 40')
    expect(trend.querySelectorAll('.dvui-chart-line')).toHaveLength(1)
    expect(trend.querySelectorAll('.dvui-chart-dot')).toHaveLength(1)
    await act(async () => root.unmount())
  })

  it('shows goal attainment against the target', async () => {
    const root = await render({ type: 'metric', label: 'Sales', value: 75, unit: 'k', target: 100 })
    const target = document.querySelector('.dvui-metric-target')!
    expect(target.textContent).toContain('75% of 100 k')
    expect(target.querySelector('.dvui-metric-target-bar i')!.getAttribute('style')).toContain('75%')
    await act(async () => root.unmount())
  })

  it('leaves an existing metric exactly as it was', async () => {
    const root = await render({ type: 'metric', label: 'Total', value: 42, unit: '元', tone: 'accent', caption: 'today' })
    expect(document.querySelector('.dvui-metric-delta')).toBeNull()
    expect(document.querySelector('.dvui-metric-trend')).toBeNull()
    expect(document.querySelector('.dvui-metric-target')).toBeNull()
    expect(document.querySelector('.dvui-metric-label')!.textContent).toBe('Total')
    expect(document.querySelector('.dvui-caption')!.textContent).toBe('today')
    await act(async () => root.unmount())
  })

  it('accepts formula deltas and targets, and rejects the mistakes a model makes', () => {
    expect(accepted({ type: 'metric', label: 'A', value: 1, delta: { '=': '1 + 1' }, target: { '=': '2 * 2' }, trend: [1, 2] })).toBe(true)
    for (const view of [
      { type: 'metric', label: 'A', value: 1, delta: 'up' },
      { type: 'metric', label: 'A', value: 1, deltaTone: 'accent' },
      { type: 'metric', label: 'A', value: 1, target: 'high' },
      { type: 'metric', label: 'A', value: 1, trend: [1] },
      { type: 'metric', label: 'A', value: 1, trend: [1, 'x'] },
      { type: 'metric', label: 'A', value: 1, trend: Array.from({ length: 41 }, () => 1) },
    ]) expect(accepted(view), JSON.stringify(view).slice(0, 60)).toBe(false)
  })

  it('takes a deltaTone a formula resolves to instead of colouring by sign', async () => {
    // Cost rising is bad news, so the formula says bad while the sign says good.
    const root = await render({ type: 'metric', label: 'Cost', value: 40, delta: 5, deltaTone: { '=': '"bad"' } })
    expect(document.querySelector('.dvui-metric-delta')!.getAttribute('data-tone')).toBe('bad')
    await act(async () => root.unmount())
  })
})
