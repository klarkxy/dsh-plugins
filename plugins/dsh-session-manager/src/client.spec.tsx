import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots/client'
import { PLUGIN_PAGE_SETTINGS_SLOT } from '@klarkxy/dsh-plugin-kit/client-utils'
import { CONFIG_READ_ENDPOINT, DELETE_DIALOG_ID, PLUGIN_NAME, type ConfigView } from './contracts.ts'
import { apply } from './client.tsx'
import { SessionManagerSettings } from './settings-panel.tsx'
import { createPresenceConfigModel } from './presence-model.ts'

/** Minimal cordis-shaped context: a real SlotCore for slots, with every seat this client waits on. */
function createClientCtx(disposed: string[]) {
  const core = new SlotCore() as any
  core.register({
    name: 'root',
    children: {
      [PLUGIN_PAGE_SETTINGS_SLOT]: { kind: 'list', scope: 'root' },
      'sidebar.workspaces.session.menu.item': { kind: 'list', scope: 'root' },
      'conversation.hero.workspace': { kind: 'single', scope: 'root' },
      'conversation.hero.options': { kind: 'list', scope: 'root' },
      'conversation.chat.user-actions': { kind: 'list', scope: 'root' },
      'conversation.input.overlay': { kind: 'list', scope: 'root' },
      'conversation.chat.node': { kind: 'keyed', scope: 'root' },
      'conversation.chat.turnTail': { kind: 'list', scope: 'root' },
      'shell.overlay': { kind: 'list', scope: 'root' },
    },
  }, () => null)
  const specs: Array<Record<string, unknown>> = []
  const order: string[] = []
  const unloads: Array<() => void> = []
  const slots = {
    entries: core.entries.bind(core),
    entriesOfSlot: core.entriesOfSlot.bind(core),
    spec: core.specDynamic.bind(core),
    specDynamic: core.specDynamic.bind(core),
    subscribe: core.subscribe.bind(core),
    subscribeDeclaration: core.subscribeDeclaration.bind(core),
    onEntryError: core.onEntryError.bind(core),
    inject(key: string, callback: () => (() => void) | void) {
      let last = 0
      let inner = () => {}
      // Track the declaration epoch: a collapse cleans the inner registration
      // and a re-declaration (the Plugins page leaving and coming back) replays
      // the callback against the new declaration.
      const sync = () => {
        const epoch = core.declarationEpoch(key)
        if (epoch === last) return
        inner(); inner = () => {}
        last = epoch
        if (slots.spec(key) !== undefined) inner = callback() ?? (() => {})
      }
      const stopDecl = core.subscribeDeclaration(key, sync)
      sync()
      return () => { disposed.push('inject'); stopDecl(); inner() }
    },
    register(spec: Record<string, unknown>, component: unknown) {
      specs.push(spec)
      const stop = (core.register as (s: Record<string, unknown>, c: unknown) => () => void)(spec, component)
      return () => { stop(); disposed.push(String(spec['id'] ?? spec['key'] ?? 'section')) }
    },
  }
  const ctx = {
    slots,
    locale: { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} },
    effect(callback: () => () => void) { const stop = callback?.() ?? (() => {}); unloads.push(stop); return stop },
    inject(deps: string[], callback?: (scope: unknown) => void) {
      order.push(deps.length === 1 && deps[0] === 'remote' ? 'mount' : deps.join(','))
      if (deps.length === 1 && deps[0] === 'remote') callback?.({ remote: { $mount: async () => async () => {} }, effect() {} })
      return { dispose() {} }
    },
    on() { return () => {} },
  }
  return { ctx, core, specs, order, unload: () => { for (const stop of unloads) stop() } }
}

