import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable]:not([contenteditable="false"])',
].join(', ')

const OVERLAY_STACK_KEY = Symbol.for('@klarkxy/dsh-plugin-kit/overlay-stack')

export type TrapFocusMode = boolean | 'contain'

interface OverlayStackEntry {
  readonly id: symbol
  readonly doc: Document
  readonly container: HTMLElement
  readonly trapFocus: TrapFocusMode
  readonly getAdditionalContainers: () => readonly (HTMLElement | null | undefined)[]
  readonly onEscape?: (event: KeyboardEvent) => boolean | void
}

interface OverlayStackStore {
  entries: OverlayStackEntry[]
  listeners: WeakMap<Document, (event: KeyboardEvent) => void>
}

function getOverlayStackStore(): OverlayStackStore {
  const host = globalThis as Record<PropertyKey, unknown>
  let store = host[OVERLAY_STACK_KEY] as OverlayStackStore | undefined
  if (!store) {
    store = { entries: [], listeners: new WeakMap() }
    host[OVERLAY_STACK_KEY] = store
  }
  return store
}

function isElementHidden(el: HTMLElement): boolean {
  if (el.hidden || el.closest('[hidden], [inert]') !== null) return true
  if ((el as HTMLElement & { inert?: boolean }).inert === true) return true
  const view = el.ownerDocument?.defaultView
  if (view && typeof view.getComputedStyle === 'function') {
    const style = view.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') return true
  }
  return false
}

/**
 * Return all keyboard-focusable elements within `container` in DOM order.
 * Avoids layout-only checks like `offsetParent` so behavior is identical in
 * real browsers and jsdom.
 */
export function getFocusableElements(container: ParentNode): HTMLElement[] {
  const nodes = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  const result: HTMLElement[] = []
  for (const el of nodes) {
    if (el.hasAttribute('disabled')) continue
    if (el.tabIndex < 0) continue
    if (isElementHidden(el)) continue
    result.push(el)
  }
  return result
}

/**
 * Focus an element if it is still connected and not disabled or inert.
 */
export function focusElement(el: HTMLElement | null | undefined): boolean {
  if (!el || !el.isConnected) return false
  if (el.hasAttribute('disabled') || isElementHidden(el)) return false
  if (typeof el.focus === 'function') {
    el.focus({ preventScroll: true })
    return el.ownerDocument?.activeElement === el
  }
  return false
}

/**
 * Mark each element `inert` (mirroring both the IDL property and HTML attribute
 * so jsdom and browsers behave identically) and return a cleanup function that
 * restores every element's previous state.
 */
export function applyInert(elements: readonly (HTMLElement | null | undefined)[]): () => void {
  const saved: Array<{
    el: HTMLElement
    hadAttr: boolean
    prevAttr: string | null
    prevProp: boolean | undefined
  }> = []
  const seen = new Set<HTMLElement>()
  for (const el of elements) {
    if (!el || seen.has(el)) continue
    seen.add(el)
    const inertEl = el as HTMLElement & { inert?: boolean }
    saved.push({
      el,
      hadAttr: el.hasAttribute('inert'),
      prevAttr: el.getAttribute('inert'),
      prevProp: inertEl.inert,
    })
    inertEl.inert = true
    el.setAttribute('inert', '')
  }
  return () => {
    for (let i = saved.length - 1; i >= 0; i -= 1) {
      const record = saved[i]!
      const inertEl = record.el as HTMLElement & { inert?: boolean }
      if (record.hadAttr) {
        record.el.setAttribute('inert', record.prevAttr ?? '')
      } else {
        record.el.removeAttribute('inert')
      }
      inertEl.inert = Boolean(record.prevProp)
    }
  }
}

function topmostEntryForDoc(store: OverlayStackStore, doc: Document): OverlayStackEntry | undefined {
  for (let i = store.entries.length - 1; i >= 0; i -= 1) {
    if (store.entries[i]!.doc === doc) return store.entries[i]
  }
  return undefined
}

