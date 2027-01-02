import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { OFFICIAL_THEME_TOKEN_NAMES } from '@klarkxy/dsh-plugin-kit/official-ui'
import {
  SubagentCatalogAction, SubagentHeaderLineage, subagentCatalogCopy, subagentCatalogCss,
  type SubagentAddress, type SubagentSessionsState,
} from './client-subagent-catalog.tsx'
import { apply } from './client.tsx'

/* One session store: five children with different route states. */
const STATE: SubagentSessionsState = {
  byId: {
    root: { id: 'root', title: 'Root' },
    child1: { id: 'child1', title: 'Reviewer', projectionValues: { modelSelection: { lastUsed: { provider: 'p', model: 'reasoner', reasoningEffort: 'high' } } } },
    child2: { id: 'child2', title: 'Planner', projectionValues: { modelSelection: { lastUsed: null, next: { provider: 'p', model: 'pending-model' } } } },
    child3: { id: 'child3', title: 'Remote' },
    child4: { id: 'child4', title: 'Plain', projectionValues: { modelSelection: { lastUsed: { provider: 'p', model: 'plain' } } } },
    child5: { id: 'child5', title: 'Cold' },
    grand1: { id: 'grand1', title: 'Grandchild' },
  },
  projectionsBySession: {
    root: {
      state: 'ready',
      values: {
        subagentCatalog: [
          { id: 'child1', label: 'Reviewer', mode: 'one-shot' },
          { id: 'child2', label: 'Planner', mode: 'continuable' },
          { id: 'child3', label: 'Remote', mode: 'external' },
          { id: 'child4', label: 'Plain', mode: 'one-shot' },
          { id: 'child5', label: 'Cold', mode: 'one-shot' },
        ],
      },
    },
    child1: { state: 'ready', values: { subagentCatalog: [{ id: 'grand1', label: 'Grandchild', mode: 'one-shot' }] } },
  },
}

type CatalogProps = Parameters<typeof SubagentCatalogAction>[0]

function catalogProps(overrides: Partial<CatalogProps> = {}): CatalogProps {
  return {
    sessionId: 'root',
    useSessions: <T,>(selector: (state: SubagentSessionsState) => T): T => selector(STATE),
    useSessionStatus: <T,>(selector: (state: ReadonlyMap<string, { running?: boolean }>) => T): T => selector(new Map()),
    openChild: vi.fn(),
    openChildAside: vi.fn(),
    refreshProjection: vi.fn(),
    locale: 'en',
    hostT: (key, params) => `${key}${params ? ` ${JSON.stringify(params)}` : ''}`,
    ...overrides,
  }
}

async function mounted(run: (dom: JSDOM, root: Root) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>')
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, Node: dom.window.Node,
    Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, HTMLButtonElement: dom.window.HTMLButtonElement,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  dom.window.HTMLElement.prototype.scrollIntoView = () => {}
  const root = createRoot(dom.window.document.getElementById('root')!)
  try { await run(dom, root) } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
}

/** Open the catalog popup of the first rendered cell. */
async function openCatalog(dom: JSDOM): Promise<void> {
  const trigger = dom.window.document.querySelector<HTMLButtonElement>('[aria-haspopup="grid"]')!
  await act(async () => trigger.click())
}

/** The readout line of every rendered catalog row. */
function routeLines(dom: JSDOM): string[] {
  return Array.from(dom.window.document.querySelectorAll('.mh-route')).map(node => node.textContent ?? '')
}

