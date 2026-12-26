import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { QuickReviewAction, ReviewConversationPanel } from './client.tsx'

/**
 * Renders the header action for real (see client-render.spec.tsx in
 * dsh-current-title for the same mount): the popover's model pick reaches
 * `start` through `onModelChange`, so an in-flight settings.save can never
 * silently reroute a review.
 */

function mount(): { dom: JSDOM; root: Root; restore: () => Promise<void> } {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = new Map<string, unknown>()
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement,
    HTMLButtonElement: dom.window.HTMLButtonElement, HTMLInputElement: dom.window.HTMLInputElement,
    Node: dom.window.Node, MouseEvent: dom.window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, (globalThis as Record<string, unknown>)[key])
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  return {
    dom,
    root,
    restore: async () => {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) {
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
      }
    },
  }
}

function fakeClient() {
  return {
    connection: { generation: { subscribe: () => () => {} } },
    locale: { getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} },
  }
}

describe('quick review action', () => {
  it('sends the picker-reported model with start instead of racing settings.update', async () => {
    const { dom, root, restore } = mount()
    try {
      const calls: { endpoint: string; payload: Record<string, unknown> }[] = []
      const call = async (endpoint: string, payload: Record<string, unknown>) => {
        calls.push({ endpoint, payload })
        if (endpoint === 'settings') {
          return { ok: true, value: { revision: 0, model: { provider: 'p1', model: 'm1' } } }
        }
        if (endpoint === 'scope') return { ok: true, value: { kind: 'workspace' } }
        if (endpoint === 'start') {
          return { ok: true, value: { reviewSessionId: 'review-1', scope: { kind: 'workspace' }, model: { provider: 'p1', model: 'm1' } } }
        }
        return { ok: true, value: {} }
      }
      const useSession = ((selector: (snapshot: Record<string, unknown>) => unknown) => selector({})) as never
      const t = ((key: string) => key) as never
      const document = dom.window.document
      await act(async () => {
        root.render(
          <QuickReviewAction
            sessionId="s1"
            useSession={useSession}
            call={call}
            t={t}
            client={fakeClient() as never}
          />,
        )
      })
      const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="title"]')!
      expect(trigger).not.toBeNull()
      await act(async () => {
        trigger.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      // The picker's settings load reports its stored route via onModelChange.
      await vi.waitFor(() => expect(calls.some(entry => entry.endpoint === 'settings')).toBe(true))
      await act(async () => { await Promise.resolve() })
      const startButton = [...document.querySelectorAll('button')]
        .find(button => button.textContent === 'reviewAction')!
      expect(startButton).not.toBeNull()
      const textarea = document.querySelector<HTMLTextAreaElement>('textarea.dsh-ui-textarea')!
      expect(textarea).not.toBeNull()
      expect(textarea.id.length).toBeGreaterThan(0)
      const label = document.querySelector<HTMLLabelElement>(`label[for="${textarea.id}"]`)
      expect(label?.textContent).toBe('focus')
      await act(async () => {
        startButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
        await Promise.resolve()
      })
      await vi.waitFor(() => expect(calls.some(entry => entry.endpoint === 'start')).toBe(true))
      const start = calls.find(entry => entry.endpoint === 'start')!
      expect(start.payload).toMatchObject({
        sourceSessionId: 's1',
        model: { provider: 'p1', model: 'm1' },
      })
    } finally {
      await restore()
    }
  })

  it('moves focus into the dialog, traps Tab, closes a nested model menu before the dialog on Escape, and restores trigger focus', async () => {
    const { dom, root, restore } = mount()
    try {
      dom.window.HTMLElement.prototype.scrollIntoView = () => {}
      const catalog = { groups: [{ id: 'p1', models: [{ id: 'm1' }, { id: 'm2' }] }] }
      const call = async (endpoint: string) => {
        if (endpoint === 'settings') {
          return { ok: true, value: { revision: 0, model: { provider: 'p1', model: 'm1' } } }
        }
        if (endpoint === 'scope') return { ok: true, value: { kind: 'workspace' } }
        return { ok: true, value: {} }
      }
      const client = {
        ...fakeClient(),
        remote: { session: { modelCatalog: async () => catalog } },
      }
      const useSession = ((selector: (snapshot: Record<string, unknown>) => unknown) => selector({})) as never
      const t = ((key: string) => key) as never
      const { document, KeyboardEvent, MouseEvent } = dom.window

      await act(async () => {
        root.render(
          <QuickReviewAction
            sessionId="s1"
            useSession={useSession}
            call={call}
            t={t}
            client={client as never}
          />,
        )
      })
      const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="title"]')!
      trigger.focus()
      await act(async () => {
        trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      await act(async () => { await Promise.resolve() })

      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
      expect(dialog).not.toBeNull()
      expect(dialog.contains(document.activeElement)).toBe(true)

      const focusables = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')]
      expect(focusables.length).toBeGreaterThanOrEqual(2)
      focusables.at(-1)!.focus()
      const tabForward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      document.dispatchEvent(tabForward)
      expect(tabForward.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(focusables[0])

      const tabBackward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
      document.dispatchEvent(tabBackward)
      expect(tabBackward.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(focusables.at(-1))

      // Open nested ModelMenu; first Escape closes only the model menu.
      const modelTrigger = dialog.querySelector<HTMLButtonElement>('.dsh-model-menu-trigger')!
      await act(async () => { modelTrigger.click() })
      expect(document.querySelector('[role="menuitem"]')).not.toBeNull()

      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      expect(document.querySelector('[role="menuitem"]')).toBeNull()
      expect(document.querySelector('[role="dialog"]')).not.toBeNull()

      // Second Escape closes the dialog and restores focus to the trigger.
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      })
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(document.activeElement).toBe(trigger)
    } finally {
      await restore()
    }
  })
})

describe('embedded review panel', () => {
  it('provides the new host workspace contract without adopting a session or navigating', async () => {
    const { root, restore } = mount()
    const adopt = vi.fn()
    const render = vi.fn((_slot: string, _props: unknown) => null)
    const withState = (value: unknown) => ((select: (state: unknown) => unknown) => select(value)) as never
    try {
      await act(async () => root.render(<ReviewConversationPanel
        sessionId={'review-1' as never}
        useSession={withState({ blank: true, openState: 'open' })}
        useConversation={withState({ activeTargets: new Set() })}
        useSessions={withState({ byId: { 'review-1': { blank: true } } })}
        renderFactorySlot={render as never}
      />))
      expect(render).toHaveBeenCalledWith('conversation.content', expect.objectContaining({ variant: 'embedded', phase: 'hero', hero: true }), expect.anything())
      const input = render.mock.calls[0]![1] as { onWorkspaceSelected(workspace: string, adopter: typeof adopt): Promise<void> }
      await input.onWorkspaceSelected('unrelated-workspace', adopt)
      expect(adopt).not.toHaveBeenCalled()
    } finally {
      await restore()
    }
  })
})
