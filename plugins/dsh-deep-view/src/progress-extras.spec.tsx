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

describe('progress upgrades', () => {
  it('draws a segmented bar whose parts share the total', async () => {
    const root = await render({ type: 'progress', label: 'Budget', segments: [
      { label: 'Used', value: 2, tone: 'bad' },
      { label: 'Committed', value: 3, tone: 'warn' },
      { value: 5 },
    ] })
    const fills = [...document.querySelectorAll('.dvui-progress-segments .dvui-progress-fill')]
    expect(fills).toHaveLength(3)
    // Each segment grows by its value, so the gaps come out of the track width
    // instead of clipping the last segment.
    expect(fills.map(fill => fill.getAttribute('style'))).toEqual(['flex-grow: 2; flex-basis: 0px;', 'flex-grow: 3; flex-basis: 0px;', 'flex-grow: 5; flex-basis: 0px;'])
    expect(fills[0]!.getAttribute('data-tone')).toBe('bad')
    expect(document.querySelector('.dvui-progress-segments')!.getAttribute('aria-label')).toBe('Budget: Used 20%, Committed 30%, 50%')
    expect(document.querySelector('.dvui-progress-segments')!.getAttribute('aria-roledescription')).toBe('Segmented bar')
    expect([...document.querySelectorAll('.dvui-progress-legend span')].map(item => item.textContent)).toEqual(['Used 20%', 'Committed 30%'])
    await act(async () => root.unmount())
  })

  it('draws a ring variant with its value in the middle', async () => {
    const root = await render({ type: 'progress', label: 'Rollout', percent: 42, variant: 'ring' })
    const ring = document.querySelector('.dvui-progress-ring')!
    expect(ring.querySelector('svg')!.getAttribute('aria-valuenow')).toBe('42')
    expect(ring.querySelectorAll('circle')).toHaveLength(2)
    expect(ring.querySelector('.dvui-progress-ring-value')!.textContent).toBe('42%')
    await act(async () => root.unmount())
  })

  it('leaves an existing progress bar exactly as it was', async () => {
    const root = await render({ type: 'progress', label: 'Upload', percent: 60 })
    expect(document.querySelectorAll('.dvui-progress-segments')).toHaveLength(0)
    expect(document.querySelectorAll('.dvui-progress-ring')).toHaveLength(0)
    expect(document.querySelector('.dvui-progress-track')!.getAttribute('role')).toBe('progressbar')
    expect(document.querySelector('.dvui-progress-fill')!.getAttribute('style')).toContain('60%')
    await act(async () => root.unmount())
  })

  it('accepts segments and rejects the mistakes a model makes', () => {
    expect(accepted({ type: 'progress', segments: [{ value: 1 }] })).toBe(true)
    for (const view of [
      { type: 'progress', segments: [] },
      { type: 'progress', segments: Array.from({ length: 9 }, () => ({ value: 1 })) },
      { type: 'progress', segments: [{ value: -1 }] },
      { type: 'progress', segments: [{ value: 1, tone: 'sparkly' }] },
      { type: 'progress', segments: [{ value: 1, extra: true }] },
      { type: 'progress', percent: 50, variant: 'dial' },
      { type: 'progress' },
      // The shape declares value as required, so a segment without one is refused.
      { type: 'progress', segments: [{ label: 'Used' }, { label: 'Left', value: 5 }] },
    ]) expect(accepted(view), JSON.stringify(view).slice(0, 60)).toBe(false)
  })

  it('centres the ring value on the ring itself, not on the ring plus its label', async () => {
    const root = await render({ type: 'progress', label: 'Rollout', percent: 42, variant: 'ring' })
    const figure = document.querySelector('.dvui-progress-ring-figure')!
    expect(figure).not.toBeNull()
    // The value, the ring and nothing else share the positioned figure.
    expect(figure.querySelector('svg')).not.toBeNull()
    expect(figure.querySelector('.dvui-progress-ring-value')!.textContent).toBe('42%')
    expect(figure.querySelector('.dvui-progress-label')).toBeNull()
    expect(document.querySelector('.dvui-progress-ring > .dvui-progress-label')).not.toBeNull()
    await act(async () => root.unmount())
  })
})
