import { Context } from '@deepseek-ai/cordis'
import { change as changeValue } from '@dsh-test/react-events'
import { SESSION_SETTINGS_ITEM_SLOT, SESSION_SETTINGS_SECTION_ID } from '@klarkxy/dsh-plugin-kit/contracts'
import { useNativeSeat } from '@klarkxy/dsh-plugin-kit/client-utils'
import { act, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_TITLE_PROMPTS } from './contracts.ts'
import { TitleSettings, TitleSettingsItem, apply, currentTitleOwnCss } from './client.tsx'
import { titleCopy } from './client-work.ts'
import { createTitleClientMarker } from './marker.ts'

function store<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
  }
}

function fakeClient(locale = 'zh', sessionId = 'session-under-test') {
  const session = store(sessionId ? { sessionId } : undefined)
  return {
    uiWorkspace: { current: session },
    uiSession: { adapter: { current: store({ key: 'fallback' }) } },
    locale: { getSnapshot: () => ({ active: locale }), subscribe: store(locale).subscribe },
    sessions: { binding: () => undefined },
    connection: { generation: { subscribe: () => () => {} }, rpc: { call: async () => ({ ok: true, value: {} }) } },
  }
}

/** A loaded plugin's own context — the object `apply` closes over. */
async function pluginScopedContext(client: ReturnType<typeof fakeClient>) {
  let scoped: Context | undefined
  await new Context().plugin({
    name: 'current-title-client-fixture',
    apply(child) {
      child.provide('locale', { getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} })
      child.provide('uiWorkspace', client.uiWorkspace)
      child.provide('uiSession', client.uiSession)
      scoped = child
    },
  })
  return scoped as Context
}