describe('session menu registration', () => {
  it('keeps its settings on its own Plugins page, nothing in the host Settings list, and cleans up on unload', () => {
    const disposed: string[] = []
    const { ctx, core, specs, unload } = createClientCtx(disposed)
    apply(ctx as never)
    expect(disposed).toEqual([])
    expect(specs).toContainEqual({
      name: 'sidebar.workspaces.session.menu.item',
      id: DELETE_DIALOG_ID,
      order: 510,
    })
    expect(specs).toContainEqual({ name: 'conversation.chat.node', key: 'user', locale: 'chat', priority: -10 })
    expect(specs.some(spec => String(spec['id'] ?? '').includes('copy'))).toBe(false)
    // Session preferences live on this plugin's own Plugins page: one entry,
    // keyed by the bundle name, registered through the kit helper.
    const entries = core.entriesOfSlot(PLUGIN_PAGE_SETTINGS_SLOT)
    expect(entries.map(entry => entry.options.id)).toEqual([PLUGIN_NAME])
    // Nothing at all in the host's Settings list: no page, no row, no nav icon.
    for (const seat of ['settings.section', 'settings.general.item', 'settings.models.footer', 'settings.section.icon']) {
      expect(core.entriesOfSlot(seat)).toEqual([])
      expect(specs.some(spec => spec['name'] === seat)).toBe(false)
    }
    unload()
    expect(disposed).toContain(DELETE_DIALOG_ID)
    expect(core.entriesOfSlot(PLUGIN_PAGE_SETTINGS_SLOT)).toEqual([])
  })

  it('renders the registered entry only on the page of its own bundle', () => {
    const disposed: string[] = []
    const { ctx, core, unload } = createClientCtx(disposed)
    apply(ctx as never)
    const entry = core.entriesOfSlot(PLUGIN_PAGE_SETTINGS_SLOT)[0]!
    const render = entry.component as (props: { subject?: unknown }) => { type: unknown; props: { subject?: unknown } } | null
    const own = { kind: 'bundle', pkg: { name: PLUGIN_NAME, enabled: true } }
    const element = render({ subject: own })!
    // The kit's wrapper hands the host's composed props through untouched.
    expect(typeof element.type).toBe('function')
    expect(element.props.subject).toBe(own)
    // Another plugin's page, a row page, a switched-off bundle and props it cannot read show nothing.
    expect(render({ subject: { kind: 'bundle', pkg: { name: '@klarkxy/dsh-zhihu', enabled: true } } })).toBeNull()
    expect(render({ subject: { kind: 'row', pkg: { name: PLUGIN_NAME } } })).toBeNull()
    expect(render({ subject: { kind: 'bundle', pkg: { name: PLUGIN_NAME, enabled: false } } })).toBeNull()
    expect(render({})).toBeNull()
    unload()
  })
})

describe('session-manager settings entry', () => {
  const values: ConfigView = {
    recapMinutes: 15, compactMinutes: 60, continueText: '', continueMode: 'fixed',
    autoContinueMode: 'off', autoContinueMax: 3,
    allowSelfFork: false,
  }

  it('shows every group at once with one config read and nothing behind a click', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>')
    const previous = new Map<string, unknown>()
    const assign = (key: string, value: unknown) => {
      previous.set(key, (globalThis as Record<string, unknown>)[key])
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    assign('window', dom.window)
    assign('document', dom.window.document)
    assign('HTMLElement', dom.window.HTMLElement)
    assign('Node', dom.window.Node)
    assign('Element', dom.window.Element)
    assign('HTMLButtonElement', dom.window.HTMLButtonElement)
    assign('HTMLInputElement', dom.window.HTMLInputElement)
    assign('MouseEvent', dom.window.MouseEvent)
    assign('Event', dom.window.Event)
    assign('InputEvent', dom.window.InputEvent)
    assign('IS_REACT_ACT_ENVIRONMENT', true)
    const read = vi.fn(async () => ({ ok: true, value: values }))
    const model = createPresenceConfigModel({ rpc: { call: read } }, () => Promise.resolve())
    const root = createRoot(dom.window.document.getElementById('root')!)
    try {
      await act(async () => {
        root.render(<SessionManagerSettings model={model} locale="zh" />)
      })
      // The settings' only home is this page: nothing hides behind a fold.
      expect(dom.window.document.querySelector('details')).toBeNull()
      for (const group of ['composer', 'auto-continue', 'return', 'agent-actions']) {
        expect(dom.window.document.querySelector(`[data-testid="session-manager-${group}-settings-item"]`)).not.toBeNull()
      }
      expect([...dom.window.document.querySelectorAll('h4')].map(node => node.textContent)).toEqual([
        '输入框建议', '自动继续', '回到会话时', '允许自我 fork',
      ])
      // Every group reads the same snapshot: opening the page reads the config once.
      expect(read).toHaveBeenCalledTimes(1)
      expect(read.mock.calls[0]?.[1]).toBe(CONFIG_READ_ENDPOINT)
      // The host hero already names the plugin: a plain panel root, no heading
      // and no page-level label repeating it.
      const entry = dom.window.document.querySelector('.dsh-ui-panel')!
      expect(entry.tagName).toBe('DIV')
      expect(entry.className).toContain('dsh-free-chat')
      expect(entry.getAttribute('aria-label')).toBeNull()
      expect(entry.textContent).not.toContain('会话管理')
    } finally {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) {
        if (value === undefined) delete (globalThis as Record<string, unknown>)[key]
        else Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
      }
    }
  })
})
