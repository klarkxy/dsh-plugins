// Shared WCAG 2.2 accessibility primitives for Deep View visualizations:
// - Hover-and-focus tooltips (SC 1.4.13 SCR39, SC 4.1.2 G108)
// - Single-pointer viewport pan/zoom/reset toolbar (SC 2.5.7 G219)
// - Throttled live-region helper for continuous drag readouts (SC 4.1.3 ARIA22)
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { english, type ViewT } from './ui.tsx'

type EscapeEntry = {
  dismiss: () => void
  scopeRef?: RefObject<Element | null>
  allowUnscopedDismiss: boolean
}
const escapeStack: EscapeEntry[] = []
let escapeDoc: Document | null = null

const DEEP_VIEW_ROOT_SELECTOR = '.dvui-root, .dvui-view, .dvui-card'

function isElementNode(node: EventTarget | null): node is Element {
  return node !== null && typeof node === 'object' && 'nodeType' in node && (node as Node).nodeType === 1
}

function isDocumentSurface(node: EventTarget | null, doc: Document): boolean {
  return node === null || node === doc || node === doc.body || node === doc.documentElement
}

function getEntryRoot(entry: EscapeEntry): Element | null {
  const el = entry.scopeRef?.current ?? null
  if (!el) return null
  return el.closest(DEEP_VIEW_ROOT_SELECTOR) ?? el
}

function matchesScopedEscape(event: KeyboardEvent, entry: EscapeEntry, doc: Document): boolean {
  const root = getEntryRoot(entry)
  const target = event.target
  if (!isDocumentSurface(target, doc)) {
    if (!isElementNode(target)) return false
    return root ? root.contains(target) : target.closest(DEEP_VIEW_ROOT_SELECTOR) !== null
  }
  const active = doc.activeElement
  if (!isDocumentSurface(active, doc)) {
    if (!isElementNode(active)) return false
    return root ? root.contains(active) : active.closest(DEEP_VIEW_ROOT_SELECTOR) !== null
  }
  return false
}

/**
 * Check whether an active Escape overlay in the shared LIFO stack matches this
 * keyboard event's Deep View context, allowing local key handlers (such as
 * chart SVG Escape) to yield to the top-most overlay without double-dismissing.
 */
export function hasMatchingEscapeDismiss(event: KeyboardEvent): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return false
  const doc = escapeDoc ?? (typeof document !== 'undefined' ? document : null)
  if (!doc) return false
  for (let i = escapeStack.length - 1; i >= 0; i--) {
    if (matchesScopedEscape(event, escapeStack[i]!, doc)) return true
  }
  return false
}

/**
 * Capture-phase handler for Escape events originating inside a Deep View card:
 * consumes only the top-most matching LIFO overlay for that card and stops
 * propagation so sibling plugin document listeners (whether registered earlier
 * or ignoring defaultPrevented) neither preempt nor double-close with it.
 * Events originating outside Deep View (host inputs, dialogs, sibling plugins)
 * are left completely untouched.
 */
function handleScopedEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  const doc = escapeDoc ?? (typeof document !== 'undefined' ? document : null)
  if (!doc) return
  for (let i = escapeStack.length - 1; i >= 0; i--) {
    const entry = escapeStack[i]!
    if (!matchesScopedEscape(event, entry, doc)) continue
    escapeStack.splice(i, 1)
    detachEscapeListeners()
    event.preventDefault()
    event.stopPropagation()
    entry.dismiss()
    return
  }
}

/**
 * Bubble-phase fallback for hover-opened tooltips when focus is outside Deep
 * View (e.g. host message input or document body, WCAG 2.2 SC 1.4.13): runs
 * after target handlers and skips if already prevented or if a native dialog /
 * fullscreen element is active, and never calls preventDefault() or
 * stopPropagation() so host and sibling plugin handlers remain unaffected.
 */
function handleUnscopedEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  const doc = escapeDoc ?? (typeof document !== 'undefined' ? document : null)
  if (!doc) return
  if (doc.fullscreenElement != null || doc.querySelector('dialog[open]') !== null) return
  for (let i = escapeStack.length - 1; i >= 0; i--) {
    const entry = escapeStack[i]!
    if (!entry.allowUnscopedDismiss) continue
    escapeStack.splice(i, 1)
    detachEscapeListeners()
    entry.dismiss()
    return
  }
}

function attachEscapeListeners(doc: Document) {
  if (escapeDoc === doc) return
  if (escapeDoc) {
    escapeDoc.removeEventListener('keydown', handleScopedEscape, true)
    escapeDoc.removeEventListener('keydown', handleUnscopedEscape, false)
  }
  escapeDoc = doc
  escapeDoc.addEventListener('keydown', handleScopedEscape, true)
  escapeDoc.addEventListener('keydown', handleUnscopedEscape, false)
}

