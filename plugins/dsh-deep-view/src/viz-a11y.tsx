// Shared WCAG 2.2 accessibility primitives for Deep View visualizations:
// - Hover-and-focus tooltips (SC 1.4.13 SCR39, SC 4.1.2 G108)
// - Single-pointer viewport pan/zoom/reset toolbar (SC 2.5.7 G219)
// - Throttled live-region helper for continuous drag readouts (SC 4.1.3 ARIA22)
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { english, type ViewT } from './ui.tsx'

type EscapeHandler = () => void
const escapeStack: EscapeHandler[] = []
let escapeDoc: Document | null = null

function handleGlobalEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  const top = escapeStack.pop()
  if (!top) return
  detachEscapeListener()
  event.preventDefault()
  event.stopPropagation()
  top()
}

function detachEscapeListener() {
  if (escapeDoc && escapeStack.length === 0) {
    escapeDoc.removeEventListener('keydown', handleGlobalEscape, true)
    escapeDoc = null
  }
}

/**
 * Dismiss the top-most open hover/focus overlay when Escape is pressed without
 * moving keyboard focus or requiring pointer movement (WCAG 2.2 SC 1.4.13 SCR39).
 */
export function useEscapeDismiss(active: boolean, onDismiss: () => void) {
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss
  useEffect(() => {
    if (!active || typeof document === 'undefined') return undefined
    const handler: EscapeHandler = () => dismissRef.current()
    if (escapeDoc !== document) {
      if (escapeDoc) escapeDoc.removeEventListener('keydown', handleGlobalEscape, true)
      escapeDoc = document
      escapeDoc.addEventListener('keydown', handleGlobalEscape, true)
    }
    escapeStack.push(handler)
    return () => {
      const idx = escapeStack.lastIndexOf(handler)
      if (idx !== -1) escapeStack.splice(idx, 1)
      detachEscapeListener()
    }
  }, [active])
}

export type HoverFocusTooltipOptions = {
  /** Milliseconds to wait before closing after pointer leaves trigger or tooltip. */
  closeDelay?: number
}

/**
 * Hook for WCAG 2.2 SC 1.4.13 compliant hover-and-focus tooltips:
 * - Hoverable: pointer can move from trigger to tooltip without dismissing.
 * - Dismissible: pressing Escape closes the tooltip without moving focus or pointer.
 * - Persistent: stays visible while hovered or focused until dismissed.
 */
export function useHoverFocusTooltip({ closeDelay = 120 }: HoverFocusTooltipOptions = {}) {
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

  useEscapeDismiss(open, dismiss)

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
  const { open, triggerProps, tooltipProps } = useHoverFocusTooltip({ closeDelay })
  return <span className={className} role={role}>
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
