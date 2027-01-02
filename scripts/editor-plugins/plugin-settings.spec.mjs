import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots/client'
import { apply as acpAgents } from '../../plugins/dsh-acp-agents/src/client.tsx'
import { apply as currentTitle } from '../../plugins/dsh-current-title/src/client.tsx'
import { apply as doroMode } from '../../plugins/dsh-doro-mode/src/client.tsx'
import { apply as font } from '../../plugins/dsh-font/src/client.tsx'
import { apply as gitCommit } from '../../plugins/dsh-git-commit/src/client.tsx'
import { apply as modelHub } from '../../plugins/dsh-model-hub/src/client.tsx'
import { apply as newapi } from '../../plugins/dsh-newapi/src/client/main.tsx'
import { apply as secretManager } from '../../plugins/dsh-secret-manager/src/client.tsx'
import { apply as sessionManager } from '../../plugins/dsh-session-manager/src/client.tsx'
import { apply as sidebarLayout } from '../../plugins/dsh-sidebar-layout/src/client.tsx'
import { apply as zhihu } from '../../plugins/dsh-zhihu/src/client.tsx'

// Every plugin's settings live on its own Plugins page: one entry in the host's
// `plugins.bundle.settings` list, registered through the kit helper, which
// renders it only for that bundle's page. Nothing goes into the host's Settings
// list — no settings.section page, no settings.general.item row, no
// settings.models.footer row, no settings.section.icon — and the Plugins page
// form seats stay free of plugin settings.
const SEAT = 'plugins.bundle.settings'
const GENERAL_ITEM = 'settings.general.item'
const SETTINGS_LIST = ['settings.section', GENERAL_ITEM, 'settings.models.footer', 'settings.section.icon']
const FORM_SEATS = ['plugins.bundle.config', 'plugins.row.config', 'dsh-editor.settings.models', 'dsh-editor.settings.zhihu']
const HEADER_ACTION = 'conversation.session.header.actions'
const PERMISSION = 'conversation.input.permission'
// Opening or rendering a settings entry may read (status, settings, config,
// catalog, capabilities) but must never write settings, commit, or call a model.
const writeEndpoint = /\b(?:update|save|set|write|commit|sync|disconnect|upload|delete|remove|send|edit|patch|create|prepare|allocate|post|put|file)\b/i
const settle = () => new Promise(resolve => setImmediate(resolve))
const bundleSubject = (name, enabled = true) => ({ kind: 'bundle', pkg: { name, enabled, rows: [] } })

// The props the host's renderer composes for a registered entry, in the same
// order: the framework's own `renderFactorySlot`, the bound `t` of a declared
// locale namespace, the entry's injected face (every `hooks` source becomes a
// `use<Name>` selector hook), and finally the owner's `subject`.
function composedProps(spec, subject) {
  const injected = typeof spec.inject === 'function' ? spec.inject() : {}
  const hooks = {}
  for (const [name, source] of Object.entries(injected.hooks ?? {})) {
    const hookName = `use${name[0].toUpperCase()}${name.slice(1)}`
    hooks[hookName] = selector => selector(source.getSnapshot())
  }
  const { hooks: _hooks, ...face } = injected
  return {
    renderFactorySlot: undefined,
    ...(typeof spec.locale === 'string' ? { t: key => key } : {}),
    ...face,
    ...hooks,
    subject,
  }
}

// The host's own General row: the theme package's native font-size cell. A
// plugin may shadow what this cell renders; the row itself stays the host's.
const NativeFontSizeRow = () => createElement('div', { 'data-testid': 'native-font-size' })

/**
 * The host half of the DSH client.
 *
 * The slot service is backed by the real SlotCore, so the declarations this
 * test drives behave like the product: a child slot is declared once, an
 * owner's disposal collapses the children it declared (their contributions die
 * with it), and a redeclaration replays every injected callback. A hand-rolled
 * map would lose exactly that cascade, so the real core is the point.
 *
 * Every plugin gets its own child scope: its registrations and effects are its
 * own, and unloading it releases exactly those.
 */
