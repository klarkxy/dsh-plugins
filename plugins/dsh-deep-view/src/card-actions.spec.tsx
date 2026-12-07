import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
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
const view = { type: 'stack' as const, children: [
  { type: 'number' as const, id: 'price', label: 'Price', value: 2 },
  { type: 'metric' as const, label: 'Total', value: { '=': 'price * 3' } },
  { type: 'table' as const, columns: [{ key: 'n', label: 'N' }], rows: [[{ '=': 'price' }]] },
  { type: 'options' as const, id: 'pick', options: [{ label: 'One' }] },
] }
const action = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.dvui-icon-action')]
  .find(button => button.getAttribute('aria-label') === label)

describe('card title-bar actions', () => {
  it('offers only the actions it is given, and the table copy only for tabular cards', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard title="Budget" view={view} t={t} labels={labels} />))
    expect(document.querySelectorAll('.dvui-icon-action')).toHaveLength(0)
    await act(async () => root.render(<WidgetCard title="Budget" view={view} t={t} labels={labels} actions={{ copyMarkdown: true }} />))
    expect(action('Copy as Markdown table')).toBeTruthy()
    await act(async () => root.render(<WidgetCard title="Note" view={{ type: 'text', text: 'plain' }} t={t} labels={labels} actions={{ copyMarkdown: true }} />))
    expect(action('Copy as Markdown table')).toBeUndefined()
    await act(async () => root.unmount())
  })

  it('copies the card as a Markdown table from its live values', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(dom.window.navigator, 'clipboard', { value: { writeText }, configurable: true })
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard title="Budget" view={view} t={t} labels={labels} actions={{ copyMarkdown: true }} />))
    const input = document.querySelector('input[type=number]') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(input, '5'); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    await act(async () => { action('Copy as Markdown table')!.click() })
    expect(writeText).toHaveBeenCalledWith('| N |\n| --- |\n| 5 |')
    expect(document.querySelector('.dvui-card-note')?.textContent).toBe('Copied')
    await act(async () => root.unmount())
  })

  it('reports a clipboard that cannot write instead of failing silently', async () => {
    Object.defineProperty(dom.window.navigator, 'clipboard', { value: undefined, configurable: true })
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard title="Budget" view={view} t={t} labels={labels} actions={{ copyMarkdown: true }} />))
    await act(async () => { action('Copy as Markdown table')!.click() })
    expect(document.querySelector('.dvui-card-note')?.textContent).toBe('Copy failed')
    await act(async () => root.unmount())
  })
})
