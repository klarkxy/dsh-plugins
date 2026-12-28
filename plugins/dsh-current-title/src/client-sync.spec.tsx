import { act } from 'react'
import { blur as blurElement, change as changeValue } from '@dsh-test/react-events'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_TITLE_PROMPTS } from './contracts.ts'
import { TitleSettings } from './client.tsx'
vi.mock('@klarkxy/dsh-plugin-kit/client-utils', async original => ({ ...await original<typeof import('@klarkxy/dsh-plugin-kit/client-utils')>(), useNativeSeat: () => ({ sessionId: '', locale: 'en' }), useFeatureRefresh: () => {} }))
const ok = (value: unknown) => ({ ok: true, value })
const status = (revision: number, cadence: 'all-prompts' | 'first-prompt' = 'all-prompts', prompt = 'Saved prompt') => ({
  settings: { revision, locale: 'auto', prompt, model: { provider: '', model: '' }, cadence },
  support: { weOwn: true },
})
const selectedCadence = (dom: JSDOM) => dom.window.document.querySelector('[role="tab"][aria-selected="true"]')?.textContent
const deferred = () => { let resolve!: (value: unknown) => void; let reject!: (error: Error) => void; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
async function mount(run: (dom: JSDOM, render: (call: ReturnType<typeof vi.fn>) => Promise<void>, notify: () => Promise<void>, fail: () => Promise<void>, reconnect: () => Promise<void>) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>'); const previous = new Map<string, unknown>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) { previous.set(key, (globalThis as Record<string, unknown>)[key]); Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }) }
  const root = createRoot(dom.window.document.getElementById('root')!); const marker = { active: true }; let change = () => {}, error = (_message: string) => {}
  const subscribeSettings = (listener: () => void, failed?: (message: string) => void) => { change = listener; error = failed ?? error; return () => { change = () => {}; error = () => {} } }
  const generations = new Set<() => void>()
  const generation = { subscribe: (listener: () => void) => { generations.add(listener); return () => { generations.delete(listener) } } }
  try { await run(dom, async call => { await act(async () => root.render(<TitleSettings client={{ connection: { rpc: { call }, generation } } as never} marker={marker} subscribeSettings={subscribeSettings} />)) }, async () => { await act(async () => change()) }, async () => { await act(async () => error('Unavailable')) }, async () => { await act(async () => { for (const listener of generations) listener() }) }) }
  finally { await act(async () => root.unmount()); dom.window.close(); for (const [key, value] of previous) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }) }
}
describe('Title settings invalidation', () => {
  it('saves reset-to-default as empty prompt and restores the built-in default text', async () => {
    const writes: unknown[] = []
    const call = vi.fn(async (_channel, endpoint, payload) => {
      if (endpoint === 'settings') {
        writes.push(payload)
        return ok({ ...status(2, 'all-prompts', '').settings })
      }
      return ok(status(1, 'all-prompts', 'Custom prompt'))
    })
    await mount(async (dom, render) => {
      await render(call)
      const textarea = dom.window.document.querySelector('textarea')!
      expect(textarea.value).toBe('Custom prompt')
      const reset = [...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Reset to default')!
      expect(reset).toBeTruthy()
      await act(async () => { reset.click() })
      expect(writes).toEqual([{ prompt: '', expectedRevision: 1 }])
      expect(textarea.value).toBe(DEFAULT_TITLE_PROMPTS.en)
      expect([...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Reset to default')).toBeUndefined()
    })
  })

  it('refreshes clean settings and shows inline Refresh only on external-change conflict', async () => {
    let current = status(1, 'all-prompts'); const call = vi.fn(async () => ok(current))
    await mount(async (dom, render, notify) => {
      await render(call)
      // No permanent reload/refresh button when clean.
      expect(dom.window.document.querySelector('[data-testid="current-title-conflict"]')).toBeNull()
      expect([...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Refresh')).toBeUndefined()

      current = status(2, 'first-prompt'); await notify()
      expect(selectedCadence(dom)).toBe('First message only')
      const textarea = dom.window.document.querySelector('textarea')!
      await act(async () => changeValue(textarea, { target: { value: 'My draft' } } as never))
      current = status(3, 'all-prompts', 'Remote prompt'); await notify()
      expect(textarea.value).toBe('My draft')
      const conflict = dom.window.document.querySelector('[data-testid="current-title-conflict"]')!
      expect(conflict.textContent).toContain('draft is preserved')
      await act(async () => blurElement(textarea))
      expect(call.mock.calls).toHaveLength(2)
      const refresh = [...conflict.querySelectorAll('button')].find(button => button.textContent === 'Discard & refresh')!
      await act(async () => { refresh.click() })
      expect(textarea.value).toBe('Remote prompt')
      expect(selectedCadence(dom)).toBe('Every message')
      expect(dom.window.document.querySelector('[data-testid="current-title-conflict"]')).toBeNull()
    })
  })

  it('preserves an edited prompt draft when clicking Refresh on sync error', async () => {
    const call = vi.fn(async () => ok(status(1, 'all-prompts', 'Saved prompt')))
    await mount(async (dom, render, _notify, fail) => {
      await render(call)
      const textarea = dom.window.document.querySelector('textarea')!
      await act(async () => changeValue(textarea, { target: { value: 'Unsaved draft' } } as never))
      await fail()
      const refresh = [...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Refresh')!
      await act(async () => { refresh.click() })
      expect(textarea.value).toBe('Unsaved draft')
      expect(call).toHaveBeenCalledTimes(2)
    })
  })

  it('saves an edited prompt atomically when switching cadence tab', async () => {
    const writes: unknown[] = []
    const call = vi.fn(async (_channel, endpoint, payload) => {
      if (endpoint === 'settings') {
        writes.push(payload)
        return ok({ ...status(2, 'first-prompt', 'Atomic draft').settings })
      }
      return ok(status(1, 'all-prompts', 'Saved prompt'))
    })
    await mount(async (dom, render) => {
      await render(call)
      const textarea = dom.window.document.querySelector('textarea')!
      await act(async () => changeValue(textarea, { target: { value: 'Atomic draft' } } as never))
      const firstTab = [...dom.window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent === 'First message only')!
      await act(async () => { firstTab.click() })
      expect(writes).toEqual([{ cadence: 'first-prompt', prompt: 'Atomic draft', expectedRevision: 1 }])
      expect(selectedCadence(dom)).toBe('First message only')
      expect(textarea.value).toBe('Atomic draft')
    })
  })

  it('sends a queued cadence with the revision the save before it returned', async () => {
    const save = deferred(); const writes: unknown[] = []
    const call = vi.fn(async (_channel, endpoint, payload) => {
      if (endpoint === 'settings') {
        writes.push(payload)
        if (writes.length === 1) return save.promise
        return ok({ ...status(3, 'first-prompt', 'Edited').settings })
      }
      return ok(status(1, 'all-prompts', 'Saved prompt'))
    })
    await mount(async (dom, render) => {
      await render(call)
      const textarea = dom.window.document.querySelector('textarea')!
      await act(async () => changeValue(textarea, { target: { value: 'Edited' } } as never))
      await act(async () => blurElement(textarea))
      // The tab is clicked while that save is in flight, so it is queued; the
      // flush runs in the same microtask as the save's own status store.
      const firstTab = [...dom.window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent === 'First message only')!
      await act(async () => { firstTab.click() })
      expect(writes).toEqual([{ prompt: 'Edited', expectedRevision: 1 }])
      await act(async () => save.resolve(ok({ ...status(2, 'all-prompts', 'Edited').settings })))
      // Revision 2 is what the server just returned: the queued write is the
      // user's own change, not a stale one.
      expect(writes).toEqual([
        { prompt: 'Edited', expectedRevision: 1 },
        { cadence: 'first-prompt', expectedRevision: 2 },
      ])
      // The server's answer to that write carries the cadence, so the tab
      // shows what was saved.
      expect(selectedCadence(dom)).toBe('First message only')
    })
  })

  it('reads again after a reconnect with no session selected', async () => {
    let current = status(1, 'all-prompts')
    const call = vi.fn(async () => ok(current))
    await mount(async (dom, render, _notify, _fail, reconnect) => {
      await render(call)
      current = status(2, 'first-prompt')
      // The feature refresh is disabled without a session, so the connection
      // generation is the only thing that can start this read.
      await reconnect()
      expect(call).toHaveBeenCalledTimes(2)
      expect(selectedCadence(dom)).toBe('First message only')
    })
  })

  it('keeps a refused cadence and re-sends it from the retry button', async () => {
    const writes: unknown[] = []
    let refuse = true
    const call = vi.fn(async (_channel, endpoint, payload) => {
      if (endpoint === 'settings') {
        writes.push(payload)
        if (refuse) return { ok: false, error: { message: '设置已更新，请刷新后重试。' } }
        return ok({ revision: 2, locale: 'auto', prompt: '', model: { provider: '', model: '' }, cadence: 'first-prompt' })
      }
      return ok(status(1, 'all-prompts', ''))
    })
    await mount(async (dom, render) => {
      await render(call)
      const firstTab = [...dom.window.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent === 'First message only')!
      await act(async () => { firstTab.click() })
      expect(writes).toEqual([{ cadence: 'first-prompt', expectedRevision: 1 }])
      expect(selectedCadence(dom)).toBe('Every message')
      const retry = [...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Retry')!
      refuse = false
      await act(async () => { retry.click() })
      // The retry re-reads and then re-sends the cadence the user chose; the
      // choice is not lost with the failed request.
      expect(writes).toEqual([
        { cadence: 'first-prompt', expectedRevision: 1 },
        { cadence: 'first-prompt', expectedRevision: 1 },
      ])
      expect(selectedCadence(dom)).toBe('First message only')
      expect(dom.window.document.body.textContent).not.toContain('Settings changed')
    })
  })

  it('keeps the prompt editable while a background read runs', async () => {
    const call = vi.fn(async () => ok(status(1, 'all-prompts', 'Saved prompt')))
    await mount(async (dom, render, notify) => {
      await render(call)
      const textarea = dom.window.document.querySelector('textarea')!
      await act(async () => changeValue(textarea, { target: { value: 'My draft' } } as never))
      await notify()
      // The read settles, but a draft keeps the box enabled so the caret stays.
      // A draft holds the read back as a conflict, so the box is never disabled.
      expect(textarea.disabled).toBe(false)
      expect(textarea.value).toBe('My draft')
    })
  })

  it('queues read invalidation and ignores a replaced client read failure', async () => {
    const first = deferred(); let reads = 0
    const call = vi.fn(async () => ++reads === 1 ? first.promise : ok(status(2, 'first-prompt')))
    await mount(async (dom, render, notify) => {
      await render(call); await notify(); await notify(); expect(reads).toBe(1)
      await act(async () => first.resolve(ok(status(1, 'all-prompts'))))
      expect(reads).toBe(2); expect(selectedCadence(dom)).toBe('First message only')
      const old = deferred(); await render(vi.fn(() => old.promise))
      await render(vi.fn(async () => ok(status(4, 'all-prompts'))))
      await act(async () => old.reject(new Error('Old failure')))
      expect(selectedCadence(dom)).toBe('Every message'); expect(dom.window.document.body.textContent).not.toContain('Could not read')
    })
  })

  it('queues notifications during prompt save, reads the latest once, and exposes refresh fallback', async () => {
    const save = deferred(); let current = status(1, 'all-prompts')
    const call = vi.fn(async (_channel, endpoint) => endpoint === 'settings' ? save.promise : ok(current))
    await mount(async (dom, render, notify, fail) => {
      await render(call); const textarea = dom.window.document.querySelector('textarea')!
      await act(async () => changeValue(textarea, { target: { value: 'Edit' } } as never))
      await act(async () => blurElement(textarea))
      expect(call.mock.calls[1]![1]).toBe('settings')
      current = status(3, 'first-prompt', 'Latest prompt'); await notify(); await notify()
      expect(call.mock.calls.filter(args => args[1] === 'status')).toHaveLength(1)
      await act(async () => save.resolve(ok({ ...status(2).settings, prompt: 'Edit' })))
      expect(call.mock.calls.filter(args => args[1] === 'status')).toHaveLength(2)
      expect(textarea.value).toBe('Latest prompt'); expect(selectedCadence(dom)).toBe('First message only')
      expect(call.mock.calls.filter(args => args[1] === 'settings')).toHaveLength(1)
      await fail(); expect(dom.window.document.body.textContent).toContain('Automatic refresh unavailable')
    })
  })
})