function createHost(initialSeats = []) {
  const core = new SlotCore()
  const services = new Map()
  const registered = []
  const injected = []
  const calls = []
  const writes = []
  const mounted = []
  const unmounts = []
  const themeWrites = []
  const rootEffects = []
  const scopes = []

  const locale = {
    getSnapshot: () => ({ active: 'en' }),
    subscribe: () => () => {},
    register: () => () => {},
  }
  services.set('locale', { value: locale, active: true })

  // An injection effect is one disposer or an iterable of disposers, exactly
  // like the runtime's declaration effect: a plugin may install several
  // contributions under one seat wait.
  const disposeEffect = (effect) => {
    if (typeof effect === 'function') { effect(); return }
    if (effect && typeof effect[Symbol.iterator] === 'function') {
      for (const dispose of effect) dispose()
    }
  }

  // Every slot operation hands back an idempotent release. When `owned` is
  // given (a plugin scope's own slots), releases are also tracked so scope
  // disposal unloads exactly the contributions that scope installed — the way
  // Cordis drops a child context's slot work when the plugin unloads, without
  // the plugin having to keep each disposer. The root context's slots get no
  // tracking: root-owned work outlives plugin scopes by design.
  const makeSlots = (owner, owned) => ({
    inject(name, run) {
      injected.push(name)
      let attached = false
      let stop
      const off = core.subscribeDeclaration(name, () => {
        const live = Boolean(core.specDynamic(name))
        if (live && !attached) {
          attached = true
          stop = run()
        } else if (!live && attached) {
          attached = false
          const dispose = stop
          stop = undefined
          disposeEffect(dispose)
        }
      })
      if (core.specDynamic(name)) {
        attached = true
        stop = run()
      }
      let released = false
      const release = () => {
        if (released) return
        released = true
        off()
        if (attached) {
          attached = false
          const dispose = stop
          stop = undefined
          disposeEffect(dispose)
        }
      }
      owned?.push(release)
      return release
    },
    register(spec, render) {
      const entry = { spec, render, owner }
      registered.push(entry)
      const dispose = core.register(spec, render)
      let released = false
      const release = () => {
        if (released) return
        released = true
        const index = registered.indexOf(entry)
        if (index >= 0) registered.splice(index, 1)
        dispose()
      }
      owned?.push(release)
      return release
    },
    entries: key => core.entries(key),
    entriesOfSlot: key => core.entriesOfSlot(key),
    spec: key => core.specDynamic(key),
    subscribe: (key, fn) => core.subscribe(key, fn),
  })

  // ctx.remote resolves on every context including the root, the way the host
  // mixes it in: plugin change streams mount their Typert contributions here,
  // and each mount's own effect performs the matching unmount.
  const remote = {
    credentials: {
      describe: async () => ({ ok: true, value: {} }),
      set: async () => { writes.push('credentials.set'); throw new Error('Unexpected credential write') },
      unset: async () => { writes.push('credentials.unset'); throw new Error('Unexpected credential delete') },
    },
    llm: {}, settings: {}, session: {},
    async $mount(contribution) {
      mounted.push(contribution)
      return async () => { unmounts.push(contribution) }
    },
    async $stream() { throw new Error('remote.$stream is not modelled by the harness') },
  }

  // Like scope injects but bound to the root context: the callback runs with
  // the shared remote and its effect disposers live with the host — root-owned
  // work outlives plugin scopes by design.
  const rootInject = (deps, callback) => {
    injected.push(deps.join(','))
    const cleanups = []
    callback({
      remote,
      effect(run) {
        const dispose = run()
        if (typeof dispose === 'function') cleanups.push(dispose)
        return dispose
      },
    })
    const dispose = async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() }
    rootEffects.push(dispose)
    return { dispose }
  }

  const root = {
    get(name, strict = true) {
      const impl = services.get(name)
      if (!impl) return undefined
      if (strict && !impl.active) return undefined
      return impl.value
    },
    provide(name, value) {
      if (services.has(name)) throw new Error(`service "${name}" has been registered`)
      const impl = { value, active: true }
      services.set(name, impl)
      return async () => {
        services.delete(name)
        impl.active = false
        await Promise.resolve()
      }
    },
    effect(run) {
      const dispose = run()
      if (typeof dispose === 'function') rootEffects.push(dispose)
      else if (dispose && typeof dispose.then === 'function') rootEffects.push(() => dispose)
      return () => {}
    },
    inject: rootInject,
    remote,
    slots: makeSlots('root'),
    locale,
  }
  root.root = root

  function scope(label = 'plugin') {
    const effects = []
    const slotDisposers = []
    const ctx = {
      root,
      get: root.get,
      provide: root.provide,
      effect(run) {
        const dispose = run()
        if (typeof dispose === 'function') effects.push(dispose)
        else if (dispose && typeof dispose.then === 'function') effects.push(() => dispose)
        return () => {}
      },
      slots: makeSlots(label, slotDisposers),
      locale,
      inject(deps, callback) {
        injected.push(deps.join(','))
        const cleanups = []
        callback({
          ...ctx,
          effect(run) {
            const dispose = run()
            if (typeof dispose === 'function') cleanups.push(dispose)
            return dispose
          },
        })
        const dispose = async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() }
        effects.push(dispose)
        return { dispose }
      },
      on() { return () => {} },
      connection: {
        generation: { subscribe: () => () => {} },
        rpc: {
          call: async (channel, endpoint, payload) => {
            calls.push([channel, endpoint])
            if (writeEndpoint.test(String(endpoint))) writes.push(`${channel}:${String(endpoint)}`)
            return { ok: true, value: { enabled: true } }
          },
        },
      },
      remote,
      sessions: { list: { getSnapshot: () => ({ ids: [], byId: {}, phase: 'ready' }), subscribe: () => () => {} } },
      sidebarRight: {
        isExpanded: () => false,
        toggleExpanded() {},
        openResource() {},
        mounted: { getSnapshot: () => null, subscribe: () => () => {} },
      },
      uiWorkspace: {},
      uiSession: { adapter: { current: { getSnapshot: () => ({}), subscribe: () => () => {} } } },
      theme: {
        // The host theme service carries one font size and one font family per
        // role (text, code, terminal); the defaults match the host's own
        // FONT_SIZE_SPECS.
        getTheme: () => ({ fontSizes: { text: 14, code: 11, terminal: 13 }, fontFamilies: { text: '', code: '', terminal: '' } }),
        setFontSize: (role, px) => { themeWrites.push(`fontSize:${role}:${px}`) },
        setFontFamily: (role, value) => { themeWrites.push(`fontFamily:${role}:${value}`) },
      },
    }
    const handle = {
      ctx,
      label,
      async dispose() {
        for (const dispose of effects.splice(0).reverse()) await dispose()
        // Then drop whatever this scope put on the slot ledger, whether or not
        // the plugin kept the disposer — an unloaded plugin keeps no entries.
        for (const release of slotDisposers.splice(0).reverse()) release()
      },
    }
    scopes.push(handle)
    return handle
  }

  // The host declares the seats it owns. Every seat gets its own owner entry
  // inside a holder list, so collapsing one seat leaves the others untouched.
  const SEAT_HOLDER = 'host.seats'
  const seatEntries = new Map()
  // The host's own rows: the theme package contributes the native font-size
  // cell into the General item list, exactly as the product does.
  const nativeRows = new Map([
    [GENERAL_ITEM, [{ id: 'font-size', order: 11, component: NativeFontSizeRow }]],
  ])
  const installedRows = new Map()

  const installNativeRows = (name) => {
    for (const dispose of installedRows.get(name) ?? []) dispose()
    const rows = []
    for (const row of nativeRows.get(name) ?? []) {
      rows.push(core.register({ name, id: row.id, order: row.order }, row.component))
    }
    installedRows.set(name, rows)
  }

  // Seat shapes as the product declares them. Most plugin-facing seats are
  // root-scope lists; the composer permission control is a session-scope
  // single cell — entries replace the occupant at their priority instead of
  // adding a row, so they carry no id.
  const seatSpecs = new Map([
    [PERMISSION, { kind: 'single', scope: 'session' }],
  ])

  const declareSeat = (name, options = {}) => {
    seatEntries.get(name)?.()
    seatEntries.delete(name)
    seatEntries.set(name, core.register({
      name: SEAT_HOLDER,
      id: `host:${name}`,
      children: { [name]: seatSpecs.get(name) ?? { kind: 'list', scope: 'root' } },
    }, () => null))
    if (options.rows !== false) installNativeRows(name)
  }

  // The holder list hangs off the root slot, the way the Plugins page owns
  // its seats in the product.
  core.register({ name: 'root', id: 'host', children: { [SEAT_HOLDER]: { kind: 'list', scope: 'root' } } }, () => null)

  const host = {
    core, root, services, registered, injected, calls, writes, mounted, unmounts, themeWrites,
    scope,
    declare(name, options) { declareSeat(name, options) },
    undeclare(name) { seatEntries.get(name)?.(); seatEntries.delete(name) },
    installNativeRows,
    async dispose() {
      for (const handle of scopes.splice(0).reverse()) await handle.dispose()
      for (const dispose of rootEffects.splice(0).reverse()) await dispose()
    },
  }
  host.ctx = scope('plugin').ctx
  for (const name of initialSeats) declareSeat(name)
  return host
}

