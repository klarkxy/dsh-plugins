import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveCssColor, resolveCssColors } from './css-color.ts'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('document', dom.window.document)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.stubGlobal('document', dom.window.document)
  document.body.innerHTML = '<div id="root"></div>'
})

const host = () => {
  const element = document.createElement('div')
  document.body.appendChild(element)
  return element
}

describe('resolveCssColor', () => {
  it('returns the browser-computed colour and removes the probe', () => {
    vi.stubGlobal('getComputedStyle', () => ({ color: 'rgb(37, 99, 235)' }))
    const element = host()
    expect(resolveCssColor(element, '--dvui-accent-fg', '#000000')).toBe('rgb(37, 99, 235)')
    expect(element.childNodes).toHaveLength(0)
  })
  it('sets the token reference as the probe colour', () => {
    const probe = { color: 'rgb(1, 2, 3)' }
    const seen: string[] = []
    vi.stubGlobal('getComputedStyle', (element: HTMLElement) => { seen.push(element.style.color); return probe })
    expect(resolveCssColor(host(), '--dvui-chart-2', '#000000')).toBe('rgb(1, 2, 3)')
    expect(seen).toEqual(['var(--dvui-chart-2)'])
  })
  it('falls back when the computed value is not a real colour', () => {
    // Older engines and jsdom leave light-dark() unresolved or inherit a
    // keyword; neither is a colour a canvas renderer can use.
    for (const color of ['light-dark(rgb(1,2,3), rgb(4,5,6))', 'currentColor', '']) {
      vi.stubGlobal('getComputedStyle', () => ({ color }))
      expect(resolveCssColor(host(), '--dvui-accent-fg', '#2563eb')).toBe('#2563eb')
    }
  })
  it('accepts hex computed values', () => {
    vi.stubGlobal('getComputedStyle', () => ({ color: '#2563eb' }))
    expect(resolveCssColor(host(), '--dvui-accent-fg', '#000000')).toBe('#2563eb')
  })
  it('falls back without an element or when style resolution throws', () => {
    vi.stubGlobal('getComputedStyle', () => ({ color: 'rgb(1, 2, 3)' }))
    expect(resolveCssColor(null, '--dvui-accent-fg', '#2563eb')).toBe('#2563eb')
    expect(resolveCssColor(undefined, '--dvui-accent-fg', '#2563eb')).toBe('#2563eb')
    vi.stubGlobal('getComputedStyle', () => { throw new Error('no layout') })
    expect(resolveCssColor(host(), '--dvui-accent-fg', '#2563eb')).toBe('#2563eb')
  })
})

describe('resolveCssColors', () => {
  it('reads concrete hex/rgb custom properties without appending DOM probes', () => {
    const element = host()
    const appendSpy = vi.spyOn(element, 'appendChild')
    const values: Record<string, string> = {
      '--dvui-accent-fg': '#60a5fa',
      '--dsw-alias-border-l2': 'rgba(255, 255, 255, 0.12)',
    }
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (name: string) => values[name] ?? '' }))
    expect(resolveCssColors(element, [
      ['--dvui-accent-fg', '#2563eb'],
      ['--dsw-alias-border-l2', '#e2e8f0'],
    ])).toEqual(['#60a5fa', 'rgba(255, 255, 255, 0.12)'])
    expect(appendSpy).not.toHaveBeenCalled()
    expect(element.childNodes).toHaveLength(0)
  })
  it('batches probe resolution for non-concrete tokens and removes all probes', () => {
    const element = host()
    vi.stubGlobal('getComputedStyle', (target: Element) => {
      if (target === element) return { getPropertyValue: () => 'light-dark(#111, #eee)' }
      return { color: 'rgb(238, 238, 238)' }
    })
    expect(resolveCssColors(element, [
      ['--dsw-alias-border-l2', '#e2e8f0'],
      ['--dsw-alias-label-secondary', '#475569'],
    ])).toEqual(['rgb(238, 238, 238)', 'rgb(238, 238, 238)'])
    expect(element.childNodes).toHaveLength(0)
  })
})