function handleDocumentKeyDown(doc: Document, event: KeyboardEvent): void {
  const store = getOverlayStackStore()
  if (event.isComposing) return

  if (event.key === 'Escape') {
    if (event.defaultPrevented) return
    const top = topmostEntryForDoc(store, doc)
    if (!top || !top.onEscape) return
    const handled = top.onEscape(event)
    if (handled !== false) {
      event.preventDefault()
    }
    return
  }

  if (event.key === 'Tab') {
    const top = topmostEntryForDoc(store, doc)
    if (!top || !top.trapFocus) return
    const active = doc.activeElement as HTMLElement | null
    const validExtras: HTMLElement[] = []
    for (const extra of top.getAdditionalContainers()) {
      if (extra && extra !== top.container && !validExtras.includes(extra)) {
        validExtras.push(extra)
      }
    }
    const containers = [top.container, ...validExtras]
    const activeContainer = active ? containers.find(item => item.contains(active)) : undefined
    const inOverlay = activeContainer !== undefined

    // In `'contain'` mode, only trap Tab while focus is inside the overlay (or
    // on document.body / null) so non-inert external regions remain reachable.
    if (top.trapFocus === 'contain' && !inOverlay && active !== null && active !== doc.body) {
      return
    }

    const focusables: HTMLElement[] = []
    const seen = new Set<HTMLElement>()
    const containerFocusables = new Map<HTMLElement, HTMLElement[]>()
    for (const item of containers) {
      const list = getFocusableElements(item)
      containerFocusables.set(item, list)
      for (const el of list) {
        if (seen.has(el)) continue
        seen.add(el)
        focusables.push(el)
      }
    }

    if (focusables.length === 0) {
      event.preventDefault()
      focusElement(top.container)
      return
    }
    if (focusables.length === 1) {
      event.preventDefault()
      focusElement(focusables[0])
      return
    }

    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    if (!inOverlay || !active) {
      event.preventDefault()
      focusElement(event.shiftKey ? last : first)
      return
    }

    const idx = focusables.indexOf(active)
    if (idx < 0) {
      event.preventDefault()
      focusElement(event.shiftKey ? last : first)
      return
    }

    const localList = containerFocusables.get(activeContainer) ?? []
    const atContainerStart = validExtras.length > 0 && localList.length > 0 && active === localList[0]
    const atContainerEnd = validExtras.length > 0 && localList.length > 0 && active === localList[localList.length - 1]

    if (event.shiftKey) {
      if (idx === 0 || atContainerStart) {
        event.preventDefault()
        focusElement(focusables[(idx - 1 + focusables.length) % focusables.length])
      }
    } else if (idx === focusables.length - 1 || atContainerEnd) {
      event.preventDefault()
      focusElement(focusables[(idx + 1) % focusables.length])
    }
  }
}

function ensureDocumentListener(store: OverlayStackStore, doc: Document): void {
  if (store.listeners.has(doc)) return
  const listener = (event: KeyboardEvent) => handleDocumentKeyDown(doc, event)
  store.listeners.set(doc, listener)
  doc.addEventListener('keydown', listener)
}

function maybeRemoveDocumentListener(store: OverlayStackStore, doc: Document): void {
  if (store.entries.some(entry => entry.doc === doc)) return
  const listener = store.listeners.get(doc)
  if (!listener) return
  doc.removeEventListener('keydown', listener)
  store.listeners.delete(doc)
}

export type InitialFocusTarget =
  | 'first'
  | 'container'
  | 'none'
  | HTMLElement
  | (() => HTMLElement | null | undefined)

export interface ActivateOverlayOptions {
  /** The overlay surface container. */
  container: HTMLElement
  /** Element to restore focus to on dismissal; defaults to the activeElement at activation. */
  returnFocusTo?: HTMLElement | (() => HTMLElement | null | undefined) | null
  /** Where to place initial focus when activated (default `'first'`). */
  initialFocus?: InitialFocusTarget
  /**
   * Wrap `Tab`/`Shift+Tab` inside `container` (and `additionalContainers`) while
   * topmost (default `true`). Pass `'contain'` to wrap only when focus is inside
   * the overlay without pulling focus away from non-inert external controls.
   */
  trapFocus?: TrapFocusMode
  /** Additional portaled containers that belong to this overlay (included in Tab wrapping). */
  additionalContainers?: () => readonly (HTMLElement | null | undefined)[]
  /** Background elements to mark `inert` while active. */
  inertElements?: readonly (HTMLElement | null | undefined)[]
  /** Called when `Escape` is pressed while this overlay is topmost. Return `false` to pass. */
  onEscape?: (event: KeyboardEvent) => boolean | void
  /** Restore focus to `returnFocusTo` on cleanup (default `true`). */
  restoreFocus?: boolean
}

