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
  readonly getTrapFocus: () => TrapFocusMode
  readonly getAdditionalContainers: () => readonly (HTMLElement | null | undefined)[]
  readonly onEscape?: (event: KeyboardEvent) => boolean | void
  readonly onTemporaryTabIndex?: () => void
}

interface InertRecord {
  count: number
  hadAttr: boolean
  prevAttr: string | null
  prevProp: boolean | undefined
}

interface OverlayStackStore {
  entries: OverlayStackEntry[]
  listeners: WeakMap<Document, (event: KeyboardEvent) => void>
  inertRecords?: WeakMap<HTMLElement, InertRecord>
}

function getOverlayStackStore(): OverlayStackStore {
  const host = globalThis as Record<PropertyKey, unknown>
  let store = host[OVERLAY_STACK_KEY] as OverlayStackStore | undefined
  if (!store) {
    store = { entries: [], listeners: new WeakMap(), inertRecords: new WeakMap() }
    host[OVERLAY_STACK_KEY] = store
  } else if (!store.inertRecords) {
    store.inertRecords = new WeakMap()
  }
  return store
}

function isFirstDirectSummary(details: HTMLElement, child: HTMLElement): boolean {
  if (child.tagName !== 'SUMMARY' || child.parentElement !== details) return false
  for (let i = 0; i < details.children.length; i += 1) {
    const candidate = details.children[i]
    if (candidate?.tagName === 'SUMMARY') return candidate === child
  }
  return false
}

function isElementHidden(el: HTMLElement): boolean {
  if (el.hidden || el.closest('[hidden], [inert]') !== null) return true
  const view = el.ownerDocument?.defaultView
  const getStyle = view && typeof view.getComputedStyle === 'function'
    ? view.getComputedStyle.bind(view)
    : null
  let current: HTMLElement | null = el
  let prev: HTMLElement | null = null
  while (current) {
    if (current.hidden || (current as HTMLElement & { inert?: boolean }).inert === true) {
      return true
    }
    if (current.tagName === 'DETAILS' && !current.hasAttribute('open')) {
      if (prev && !isFirstDirectSummary(current, prev)) {
        return true
      }
    }
    if (getStyle) {
      const style = getStyle(current)
      if (style.display === 'none') return true
      if (current === el && (style.visibility === 'hidden' || style.visibility === 'collapse')) {
        return true
      }
    }
    prev = current
    current = current.parentElement
  }
  return false
}

const FIELDSET_DISABLEABLE_TAGS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'FIELDSET'])

function isDisabledByFieldset(el: HTMLElement): boolean {
  if (!FIELDSET_DISABLEABLE_TAGS.has(el.tagName)) return false
  let current: HTMLElement | null = el.parentElement
  let prev: HTMLElement = el
  while (current) {
    if (
      current.tagName === 'FIELDSET'
      && (current.hasAttribute('disabled') || (current as HTMLFieldSetElement).disabled === true)
    ) {
      let firstLegend: Element | null = null
      for (let i = 0; i < current.children.length; i += 1) {
        const child = current.children[i]
        if (child?.tagName === 'LEGEND') {
          firstLegend = child
          break
        }
      }
      if (!firstLegend || (prev !== firstLegend && !firstLegend.contains(prev))) {
        return true
      }
    }
    prev = current
    current = current.parentElement
  }
  return false
}