// The plugins that own settings. Each registers one entry for its own bundle.
const plugins = [
  { pkg: '@klarkxy/dsh-acp-agents', apply: acpAgents },
  { pkg: '@klarkxy/dsh-current-title', apply: currentTitle },
  { pkg: '@klarkxy/dsh-doro-mode', apply: doroMode },
  { pkg: '@klarkxy/dsh-font', apply: font, nativeCell: 'font-size' },
  { pkg: '@klarkxy/dsh-model-hub', apply: modelHub },
  { pkg: '@klarkxy/dsh-newapi', apply: newapi },
  { pkg: '@klarkxy/dsh-secret-manager', apply: secretManager },
  { pkg: '@klarkxy/dsh-session-manager', apply: sessionManager },
  { pkg: '@klarkxy/dsh-sidebar-layout', apply: sidebarLayout },
  { pkg: '@klarkxy/dsh-zhihu', apply: zhihu },
]

describe('plugin page settings registrations', () => {
  for (const { pkg, apply, nativeCell } of plugins) {
    it(`${pkg} keeps its settings on its own Plugins page`, async () => {
      const h = createHost()
      const plugin = h.scope(pkg)
      apply(plugin.ctx)
      await settle()
      const entries = () => h.registered.filter(entry => entry.spec.name === SEAT)
      // The Plugins page has not declared the seat yet: nothing is registered.
      expect(entries()).toEqual([])
      // No plugin settings in the host's Settings list, and none on a Plugins
      // page form seat. The Font plugin is the one exception: it hides the
      // host's own font-size row while the plugin is enabled (see below).
      expect(h.injected.filter(name => SETTINGS_LIST.includes(name))).toEqual(nativeCell ? [GENERAL_ITEM] : [])
      expect(h.injected.filter(name => FORM_SEATS.includes(name))).toEqual([])

      h.declare(SEAT)
      await settle()
      expect(entries()).toHaveLength(1)
      const entry = entries()[0]
      expect(typeof entry.spec.id).toBe('string')
      expect(entry.spec.id.length).toBeGreaterThan(0)

      const writesBefore = h.writes.length
      const themeWritesBefore = h.themeWrites.length
      const html = renderToStaticMarkup(createElement(entry.render, composedProps(entry.spec, bundleSubject(pkg))))
      expect(html.length).toBeGreaterThan(0)
      // Another plugin's page, a row page, an official item page and a
      // switched-off bundle show nothing at all.
      const foreign = [
        bundleSubject('@klarkxy/dsh-other'),
        { kind: 'row', pkg: { name: pkg }, row: { rowId: 'row' } },
        { kind: 'item', id: 'item' },
        bundleSubject(pkg, false),
      ]
      for (const subject of foreign) {
        expect(renderToStaticMarkup(createElement(entry.render, composedProps(entry.spec, subject)))).toBe('')
      }
      // Registering and rendering the entry never writes settings, writes
      // credentials, or runs inference.
      expect(h.writes.length).toBe(writesBefore)
      expect(h.themeWrites.length).toBe(themeWritesBefore)

      // The seat follows the Plugins page: it leaves with the page and comes
      // back with it, exactly once.
      h.undeclare(SEAT)
      expect(entries()).toEqual([])
      h.declare(SEAT); h.declare(SEAT)
      expect(entries()).toHaveLength(1)
      // Unloading the plugin leaves no entry behind, even when the page is
      // still there.
      await plugin.dispose()
      expect(entries()).toEqual([])
      h.declare(SEAT)
      expect(entries()).toEqual([])
      await h.dispose()
      expect(h.registered).toEqual([])
      expect(h.unmounts).toEqual(h.mounted)
    })
  }

  it('@klarkxy/dsh-git-commit keeps model settings inside the commit action and off every settings seat', async () => {
    const h = createHost([...FORM_SEATS, ...SETTINGS_LIST])
    gitCommit(h.ctx)
    await settle()
    // Model and fallback live in the commit popover's own GUI: enabling the
    // plugin never touches a settings seat.
    expect(h.injected.filter(name => SETTINGS_LIST.includes(name) || FORM_SEATS.includes(name))).toEqual([])
    expect(h.registered.filter(entry =>
      SETTINGS_LIST.includes(entry.spec.name)
      || FORM_SEATS.includes(entry.spec.name))).toEqual([])
    // The action contribution waits for its own seat like every other slot.
    h.declare(HEADER_ACTION)
    const actions = () => h.registered.filter(entry => entry.spec.name === HEADER_ACTION)
    expect(actions()).toHaveLength(1)
    expect(actions()[0].spec).toMatchObject({ name: HEADER_ACTION, id: 'git-commit' })
    const props = actions()[0].spec.inject()
    expect(typeof props.call).toBe('function')
    expect(typeof props.subscribeSettings).toBe('function')
    const html = renderToStaticMarkup(createElement(actions()[0].render, {
      sessionId: 'session-1', useSession: selector => selector({ running: false }), t: key => key, ...props,
    }))
    expect(html.length).toBeGreaterThan(0)
    // Registering and first-rendering the action never writes settings or
    // commits on its own; a commit still requires the explicit confirm.
    expect(h.writes).toEqual([])
    expect(h.calls.filter(([, endpoint]) => writeEndpoint.test(String(endpoint)))).toEqual([])
    await h.dispose(); h.declare(HEADER_ACTION)
    expect(h.registered).toEqual([])
  })
})