describe('subagent catalog model readout', () => {
  it('shows the model and effort each child actually used, with the default effort', async () => mounted(async (dom, root) => {
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps())))
    await openCatalog(dom)
    const lines = routeLines(dom)
    expect(lines[0]).toBe('reasoner · high')
    // A selection without an effort reports the model default.
    expect(lines[3]).toBe('plain · Default')
  }))

  it('never presents a pending selection or an unreadable child as a used route', async () => mounted(async (dom, root) => {
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps())))
    await openCatalog(dom)
    const lines = routeLines(dom)
    // `next` is the selection for the next request; it is not a used route.
    expect(lines[1]).toBe('No model request yet')
    // An external child's route is not readable from this session.
    expect(lines[2]).toBe('Not applicable')
    expect(dom.window.document.body.textContent).not.toContain('pending-model')
    expect(dom.window.document.body.textContent).not.toContain('Reasoner')
  }))

  it('shows only the model basename, with the full route on hover', async () => mounted(async (dom, root) => {
    const state = structuredClone(STATE)
    state.byId.child1!.projectionValues!.modelSelection!.lastUsed = { provider: 'magpie-anthropic', model: 'minimax-code/MiniMax-M3.1-Flash', reasoningEffort: 'high' }
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ useSessions: selector => selector(state) }))))
    await openCatalog(dom)
    const route = dom.window.document.querySelector<HTMLElement>('.mh-route')!
    expect(route.textContent).toBe('MiniMax-M3.1-Flash · high')
    expect(route.title).toBe('magpie-anthropic / minimax-code/MiniMax-M3.1-Flash · high')
  }))

  it('asks the host once for a child whose projections are not loaded', async () => {
    await mounted(async (dom, root) => {
      const refreshProjection = vi.fn()
      await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ refreshProjection }))))
      await openCatalog(dom)
      expect(routeLines(dom)[4]).toBe('Loading…')
      expect(refreshProjection).toHaveBeenCalledTimes(1)
      expect(refreshProjection).toHaveBeenCalledWith('child5')
      // A re-render must not turn the unreadable child into a request loop.
      await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ refreshProjection }))))
      expect(refreshProjection).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps the readout out of the row open action', async () => mounted(async (dom, root) => {
    const openChild = vi.fn<(address: SubagentAddress) => void>()
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ openChild }))))
    await openCatalog(dom)
    const row = dom.window.document.querySelector<HTMLElement>('[role="row"] .mh-clickarea[role="button"]')!
    expect(row.getAttribute('aria-label')).toContain('reasoner · high')
    await act(async () => row.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect(openChild).toHaveBeenCalledTimes(1)
    expect(openChild).toHaveBeenCalledWith({ parentSessionId: 'root', childSessionId: 'child1', mode: 'one-shot' })
  }))

  it('reports a failed projection read and lets the user retry', async () => mounted(async (dom, root) => {
    const refreshProjection = vi.fn()
    const state = structuredClone(STATE)
    state.projectionsBySession.child5 = { state: 'error', error: { message: 'offline' }, values: {} }
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ refreshProjection, useSessions: selector => selector(state) }))))
    await openCatalog(dom)
    expect(routeLines(dom)[4]).toBe('Could not load model information. Click to retry.')
    expect(refreshProjection).not.toHaveBeenCalled()
    await act(async () => dom.window.document.querySelector<HTMLButtonElement>('.mh-route-retry')!.click())
    expect(refreshProjection).toHaveBeenCalledExactlyOnceWith('child5')
  }))

  it('keeps the readout inside the card without a separate action', async () => mounted(async (dom, root) => {
    const openChild = vi.fn<(address: SubagentAddress) => void>()
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ openChild }))))
    await openCatalog(dom)
    const line = dom.window.document.querySelector<HTMLElement>('.mh-route')!
    expect(line.closest('[role="row"] .mh-clickarea[role="button"]')).not.toBeNull()
    await act(async () => line.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect(openChild).toHaveBeenCalledTimes(1)
  }))

  it('keeps the lineage switcher and the descendant count on a child session', async () => mounted(async (dom, root) => {
    await act(async () => root.render(createElement(SubagentHeaderLineage, {
      ...catalogProps(),
      lineageSessionId: 'child1',
      displayTitle: 'Reviewer',
      useSession: <T,>(selector: (session: { subagent?: { address?: { childSessionId?: string; parentSessionId?: string } } }) => T): T =>
        selector({ subagent: { address: { childSessionId: 'child1', parentSessionId: 'root' } } }),
    })))
    const triggers = Array.from(dom.window.document.querySelectorAll<HTMLButtonElement>('[aria-haspopup="grid"]'))
    // The ancestor switcher and the child's own descendant count.
    expect(triggers).toHaveLength(2)
    expect(triggers[0]!.getAttribute('aria-label')).toBe('switcher.aria {"title":"Reviewer"}')
    expect(triggers[1]!.getAttribute('aria-label')).toBe('count.total.one {"count":1}')
  }))

  it('drops a projection read that settles after the cell unmounted', async () => mounted(async (dom, root) => {
    const errors: unknown[][] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errors.push(args) })
    try {
      let settle!: () => void
      const pending = new Promise<void>((yes) => { settle = yes })
      const refreshProjection = vi.fn(() => pending)
      await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ refreshProjection }))))
      await openCatalog(dom)
      expect(refreshProjection).toHaveBeenCalledTimes(1)
      await act(async () => root.render(null))
      settle()
      await pending
      expect(dom.window.document.body.textContent).toBe('')
      expect(errors).toEqual([])
    } finally {
      spy.mockRestore()
    }
  }))

  it('clears its pending hover timers when the cell unmounts', async () => {
    vi.useFakeTimers()
    try {
      await mounted(async (dom, root) => {
        const setSpy = vi.spyOn(globalThis, 'setTimeout')
        const clearSpy = vi.spyOn(globalThis, 'clearTimeout')
        await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps())))
        const before = new Set(setSpy.mock.results.map(result => result.value))
        const trigger = dom.window.document.querySelector<HTMLButtonElement>('[aria-haspopup="grid"]')!
        await act(async () => { trigger.dispatchEvent(new dom.window.Event('pointerover', { bubbles: true })) })
        const opened = setSpy.mock.results.map(result => result.value).filter(id => !before.has(id))
        expect(opened.length).toBeGreaterThan(0)
        await act(async () => root.render(null))
        expect(opened.some(id => clearSpy.mock.calls.some(call => call[0] === id))).toBe(true)
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('registers both host catalog cells under the host ids at a lower priority', async () => {
    const waiting: Array<() => void> = []
    const registered: Array<{ options: Record<string, unknown>; component: unknown }> = []
    const cleanup: Array<() => void | Promise<void>> = []
    await apply({
      slots: {
        inject: (name: string, fn: () => void) => { waiting.push(fn); return () => {} },
        register: (options: Record<string, unknown>, component: unknown) => { registered.push({ options, component }) },
      },
      connection: { rpc: { call: async () => ({ ok: true, value: [] }) } },
      remote: { session: { modelCatalog: async () => ({ ok: true, value: {} }) }, $mount: async () => async () => {} },
      effect: (callback: () => () => void | Promise<void>) => { cleanup.push(callback()) },
      inject(dependencies: string[], callback?: (scope: unknown) => void) {
        if (dependencies.length === 1 && dependencies[0] === 'remote') {
          callback?.({ remote: { $mount: async () => async () => {} }, effect(run: () => () => void | Promise<void>) { cleanup.push(run()) } })
        }
        return { dispose() {} }
      },
      locale: {
        bind(namespace: string) {
          expect(namespace).toBe('subagent')
          return (key: string, params?: Record<string, string | number>) => `${key}${params ? ` ${JSON.stringify(params)}` : ''}`
        },
      },
      sessions: { refreshProjections: async () => {} },
      uiWorkspace: { openSession: () => {} },
      sidebarRight: { openResource: () => {} },
      get: () => undefined,
    } as never)
    waiting.forEach(fn => fn())
    const actions = registered.find(entry => entry.options.name === 'conversation.session.header.actions')
    const lineage = registered.find(entry => entry.options.name === 'conversation.session.header.lineage')
    expect(actions?.options).toMatchObject({ id: 'subagent-catalog', order: 10, priority: -10 })
    expect(actions?.component).toBe(SubagentCatalogAction)
    expect(lineage?.options).toMatchObject({ name: 'conversation.session.header.lineage', priority: -10 })
    expect(lineage?.component).toBe(SubagentHeaderLineage)
    for (const dispose of cleanup.reverse()) await dispose()
  })

  it('keeps the catalog copy bilingual and complete', () => {
    expect(Object.keys(subagentCatalogCopy.zh)).toEqual(Object.keys(subagentCatalogCopy.en))
    for (const key of Object.keys(subagentCatalogCopy.en)) {
      expect(subagentCatalogCopy.en[key as keyof typeof subagentCatalogCopy.en], `en.${key}`).not.toMatch(/[\u3400-\u9fff]/)
    }
  })

  it('opens the catalog as a MenuSurface card whose fallback skin matches the portal root', async () => mounted(async (dom, root) => {
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps())))
    await openCatalog(dom)
    const panel = dom.window.document.querySelector<HTMLElement>('[data-subagent-panel]')
    expect(panel).not.toBeNull()
    expect(panel!.className.split(/\s+/)).toEqual(expect.arrayContaining(['dsh-model-hub-subagent', 'mh-menu']))
    expect(dom.window.document.querySelector('[aria-haspopup="grid"][aria-expanded="true"]')).not.toBeNull()
    expect(panel!.getAttribute('role')).not.toBe('dialog')
    expect(panel!.querySelector('[role="treegrid"]')).not.toBeNull()
    expect(panel!.querySelectorAll('[role="row"]').length).toBeGreaterThan(0)
    expect(panel!.querySelectorAll('[role="gridcell"]').length).toBeGreaterThan(0)
  }))

  it('exposes role="status" on loading notice and role="alert" on error notice', async () => mounted(async (dom, root) => {
    const loadingState = structuredClone(STATE)
    loadingState.projectionsBySession.child1 = { state: 'loading', values: { subagentCatalog: [] } }
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({
      useSessions: selector => selector(loadingState),
    }))))
    await openCatalog(dom)
    const expandButton = dom.window.document.querySelector<HTMLButtonElement>('button.mh-disclosure')!
    await act(async () => expandButton.click())
    const loadingNotice = dom.window.document.querySelector('.mh-notice')
    expect(loadingNotice?.getAttribute('role')).toBe('status')

    const errorState = structuredClone(STATE)
    errorState.projectionsBySession.child1 = { state: 'error', error: { message: 'Catalog failed' }, values: { subagentCatalog: [] } }
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({
      useSessions: selector => selector(errorState),
    }))))
    const errorNotice = dom.window.document.querySelector('.mh-error')
    expect(errorNotice?.getAttribute('role')).toBe('alert')
    expect(errorNotice?.getAttribute('aria-live')).toBeNull()
  }))

  it('styles the portaled panel itself and keeps catalog tokens on the host list', () => {
    expect(subagentCatalogCss).toContain(':where(.dsh-model-hub-subagent.mh-menu)')
    expect(subagentCatalogCss).toContain(':where(.dsh-model-hub-subagent.mh-root)')
    expect(subagentCatalogCss).toContain('var(--dsw-menu-surface-fill)')
    expect(subagentCatalogCss).not.toMatch(/mh-menu\)\{[^}]*background:var\(--dsw-alias-bg-layer-3\)/)
    const allowed = new Set(OFFICIAL_THEME_TOKEN_NAMES)
    const used = [...subagentCatalogCss.matchAll(/var\((--[A-Za-z0-9-]+)/g)].map(match => match[1])
    expect(used.length).toBeGreaterThan(0)
    for (const token of used) expect(allowed.has(token), `${token} is not a host token`).toBe(true)
  })

  it('enforces 24px minimum target sizes and removes negative left margin on .mh-clickarea', () => {
    expect(subagentCatalogCss).toMatch(/\.dsh-model-hub-subagent \.mh-disclosure,\.dsh-model-hub-subagent \.mh-disclosure-space\{[^}]*min-width:24px;min-height:24px/)
    expect(subagentCatalogCss).toContain('.dsh-model-hub-subagent .mh-clickarea{margin-left:0}')
    expect(subagentCatalogCss).not.toContain('margin:-6px -7px;')
    expect(subagentCatalogCss).toContain('.dsh-model-hub-subagent .mh-route-retry{min-height:24px}')
  })

  it('dismisses a hover-opened catalog on Escape from outside focus without moving focus', async () => {
    vi.useFakeTimers()
    try {
      await mounted(async (dom, root) => {
        const { document, Event, KeyboardEvent } = dom.window
        const outsideButton = document.createElement('button')
        outsideButton.type = 'button'
        outsideButton.textContent = 'Outside'
        document.body.appendChild(outsideButton)

        await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps())))
        outsideButton.focus()
        expect(document.activeElement).toBe(outsideButton)

        const trigger = document.querySelector<HTMLButtonElement>('[aria-haspopup="grid"]')!
        await act(async () => {
          trigger.dispatchEvent(new Event('pointerover', { bubbles: true }))
          vi.advanceTimersByTime(150)
        })
        expect(document.querySelector('[data-subagent-panel]')).not.toBeNull()
        expect(document.activeElement).toBe(outsideButton)

        await act(async () => {
          outsideButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        })
        expect(document.querySelector('[data-subagent-panel]')).toBeNull()
        expect(document.activeElement).toBe(outsideButton)
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('exposes valid treegrid/row/gridcell ownership with zero nested interactive controls', async () => mounted(async (dom, root) => {
    const state = structuredClone(STATE)
    state.projectionsBySession.child5 = { state: 'error', error: { message: 'offline' }, values: {} }
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ useSessions: selector => selector(state) }))))
    await openCatalog(dom)

    const { document } = dom.window
    const treegrid = document.querySelector<HTMLElement>('[role="treegrid"]')!
    expect(treegrid).not.toBeNull()
    expect(document.querySelector('[role="tree"]')).toBeNull()
    expect(document.querySelector('[role="treeitem"]')).toBeNull()
    expect(treegrid.querySelector('[role="group"]')).toBeNull()

    // Expand the first branch to verify nested rows and plain .mh-children container.
    const firstDisclosure = treegrid.querySelector<HTMLButtonElement>('.mh-disclosure')!
    await act(async () => firstDisclosure.click())
    const childrenContainer = treegrid.querySelector<HTMLElement>('.mh-children')!
    expect(childrenContainer).not.toBeNull()
    expect(childrenContainer.getAttribute('role')).toBeNull()

    const dataRows = Array.from(treegrid.querySelectorAll<HTMLElement>('.mh-row[role="row"]'))
    expect(dataRows.length).toBe(6)
    expect(dataRows[0]!.getAttribute('aria-level')).toBe('1')
    expect(dataRows[0]!.getAttribute('aria-expanded')).toBe('true')
    expect(dataRows[0]!.getAttribute('aria-posinset')).toBe('1')
    expect(dataRows[0]!.getAttribute('aria-setsize')).toBe('5')
    // Expanded child row is at level 2.
    expect(dataRows[1]!.getAttribute('aria-level')).toBe('2')
    expect(dataRows[1]!.getAttribute('aria-posinset')).toBe('1')
    expect(dataRows[1]!.getAttribute('aria-setsize')).toBe('1')
    // External row carries aria-disabled="true".
    const disabledRow = dataRows.find(row => row.getAttribute('aria-disabled') === 'true')
    expect(disabledRow).not.toBeUndefined()

    // Every interactive control inside treegrid is owned by a gridcell inside a row, with zero nested controls.
    const interactive = Array.from(treegrid.querySelectorAll<HTMLElement>('button, [role="button"]'))
    expect(interactive.length).toBeGreaterThan(0)
    for (const control of interactive) {
      const cell = control.closest('[role="gridcell"]')
      expect(cell, `${control.className} must be inside [role="gridcell"]`).not.toBeNull()
      expect(cell!.closest('[role="row"]'), `${control.className} gridcell must be inside [role="row"]`).not.toBeNull()
      expect(control.querySelector('button, [role="button"]')).toBeNull()
    }

    // Loading and error StatusBanner nodes are also wrapped in row > gridcell.
    const loadingState = structuredClone(STATE)
    loadingState.projectionsBySession.child1 = { state: 'loading', values: { subagentCatalog: [] } }
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ useSessions: selector => selector(loadingState) }))))
    const loadingNotice = document.querySelector<HTMLElement>('.mh-notice[role="status"]')!
    expect(loadingNotice.closest('[role="gridcell"]')?.closest('[role="row"]')).not.toBeNull()

    const errorState = structuredClone(STATE)
    errorState.projectionsBySession.child1 = { state: 'error', error: { message: 'Catalog failed' }, values: { subagentCatalog: [] } }
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ useSessions: selector => selector(errorState) }))))
    const errorNotice = document.querySelector<HTMLElement>('.mh-error[role="alert"]')!
    expect(errorNotice.closest('[role="gridcell"]')?.closest('[role="row"]')).not.toBeNull()
  }))

  it('never nests interactive buttons inside row controls and closes on Escape from rows or action buttons with focus restoration', async () => mounted(async (dom, root) => {
    const state = structuredClone(STATE)
    state.projectionsBySession.child5 = { state: 'error', error: { message: 'offline' }, values: {} }
    await act(async () => root.render(createElement(SubagentCatalogAction, catalogProps({ useSessions: selector => selector(state) }))))

    const { document, KeyboardEvent } = dom.window
    const trigger = document.querySelector<HTMLButtonElement>('[aria-haspopup="grid"]')!

    // 1. Open and assert zero <button> elements nested inside any primary row control.
    trigger.focus()
    await openCatalog(dom)
    expect(document.querySelectorAll('[role="row"] .mh-clickarea[role="button"]').length).toBeGreaterThan(0)
    expect(document.querySelectorAll('[role="row"] .mh-clickarea[role="button"] button')).toHaveLength(0)
    expect(document.querySelector('.mh-disclosure')).not.toBeNull()
    expect(document.querySelector('.mh-sidebar-button')).not.toBeNull()
    const initialRetry = document.querySelector<HTMLButtonElement>('.mh-route-retry')!
    expect(initialRetry).not.toBeNull()
    // Retry button sits below .mh-row inside .mh-node so it never squeezes .mh-clickarea.
    expect(initialRetry.closest('.mh-row')).toBeNull()
    expect(initialRetry.closest('.mh-node')).not.toBeNull()
    // The failed row's primary control retains the failure text in its accessible name,
    // and the retry button includes the subagent label in its accessible name.
    const failedRowAction = initialRetry.closest('.mh-node')!.querySelector<HTMLElement>('[role="row"] .mh-clickarea[role="button"]')!
    expect(failedRowAction.getAttribute('aria-label')).toContain(subagentCatalogCopy.en['route.failed'])
    expect(initialRetry.getAttribute('aria-label')).toContain('Cold')
    expect(initialRetry.getAttribute('aria-label')).toContain(subagentCatalogCopy.en['route.failed'])

    // ArrowUp from .mh-route-retry returns focus to its own row's primary control (not the last row).
    const enabledRowActions = [...document.querySelectorAll<HTMLElement>('[role="row"]:not([aria-disabled="true"]) .mh-clickarea[role="button"]:not([aria-disabled="true"])')]
    const failedIndex = enabledRowActions.indexOf(failedRowAction)
    expect(failedIndex).toBeGreaterThan(0)
    initialRetry.focus()
    await act(async () => {
      initialRetry.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(failedRowAction)

    // ArrowUp / ArrowDown from a row's .mh-sidebar-button moves relative to that row (not jumping to ends).
    const secondRowNode = enabledRowActions[1]!.closest('.mh-node')!
    const secondSidebarBtn = secondRowNode.querySelector<HTMLButtonElement>('.mh-sidebar-button')!
    secondSidebarBtn.focus()
    await act(async () => {
      secondSidebarBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(enabledRowActions[0])
    secondSidebarBtn.focus()
    await act(async () => {
      secondSidebarBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(enabledRowActions[2])

    // Boundary clamping: ArrowUp on the first row's inline action button stays on the first row control
    // and ArrowDown on the last row's action button stays on the last row control (no full-grid wrap).
    const firstRowSidebarBtn = enabledRowActions[0]!.closest('.mh-node')!.querySelector<HTMLButtonElement>('.mh-sidebar-button')
      ?? enabledRowActions[0]!.closest('.mh-node')!.querySelector<HTMLButtonElement>('.mh-disclosure')
    if (firstRowSidebarBtn) {
      firstRowSidebarBtn.focus()
      await act(async () => {
        firstRowSidebarBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
      })
      expect(document.activeElement).toBe(enabledRowActions[0])
    }
    const lastRowAction = enabledRowActions[enabledRowActions.length - 1]!
    const lastRowActionBtn = lastRowAction.closest('.mh-node')!.querySelector<HTMLButtonElement>('.mh-sidebar-button')
      ?? lastRowAction.closest('.mh-node')!.querySelector<HTMLButtonElement>('.mh-route-retry')
    expect(lastRowActionBtn).not.toBeNull()
    lastRowActionBtn!.focus()
    await act(async () => {
      lastRowActionBtn!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(lastRowAction)

    // 2. Escape from a row primary control closes the dropdown and restores focus to trigger.
    const firstRowAction = document.querySelector<HTMLElement>('[role="row"] .mh-clickarea[role="button"]')!
    firstRowAction.focus()
    await act(async () => {
      firstRowAction.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[data-subagent-panel]')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // 3. Escape from .mh-sidebar-button closes the dropdown and restores focus to trigger.
    await openCatalog(dom)
    const sidebarBtn = document.querySelector<HTMLButtonElement>('.mh-sidebar-button')!
    sidebarBtn.focus()
    await act(async () => {
      sidebarBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[data-subagent-panel]')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // 4. Escape from .mh-route-retry closes the dropdown and restores focus to trigger.
    await openCatalog(dom)
    const retryBtn = document.querySelector<HTMLButtonElement>('.mh-route-retry')!
    retryBtn.focus()
    await act(async () => {
      retryBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[data-subagent-panel]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  }))
})