function resolveReturnTarget(
  returnFocusTo: ActivateOverlayOptions['returnFocusTo'],
  fallback: HTMLElement | null,
): HTMLElement | null {
  if (typeof returnFocusTo === 'function') return returnFocusTo() ?? fallback
  if (returnFocusTo !== undefined) return returnFocusTo
  return fallback
}

function placeInitialFocus(container: HTMLElement, target: InitialFocusTarget): void {
  if (target === 'none') return
  if (target === 'container') {
    focusElement(container)
    return
  }
  if (typeof target === 'function') {
    const resolved = target()
    if (focusElement(resolved)) return
    focusElement(container)
    return
  }
  if (target !== 'first') {
    if (focusElement(target)) return
    focusElement(container)
    return
  }
  const focusables = getFocusableElements(container)
  if (focusables.length > 0 && focusElement(focusables[0])) return
  if (container.tabIndex < 0 && !container.hasAttribute('tabindex')) {
    container.setAttribute('tabindex', '-1')
  }
  focusElement(container)
}

/**
 * Activate accessibility management for an overlay surface: marks background
 * elements `inert`, pushes onto the shared LIFO overlay stack for `Escape` and
 * `Tab` focus trapping, places initial focus, and restores focus on cleanup.
 */
export function activateOverlay(options: ActivateOverlayOptions): () => void {
  const { container } = options
  const doc = container.ownerDocument
  const store = getOverlayStackStore()
  const view = doc.defaultView
  const previouslyFocused = view && doc.activeElement instanceof view.HTMLElement
    ? doc.activeElement
    : (doc.activeElement && typeof (doc.activeElement as HTMLElement).focus === 'function'
      ? (doc.activeElement as HTMLElement)
      : null)
  const id = Symbol('overlay')
  let cleanedUp = false

  const cleanupInert = options.inertElements?.length ? applyInert(options.inertElements) : () => {}

  const entry: OverlayStackEntry = {
    id,
    doc,
    container,
    trapFocus: options.trapFocus ?? true,
    getAdditionalContainers: options.additionalContainers ?? (() => []),
    onEscape: options.onEscape,
  }

  store.entries.push(entry)
  ensureDocumentListener(store, doc)

  placeInitialFocus(container, options.initialFocus ?? 'first')

  return () => {
    if (cleanedUp) return
    cleanedUp = true
    const index = store.entries.findIndex(item => item.id === id)
    if (index >= 0) store.entries.splice(index, 1)
    maybeRemoveDocumentListener(store, doc)
    cleanupInert()

    if (options.restoreFocus !== false) {
      const active = doc.activeElement as HTMLElement | null
      const extras = entry.getAdditionalContainers()
      const focusInsideOrLost = active === null
        || active === doc.body
        || !active.isConnected
        || container.contains(active)
        || extras.some(extra => extra?.contains(active))
      if (focusInsideOrLost) {
        const target = resolveReturnTarget(options.returnFocusTo, previouslyFocused)
        focusElement(target)
      }
    }
  }
}

export interface UseOverlayA11yOptions {
  /** Whether the overlay is currently open. */
  open: boolean
  /** Optional readiness gate (e.g. after portal positioning); defaults to `true`. */
  ready?: boolean
  /** Ref to the overlay surface container. */
  containerRef: RefObject<HTMLElement | null>
  /** Ref or resolver for the element that should receive focus on dismissal. */
  returnFocusRef?: RefObject<HTMLElement | null>
  returnFocusTo?: () => HTMLElement | null | undefined
  /** Initial focus placement (default `'first'`). */
  initialFocus?: InitialFocusTarget
  /** Wrap `Tab`/`Shift+Tab` inside `containerRef` while topmost (default `true`). */
  trapFocus?: TrapFocusMode
  /** Additional portaled containers that belong to this overlay. */
  additionalContainers?: () => readonly (HTMLElement | null | undefined)[]
  /** Background elements to mark `inert` while active. */
  inertElements?: () => readonly (HTMLElement | null | undefined)[]
  /** Called when `Escape` is pressed while this overlay is topmost. Return `false` to pass. */
  onEscape?: (event: KeyboardEvent) => boolean | void
  /** Restore focus on cleanup (default `true`). */
  restoreFocus?: boolean
}