describe('font settings and the native font-size cell', () => {
  // The Font plugin's own page carries the font-size setting, so the host's
  // General page must not show the same setting twice: while the plugin is
  // enabled it shadows the native font-size cell with a same-id entry at a
  // lower priority that renders nothing. The native row is never touched — it
  // stays on the ledger and owns the cell again as soon as the plugin goes
  // away. The shadow belongs to the plugin's lifetime, not to any page's.
  const generalCell = h => h.core.entriesOfSlot(GENERAL_ITEM)
  const loadFont = async (h) => {
    const plugin = h.scope('@klarkxy/dsh-font')
    font(plugin.ctx)
    await settle()
    return plugin
  }

  it('leaves the native font-size row alone until the plugin loads', async () => {
    const h = createHost([GENERAL_ITEM])
    expect(generalCell(h)).toHaveLength(1)
    expect(generalCell(h)[0].options).toMatchObject({ id: 'font-size', order: 11 })
    expect(generalCell(h)[0].options.priority ?? 0).toBe(0)

    const plugin = await loadFont(h)
    expect(generalCell(h)).toHaveLength(1)
    expect(generalCell(h)[0].options).toMatchObject({ id: 'font-size', priority: -10 })
    // The native row is untouched on the ledger — only the cell's winner moved.
    expect(h.core.entries(GENERAL_ITEM)).toHaveLength(2)
    // The plugin leaves no General row of its own behind.
    expect(h.core.entries(GENERAL_ITEM).some(entry => entry.options.id === 'font')).toBe(false)
    // The shadow renders nothing in the native row's place.
    expect(generalCell(h)[0].component()).toBeNull()
    await h.dispose()
  })

  it('gives the native font-size row back when the plugin unloads', async () => {
    const h = createHost([GENERAL_ITEM])
    const plugin = await loadFont(h)
    expect(generalCell(h)[0].options.priority).toBe(-10)
    await plugin.dispose()
    await settle()
    expect(generalCell(h)).toHaveLength(1)
    expect(generalCell(h)[0].options).toMatchObject({ id: 'font-size' })
    expect(generalCell(h)[0].options.priority ?? 0).toBe(0)
    await h.dispose()
  })

  it('follows a General list that collapses and comes back', async () => {
    const h = createHost([GENERAL_ITEM])
    await loadFont(h)
    expect(generalCell(h)[0].options.priority).toBe(-10)
    h.undeclare(GENERAL_ITEM)
    await settle()
    // The list is gone with its owner, and the shadow went with it.
    expect(h.core.specDynamic(GENERAL_ITEM)).toBeUndefined()
    expect(h.core.entries(GENERAL_ITEM)).toEqual([])
    h.declare(GENERAL_ITEM)
    await settle()
    expect(generalCell(h)).toHaveLength(1)
    expect(generalCell(h)[0].options.priority).toBe(-10)
    expect(h.core.entries(GENERAL_ITEM)).toHaveLength(2)
    await h.dispose()
  })

  it('keeps the shadow when the native row loads late', async () => {
    const h = createHost()
    h.declare(GENERAL_ITEM, { rows: false })
    await loadFont(h)
    expect(generalCell(h)).toHaveLength(1)
    expect(generalCell(h)[0].options.priority).toBe(-10)
    // The host's own row arrives afterwards: it joins the cell but must not
    // take it back from the shadow.
    h.installNativeRows(GENERAL_ITEM)
    await settle()
    expect(h.core.entries(GENERAL_ITEM)).toHaveLength(2)
    expect(generalCell(h)).toHaveLength(1)
    expect(generalCell(h)[0].options.priority).toBe(-10)
    await h.dispose()
  })
})