function detachEscapeListeners() {
  if (escapeDoc && escapeStack.length === 0) {
    escapeDoc.removeEventListener('keydown', handleScopedEscape, true)
    escapeDoc.removeEventListener('keydown', handleUnscopedEscape, false)
    escapeDoc = null
  }
}

/**
 * Dismiss the top-most open hover/focus overlay when Escape is pressed without
 * moving keyboard focus or requiring pointer movement (WCAG 2.2 SC 1.4.13 SCR39).
 * Scoped Deep View events are consumed deterministically in capture phase;
 * external-focus hover tooltips dismiss in bubble phase without calling
 * preventDefault() or stopPropagation() so host inputs, native dialogs,
 * fullscreen, and sibling plugins are never swallowed.
 */
export function useEscapeDismiss(
  active: boolean,
  onDismiss: () => void,
  scopeRef?: RefObject<Element | null>,
  allowUnscopedDismiss = true,
) {
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss
  useEffect(() => {
    if (!active || typeof document === 'undefined') return undefined
    const entry: EscapeEntry = {
      dismiss: () => dismissRef.current(),
      scopeRef,
      allowUnscopedDismiss,
    }
    attachEscapeListeners(document)
    escapeStack.push(entry)
    return () => {
      const idx = escapeStack.lastIndexOf(entry)
      if (idx !== -1) escapeStack.splice(idx, 1)
      detachEscapeListeners()
    }
  }, [active, scopeRef, allowUnscopedDismiss])
}

export type HoverFocusTooltipOptions = {
  /** Milliseconds to wait before closing after pointer leaves trigger or tooltip. */
  closeDelay?: number
  /** Container ref scoping Escape dismissal to the owning Deep View card. */
  scopeRef?: RefObject<Element | null>
}

/**
 * Hook for WCAG 2.2 SC 1.4.13 compliant hover-and-focus tooltips:
 * - Hoverable: pointer can move from trigger to tooltip without dismissing.
 * - Dismissible: pressing Escape closes the tooltip without moving focus or pointer.
 * - Persistent: stays visible while hovered or focused until dismissed.
 */
