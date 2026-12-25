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
let sourceHost: typeof import('./widget.tsx').sourceHost
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ WidgetCard, sourceHost } = await import('./widget.tsx'))
})
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const t = (key: string) => key
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
const accepted = (view: unknown) => !('error' in checkShownView(undefined, view))
const ITEMS = [
  { label: 'OpenAI docs', url: 'https://www.openai.com/docs' },
  { label: 'Spec', url: 'https://example.org/spec' },
]

async function render(view: Record<string, unknown>) {
  const root = createRoot(document.getElementById('root')!)
  await act(async () => { root.render(<WidgetCard view={view as unknown as ViewNode} t={t} labels={labels} localOnly />) })
  return root
}

describe('sources upgrades', () => {
  it('numbers the items, shows the domain and previews an item', async () => {
    const root = await render({ type: 'sources', id: 'refs', numbered: true, items: ITEMS })
    const links = [...document.querySelectorAll('.dvui-source')]
    expect(links).toHaveLength(2)
    expect(links.map(link => link.id)).toEqual(['dvui-source-refs-1', 'dvui-source-refs-2'])
    expect(links.map(link => link.querySelector('.dvui-source-number')!.textContent)).toEqual(['1', '2'])
    expect(links.map(link => link.querySelector('.dvui-source-domain')!.textContent)).toEqual(['openai.com', 'example.org'])
    const tipId = links[0]!.getAttribute('aria-describedby')!
    expect(tipId).toBeTruthy()
    expect(links[0]!.querySelector('.dvui-source-preview')).toBeNull()
    const preview = document.getElementById(tipId)!
    expect(preview.classList.contains('dvui-source-preview')).toBe(true)
    expect(preview.getAttribute('role')).toBe('tooltip')
    expect(preview.textContent).toContain('OpenAI docs')
    expect(preview.textContent).toContain('openai.com')
    expect(preview.textContent).toContain('https://www.openai.com/docs')
    await act(async () => root.unmount())
  })

  it('leaves an existing sources card exactly as it was', async () => {
    const root = await render({ type: 'sources', items: ITEMS })
    const links = [...document.querySelectorAll('.dvui-source')]
    expect(links).toHaveLength(2)
    expect(links[0]!.getAttribute('title')).toBe('https://www.openai.com/docs')
    expect(links[0]!.id).toBe('')
    expect(document.querySelectorAll('.dvui-source-number')).toHaveLength(0)
    expect(document.querySelectorAll('.dvui-source-domain')).toHaveLength(0)
    expect(document.querySelectorAll('.dvui-source-preview')).toHaveLength(0)
    expect(document.querySelector('.dvui-sources')!.className).toBe('dvui-sources')
    await act(async () => root.unmount())
  })

  it('reads the host of a source and survives an unusable URL', () => {
    expect(sourceHost('https://www.openai.com/docs')).toBe('openai.com')
    expect(sourceHost('https://example.org:8443/a/b?c=1')).toBe('example.org')
    expect(sourceHost('not a url')).toBe('')
  })

  it('accepts the numbered flag and still rejects a malformed list', () => {
    expect(accepted({ type: 'sources', numbered: true, items: ITEMS })).toBe(true)
    expect(accepted({ type: 'sources', numbered: 'yes', items: ITEMS })).toBe(false)
    expect(accepted({ type: 'sources', numbered: true, items: [{ label: 'x', url: 'ftp://nope' }] })).toBe(false)
    expect(accepted({ type: 'sources', numbered: true, items: [] })).toBe(false)
  })

  it('emits no anchor without a declared id, and strips whitespace and # from one', async () => {
    const bare = await render({ type: 'sources', numbered: true, items: ITEMS })
    expect([...document.querySelectorAll('.dvui-source')].map(link => link.id)).toEqual(['', ''])
    await act(async () => bare.unmount())

    const odd = await render({ type: 'sources', id: 'my refs#1', numbered: true, items: ITEMS })
    expect([...document.querySelectorAll('.dvui-source')].map(link => link.id)).toEqual(['dvui-source-myrefs1-1', 'dvui-source-myrefs1-2'])
    await act(async () => odd.unmount())
  })
})
