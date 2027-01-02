import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { QuickReviewAction, QuickReviewTab, ReviewConversationPanel } from './client.tsx'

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

const runningReview = {
  reviewSessionId: 'review-1',
  sourceSessionId: 's1',
  state: 'running' as const,
  model: { provider: 'p1', model: 'm1' },
  scope: { kind: 'workspace' as const },
}

const sentReview = {
  ...runningReview,
  state: 'sent' as const,
}

describe('quick review status polling resilience', () => {
  it('retries toolbar status polling after a transient RPC error and converges when completed', async () => {
    vi.useFakeTimers()
    const { dom, root, restore } = mount()
    try {
      let attempt = 0
      const call = vi.fn(async (endpoint: string) => {
        if (endpoint !== 'status') return { ok: true, value: {} }
        attempt += 1
        if (attempt === 1) return { ok: true, value: { review: runningReview } }
        if (attempt === 2) throw new Error('transient network error')
        return { ok: true, value: { review: sentReview } }
      })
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
          />,
        )
      })

      expect(call).toHaveBeenCalledTimes(1)
      expect(document.querySelector('button[aria-label="running"]')).not.toBeNull()

      // Poll 2 fails with a transient error; UI stays in running state and schedules retry.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      expect(call).toHaveBeenCalledTimes(2)
      expect(document.querySelector('button[aria-label="running"]')).not.toBeNull()

      // Poll 3 succeeds with settled state; toolbar chip restores to the review trigger and stops polling.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      expect(call).toHaveBeenCalledTimes(3)
      expect(document.querySelector('button[aria-label="running"]')).toBeNull()
      expect(document.querySelector('button[aria-label="title"]')).not.toBeNull()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20000)
      })
      expect(call).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
      await restore()
    }
  })

  it('applies bounded exponential backoff, surfaces persistent poll errors, and recovers in QuickReviewTab', async () => {
    vi.useFakeTimers()
    const { dom, root, restore } = mount()
    try {
      let attempt = 0
      const call = vi.fn(async (endpoint: string) => {
        if (endpoint !== 'status') return { ok: true, value: {} }
        attempt += 1
        if (attempt === 1) return { ok: true, value: { review: runningReview } }
        if (attempt >= 2 && attempt <= 6) throw new Error(`transient error #${attempt}`)
        if (attempt === 7) return { ok: true, value: { review: runningReview } }
        return { ok: true, value: { review: sentReview } }
      })
      const t = ((key: string) => key) as never
      const document = dom.window.document

      await act(async () => {
        root.render(
          <QuickReviewTab
            useResource={(() => ({ value: undefined })) as never}
            useTabInfo={(() => ({ tab: { contentId: 'dsh-resource://quickreview/session/review-1?source=s1' } })) as never}
            SessionProvider={(({ children }: { children: unknown }) => children) as never}
            renderSlot={(() => null) as never}
            call={call}
            t={t}
          />,
        )
      })

      expect(call).toHaveBeenCalledTimes(1)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning')

      // Error 1 at +2000ms -> schedules +2000ms backoff.
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(call).toHaveBeenCalledTimes(2)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning')

      // Error 2 at +2000ms -> schedules +4000ms backoff.
      await act(async () => { await vi.advanceTimersByTimeAsync(1999) })
      expect(call).toHaveBeenCalledTimes(2)
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(call).toHaveBeenCalledTimes(3)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning')

      // Error 3 at +4000ms -> schedules +8000ms backoff and surfaces retryable status without overwriting running.
      await act(async () => { await vi.advanceTimersByTimeAsync(3999) })
      expect(call).toHaveBeenCalledTimes(3)
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(call).toHaveBeenCalledTimes(4)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning · pollRetrying')

      // Error 4 at +8000ms -> schedules +16000ms backoff.
      await act(async () => { await vi.advanceTimersByTimeAsync(7999) })
      expect(call).toHaveBeenCalledTimes(4)
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(call).toHaveBeenCalledTimes(5)

      // Error 5 at +16000ms -> capped at +16000ms backoff.
      await act(async () => { await vi.advanceTimersByTimeAsync(15999) })
      expect(call).toHaveBeenCalledTimes(5)
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(call).toHaveBeenCalledTimes(6)

      // Attempt 7 at +16000ms succeeds with running -> resets backoff to 2000ms and clears retry warning.
      await act(async () => { await vi.advanceTimersByTimeAsync(15999) })
      expect(call).toHaveBeenCalledTimes(6)
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(call).toHaveBeenCalledTimes(7)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning')

      // Attempt 8 at +2000ms converges to sent and stops polling.
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(call).toHaveBeenCalledTimes(8)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusSent')
      const resendButton = document.querySelector<HTMLButtonElement>('button')!
      expect(resendButton.disabled).toBe(false)

      await act(async () => { await vi.advanceTimersByTimeAsync(20000) })
      expect(call).toHaveBeenCalledTimes(8)
    } finally {
      vi.useRealTimers()
      await restore()
    }
  })

  it('clears the pending backoff retry timer on unmount', async () => {
    vi.useFakeTimers()
    const { root, restore } = mount()
    try {
      let attempt = 0
      const call = vi.fn(async (endpoint: string) => {
        if (endpoint !== 'status') return { ok: true, value: {} }
        attempt += 1
        if (attempt === 1) return { ok: true, value: { review: runningReview } }
        throw new Error('transient error')
      })
      const useSession = ((selector: (snapshot: Record<string, unknown>) => unknown) => selector({})) as never
      const t = ((key: string) => key) as never

      await act(async () => {
        root.render(
          <QuickReviewAction
            sessionId="s1"
            useSession={useSession}
            call={call}
            t={t}
          />,
        )
      })
      expect(call).toHaveBeenCalledTimes(1)

      // Poll 2 fails and schedules a retry timer.
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(call).toHaveBeenCalledTimes(2)

      // Unmount during the pending backoff window; no further polls should fire.
      await act(async () => root.unmount())
      await act(async () => { await vi.advanceTimersByTimeAsync(30000) })
      expect(call).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      await restore()
    }
  })

  it('clears the retry warning and stops polling when disposed arrives after consecutive failures', async () => {
    vi.useFakeTimers()
    const { dom, root, restore } = mount()
    try {
      let attempt = 0
      const call = vi.fn(async (endpoint: string) => {
        if (endpoint !== 'status') return { ok: true, value: {} }
        attempt += 1
        if (attempt === 1) return { ok: true, value: { review: runningReview } }
        if (attempt >= 2 && attempt <= 4) throw new Error(`transient error #${attempt}`)
        return { ok: false, error: { code: 'disposed', message: 'plugin disposed' } }
      })
      const t = ((key: string) => key) as never
      const document = dom.window.document

      await act(async () => {
        root.render(
          <QuickReviewTab
            useResource={(() => ({ value: undefined })) as never}
            useTabInfo={(() => ({ tab: { contentId: 'dsh-resource://quickreview/session/review-1?source=s1' } })) as never}
            SessionProvider={(({ children }: { children: unknown }) => children) as never}
            renderSlot={(() => null) as never}
            call={call}
            t={t}
          />,
        )
      })
      expect(call).toHaveBeenCalledTimes(1)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning')

      // 3 consecutive transient errors trigger pollRetrying warning.
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(call).toHaveBeenCalledTimes(4)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning · pollRetrying')

      // Next poll receives disposed: stop polling and clear the retry warning.
      await act(async () => { await vi.advanceTimersByTimeAsync(8000) })
      expect(call).toHaveBeenCalledTimes(5)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning')

      await act(async () => { await vi.advanceTimersByTimeAsync(30000) })
      expect(call).toHaveBeenCalledTimes(5)
    } finally {
      vi.useRealTimers()
      await restore()
    }
  })

  it.each([
    ['HTTP 404 transport error', () => Promise.reject(new Error('transport failure for /dsh-quick-review/status: HTTP 404'))],
    ['HTTP 403 transport error', () => Promise.reject(new Error('transport failure for /dsh-quick-review/status: HTTP 403'))],
    ['bad-request RPC error', async () => ({ ok: false, error: { code: 'bad-request', message: 'invalid payload' } })],
    ['not-found RPC error', async () => ({ ok: false, error: { code: 'not-found', message: 'unknown endpoint' } })],
  ])('stops polling immediately without retrying on permanent %s', async (_label, failNext) => {
    vi.useFakeTimers()
    const { dom, root, restore } = mount()
    try {
      let attempt = 0
      const call = vi.fn(async (endpoint: string) => {
        if (endpoint !== 'status') return { ok: true, value: {} }
        attempt += 1
        if (attempt === 1) return { ok: true, value: { review: runningReview } }
        return failNext()
      })
      const t = ((key: string) => key) as never
      const document = dom.window.document

      await act(async () => {
        root.render(
          <QuickReviewTab
            useResource={(() => ({ value: undefined })) as never}
            useTabInfo={(() => ({ tab: { contentId: 'dsh-resource://quickreview/session/review-1?source=s1' } })) as never}
            SessionProvider={(({ children }: { children: unknown }) => children) as never}
            renderSlot={(() => null) as never}
            call={call}
            t={t}
          />,
        )
      })
      expect(call).toHaveBeenCalledTimes(1)

      // Poll 2 hits a permanent error: stop immediately and never schedule retries.
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(call).toHaveBeenCalledTimes(2)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning')

      await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
      expect(call).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      await restore()
    }
  })

  it('stops polling and clears the retry warning after reaching the max consecutive failure limit while running', async () => {
    vi.useFakeTimers()
    const { dom, root, restore } = mount()
    try {
      let attempt = 0
      const call = vi.fn(async (endpoint: string) => {
        if (endpoint !== 'status') return { ok: true, value: {} }
        attempt += 1
        if (attempt === 1) return { ok: true, value: { review: runningReview } }
        throw new Error(`persistent failure #${attempt}`)
      })
      const t = ((key: string) => key) as never
      const document = dom.window.document

      await act(async () => {
        root.render(
          <QuickReviewTab
            useResource={(() => ({ value: undefined })) as never}
            useTabInfo={(() => ({ tab: { contentId: 'dsh-resource://quickreview/session/review-1?source=s1' } })) as never}
            SessionProvider={(({ children }: { children: unknown }) => children) as never}
            renderSlot={(() => null) as never}
            call={call}
            t={t}
          />,
        )
      })
      expect(call).toHaveBeenCalledTimes(1)

      // Advance through all 7 retries (errors 1..7 at 2s, 2s, 4s, 8s, 16s, 16s, 16s) plus the 8th failing attempt (+16s).
      const delays = [2000, 2000, 4000, 8000, 16000, 16000, 16000, 16000]
      for (let i = 0; i < delays.length; i += 1) {
        await act(async () => { await vi.advanceTimersByTimeAsync(delays[i]!) })
      }
      expect(call).toHaveBeenCalledTimes(9)
      // Once polling gives up, the retrying hint is cleared.
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusRunning')

      // Advancing further must not fire any more status RPCs.
      await act(async () => { await vi.advanceTimersByTimeAsync(120000) })
      expect(call).toHaveBeenCalledTimes(9)
    } finally {
      vi.useRealTimers()
      await restore()
    }
  })

  it('caps initial probe retries on an idle session instead of polling forever', async () => {
    vi.useFakeTimers()
    const { root, restore } = mount()
    try {
      const call = vi.fn(async (endpoint: string) => {
        if (endpoint !== 'status') return { ok: true, value: {} }
        throw new Error('transient startup error')
      })
      const useSession = ((selector: (snapshot: Record<string, unknown>) => unknown) => selector({})) as never
      const t = ((key: string) => key) as never

      await act(async () => {
        root.render(
          <QuickReviewAction
            sessionId="s1"
            useSession={useSession}
            call={call}
            t={t}
          />,
        )
      })
      // Attempt 1 (initial probe) failed -> schedules retry #1 at +2000ms.
      expect(call).toHaveBeenCalledTimes(1)

      // Retry #1 at +2000ms fails -> schedules retry #2 at +4000ms.
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(call).toHaveBeenCalledTimes(2)

      // Retry #2 at +4000ms fails -> budget exhausted, stops polling.
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(call).toHaveBeenCalledTimes(3)

      // No further retries even after waiting a long time.
      await act(async () => { await vi.advanceTimersByTimeAsync(120000) })
      expect(call).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
      await restore()
    }
  })

  it('pauses polling while the document is hidden and resumes when visible again', async () => {
    vi.useFakeTimers()
    const { dom, root, restore } = mount()
    try {
      let attempt = 0
      const call = vi.fn(async (endpoint: string) => {
        if (endpoint !== 'status') return { ok: true, value: {} }
        attempt += 1
        if (attempt <= 2) return { ok: true, value: { review: runningReview } }
        return { ok: true, value: { review: sentReview } }
      })
      const t = ((key: string) => key) as never
      const document = dom.window.document
      let visibilityState: 'visible' | 'hidden' = 'visible'
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => visibilityState,
      })

      await act(async () => {
        root.render(
          <QuickReviewTab
            useResource={(() => ({ value: undefined })) as never}
            useTabInfo={(() => ({ tab: { contentId: 'dsh-resource://quickreview/session/review-1?source=s1' } })) as never}
            SessionProvider={(({ children }: { children: unknown }) => children) as never}
            renderSlot={(() => null) as never}
            call={call}
            t={t}
          />,
        )
      })
      expect(call).toHaveBeenCalledTimes(1)

      // Hide document before the next poll fires; advancing timers must not poll.
      visibilityState = 'hidden'
      await act(async () => {
        document.dispatchEvent(new dom.window.Event('visibilitychange'))
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(30000) })
      expect(call).toHaveBeenCalledTimes(1)

      // Become visible again: polling resumes immediately and converges to sent.
      visibilityState = 'visible'
      await act(async () => {
        document.dispatchEvent(new dom.window.Event('visibilitychange'))
      })
      expect(call).toHaveBeenCalledTimes(2)

      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(call).toHaveBeenCalledTimes(3)
      expect(document.querySelector('[role="status"]')?.textContent).toBe('statusSent')
    } finally {
      vi.useRealTimers()
      await restore()
    }
  })
})
