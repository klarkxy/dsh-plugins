import { renderToStaticMarkup } from 'react-dom/server'
import { createRoot } from 'react-dom/client'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLUGIN_PAGE_SETTINGS_SLOT } from '@klarkxy/dsh-plugin-kit/client-utils'
import { OFFICIAL_THEME_TOKEN_NAMES } from '@klarkxy/dsh-plugin-kit/official-ui'
import {
  CENTER_ATTRIBUTE, FRAME_ATTRIBUTE, PLUGIN_NAME, STORAGE_KEY,
  type SidebarLayoutMode,
} from './contracts.ts'
import {
  SidebarLayoutMenu, SidebarLayoutRow, apply, inject, sidebarLayoutStyles,
} from './client.tsx'

/* Host-published variables the layout rules legitimately consume: the mask's
 * host transition tokens, the Windows-caption radius and macOS leading
 * clearance the swap mode mirrors, and plugin-kit's code-font token. */
const HOST_PUBLISHED_VARS = new Set([
  '--ds-ease-in-out',
  '--ds-font-family-code',
  '--ds-transition-duration-slow',
  '--dsh-dockkit-strip-inline-start',
  '--dsh-frame-leading-clearance',
  '--dsh-windows-content-radius',
])

const FRAME_HTML = `
  <div id="root">
    <div id="frame" data-rightbar-collapsed>
      <div class="sidebar"></div>
      <div class="centre"></div>
      <div data-rightbar-col></div>
    </div>
  </div>
`