describe('current title settings seat', () => {
  it('renders in the settings section without reading a Cordis context', async () => {
    const client = fakeClient()
    const html = renderToString(<TitleSettings client={client as never} marker={createTitleClientMarker()} />)
    expect(html).toContain('data-testid="current-title-settings"')
  })

  it('tolerates a Cordis context handed to the shared seat resolver', async () => {
    const client = fakeClient()
    const ctx = await pluginScopedContext(client)
    expect(() => (ctx as unknown as Record<string, unknown>).owner).toThrow(/without inject/)

    function SeatProbe({ owner }: { owner: unknown }) {
      const seat = useNativeSeat(client as never, owner)
      return <p data-seat={seat.sessionId}>{seat.locale}</p>
    }

    const html = renderToString(<SeatProbe owner={ctx} />)
    expect(html).toContain('<p data-seat="">en</p>')
  })

  it('renders update timing, full editable default prompt with reset, and compact active-session footer in order', async () => {
    const copy = titleCopy.zh
    let savedSettings = { revision: 1, locale: 'auto' as const, prompt: '', model: { provider: '', model: '' }, cadence: 'all-prompts' as const }
    const writes: Array<Record<string, unknown>> = []
    const dom = new JSDOM('<div id="root"></div>')
    const previous = new Map<string, unknown>()
    for (const [key, value] of Object.entries({
      window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
      Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      previous.set(key, (globalThis as Record<string, unknown>)[key])
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    const root = createRoot(dom.window.document.getElementById('root')!)
    try {
      const client = fakeClient('zh', 'session-under-test')
      client.connection.rpc.call = vi.fn(async (_channel: string, endpoint: string, payload: unknown) => {
        if (endpoint === 'settings') {
          const patch = payload as Record<string, unknown>
          writes.push(patch)
          savedSettings = {
            ...savedSettings,
            revision: savedSettings.revision + 1,
            ...(patch.prompt !== undefined ? { prompt: String(patch.prompt) } : {}),
            ...(patch.cadence !== undefined ? { cadence: patch.cadence as 'all-prompts' | 'first-prompt' } : {}),
          }
          return { ok: true, value: savedSettings }
        }
        return {
          ok: true,
          value: {
            settings: savedSettings,
            support: { weOwn: true, nativeOwner: '@klarkxy/dsh-current-title' },
            session: { sessionId: 'session-under-test', title: '1225 | 修复 | 登录回调失败', generating: false, pinned: true },
          },
        }
      })
      await act(async () => { root.render(<TitleSettings client={client as never} marker={createTitleClientMarker()} />) })
      await act(async () => { await Promise.resolve() })

      const container = dom.window.document.querySelector('[data-testid="current-title-settings"]')!
      const cadence = container.querySelector('[data-testid="current-title-cadence"]')!
      const promptBlock = container.querySelector('[data-testid="current-title-prompt"]')!
      const footer = container.querySelector('[data-testid="current-title-session"]')!
      // Strict top-to-bottom order: cadence -> prompt -> compact session footer.
      expect(cadence.compareDocumentPosition(promptBlock) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(promptBlock.compareDocumentPosition(footer) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      // No big session card, no model picker, no permanent reload button.
      expect(container.querySelector('.dsh-ui-card')).toBeNull()
      expect(container.querySelector('.dsh-model-menu-trigger')).toBeNull()
      expect(container.textContent).not.toContain('标题模型')
      expect(container.textContent).not.toContain('重新加载')
      expect(container.textContent).not.toContain('宿主默认对话模型')

      // SegmentedTabs for cadence.
      const tabs = [...cadence.querySelectorAll('[role="tab"]')]
      expect(tabs.map(tab => tab.textContent)).toEqual([copy.cadenceAll, copy.cadenceFirst])
      expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
      expect(cadence.textContent).toContain(copy.cadenceHint)
      const cadenceGroup = cadence.querySelector('[role="group"]')
      expect(cadenceGroup).not.toBeNull()
      const cadenceLabelId = cadenceGroup?.getAttribute('aria-labelledby')
      const cadenceHintId = cadenceGroup?.getAttribute('aria-describedby')
      expect(cadenceLabelId && dom.window.document.getElementById(cadenceLabelId)?.textContent).toBe(copy.cadence)
      expect(cadenceHintId && dom.window.document.getElementById(cadenceHintId)?.textContent).toBe(copy.cadenceHint)

      // Full native default prompt pre-filled; Reset button hidden until customized.
      expect(promptBlock.classList.contains('ct-prompt-field')).toBe(true)
      expect(currentTitleOwnCss).not.toContain('.ct-prompt-head')
      expect(currentTitleOwnCss).toContain('.ct-prompt-field > .dsh-ui-label-row')
      expect(currentTitleOwnCss).toContain('min-height: 24px')
      expect(currentTitleOwnCss).toContain('.ct-prompt-field > .dsh-ui-hint')
      const textarea = promptBlock.querySelector('textarea')!
      expect(textarea.value).toBe(DEFAULT_TITLE_PROMPTS.zh)
      expect(promptBlock.textContent).not.toContain(copy.resetPrompt)
      const promptLabel = promptBlock.querySelector<HTMLLabelElement>(`label[for="${textarea.id}"]`)
      expect(promptLabel?.textContent).toBe(copy.prompt)
      const promptDescribedBy = textarea.getAttribute('aria-describedby')
      expect(promptDescribedBy && dom.window.document.getElementById(promptDescribedBy)?.textContent).toBe(copy.promptHint)

      // Editing reveals Reset to default; clicking it restores the built-in default.
      await act(async () => changeValue(textarea, { target: { value: '自定义提示词 {{date}}' } } as never))
      expect(textarea.value).toBe('自定义提示词 {{date}}')
      const resetButton = [...promptBlock.querySelectorAll('button')].find(button => button.textContent === copy.resetPrompt)!
      expect(resetButton).toBeTruthy()
      await act(async () => { resetButton.click() })
      expect(textarea.value).toBe(DEFAULT_TITLE_PROMPTS.zh)
      expect(writes).toEqual([])

      // Compact footer shows current title, pinned tag, and Regenerate button.
      expect(footer.textContent).toContain('1225 | 修复 | 登录回调失败')
      expect(footer.textContent).toContain(copy.pinned)
      expect(footer.querySelector('button')?.textContent).toBe(copy.regenerate)
    } finally {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
  })

  it('hides the active-session footer completely when no session is open', async () => {
    const dom = new JSDOM('<div id="root"></div>')
    const previous = new Map<string, unknown>()
    for (const [key, value] of Object.entries({
      window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
      Node: dom.window.Node, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      previous.set(key, (globalThis as Record<string, unknown>)[key])
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    const root = createRoot(dom.window.document.getElementById('root')!)
    try {
      const client = fakeClient('zh', '')
      client.connection.rpc.call = async () => ({
        ok: true,
        value: {
          settings: { revision: 1, locale: 'auto', prompt: '', model: { provider: '', model: '' }, cadence: 'all-prompts' },
          support: { weOwn: true, nativeOwner: '@klarkxy/dsh-current-title' },
        },
      })
      await act(async () => { root.render(<TitleSettings client={client as never} marker={createTitleClientMarker()} />) })
      await act(async () => { await Promise.resolve() })
      expect(dom.window.document.querySelector('[data-testid="current-title-session"]')).toBeNull()
      expect(dom.window.document.querySelector('[data-testid="current-title-cadence"]')).not.toBeNull()
      expect(dom.window.document.querySelector('[data-testid="current-title-prompt"]')).not.toBeNull()
    } finally {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
  })

  it('never hands the plugin context to the component and registers only its Session Management row', () => {
    let view: (() => ReactElement) | undefined
    const registered: unknown[] = []
    const services = new Map<string, unknown>()
    const root = {
      slots: {
        inject: (_key: string, callback: () => unknown) => { callback(); return () => {} },
        register: (spec: unknown) => { registered.push(spec); return () => {} },
      },
      get: (name: string) => services.get(name),
      provide: (name: string, value: unknown) => {
        services.set(name, value)
        return () => { if (services.get(name) === value) services.delete(name) }
      },
      inject: () => ({ dispose() {} }),
      root: undefined as unknown,
    }
    root.root = root
    apply({
      provide() {},
      effect: (fn: () => unknown) => { fn() },
      inject: (_deps: string[], callback: (scope: unknown) => void) => callback({ remote: { $mount: async () => async () => {} }, effect() {} }),
      slots: {
        inject: (_key: string, callback: () => unknown) => { callback(); return () => {} },
        register: (spec: unknown, render: () => ReactElement) => {
          registered.push(spec)
          const row = spec as { name?: string; id?: string }
          if (row.name === SESSION_SETTINGS_ITEM_SLOT && row.id === 'current-title') view = render
          return () => {}
        },
      },
      root,
      connection: { rpc: { call: async () => ({ ok: true, value: {} }) } },
      locale: { getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} },
    } as never)
    expect(registered).toEqual([
      expect.objectContaining({ name: 'settings.section', id: SESSION_SETTINGS_SECTION_ID, order: 30 }),
      { name: SESSION_SETTINGS_ITEM_SLOT, id: 'current-title', order: 70 },
      { name: 'settings.section.icon', id: SESSION_SETTINGS_SECTION_ID, order: 70, priority: 70 },
    ])
    const element = view!()
    expect(element.type).toBe(TitleSettingsItem)
    expect(element.props).toHaveProperty('client')
    expect(element.props).toHaveProperty('marker')
    expect(element.props).not.toHaveProperty('owner')
  })

  it('mounts the settings body on first expand and keeps it mounted after collapsing', async () => {
    const dom = new JSDOM('<div id="root"></div>')
    const previous = new Map<string, unknown>()
    for (const [key, value] of Object.entries({
      window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
      Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      previous.set(key, (globalThis as Record<string, unknown>)[key])
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    const root = createRoot(dom.window.document.getElementById('root')!)
    try {
      const client = fakeClient()
      client.connection.rpc.call = async () => ({ ok: true, value: { settings: { revision: 1, prompt: '', model: { provider: '', model: '' }, cadence: 'all-prompts' } } })
      await act(async () => { root.render(<TitleSettingsItem client={client as never} marker={createTitleClientMarker()} />) })
      const details = dom.window.document.querySelector('details')!
      expect(details.open).toBe(false)
      expect(dom.window.document.querySelector('[data-testid="current-title-settings"]')).toBeNull()
      expect(details.querySelector('summary')!.textContent).toContain(titleCopy.zh.label)
      expect(details.querySelector('summary')!.textContent).toContain(titleCopy.zh.groupHint)
      await act(async () => { details.open = true; details.dispatchEvent(new dom.window.Event('toggle')) })
      await act(async () => { await Promise.resolve() })
      expect(dom.window.document.querySelector('[data-testid="current-title-settings"]')).not.toBeNull()
      await act(async () => { details.open = false; details.dispatchEvent(new dom.window.Event('toggle')) })
      expect(dom.window.document.querySelector('[data-testid="current-title-settings"]')).not.toBeNull()
    } finally {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
  })

  it('shows the locale-table loading copy while the status is in flight', async () => {
    const dom = new JSDOM('<div id="root"></div>')
    const previous = new Map<string, unknown>()
    for (const [key, value] of Object.entries({
      window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
      Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
      previous.set(key, (globalThis as Record<string, unknown>)[key])
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    const root = createRoot(dom.window.document.getElementById('root')!)
    try {
      for (const locale of ['zh', 'en'] as const) {
        const client = fakeClient(locale)
        client.connection.rpc.call = () => new Promise<never>(() => {})
        await act(async () => root.render(<TitleSettings client={client as never} marker={createTitleClientMarker()} />))
        expect(dom.window.document.querySelector('[data-testid="current-title-settings"]')!.textContent)
          .toContain(titleCopy[locale].loading)
      }
    } finally {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
  })
})
