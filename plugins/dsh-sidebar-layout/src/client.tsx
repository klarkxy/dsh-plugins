import type { Context } from '@deepseek-ai/cordis'
import { MenuGroup, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import { registerPluginPageSettings, type PluginPageSettingsProps } from '@klarkxy/dsh-plugin-kit/client-utils'
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { activateOverlay, applyInert, focusElement, getFocusableElements } from '@klarkxy/dsh-plugin-kit/overlay-a11y'
import { installClientPluginLogger } from '@klarkxy/dsh-plugin-kit/client-logger'
import { useId } from 'react'
import {
  CENTER_ATTRIBUTE, FRAME_ATTRIBUTE, PLUGIN_NAME, SIDEBAR_LAYOUT_MODES, STORAGE_KEY,
  createSidebarLayoutStore, nextMode,
  type SidebarLayoutMode, type SidebarLayoutStorage,
} from './contracts.ts'
import { installSidebarOpenClient, type SidebarOpenClientHost } from './sidebar-open-client.tsx'

export const name = 'dsh-sidebar-layout-client'
export const inject = ['slots', 'locale', 'layout', 'sidebarRight', 'shortcuts'] as const

const NS = 'dsh-sidebar-layout'
const ROOT_CLASS = 'sl-root'

const zh = {
  'menu.label': '侧栏布局',
  'mode.push': '常规',
  'mode.drawer': '抽屉',
  'mode.swap': '正文',
  'settings.title': '侧栏布局',
  'settings.description': '右侧边栏的呈现方式：常规挤压对话，抽屉覆盖对话，正文将面板移入中间列、对话移到右侧。',
  'command.cycle': '切换侧栏布局',
} as const
const en: Record<keyof typeof zh, string> = {
  'menu.label': 'Sidebar layout',
  'mode.push': 'Push',
  'mode.drawer': 'Drawer',
  'mode.swap': 'Body',
  'settings.title': 'Sidebar layout',
  'settings.description': 'How the right Sidebar presents: Push squeezes the conversation, Drawer overlays it, Body moves the panel into the centre column and the conversation to the right.',
  'command.cycle': 'Cycle sidebar layout',
}

/* Every rule is anchored on the frame attribute the locator writes (or, for
 * the header trigger and settings row, the plugin root class) — the
 * stylesheet scope guard and the token whitelist both read this sheet.
 * [data-rightbar-fullscreen] is excluded everywhere: fullscreen (including the
 * <768px auto-fullscreen) keeps native host behaviour in every mode. */
const layoutCss = `
/* Drawer: the conversation column spans the right track as well, so the
 * panel's open/close track animation never reflows it — the panel overlays.
 * The tag attribute, not a :has() selector, keeps this match stable while the
 * streaming chat mutates the subtree (better-sidebar documents the cost). */
[data-dsh-sidebar-layout='drawer']:not([data-rightbar-fullscreen]) [data-dsh-sidebar-layout-center] {
  grid-column: 2 / 4;
  position: relative;
  isolation: isolate;
}
[data-dsh-sidebar-layout='drawer']:not([data-rightbar-fullscreen]) [data-dsh-sidebar-layout-center]::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 90;
  background: var(--dsw-alias-bg-mask-1);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--ds-transition-duration-slow) var(--ds-ease-in-out);
}
[data-dsh-sidebar-layout='drawer']:not([data-rightbar-collapsed]):not([data-rightbar-fullscreen]) [data-dsh-sidebar-layout-center]::after {
  opacity: 1;
  pointer-events: auto;
}
/* A soft left edge keeps the overlay panel legible over the dimmed column:
 * overflow-clip-margin lets the shadow escape the panel's own right clip.
 * No filter or transform on the panel — either would break its fixed
 * floating windows. */
[data-dsh-sidebar-layout='drawer']:not([data-rightbar-collapsed]):not([data-rightbar-fullscreen]) [data-sidebar-right-panel] {
  overflow-clip-margin: 0px 0px 0px 24px;
  box-shadow: var(--dsw-elevation-soft);
}
@media (prefers-reduced-motion: reduce) {
  [data-dsh-sidebar-layout='drawer']:not([data-rightbar-fullscreen]) [data-dsh-sidebar-layout-center]::after { transition: none; }
}
/* Swap ("正文"): only while the panel is open — the collapsed state keeps the
 * native push geometry so closing lands back on host behaviour. The
 * conversation column becomes the right track and the panel column the
 * centre; the host's right-edge drag handle then resizes the conversation. */
[data-dsh-sidebar-layout='swap']:not([data-rightbar-collapsed]):not([data-rightbar-fullscreen]) {
  & [data-dsh-sidebar-layout-center] {
    grid-column: 3;
    border-left: 0.5px solid var(--dsw-alias-border-l3);
  }
  & [data-rightbar-col] {
    grid-column: 2;
  }
  /* The panel fills its column: host writes inline width + --dsh-sidebar-width,
   * both overridden so the body surface tracks the frame instead of the
   * stored drag width. */
  & [data-sidebar-right-panel] {
    width: 100% !important;
    --dsh-sidebar-width: 100% !important;
  }
  /* Track drags resize the panel instantly; the docked items' slide
   * transforms would lag a frame behind the pointer. */
  & [data-sidebar-right-panel] [data-dockkit-host='dock'],
  & [data-sidebar-right-panel] [data-dockkit-empty],
  & [data-sidebar-right-panel] [data-dockkit-divider] {
    transition: none;
  }
  /* Windows caption mode: the 16px content radius belongs to the body surface
   * — swap moves it from the conversation column to the panel's first pane,
   * mirroring the host's own fullscreen rule. */
  html[data-windows-titlebar] & [data-dockkit-column='0'][data-dockkit-pane] {
    border-radius: var(--dsh-windows-content-radius) 0 0 0;
    corner-shape: round;
  }
  html[data-windows-titlebar] & [data-dsh-sidebar-layout-center] {
    border-radius: 0;
  }
  /* macOS: the panel's first dock strip takes over the leading clearance the
   * conversation column held (traffic lights / shell.leading seat). */
  html[data-platform='darwin'] & [data-dockkit-host='dock'][data-dockkit-column='0'] {
    --dsh-dockkit-strip-inline-start: var(--dsh-frame-leading-clearance);
  }
  html[data-platform='darwin'] & [data-dsh-sidebar-layout-center] {
    --dsh-frame-leading-clearance: 0px;
  }
}
`

/* The settings row keeps the native settings-item geometry (16px padding,
 * 14/22 title over a 12/18 description, a 240px trailing control). The row
 * ends the entry and the host draws the rule below it, so the row itself
 * omits border-bottom rather than adding a second hairline. */
const rowCss = `
.sl-root.sl-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 16px 0; }
.sl-root .sl-row-text { flex: 1; display: flex; flex-direction: column; gap: 4px; min-width: 0; padding-right: 40px; }
.sl-root .sl-row-title { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-primary); }
.sl-root .sl-row-desc { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.sl-root .sl-row-control { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.sl-root .sl-select { flex: 0 1 240px; width: auto; }
.sl-root.sl-open-card { display: flex; flex-direction: column; gap: 6px; padding: 4px 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.sl-root .sl-open-header { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; padding: 4px 8px; border: 0; border-radius: var(--dsw-radius-lg); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; text-align: left; cursor: pointer; }
.sl-root .sl-open-header:disabled { cursor: default; }
.sl-root .sl-open-title { flex-shrink: 0; font-weight: 500; }
.sl-root .sl-open-summary { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.sl-root .sl-open-status { flex-shrink: 0; }
.sl-root .sl-open-target { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sl-root .sl-open-body { display: flex; flex-direction: column; gap: 4px; padding: 0 8px; }
.sl-root .sl-open-output { margin: 4px 0; padding: 12px; border-radius: var(--dsw-radius-lg); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.sl-root .sl-open-actions { display: flex; align-items: center; gap: 12px; }
.sl-root .sl-open-btn { padding: 4px 0; border: 0; background: transparent; color: var(--dsw-alias-state-business-primary); font: inherit; font-size: 12px; cursor: pointer; }
@media (max-width: 767px) {
  .sl-root .sl-row-text { padding-right: 16px; }
  .sl-root .sl-select { flex: 0 1 auto; width: 240px; max-width: 100%; }
}
`

/** One sheet: shared UI recipes under the plugin root class, the settings-row
 * geometry, then the frame-attribute layout rules. */
export const sidebarLayoutStyles = `${officialUiCss(ROOT_CLASS)}
` + rowCss + layoutCss

/** The client services the bundle declares. `layout` is injected for the
 * AppFrame contract (its DOM is the tagging target); nothing on its service
 * face is called. */
interface SidebarRightFace {
  isExpanded(): boolean
  toggleExpanded(): void
}
interface ShortcutCatalogEntryLike {
  readonly id: string
  readonly keys: readonly string[]
  readonly aria: string | undefined
}
interface ShortcutBindingLike {
  code: string
  modifiers: readonly string[]
}
type ShortcutResolutionLike = {
  status: 'handled'
  run(): void
} | {
  status: 'blocked'
  reason: string
} | {
  status: 'pass'
}
interface ShortcutCommandLike {
  id: string
  label: () => string
  aliases: readonly string[]
  defaults: Readonly<Partial<Record<string, ShortcutBindingLike>>>
  regions: readonly string[]
  modals: readonly string[]
  resolve(context: unknown): ShortcutResolutionLike
}
type Client = {
  locale: {
    getSnapshot(): { active: string }
    subscribe(fn: () => void): () => void
    register(ns: string, dicts: Record<string, Record<string, string>>): () => void
  }
  slots: {
    inject(key: string, callback: () => unknown): () => void
    register(spec: Record<string, unknown>, render: unknown): () => void
  }
  layout: unknown
  sidebarRight: SidebarRightFace
  shortcuts: {
    catalog: { getSnapshot(): readonly ShortcutCatalogEntryLike[]; subscribe(fn: () => void): () => void }
    register(command: ShortcutCommandLike): () => void
  }
}

function readStorage(): SidebarLayoutStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

/** Drawer and body modes show the panel, so choosing one while it is
 * collapsed expands it. `isExpanded`/`toggleExpanded` throw when no session
 * is mounted — the mode change must survive that. */
function ensureExpanded(client: Client): void {
  try {
    if (!client.sidebarRight.isExpanded()) client.sidebarRight.toggleExpanded()
  } catch {
    /* no mounted session surface: the mode still applies once one exists */
  }
}

/** Selector hook share produced by the slot framework from `inject.hooks`,
 * plus the action face the registrations hand down. */
interface InjectedProps {
  useMode?: <T>(selector: (mode: SidebarLayoutMode) => T) => T
  selectMode?: (mode: SidebarLayoutMode) => void
  t(key: string): string
}

/** A labelled group appended to every right-panel tab's actions menu: one
 * `menuitem` row per mode, the active one carrying `aria-current`. Picking a
 * row applies the mode and calls the owner's `dismiss`, as an acting menu
 * item must. */
export function SidebarLayoutMenu(props: InjectedProps & {
  /** The tab whose menu is open; layout is global, so the row ignores it. */
  tab?: unknown
  /** The kit menu closes only on its own actions — acting rows must call it. */
  dismiss?: () => void
}) {
  const mode = props.useMode ? props.useMode(value => value) : 'push'
  const { t } = props
  return (
    <MenuGroup label={t('menu.label')}>
      {SIDEBAR_LAYOUT_MODES.map(id => (
        <MenuItemButton
          key={id}
          current={id === mode}
          onSelect={() => {
            props.dismiss?.()
            props.selectMode?.(id)
          }}
        >
          {t(`mode.${id}`)}
        </MenuItemButton>
      ))}
    </MenuGroup>
  )
}

/** What the Plugins page composes for the settings entry: the host's
 * `subject` and the injected face, so every read is type-checked. */
interface SidebarLayoutRowProps extends PluginPageSettingsProps, InjectedProps {}

/** The plugin-page settings row: own title and description on the left, a
 * native platform select (plugin-kit `dsh-ui-select`) on the trailing edge —
 * the same shape as the host's own settings rows. */
export function SidebarLayoutRow(props: SidebarLayoutRowProps) {
  const mode = props.useMode ? props.useMode(value => value) : 'push'
  const labelId = useId()
  const { t } = props
  return (
    <div className={`${ROOT_CLASS} sl-row`} data-sidebar-layout-row>
      <div className="sl-row-text">
        <div className="sl-row-title" id={labelId}>{t('settings.title')}</div>
        <div className="sl-row-desc">{t('settings.description')}</div>
      </div>
      <div className="sl-row-control">
        <select
          className="dsh-ui-select sl-select"
          aria-labelledby={labelId}
          value={mode}
          onChange={event => props.selectMode?.(event.target.value as SidebarLayoutMode)}
        >
          {['push', 'drawer', 'swap'].map(id => (
            <option key={id} value={id}>{t(`mode.${id}`)}</option>
          ))}
        </select>
      </div>
    </div>
  )
}

export function apply(ctx: Context): void {
  const logger = installClientPluginLogger(ctx, PLUGIN_NAME)
  const client = ctx as unknown as Client & {
    effect: Context['effect']
    inject?: (deps: readonly string[], callback: (scoped: Context) => void) => void
  }
  const storage = readStorage()
  const store = createSidebarLayoutStore(storage)
  /** Every entry point funnels here: store first, then the panel expansion
   * non-push modes need to be visible at all. */
  const selectMode = (mode: SidebarLayoutMode): void => {
    store.set(mode)
    if (mode !== 'push') ensureExpanded(client)
  }

  ctx.effect(() => client.locale.register(NS, { zh: { ...zh }, en: { ...en } }), 'sidebar-layout.locale')

  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const style = document.createElement('style')
    style.setAttribute('data-plugin', PLUGIN_NAME)
    style.textContent = sidebarLayoutStyles
    document.head.appendChild(style)
    return () => style.remove()
  }, 'sidebar-layout.styles')

  /* Locate the host AppFrame once it mounts and tag it plus its centre
   * column; the frame is `grid sidebar|center|rightbar`, so the centre is the
   * rightbar column's previous sibling — a structural/data-attribute anchor,
   * never a positional path. Retries ride rAF until the frame exists, a
   * MutationObserver on the frame's own parent catches the host replacing the
   * frame element, and disposal removes every tag and listener. */
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    let frame: Element | null = null
    let centre: Element | null = null
    let rightbar: Element | null = null
    let observer: MutationObserver | undefined
    let frameObserver: MutationObserver | undefined
    let centreObserver: MutationObserver | undefined
    let drawerCleanup: (() => void) | undefined
    const centreInertCleanups = new Map<HTMLElement, () => void>()
    let raf: number | undefined
    let disposed = false
    const schedule = (callback: () => void) => {
      const request = globalThis.requestAnimationFrame ?? ((fn: () => void) => setTimeout(fn, 16) as unknown as number)
      return request(callback)
    }
    const cancel = (handle: number) => {
      const release = globalThis.cancelAnimationFrame ?? clearTimeout
      release(handle)
    }
    const clearCentreInert = () => {
      centreObserver?.disconnect()
      centreObserver = undefined
      for (const release of [...centreInertCleanups.values()].reverse()) {
        release()
      }
      centreInertCleanups.clear()
    }
    const syncCentreInert = () => {
      if (centre === null) return
      // Mark centre's content children inert rather than `centre` itself so the
      // `centre::after` backdrop mask still receives clicks to dismiss the drawer.
      const currentChildren = new Set<HTMLElement>(
        Array.from(centre.children).filter(
          (child): child is HTMLElement => typeof (child as HTMLElement).setAttribute === 'function',
        ),
      )
      for (const [child, release] of centreInertCleanups) {
        if (!currentChildren.has(child)) {
          release()
          centreInertCleanups.delete(child)
        }
      }
      for (const child of currentChildren) {
        if (!centreInertCleanups.has(child)) {
          centreInertCleanups.set(child, applyInert([child]))
        }
      }
    }
    const resolveExternalReturnTarget = (captured: HTMLElement | null): HTMLElement | null => {
      const tryCandidate = (candidate: HTMLElement | null | undefined): HTMLElement | null => {
        if (!candidate || (rightbar !== null && rightbar.contains(candidate))) return null
        return focusElement(candidate) ? candidate : null
      }
      const fromCaptured = tryCandidate(captured)
      if (fromCaptured) return fromCaptured
      if (frame !== null) {
        const toggleBtn = frame.querySelector<HTMLElement>('[data-rightbar-toggle], [data-sidebar-right-toggle]')
        const fromToggle = tryCandidate(toggleBtn)
        if (fromToggle) return fromToggle
      }
      if (centre !== null) {
        for (const el of getFocusableElements(centre)) {
          const fromCentre = tryCandidate(el)
          if (fromCentre) return fromCentre
        }
      }
      if (frame !== null) {
        for (const el of getFocusableElements(frame)) {
          const fromFrame = tryCandidate(el)
          if (fromFrame) return fromFrame
        }
      }
      return null
    }
    const syncDrawerOverlay = () => {
      if (
        frame === null
        || centre === null
        || rightbar === null
        || store.get() !== 'drawer'
        || frame.hasAttribute('data-rightbar-collapsed')
        || frame.hasAttribute('data-rightbar-fullscreen')
      ) {
        clearCentreInert()
        drawerCleanup?.()
        drawerCleanup = undefined
        return
      }
      if (drawerCleanup !== undefined) return
      const container = rightbar.querySelector<HTMLElement>('[data-sidebar-right-panel]') ?? (rightbar as HTMLElement)
      const active = document.activeElement as HTMLElement | null
      const capturedExternal = active && active !== document.body && active.isConnected && !rightbar.contains(active)
        ? active
        : null
      syncCentreInert()
      centreObserver = new MutationObserver(() => syncCentreInert())
      centreObserver.observe(centre, { childList: true })
      drawerCleanup = activateOverlay({
        container,
        returnFocusTo: () => resolveExternalReturnTarget(capturedExternal),
        initialFocus: 'first',
        trapFocus: 'contain',
        restoreFocus: true,
        onEscape: () => {
          try {
            if (client.sidebarRight.isExpanded()) client.sidebarRight.toggleExpanded()
          } catch (error) {
            logger.debug('drawer.escape-toggle-failed', 'Could not toggle the right panel from Escape.', {
              error: error instanceof Error ? error.message : String(error),
            })
          }
        },
      })
    }
    const applyMode = () => {
      frame?.setAttribute(FRAME_ATTRIBUTE, store.get())
      syncDrawerOverlay()
    }
    /* The drawer's dim mask is a ::after on the centre column; a click that
     * lands on it reports the column element itself as target, while any real
     * descendant reports the descendant — exactly the click-should-close
     * boundary. */
    const onClick = (event: Event) => {
      if (centre === null || event.target !== centre) return
      if (store.get() !== 'drawer') return
      try {
        if (client.sidebarRight.isExpanded()) client.sidebarRight.toggleExpanded()
      } catch (error) {
        logger.debug('drawer.mask-toggle-failed', 'Could not toggle the right panel from the drawer mask.', {
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    const untag = () => {
      clearCentreInert()
      drawerCleanup?.()
      drawerCleanup = undefined
      frameObserver?.disconnect()
      frameObserver = undefined
      centre?.removeEventListener('click', onClick)
      centre?.removeAttribute(CENTER_ATTRIBUTE)
      frame?.removeAttribute(FRAME_ATTRIBUTE)
      centre = null
      frame = null
      rightbar = null
    }
    const watchFrame = () => {
      frameObserver?.disconnect()
      frameObserver = undefined
      if (frame === null) return
      frameObserver = new MutationObserver(() => syncDrawerOverlay())
      frameObserver.observe(frame, { attributes: true, attributeFilter: ['data-rightbar-collapsed', 'data-rightbar-fullscreen'] })
    }
    const watchParent = () => {
      observer?.disconnect()
      observer = undefined
      const parent = frame?.parentElement ?? null
      if (parent === null) return
      observer = new MutationObserver(() => ensureLocated())
      observer.observe(parent, { childList: true })
    }
    const locate = (): boolean => {
      const nextRightbar = document.querySelector('[data-rightbar-col]')
      const nextFrame = nextRightbar?.parentElement ?? null
      const nextCentre = nextRightbar?.previousElementSibling ?? null
      if (nextFrame !== null && nextCentre !== null && nextFrame === frame && nextCentre === centre && nextRightbar === rightbar) return true
      untag()
      if (nextFrame === null || nextCentre === null || nextRightbar === null) return false
      frame = nextFrame
      centre = nextCentre
      rightbar = nextRightbar
      centre.setAttribute(CENTER_ATTRIBUTE, '')
      centre.addEventListener('click', onClick)
      applyMode()
      watchFrame()
      watchParent()
      return true
    }
    const ensureLocated = () => {
      if (disposed) return
      if (!locate()) raf = schedule(ensureLocated)
    }
    const unsubscribe = store.subscribe(applyMode)
    ensureLocated()
    return () => {
      disposed = true
      unsubscribe()
      observer?.disconnect()
      if (raf !== undefined) cancel(raf)
      untag()
    }
  }, 'sidebar-layout.frame')

  // The switcher lives inside the panel itself: appended at the end of every
  // tab's context menu (right-click a tab chip). Session inject args are
  // unused — the mode is global.
  ctx.effect(() => client.slots.inject('sidebar.right.tab.menu.item', () => client.slots.register(
    {
      name: 'sidebar.right.tab.menu.item',
      id: 'sidebar-layout',
      order: 10,
      locale: NS,
      inject: () => ({
        hooks: { mode: store },
        selectMode,
      }),
    },
    SidebarLayoutMenu,
  )), 'sidebar-layout.tab-menu')

  // The plugin's own page on the Plugins page (bundle detail → Settings tab):
  // the kit helper keeps the row off every other bundle's page.
  ctx.effect(() => registerPluginPageSettings(ctx, {
    bundle: PLUGIN_NAME,
    locale: NS,
    inject: () => ({ hooks: { mode: store }, selectMode }),
  }, SidebarLayoutRow), 'sidebar-layout.settings')

  /* Ctrl/Cmd+Alt+Shift+B cycles push → drawer → swap → push. The registry
   * checks every runtime/platform profile: the binding overlaps none of the
   * host's KeyB commands (sidebar.right.toggle is primary+alt / primary+shift,
   * the layout toggle is primary), and three modifiers are the admitted
   * desktop + web macOS/windows combination. web:linux stays unbound —
   * that profile admits only primary+Slash, primary+shift+Comma and
   * primary+shift+Period, so no default survives registration there. A
   * conflict is a loud log, not a silent rebind. */
  ctx.effect(() => {
    try {
      return client.shortcuts.register({
        id: 'sidebar.layout.cycle',
        label: () => (client.locale.getSnapshot().active.toLowerCase().startsWith('zh') ? zh['command.cycle'] : en['command.cycle']),
        aliases: ['sidebar layout', 'cycle sidebar layout', '侧栏布局'],
        defaults: {
          'desktop:macos': { code: 'KeyB', modifiers: ['primary', 'alt', 'shift'] },
          'desktop:windows': { code: 'KeyB', modifiers: ['primary', 'alt', 'shift'] },
          'desktop:linux': { code: 'KeyB', modifiers: ['primary', 'alt', 'shift'] },
          'web:macos': { code: 'KeyB', modifiers: ['primary', 'alt', 'shift'] },
          'web:windows': { code: 'KeyB', modifiers: ['primary', 'alt', 'shift'] },
        },
        regions: ['page', 'editable', 'terminal'],
        modals: [],
        resolve: () => ({ status: 'handled', run: () => selectMode(nextMode(store.get())) }),
      })
    } catch (error) {
      logger.warn('shortcut.register-failed', 'Could not register the sidebar-layout cycle command; its default binding was rejected by the host registry.', error)
      return () => {}
    }
  }, 'sidebar-layout.shortcut')

  // When `sessions` is available on the client context, watch live `open_sidebar`
  // tool results and register the `.sl-root`-scoped `tool.call.toolview` row.
  if (typeof client.inject === 'function') {
    client.inject(['sessions'], scoped => {
      scoped.effect(
        () => installSidebarOpenClient(scoped as unknown as SidebarOpenClientHost, { storage }),
        'sidebar-layout.open-resource',
      )
    })
  }
}