function mountClient(options: {
  html?: string
  locale?: string
  storage?: Record<string, string>
  sidebarRight?: { isExpanded(): boolean; toggleExpanded(): void }
  shortcuts?: { catalog: { getSnapshot(): readonly unknown[]; subscribe(fn: () => void): () => void }; register(command: unknown): () => void }
} = {}) {
  const dom = new JSDOM(options.html ?? FRAME_HTML, { url: 'https://local.test/', pretendToBeVisual: true })
  vi.stubGlobal('window', dom.window)
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('localStorage', dom.window.localStorage)
  vi.stubGlobal('requestAnimationFrame', dom.window.requestAnimationFrame?.bind(dom.window))
  vi.stubGlobal('cancelAnimationFrame', dom.window.cancelAnimationFrame?.bind(dom.window))
  vi.stubGlobal('MutationObserver', dom.window.MutationObserver)
  for (const [key, value] of Object.entries(options.storage ?? {})) dom.window.localStorage.setItem(key, value)
  const effects: Array<{ label?: string; dispose: (() => void) | void }> = []
  const injected: string[] = []
  const registrations: Array<{ spec: Record<string, unknown>; render: unknown }> = []
  const registeredCommands: Array<Record<string, unknown>> = []
  const context = {
    effect(run: () => (() => void) | void, label?: string) {
      effects.push({ label, dispose: run() })
    },
    slots: {
      inject(key: string, callback: () => unknown) { injected.push(key); callback(); return () => {} },
      register(spec: Record<string, unknown>, render: unknown) { registrations.push({ spec, render }); return () => {} },
    },
    locale: {
      getSnapshot: () => ({ active: options.locale ?? 'zh-CN' }),
      subscribe: () => () => {},
      register: () => () => {},
    },
    layout: {},
    sidebarRight: options.sidebarRight ?? { isExpanded: () => false, toggleExpanded: vi.fn() },
    shortcuts: options.shortcuts ?? {
      catalog: { getSnapshot: () => [], subscribe: () => () => {} },
      register(command: Record<string, unknown>) { registeredCommands.push(command); return () => {} },
    },
  }
  apply(context as never)
  const disposeAll = () => { for (const effect of [...effects].reverse()) effect.dispose?.() }
  return {
    dom, effects, injected, registrations, registeredCommands, disposeAll,
    selectMode: (mode: SidebarLayoutMode) => {
      const injectFace = (registrations[0].spec.inject as () => { selectMode: (mode: SidebarLayoutMode) => void })()
      injectFace.selectMode(mode)
    },
    storeMode: () => dom.window.localStorage.getItem(STORAGE_KEY) ?? 'push',
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('sidebar layout client contract', () => {
  it('injects exactly the services it consumes', () => {
    expect([...inject]).toEqual(['slots', 'locale', 'layout', 'sidebarRight', 'shortcuts'])
  })

  it('keeps every referenced colour/radius token on the official whitelist', () => {
    const tokens = new Set<string>()
    for (const match of sidebarLayoutStyles.matchAll(/var\((--[\w-]+)/g)) tokens.add(match[1])
    const whitelist = new Set(OFFICIAL_THEME_TOKEN_NAMES)
    const offenders = [...tokens].filter(name => !whitelist.has(name) && !HOST_PUBLISHED_VARS.has(name))
    expect(offenders).toEqual([])
  })

  it('omits border-bottom on .sl-root.sl-row: the row ends the entry and the host draws the rule below it', () => {
    const match = sidebarLayoutStyles.match(/\.sl-root\.sl-row\s*\{([^}]*)\}/)
    expect(match).not.toBeNull()
    expect(match![1]).not.toMatch(/border-bottom\s*:/)
  })

  it('mounts one owned stylesheet and removes it with the effects', () => {
    const { dom, disposeAll } = mountClient()
    const style = dom.window.document.head.querySelector(`style[data-plugin="${PLUGIN_NAME}"]`)
    expect(style?.textContent).toContain("[data-dsh-sidebar-layout='swap']")
    disposeAll()
    expect(dom.window.document.head.querySelector(`style[data-plugin="${PLUGIN_NAME}"]`)).toBeNull()
  })
})

describe('sidebar layout frame locator', () => {
  it('tags the frame and its centre column with the current mode', () => {
    const { dom } = mountClient()
    const frame = dom.window.document.getElementById('frame')!
    const centre = dom.window.document.querySelector('.centre')!
    expect(frame.getAttribute(FRAME_ATTRIBUTE)).toBe('push')
    expect(centre.hasAttribute(CENTER_ATTRIBUTE)).toBe(true)
  })

  it('restores a persisted mode onto the frame attribute', () => {
    const { dom } = mountClient({ storage: { [STORAGE_KEY]: 'swap' } })
    expect(dom.window.document.getElementById('frame')!.getAttribute(FRAME_ATTRIBUTE)).toBe('swap')
  })

  it('updates the frame attribute when the mode changes', () => {
    const { dom, selectMode } = mountClient()
    const frame = dom.window.document.getElementById('frame')!
    selectMode('drawer')
    expect(frame.getAttribute(FRAME_ATTRIBUTE)).toBe('drawer')
  })

  it('retags a replaced frame', async () => {
    const { dom } = mountClient()
    const root = dom.window.document.getElementById('root')!
    const old = dom.window.document.getElementById('frame')!
    const next = dom.window.document.createElement('div')
    next.id = 'frame-2'
    next.setAttribute('data-rightbar-collapsed', '')
    next.innerHTML = '<div class="sidebar"></div><div class="centre"></div><div data-rightbar-col></div>'
    expect(next.hasAttribute(FRAME_ATTRIBUTE)).toBe(false)
    expect(next.querySelector('.centre')!.hasAttribute(CENTER_ATTRIBUTE)).toBe(false)
    old.replaceWith(next)
    // The MutationObserver delivery is asynchronous.
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(next.getAttribute(FRAME_ATTRIBUTE)).toBe('push')
    expect(next.querySelector('.centre')!.hasAttribute(CENTER_ATTRIBUTE)).toBe(true)
    expect(root.contains(old)).toBe(false)
  })

  it('locates a frame that mounts after the effect', async () => {
    const { dom } = mountClient({ html: '<div id="root"></div>' })
    expect(dom.window.document.querySelector(`[${FRAME_ATTRIBUTE}]`)).toBeNull()
    const frame = dom.window.document.createElement('div')
    frame.innerHTML = '<div class="sidebar"></div><div class="centre"></div><div data-rightbar-col></div>'
    dom.window.document.getElementById('root')!.appendChild(frame)
    // The rAF retry picks up the late frame.
    await new Promise(resolve => dom.window.requestAnimationFrame(() => setTimeout(resolve, 0)))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(frame.getAttribute(FRAME_ATTRIBUTE)).toBe('push')
  })

  it('removes attributes and stops on dispose', () => {
    const { dom, disposeAll, selectMode } = mountClient()
    const frame = dom.window.document.getElementById('frame')!
    const centre = dom.window.document.querySelector('.centre')!
    disposeAll()
    expect(frame.hasAttribute(FRAME_ATTRIBUTE)).toBe(false)
    expect(centre.hasAttribute(CENTER_ATTRIBUTE)).toBe(false)
    selectMode('drawer')
    expect(frame.hasAttribute(FRAME_ATTRIBUTE)).toBe(false)
  })
})

describe('drawer mask click', () => {
  function mountDrawer(options: { expanded?: boolean } = {}) {
    const toggle = vi.fn()
    const mounted = mountClient({
      sidebarRight: {
        isExpanded: () => options.expanded ?? true,
        toggleExpanded: toggle,
      },
    })
    mounted.selectMode('drawer')
    const centre = mounted.dom.window.document.querySelector('.centre')!
    return { toggle, centre, window: mounted.dom.window }
  }

  it('toggles the panel once when the mask itself is clicked while expanded', () => {
    const { toggle, centre, window } = mountDrawer()
    centre.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('does not toggle when a centre child is clicked', () => {
    const { toggle, centre, window } = mountDrawer()
    const child = centre.ownerDocument.createElement('button')
    centre.appendChild(child)
    child.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    expect(toggle).not.toHaveBeenCalled()
  })

  it('does not toggle when the panel is collapsed', () => {
    const { toggle, centre, window } = mountDrawer({ expanded: false })
    // Selecting drawer already attempted the expansion; the mask click itself
    // must not toggle while the panel is closed.
    toggle.mockClear()
    centre.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    expect(toggle).not.toHaveBeenCalled()
  })

  it('does not toggle in a non-drawer mode', () => {
    const toggle = vi.fn()
    const mounted = mountClient({ sidebarRight: { isExpanded: () => true, toggleExpanded: toggle } })
    const centre = mounted.dom.window.document.querySelector('.centre')!
    centre.dispatchEvent(new mounted.dom.window.MouseEvent('click', { bubbles: true }))
    expect(toggle).not.toHaveBeenCalled()
  })
})

describe('sidebar layout cycle command', () => {
  it('registers sidebar.layout.cycle and cycles the modes', () => {
    const toggle = vi.fn()
    const mounted = mountClient({ sidebarRight: { isExpanded: () => true, toggleExpanded: toggle } })
    expect(mounted.registeredCommands).toHaveLength(1)
    const command = mounted.registeredCommands[0] as unknown as {
      id: string
      defaults: Record<string, { code: string; modifiers: string[] }>
      regions: string[]
      modals: string[]
      resolve(context: unknown): { status: string; run(): void }
    }
    expect(command.id).toBe('sidebar.layout.cycle')
    expect(command.regions).toEqual(['page', 'editable', 'terminal'])
    expect(command.modals).toEqual([])
    // One triple-modifier default per admitted profile; web:linux admits no
    // three-modifier Web binding, so it stays unbound like the native commands.
    for (const profile of ['desktop:macos', 'desktop:windows', 'desktop:linux', 'web:macos', 'web:windows']) {
      expect(command.defaults[profile]).toEqual({ code: 'KeyB', modifiers: ['primary', 'alt', 'shift'] })
    }
    expect(command.defaults['web:linux']).toBeUndefined()
    const resolution = command.resolve({})
    expect(resolution.status).toBe('handled')
    resolution.run()
    expect(mounted.storeMode()).toBe('drawer')
    resolution.run()
    expect(mounted.storeMode()).toBe('swap')
    resolution.run()
    expect(mounted.storeMode()).toBe('push')
  })

  it('expands the panel when cycling into a non-push mode', () => {
    const toggle = vi.fn()
    const mounted = mountClient({ sidebarRight: { isExpanded: () => false, toggleExpanded: toggle } })
    const command = mounted.registeredCommands[0] as unknown as { resolve(context: unknown): { run(): void } }
    command.resolve({}).run()
    expect(mounted.storeMode()).toBe('drawer')
    expect(toggle).toHaveBeenCalledTimes(1)
    // Swap expands too (the double never reports expanded), and cycling back
    // to push leaves the panel alone.
    command.resolve({}).run()
    expect(toggle).toHaveBeenCalledTimes(2)
    command.resolve({}).run()
    expect(mounted.storeMode()).toBe('push')
    expect(toggle).toHaveBeenCalledTimes(2)
  })

  it('still cycles when isExpanded throws (no mounted session)', () => {
    const mounted = mountClient({
      sidebarRight: {
        isExpanded: () => { throw new Error('no session') },
        toggleExpanded: () => { throw new Error('no session') },
      },
    })
    const command = mounted.registeredCommands[0] as unknown as { resolve(context: unknown): { run(): void } }
    expect(() => command.resolve({}).run()).not.toThrow()
    expect(mounted.storeMode()).toBe('drawer')
  })
})

describe('sidebar layout slot registrations', () => {
  it('waits on the two seats and registers both entries', () => {
    const mounted = mountClient()
    expect(mounted.injected).toEqual(['sidebar.right.tab.menu.item', PLUGIN_PAGE_SETTINGS_SLOT])
    expect(mounted.registrations).toHaveLength(2)
    const tabMenu = mounted.registrations[0]
    expect(tabMenu.spec).toMatchObject({
      name: 'sidebar.right.tab.menu.item',
      id: 'sidebar-layout',
      order: 10,
      locale: 'dsh-sidebar-layout',
    })
    const settings = mounted.registrations[1]
    // The kit helper names the seat and keys the entry by the bundle package;
    // the page places it on its own, so the plugin sends no order.
    expect(settings.spec).toMatchObject({
      name: PLUGIN_PAGE_SETTINGS_SLOT,
      id: PLUGIN_NAME,
      locale: 'dsh-sidebar-layout',
    })
    expect(settings.spec.order).toBeUndefined()
    // Both entries inject the shared store and one selectMode action.
    for (const registration of mounted.registrations) {
      const face = (registration.spec.inject as () => Record<string, unknown>)()
      expect(typeof face.selectMode).toBe('function')
      expect((face.hooks as Record<string, unknown>).mode).toBeDefined()
    }
  })

  it('renders the settings entry only on its own bundle page', () => {
    const mounted = mountClient()
    const settings = mounted.registrations[1]
    const entry = settings.render as (props: Record<string, unknown>) => unknown
    const face = (settings.spec.inject as () => Record<string, unknown>)()
    const render = (subject: unknown) => renderToStaticMarkup(createElement(entry, {
      subject,
      t: (key: string) => key,
      useMode: (selector: (mode: SidebarLayoutMode) => unknown) => selector('drawer'),
      ...face,
    }))
    expect(render({ kind: 'bundle', pkg: { name: PLUGIN_NAME, enabled: true } })).toContain('sl-root sl-row')
    expect(render({ kind: 'bundle', pkg: { name: '@klarkxy/dsh-font', enabled: true } })).toBe('')
    expect(render({ kind: 'bundle', pkg: { name: PLUGIN_NAME, enabled: false } })).toBe('')
  })
})

describe('sidebar layout components', () => {
  const dict: Record<string, string> = {
    'menu.label': '侧栏布局',
    'mode.push': '常规',
    'mode.drawer': '抽屉',
    'mode.swap': '正文',
    'settings.title': '侧栏布局',
    'settings.description': '右侧边栏的呈现方式。',
  }
  const t = (key: string) => dict[key] ?? key

  it('renders the settings row with title, description and a select', () => {
    const html = renderToStaticMarkup(
      <SidebarLayoutRow t={t} useMode={selector => selector('drawer')} selectMode={() => {}} />,
    )
    expect(html).toContain('sl-root sl-row')
    expect(html).toContain('侧栏布局')
    expect(html).toContain('dsh-ui-select')
    expect(html).toContain('常规')
    expect(html).toContain('抽屉')
    expect(html).toContain('正文')
    expect(html).toContain('value="drawer"')
  })

  it('renders the tab-menu group with one row per mode', () => {
    const html = renderToStaticMarkup(
      <SidebarLayoutMenu t={t} useMode={selector => selector('push')} selectMode={() => {}} dismiss={() => {}} />,
    )
    expect(html).toContain('dsh-stub-menu-heading')
    expect(html).toContain('侧栏布局')
    for (const label of ['常规', '抽屉', '正文']) {
      expect(html).toContain(label)
    }
    expect(html.match(/role="menuitem"/g)).toHaveLength(3)
  })

  it('marks the active mode as the current menuitem', () => {
    const html = renderToStaticMarkup(
      <SidebarLayoutMenu t={t} useMode={selector => selector('drawer')} selectMode={() => {}} dismiss={() => {}} />,
    )
    const menu = new JSDOM(html).window.document
    const rows = [...menu.querySelectorAll('button[role="menuitem"]')]
    expect(rows.map(row => [row.textContent, row.getAttribute('aria-current')])).toEqual([
      ['常规', null],
      ['抽屉', 'page'],
      ['正文', null],
    ])
  })

  it('selects the mode and dismisses the menu on row activation', async () => {
    const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true })
    vi.stubGlobal('window', dom.window)
    vi.stubGlobal('document', dom.window.document)
    const onSelect = vi.fn()
    const onDismiss = vi.fn()
    const root = createRoot(dom.window.document.getElementById('root')!)
    await act(async () => {
      root.render(<SidebarLayoutMenu t={t} useMode={selector => selector('push')} selectMode={onSelect} dismiss={onDismiss} />)
    })
    const rows = [...dom.window.document.querySelectorAll('button[role="menuitem"]')]
    const drawer = rows.find(row => row.textContent === '抽屉')!
    await act(async () => { drawer.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
    expect(onSelect).toHaveBeenCalledWith('drawer')
    expect(onDismiss).toHaveBeenCalledTimes(1)
    await act(async () => { root.unmount() })
  })
})

describe('drawer overlay accessibility', () => {
  const DRAWER_HTML = `
    <div id="root">
      <div id="frame">
        <div class="sidebar"><button id="sidebar-btn">Sidebar</button></div>
        <div class="centre"><button id="centre-btn">Centre</button></div>
        <div data-rightbar-col>
          <button id="drawer-first">First</button>
          <button id="drawer-last">Last</button>
        </div>
      </div>
    </div>
  `

  it('sets inert on centre content (not centre itself), wraps Tab inside drawer without hijacking sidebar Tab, closes on Escape, and restores focus', () => {
    let expanded = true
    const toggle = vi.fn(() => {
      expanded = !expanded
      const frame = mounted.dom.window.document.getElementById('frame')!
      frame.toggleAttribute('data-rightbar-collapsed', !expanded)
    })
    const mounted = mountClient({
      html: DRAWER_HTML,
      sidebarRight: { isExpanded: () => expanded, toggleExpanded: toggle },
    })
    const { document, KeyboardEvent } = mounted.dom.window
    const centre = document.querySelector<HTMLElement>('.centre')!
    const centreBtn = document.getElementById('centre-btn') as HTMLButtonElement
    const sidebarBtn = document.getElementById('sidebar-btn') as HTMLButtonElement
    const first = document.getElementById('drawer-first') as HTMLButtonElement
    const last = document.getElementById('drawer-last') as HTMLButtonElement

    centreBtn.focus()
    expect(document.activeElement).toBe(centreBtn)

    mounted.selectMode('drawer')
    // `centre` itself stays non-inert so `centre::after` backdrop clicks still fire in browsers,
    // while `centre`'s content children are marked inert.
    expect((centre as HTMLElement & { inert?: boolean }).inert).not.toBe(true)
    expect(centre.hasAttribute('inert')).toBe(false)
    expect((centreBtn as HTMLElement & { inert?: boolean }).inert).toBe(true)
    expect(centreBtn.hasAttribute('inert')).toBe(true)
    expect(document.activeElement).toBe(first)

    last.focus()
    const tabForward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    document.dispatchEvent(tabForward)
    expect(tabForward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(first)

    const tabBackward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    document.dispatchEvent(tabBackward)
    expect(tabBackward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)

    // Focus in the non-inert left sidebar is not hijacked back into the drawer on Tab.
    sidebarBtn.focus()
    const sidebarTab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    sidebarBtn.dispatchEvent(sidebarTab)
    expect(sidebarTab.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(sidebarBtn)

    // Return focus to drawer and close via Escape -> restores focus to centreBtn.
    first.focus()
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.dispatchEvent(esc)
    expect(toggle).toHaveBeenCalledTimes(1)
    expect(document.getElementById('frame')!.hasAttribute('data-rightbar-collapsed')).toBe(true)

    // MutationObserver updates the drawer overlay state asynchronously.
    mounted.disposeAll()
    expect((centreBtn as HTMLElement & { inert?: boolean }).inert).toBe(false)
    expect(centreBtn.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(centreBtn)
  })

  it('clears inert and restores focus when the frame collapses via attribute mutation', async () => {
    let expanded = true
    const toggle = vi.fn(() => {
      expanded = false
      mounted.dom.window.document.getElementById('frame')!.setAttribute('data-rightbar-collapsed', '')
    })
    const mounted = mountClient({
      html: DRAWER_HTML,
      sidebarRight: { isExpanded: () => expanded, toggleExpanded: toggle },
    })
    const { document, KeyboardEvent } = mounted.dom.window
    const centreBtn = document.getElementById('centre-btn') as HTMLButtonElement

    centreBtn.focus()
    mounted.selectMode('drawer')
    expect(centreBtn.hasAttribute('inert')).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(toggle).toHaveBeenCalledTimes(1)
    expect((centreBtn as HTMLElement & { inert?: boolean }).inert).toBe(false)
    expect(centreBtn.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(centreBtn)
    mounted.disposeAll()
  })

  it('does not activate drawer overlay trapping in fullscreen or swap mode', () => {
    const toggle = vi.fn()
    const mounted = mountClient({
      html: DRAWER_HTML.replace('<div id="frame">', '<div id="frame" data-rightbar-fullscreen>'),
      sidebarRight: { isExpanded: () => true, toggleExpanded: toggle },
    })
    const { document, KeyboardEvent } = mounted.dom.window
    const centreBtn = document.getElementById('centre-btn') as HTMLButtonElement

    mounted.selectMode('drawer')
    expect(centreBtn.hasAttribute('inert')).toBe(false)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(toggle).not.toHaveBeenCalled()

    document.getElementById('frame')!.removeAttribute('data-rightbar-fullscreen')
    mounted.selectMode('swap')
    expect(centreBtn.hasAttribute('inert')).toBe(false)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(toggle).not.toHaveBeenCalled()
    mounted.disposeAll()
  })

  it('restores focus outside the drawer when activated from an unmounted menu item or inside the drawer, and marks dynamically added centre children inert', async () => {
    let expanded = true
    const toggle = vi.fn(() => {
      expanded = false
      mounted.dom.window.document.getElementById('frame')!.setAttribute('data-rightbar-collapsed', '')
    })
    const mounted = mountClient({
      html: DRAWER_HTML,
      sidebarRight: { isExpanded: () => expanded, toggleExpanded: toggle },
    })
    const { document, KeyboardEvent } = mounted.dom.window
    const centre = document.querySelector<HTMLElement>('.centre')!
    const centreBtn = document.getElementById('centre-btn') as HTMLButtonElement

    // Simulate switching to drawer from a transient menu item that unmounts right after selection.
    const transientMenuItem = document.createElement('button')
    transientMenuItem.textContent = 'Drawer'
    document.body.appendChild(transientMenuItem)
    transientMenuItem.focus()
    mounted.selectMode('drawer')
    transientMenuItem.remove()

    // Dynamically mounted child inside centre while drawer is open is also marked inert.
    const dynamicChild = document.createElement('div')
    dynamicChild.id = 'dynamic-child'
    centre.appendChild(dynamicChild)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect((dynamicChild as HTMLElement & { inert?: boolean }).inert).toBe(true)
    expect(dynamicChild.hasAttribute('inert')).toBe(true)

    // Press Escape to collapse drawer: dynamic child loses inert and focus falls back outside the drawer.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect((dynamicChild as HTMLElement & { inert?: boolean }).inert).toBe(false)
    expect(dynamicChild.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(centreBtn)
    mounted.disposeAll()
  })

  it('skips a hidden or inert captured return target when closing the drawer and falls back to the next focusable external control', async () => {
    const htmlWithSidebar = `
      <div id="frame">
        <div id="left-wrap"><button id="left-btn">Left</button></div>
        <button id="toggle-btn" data-rightbar-toggle>Toggle</button>
        <div class="centre" data-dsh-sidebar-layout-center><button id="centre-btn">Centre</button></div>
        <div data-rightbar-col>
          <div data-sidebar-right-panel>
            <button id="drawer-first">First</button>
          </div>
        </div>
      </div>
    `
    const mounted = mountClient({
      html: htmlWithSidebar,
      sidebarRight: { isExpanded: () => true, toggleExpanded: vi.fn() },
    })
    const { document } = mounted.dom.window
    const frame = document.getElementById('frame')!
    const leftWrap = document.getElementById('left-wrap') as HTMLElement
    const leftBtn = document.getElementById('left-btn') as HTMLButtonElement
    const toggleBtn = document.getElementById('toggle-btn') as HTMLButtonElement
    const centreBtn = document.getElementById('centre-btn') as HTMLButtonElement

    // Focus leftBtn before opening drawer so it is captured as the primary return target.
    leftBtn.focus()
    mounted.selectMode('drawer')
    expect(document.activeElement?.id).toBe('drawer-first')

    // Hide leftBtn's ancestor and mark toggleBtn inert while drawer is open (e.g. narrow responsive collapse).
    leftWrap.style.display = 'none'
    toggleBtn.setAttribute('inert', '')
    ;(toggleBtn as HTMLElement & { inert?: boolean }).inert = true

    // Host collapses drawer automatically via attribute mutation.
    frame.setAttribute('data-rightbar-collapsed', '')
    await new Promise(resolve => setTimeout(resolve, 0))

    // Focus skips hidden leftBtn and inert toggleBtn, landing on centreBtn.
    expect(document.activeElement).toBe(centreBtn)
    mounted.disposeAll()
  })
})
