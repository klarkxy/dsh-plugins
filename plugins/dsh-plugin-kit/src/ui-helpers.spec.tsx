import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { FormField, LiveRegion, StatusBanner, useFieldIds } from './ui-helpers.tsx'

async function mounted(run: (dom: JSDOM, render: (node: ReactNode) => Promise<void>) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>')
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = async (node: ReactNode) => {
    await act(async () => root.render(node))
  }
  try {
    await run(dom, render)
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
}

describe('useFieldIds and FormField', () => {
  it('binds label htmlFor/id, composes aria-describedby, and sets aria-invalid when an error is present', async () => {
    await mounted(async (dom, render) => {
      await render(
        <FormField label="Focus" hint="Optional guidance" error="Too short">
          {field => <textarea className="dsh-ui-textarea" {...field.controlProps} />}
        </FormField>,
      )
      const label = dom.window.document.querySelector('label')!
      const textarea = dom.window.document.querySelector('textarea')!
      const hint = dom.window.document.querySelector('.dsh-ui-hint')!
      const error = dom.window.document.querySelector('.dsh-ui-error')!

      expect(label.htmlFor).toBe(textarea.id)
      expect(textarea.id.length).toBeGreaterThan(0)
      expect(textarea.getAttribute('aria-invalid')).toBe('true')
      expect(textarea.getAttribute('aria-describedby')).toBe(`${hint.id} ${error.id}`)
      expect(error.getAttribute('role')).toBe('alert')
      expect(error.getAttribute('aria-live')).toBeNull()
    })
  })

  it('supports labelAs="span" with aria-labelledby and omits aria-invalid/aria-describedby when absent', async () => {
    await mounted(async (dom, render) => {
      await render(
        <FormField label="Secret name" labelAs="span" id="secret-name">
          {field => <input type="text" {...field.controlProps} />}
        </FormField>,
      )
      const span = dom.window.document.querySelector('span.dsh-ui-label')!
      const input = dom.window.document.querySelector('input')!

      expect(span.id).toBe('secret-name-label')
      expect(input.getAttribute('aria-labelledby')).toBe('secret-name-label')
      expect(input.getAttribute('aria-invalid')).toBeNull()
      expect(input.getAttribute('aria-describedby')).toBeNull()
    })
  })

  it('allows suppressing role="alert" on live-typing errors via errorRole={false}', async () => {
    await mounted(async (dom, render) => {
      await render(
        <FormField label="Max output" error="Must be a positive integer" errorRole={false}>
          {field => <input type="number" {...field.controlProps} />}
        </FormField>,
      )
      const input = dom.window.document.querySelector('input')!
      const error = dom.window.document.querySelector('.dsh-ui-error')!

      expect(input.getAttribute('aria-invalid')).toBe('true')
      expect(input.getAttribute('aria-describedby')).toBe(error.id)
      expect(error.getAttribute('role')).toBeNull()
    })
  })

  it('exposes composed IDs directly via useFieldIds', async () => {
    function Harness({ hasError }: { hasError: boolean }) {
      const ids = useFieldIds({ id: 'custom', hasHint: true, hasError, extraDescribedBy: ['extra-1'], labelledBy: true })
      return (
        <div>
          <span id={ids.labelId}>Label</span>
          <input {...ids.controlProps} />
          <p id={ids.hintId}>Hint</p>
          {hasError ? <p id={ids.errorId}>Error</p> : null}
        </div>
      )
    }
    await mounted(async (dom, render) => {
      await render(<Harness hasError={false} />)
      const input = dom.window.document.querySelector('input')!
      expect(input.getAttribute('aria-labelledby')).toBe('custom-label')
      expect(input.getAttribute('aria-describedby')).toBe('custom-hint extra-1')
      expect(input.getAttribute('aria-invalid')).toBeNull()

      await render(<Harness hasError={true} />)
      expect(input.getAttribute('aria-describedby')).toBe('custom-hint custom-error extra-1')
      expect(input.getAttribute('aria-invalid')).toBe('true')
    })
  })
})

describe('StatusBanner and LiveRegion', () => {
  it('maps non-blocking tones to role="status" and danger to role="alert" without aria-live="assertive"', async () => {
    await mounted(async (dom, render) => {
      await render(
        <div>
          <StatusBanner tone="info" title="Notice" data-testid="info">Info body</StatusBanner>
          <StatusBanner tone="warning" data-testid="warn">Warning body</StatusBanner>
          <StatusBanner tone="success" data-testid="ok">Success body</StatusBanner>
          <StatusBanner tone="loading" data-testid="load">Loading…</StatusBanner>
          <StatusBanner tone="danger" data-testid="err">Failure body</StatusBanner>
        </div>,
      )
      const info = dom.window.document.querySelector('[data-testid="info"]')!
      const warn = dom.window.document.querySelector('[data-testid="warn"]')!
      const ok = dom.window.document.querySelector('[data-testid="ok"]')!
      const load = dom.window.document.querySelector('[data-testid="load"]')!
      const err = dom.window.document.querySelector('[data-testid="err"]')!

      expect(info.getAttribute('role')).toBe('status')
      expect(info.className).toBe('dsh-ui-banner dsh-ui-banner--info')
      expect(info.querySelector('.dsh-ui-banner-title')?.textContent).toBe('Notice')

      expect(warn.getAttribute('role')).toBe('status')
      expect(warn.className).toBe('dsh-ui-banner')

      expect(ok.getAttribute('role')).toBe('status')
      expect(ok.className).toBe('dsh-ui-banner dsh-ui-banner--success')

      expect(load.getAttribute('role')).toBe('status')
      expect(load.className).toBe('dsh-ui-loading')

      expect(err.getAttribute('role')).toBe('alert')
      expect(err.className).toBe('dsh-ui-banner dsh-ui-banner--danger')
      expect(err.getAttribute('aria-live')).toBeNull()
    })
  })

  it('keeps LiveRegion mounted across empty and populated updates', async () => {
    await mounted(async (dom, render) => {
      await render(<LiveRegion data-testid="live" className="dsh-ui-hint" />)
      const region = dom.window.document.querySelector('[data-testid="live"]')!
      expect(region).not.toBeNull()
      expect(region.getAttribute('role')).toBe('status')
      expect(region.textContent).toBe('')

      await render(<LiveRegion data-testid="live" className="dsh-ui-hint">3 results</LiveRegion>)
      expect(dom.window.document.querySelector('[data-testid="live"]')).toBe(region)
      expect(region.textContent).toBe('3 results')
    })
  })
})