/**
 * React hook wrapper around {@link activateOverlay}. Keeps callback props in
 * refs so re-renders never tear down or reorder the overlay stack.
 */
export function useOverlayA11y(options: UseOverlayA11yOptions): void {
  const {
    open,
    ready = true,
    containerRef,
    returnFocusRef,
    initialFocus = 'first',
    trapFocus = true,
    restoreFocus = true,
  } = options

  const onEscapeRef = useRef(options.onEscape)
  const returnFocusToRef = useRef(options.returnFocusTo)
  const additionalContainersRef = useRef(options.additionalContainers)
  const inertElementsRef = useRef(options.inertElements)
  const initialFocusRef = useRef(initialFocus)

  onEscapeRef.current = options.onEscape
  returnFocusToRef.current = options.returnFocusTo
  additionalContainersRef.current = options.additionalContainers
  inertElementsRef.current = options.inertElements
  initialFocusRef.current = initialFocus

  useEffect(() => {
    if (!open || !ready) return
    const container = containerRef.current
    if (!container) return
    return activateOverlay({
      container,
      returnFocusTo: () => returnFocusToRef.current?.() ?? returnFocusRef?.current ?? null,
      initialFocus: initialFocusRef.current,
      trapFocus,
      restoreFocus,
      additionalContainers: () => additionalContainersRef.current?.() ?? [],
      inertElements: inertElementsRef.current?.(),
      onEscape: event => (onEscapeRef.current ? onEscapeRef.current(event) : false),
    })
  }, [open, ready, containerRef, returnFocusRef, trapFocus, restoreFocus])
}

export interface RovingFocusOptions {
  /** Navigation axis (default `'vertical'`). */
  orientation?: 'vertical' | 'horizontal' | 'both'
  /** Wrap around at list boundaries (default `true`). */
  loop?: boolean
}

export interface RovingFocusResult {
  handled: boolean
  nextIndex: number
  element?: HTMLElement
}

/**
 * Handle roving-focus keyboard navigation (`ArrowUp`/`ArrowDown`,
 * `ArrowLeft`/`ArrowRight`, `Home`, `End`) across a list of focusable items.
 */
export function handleRovingFocusKeyDown(
  event: KeyboardEvent | ReactKeyboardEvent,
  items: readonly HTMLElement[],
  options: RovingFocusOptions = {},
): RovingFocusResult {
  const { orientation = 'vertical', loop = true } = options
  const enabled = items.filter(item => !item.hasAttribute('disabled') && !isElementHidden(item))
  if (enabled.length === 0) return { handled: false, nextIndex: -1 }

  const key = event.key
  let delta: number | 'home' | 'end' | null = null
  if (key === 'Home') {
    delta = 'home'
  } else if (key === 'End') {
    delta = 'end'
  } else if ((orientation === 'vertical' || orientation === 'both') && key === 'ArrowDown') {
    delta = 1
  } else if ((orientation === 'vertical' || orientation === 'both') && key === 'ArrowUp') {
    delta = -1
  } else if ((orientation === 'horizontal' || orientation === 'both') && key === 'ArrowRight') {
    delta = 1
  } else if ((orientation === 'horizontal' || orientation === 'both') && key === 'ArrowLeft') {
    delta = -1
  }

  if (delta === null) return { handled: false, nextIndex: -1 }

  const doc = enabled[0]!.ownerDocument
  const current = enabled.indexOf(doc.activeElement as HTMLElement)
  let nextIndex: number
  if (delta === 'home') {
    nextIndex = 0
  } else if (delta === 'end') {
    nextIndex = enabled.length - 1
  } else if (current < 0) {
    nextIndex = delta > 0 ? 0 : enabled.length - 1
  } else if (loop) {
    nextIndex = (current + delta + enabled.length) % enabled.length
  } else {
    nextIndex = Math.min(Math.max(current + delta, 0), enabled.length - 1)
  }

  const target = enabled[nextIndex]!
  event.preventDefault()
  focusElement(target)
  return { handled: true, nextIndex, element: target }
}