function isElementDisabled(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || (el as HTMLButtonElement).disabled === true) return true
  if (typeof el.matches === 'function') {
    try {
      if (el.matches(':disabled')) return true
    } catch {
      // Ignore unsupported pseudo-class in minimal DOM shims.
    }
  }
  return isDisabledByFieldset(el)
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
    if (isElementDisabled(el)) continue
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
  if (isElementDisabled(el) || isElementHidden(el)) return false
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
  const store = getOverlayStackStore()
  const records = store.inertRecords!
  const applied: HTMLElement[] = []
  const seen = new Set<HTMLElement>()
  let released = false

  for (const el of elements) {
    if (!el || seen.has(el)) continue
    seen.add(el)
    const inertEl = el as HTMLElement & { inert?: boolean }
    const existing = records.get(el)
    if (existing) {
      existing.count += 1
    } else {
      records.set(el, {
        count: 1,
        hadAttr: el.hasAttribute('inert'),
        prevAttr: el.getAttribute('inert'),
        prevProp: inertEl.inert,
      })
    }
    inertEl.inert = true
    el.setAttribute('inert', '')
    applied.push(el)
  }

  return () => {
    if (released) return
    released = true
    for (let i = applied.length - 1; i >= 0; i -= 1) {
      const el = applied[i]!
      const record = records.get(el)
      if (!record) continue
      record.count -= 1
      if (record.count <= 0) {
        records.delete(el)
        const inertEl = el as HTMLElement & { inert?: boolean }
        if (record.hadAttr) {
          el.setAttribute('inert', record.prevAttr ?? '')
        } else {
          el.removeAttribute('inert')
        }
        inertEl.inert = Boolean(record.prevProp)
      }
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
    if (event.defaultPrevented) return
    const top = topmostEntryForDoc(store, doc)
    if (!top) return
    const trapFocus = top.getTrapFocus()
    if (!trapFocus) return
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
    if (trapFocus === 'contain' && !inOverlay && active !== null && active !== doc.body) {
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
      focusContainer(top.container, top.onTemporaryTabIndex)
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
  trapFocus?: TrapFocusMode | (() => TrapFocusMode)
  /** Additional portaled containers that belong to this overlay (included in Tab wrapping). */
  additionalContainers?: () => readonly (HTMLElement | null | undefined)[]
  /** Background elements to mark `inert` while active. */
  inertElements?: readonly (HTMLElement | null | undefined)[]
  /** Called when `Escape` is pressed while this overlay is topmost. Return `false` to pass. */
  onEscape?: (event: KeyboardEvent) => boolean | void
  /** Restore focus to `returnFocusTo` on cleanup (default `true`). */
  restoreFocus?: boolean | (() => boolean)
}

function resolveReturnTarget(
  returnFocusTo: ActivateOverlayOptions['returnFocusTo'],
  fallback: HTMLElement | null,
): HTMLElement | null {
  if (typeof returnFocusTo === 'function') return returnFocusTo() ?? fallback
  if (returnFocusTo !== undefined) return returnFocusTo
  return fallback
}

function focusContainer(container: HTMLElement, onTemporaryTabIndex?: () => void): boolean {
  if (focusElement(container)) return true
  if (!container.hasAttribute('tabindex')) {
    container.setAttribute('tabindex', '-1')
    onTemporaryTabIndex?.()
    return focusElement(container)
  }
  return false
}

function placeInitialFocus(
  container: HTMLElement,
  target: InitialFocusTarget,
  onTemporaryTabIndex?: () => void,
): void {
  if (target === 'none') return
  if (target === 'container') {
    focusContainer(container, onTemporaryTabIndex)
    return
  }
  if (typeof target === 'function') {
    const resolved = target()
    if (focusElement(resolved)) return
    focusContainer(container, onTemporaryTabIndex)
    return
  }
  if (target !== 'first') {
    if (focusElement(target)) return
    focusContainer(container, onTemporaryTabIndex)
    return
  }
  const focusables = getFocusableElements(container)
  for (const item of focusables) {
    if (focusElement(item)) return
  }
  focusContainer(container, onTemporaryTabIndex)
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
  let addedContainerTabIndex = false
  const markTemporaryTabIndex = () => {
    addedContainerTabIndex = true
  }

  const cleanupInert = options.inertElements?.length ? applyInert(options.inertElements) : () => {}

  const trapFocusOption = options.trapFocus
  const getTrapFocus: () => TrapFocusMode = typeof trapFocusOption === 'function'
    ? trapFocusOption
    : () => trapFocusOption ?? true

  const entry: OverlayStackEntry = {
    id,
    doc,
    container,
    getTrapFocus,
    getAdditionalContainers: options.additionalContainers ?? (() => []),
    onEscape: options.onEscape,
    onTemporaryTabIndex: markTemporaryTabIndex,
  }

  store.entries.push(entry)
  ensureDocumentListener(store, doc)

  placeInitialFocus(container, options.initialFocus ?? 'first', markTemporaryTabIndex)

  return () => {
    if (cleanedUp) return
    cleanedUp = true
    const index = store.entries.findIndex(item => item.id === id)
    if (index >= 0) store.entries.splice(index, 1)
    maybeRemoveDocumentListener(store, doc)
    cleanupInert()
    if (addedContainerTabIndex && container.getAttribute('tabindex') === '-1') {
      container.removeAttribute('tabindex')
    }

    const shouldRestore = typeof options.restoreFocus === 'function'
      ? options.restoreFocus()
      : options.restoreFocus !== false
    if (shouldRestore) {
      const active = doc.activeElement as HTMLElement | null
      const extras = entry.getAdditionalContainers()
      const focusInsideOrLost = active === null
        || active === doc.body
        || !active.isConnected
        || container.contains(active)
        || extras.some(extra => extra?.contains(active))
      if (focusInsideOrLost) {
        const target = resolveReturnTarget(options.returnFocusTo, previouslyFocused)
        if (
          !focusElement(target)
          && options.returnFocusTo !== null
          && target !== previouslyFocused
          && previouslyFocused
          && !container.contains(previouslyFocused)
        ) {
          focusElement(previouslyFocused)
        }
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
  const returnFocusRefRef = useRef(returnFocusRef)
  const returnFocusToRef = useRef(options.returnFocusTo)
  const additionalContainersRef = useRef(options.additionalContainers)
  const inertElementsRef = useRef(options.inertElements)
  const initialFocusRef = useRef(initialFocus)
  const trapFocusRef = useRef(trapFocus)
  const restoreFocusRef = useRef(restoreFocus)
  const cleanupRef = useRef<(() => void) | null>(null)
  const activeContainerRef = useRef<HTMLElement | null>(null)

  onEscapeRef.current = options.onEscape
  returnFocusRefRef.current = returnFocusRef
  returnFocusToRef.current = options.returnFocusTo
  additionalContainersRef.current = options.additionalContainers
  inertElementsRef.current = options.inertElements
  initialFocusRef.current = initialFocus
  trapFocusRef.current = trapFocus
  restoreFocusRef.current = restoreFocus

  useEffect(() => {
    if (!open) {
      if (cleanupRef.current) {
        cleanupRef.current()
        cleanupRef.current = null
        activeContainerRef.current = null
      }
      return
    }
    const container = containerRef.current
    if (!container || !container.isConnected) {
      if (cleanupRef.current) {
        cleanupRef.current()
        cleanupRef.current = null
        activeContainerRef.current = null
      }
      return
    }
    if (!ready) {
      if (cleanupRef.current && activeContainerRef.current !== container) {
        cleanupRef.current()
        cleanupRef.current = null
        activeContainerRef.current = null
      }
      return
    }
    if (cleanupRef.current && activeContainerRef.current === container) return
    cleanupRef.current?.()
    activeContainerRef.current = container
    cleanupRef.current = activateOverlay({
      container,
      returnFocusTo: () => returnFocusToRef.current?.() ?? returnFocusRefRef.current?.current ?? null,
      initialFocus: initialFocusRef.current,
      trapFocus: () => trapFocusRef.current,
      restoreFocus: () => restoreFocusRef.current,
      additionalContainers: () => additionalContainersRef.current?.() ?? [],
      inertElements: inertElementsRef.current?.(),
      onEscape: event => (onEscapeRef.current ? onEscapeRef.current(event) : false),
    })
  })

  useEffect(() => () => {
    cleanupRef.current?.()
    cleanupRef.current = null
    activeContainerRef.current = null
  }, [])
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
  const enabled = items.filter(item => !isElementDisabled(item) && !isElementHidden(item))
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
