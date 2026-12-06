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
    await act(async () => root.render(<WidgetCard title="Budget" view={view} t={t} labels={labels} actions={{ exportPng: true, copyMarkdown: true }} />))
    expect(action('Export PNG')).toBeTruthy()
    expect(action('Copy as Markdown table')).toBeTruthy()
    expect(action('Pin to board')).toBeUndefined()
    await act(async () => root.render(<WidgetCard title="Note" view={{ type: 'text', text: 'plain' }} t={t} labels={labels} actions={{ exportPng: true, copyMarkdown: true }} />))
    expect(action('Copy as Markdown table')).toBeUndefined()
    await act(async () => root.unmount())
  })

  it('pins and unpins through the title bar', async () => {
    const onToggle = vi.fn()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard title="Budget" view={view} t={t} labels={labels} actions={{ pin: { pinned: false, onToggle } }} />))
    const pin = action('Pin to board')!
    expect(pin.getAttribute('aria-pressed')).toBe('false')
    await act(async () => pin.click())
    expect(onToggle).toHaveBeenCalledOnce()
    await act(async () => root.render(<WidgetCard title="Budget" view={view} t={t} labels={labels} actions={{ pin: { pinned: true, onToggle } }} />))
    expect(action('Unpin from board')?.getAttribute('aria-pressed')).toBe('true')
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

  it('renders the PNG export from the declared card, without the current input values or the answer controls', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard title="Budget" view={view} t={t} labels={labels} actions={{ exportPng: true }} />))
    const input = document.querySelector('input[type=number]') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(input, '5'); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect([...document.querySelectorAll('.dvui-metric-value')].map(node => node.textContent)).toEqual(['15'])
    await act(async () => { action('Export PNG')!.click() })
    const host = document.querySelector('.dvui-export-host') as HTMLElement
    expect(host).toBeTruthy()
    // The offscreen card is the declared one: the live 5 and the answer options are not in it.
    expect([...host.querySelectorAll('.dvui-metric-value')].map(node => node.textContent)).toEqual(['6'])
    expect([...host.querySelectorAll('.dvui-table td')].map(node => node.textContent)).toEqual(['2'])
    expect(host.querySelector('.dvui-option')).toBeNull()
    expect((host.querySelector('input[type=number]') as HTMLInputElement).value).toBe('2')
    await act(async () => root.unmount())
  })
})
