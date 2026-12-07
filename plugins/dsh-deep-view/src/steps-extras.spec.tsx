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
const steps = (count: number) => Array.from({ length: count }, (_, index) => ({ label: `Step ${index}`, status: 'pending' }))

async function render(view: Record<string, unknown>) {
  const root = createRoot(document.getElementById('root')!)
  await act(async () => { root.render(<WidgetCard view={view as unknown as ViewNode} t={t} labels={labels} localOnly />) })
  return root
}

describe('steps upgrades', () => {
  it('accepts twelve steps and refuses thirteen', () => {
    expect(accepted({ type: 'steps', items: steps(12) })).toBe(true)
    expect(accepted({ type: 'steps', items: steps(13) })).toBe(false)
  })

  it('shows a step timestamp next to its label', async () => {
    const root = await render({ type: 'steps', items: [{ label: 'Deploy', status: 'done', time: '10:24' }, { label: 'Verify', status: 'active' }] })
    const stamps = [...document.querySelectorAll('.dvui-step-time')]
    expect(stamps).toHaveLength(1)
    expect(stamps[0]!.textContent).toBe('10:24')
    await act(async () => root.unmount())
  })

  it('folds the detail behind a disclosure only when the card asks for it', async () => {
    const items = [{ label: 'Deploy', detail: 'ship the release' }]
    const plain = await render({ type: 'steps', items })
    expect(document.querySelectorAll('.dvui-step-detail')).toHaveLength(0)
    expect(document.querySelector('.dvui-option-desc')!.textContent).toBe('ship the release')
    await act(async () => plain.unmount())
    const folded = await render({ type: 'steps', items, collapsible: true })
    const disclosure = document.querySelector('.dvui-step-detail')!
    expect(disclosure.querySelector('summary')!.textContent).toBe('Details')
    expect(disclosure.querySelector('.dvui-option-desc')!.textContent).toBe('ship the release')
    await act(async () => folded.unmount())
  })

  it('rejects the mistakes a model makes', () => {
    for (const view of [
      { type: 'steps', items: [{ label: 'A', time: 12 }] },
      { type: 'steps', items: [{ label: 'A', hidden: true }] },
      { type: 'steps', items: steps(2), collapsible: 'yes' },
      { type: 'steps', items: [] },
    ]) expect(accepted(view), JSON.stringify(view).slice(0, 60)).toBe(false)
  })
})