export function useHoverFocusTooltip({ closeDelay = 120, scopeRef }: HoverFocusTooltipOptions = {}) {
  const [open, setOpen] = useState(false)
  const hoveringTrigger = useRef(false)
  const hoveringTooltip = useRef(false)
  const focused = useRef(false)
  const dismissed = useRef(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const clearTimer = useCallback(() => {
    if (closeTimer.current !== undefined) {
      clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    }
  }, [])

  useEffect(() => clearTimer, [clearTimer])

  const scheduleClose = useCallback(() => {
    clearTimer()
    closeTimer.current = setTimeout(() => {
      closeTimer.current = undefined
      if (!hoveringTrigger.current && !hoveringTooltip.current && !focused.current) {
        dismissed.current = false
        setOpen(false)
      }
    }, closeDelay)
  }, [clearTimer, closeDelay])

  const dismiss = useCallback(() => {
    clearTimer()
    hoveringTooltip.current = false
    dismissed.current = hoveringTrigger.current || focused.current
    setOpen(false)
  }, [clearTimer])

  useEscapeDismiss(open, dismiss, scopeRef)

  const onTriggerPointerEnter = useCallback(() => {
    clearTimer()
    hoveringTrigger.current = true
    if (!dismissed.current) setOpen(true)
  }, [clearTimer])

  const onTriggerPointerLeave = useCallback(() => {
    hoveringTrigger.current = false
    if (!hoveringTooltip.current && !focused.current) {
      if (dismissed.current) {
        clearTimer()
        dismissed.current = false
      } else {
        scheduleClose()
      }
    }
  }, [clearTimer, scheduleClose])

  const onTriggerFocus = useCallback(() => {
    clearTimer()
    focused.current = true
    dismissed.current = false
    setOpen(true)
  }, [clearTimer])

  const onTriggerBlur = useCallback(() => {
    focused.current = false
    dismissed.current = false
    if (!hoveringTrigger.current && !hoveringTooltip.current) {
      clearTimer()
      setOpen(false)
    }
  }, [clearTimer])

  const onTooltipPointerEnter = useCallback(() => {
    clearTimer()
    hoveringTooltip.current = true
  }, [clearTimer])

  const onTooltipPointerLeave = useCallback(() => {
    hoveringTooltip.current = false
    if (!hoveringTrigger.current && !focused.current) {
      scheduleClose()
    }
  }, [scheduleClose])

  return {
    open,
    dismiss,
    triggerProps: {
      onPointerEnter: onTriggerPointerEnter,
      onPointerLeave: onTriggerPointerLeave,
      onFocus: onTriggerFocus,
      onBlur: onTriggerBlur,
    },
    tooltipProps: {
      onPointerEnter: onTooltipPointerEnter,
      onPointerLeave: onTooltipPointerLeave,
    },
  }
}

export type HoverFocusTooltipTriggerBag = {
  'aria-describedby': string
  onPointerEnter: () => void
  onPointerLeave: () => void
  onFocus: () => void
  onBlur: () => void
}

/**
 * Shared hover-and-focus tooltip component connecting a trigger to a sibling
 * `role="tooltip"` element via `aria-describedby` (WCAG 2.2 SC 1.4.13 & 4.1.2).
 */
export function HoverFocusTooltip({
  children,
  content,
  className,
  tooltipClassName,
  role,
  closeDelay,
}: {
  children: (triggerProps: HoverFocusTooltipTriggerBag) => ReactNode
  content: ReactNode
  className?: string
  tooltipClassName?: string
  role?: string
  closeDelay?: number
}) {
  const tooltipId = useId()
  const containerRef = useRef<HTMLSpanElement>(null)
  const { open, triggerProps, tooltipProps } = useHoverFocusTooltip({ closeDelay, scopeRef: containerRef })
  return <span ref={containerRef} className={className} role={role}>
    {children({ 'aria-describedby': tooltipId, ...triggerProps })}
    <span
      id={tooltipId}
      className={tooltipClassName}
      role="tooltip"
      hidden={!open}
      data-open={open ? '' : undefined}
      {...tooltipProps}
    >
      {content}
    </span>
  </span>
}

/**
 * Compact single-pointer pan, zoom, and reset toolbar for interactive canvases
 * (WCAG 2.2 SC 2.5.7 G219).
 */
export function ViewportControls({
  label,
  onPan,
  onZoomIn,
  onZoomOut,
  onReset,
  t = english,
  className,
}: {
  label?: string
  onPan: (dx: -1 | 0 | 1, dy: -1 | 0 | 1) => void
  onZoomIn: () => void
  onZoomOut: () => void
  onReset: () => void
  t?: ViewT
  className?: string
}) {
  const toolbarLabel = label ?? t('Viewport controls')
  const panLeft = t('Pan left')
  const panRight = t('Pan right')
  const panUp = t('Pan up')
  const panDown = t('Pan down')
  const zoomIn = t('Zoom in')
  const zoomOut = t('Zoom out')
  const reset = t('Reset view')
  return <div className={className ? `dvui-viewport-controls ${className}` : 'dvui-viewport-controls'} role="toolbar" aria-label={toolbarLabel}>
    <button type="button" className="dvui-viewport-btn" aria-label={panLeft} title={panLeft} onClick={() => onPan(-1, 0)}>←</button>
    <button type="button" className="dvui-viewport-btn" aria-label={panUp} title={panUp} onClick={() => onPan(0, -1)}>↑</button>
    <button type="button" className="dvui-viewport-btn" aria-label={panDown} title={panDown} onClick={() => onPan(0, 1)}>↓</button>
    <button type="button" className="dvui-viewport-btn" aria-label={panRight} title={panRight} onClick={() => onPan(1, 0)}>→</button>
    <span className="dvui-viewport-sep" aria-hidden="true" />
    <button type="button" className="dvui-viewport-btn" aria-label={zoomIn} title={zoomIn} onClick={onZoomIn}>+</button>
    <button type="button" className="dvui-viewport-btn" aria-label={zoomOut} title={zoomOut} onClick={onZoomOut}>−</button>
    <button type="button" className="dvui-viewport-btn" aria-label={reset} title={reset} onClick={onReset}>↺</button>
  </div>
}

/**
 * Leading + trailing throttle for live status text so continuous dragging does
 * not flood screen readers with stale intermediate coordinates.
 */
export function useThrottledValue<T>(value: T, intervalMs = 250): T {
  const [shown, setShown] = useState(value)
  const lastEmit = useRef(0)
  const prevValue = useRef(value)
  const latest = useRef(value)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  latest.current = value

  useEffect(() => {
    if (Object.is(value, prevValue.current)) return undefined
    prevValue.current = value
    const now = Date.now()
    const elapsed = now - lastEmit.current
    if (elapsed >= intervalMs) {
      if (timer.current !== undefined) {
        clearTimeout(timer.current)
        timer.current = undefined
      }
      lastEmit.current = now
      setShown(value)
      return undefined
    }
    if (timer.current === undefined) {
      timer.current = setTimeout(() => {
        timer.current = undefined
        lastEmit.current = Date.now()
        setShown(latest.current)
      }, intervalMs - elapsed)
    }
    return undefined
  }, [value, intervalMs])

  useEffect(() => () => {
    if (timer.current !== undefined) clearTimeout(timer.current)
  }, [])

  return shown
}
