// Interactive math plane for the 'math' rich node. Mafs draws the plane and
// owns gesture handling; the component only publishes each point's `<id>X` and
// `<id>Y` bindings through setInput so the view scope stays the single source
// of truth. Curve expressions run through the shared bounded formula
// interpreter (compileFormula + evaluate): x is the running variable, every
// other name reads the host's lookup. No eval, no Function.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Coordinates, Mafs, Plot, Point, Polygon, Text, Vector, useMovablePoint } from 'mafs'
import { compileFormula, evaluate, isName } from './core/index.js'
import type { FormulaTree } from './core/index.js'
import { isRecord, type MathCurve, type MathInterval, type MathPoint, type MathVector, type ViewNode } from './contracts.ts'
import type { RichNodeProps } from './rich-types.ts'
import { english, type ViewT } from './ui.tsx'
import { ViewportControls, useThrottledValue } from './viz-a11y.tsx'

export const DEFAULT_DOMAIN: [number, number] = [-10, 10]
export const DEFAULT_RANGE: [number, number] = [-10, 10]
export const CURVE_COLORS = [
  'var(--dvui-chart-1)',
  'var(--dvui-chart-2)',
  'var(--dvui-chart-3)',
  'var(--dvui-chart-4)',
]
export const curveColor = (index: number) => CURVE_COLORS[index % CURVE_COLORS.length]
const POINT_COLOR = 'var(--dvui-chart-1)'
// Adaptive sampling goes 2^depth deep; the cap keeps one pathological curve
// from doing tens of thousands of evaluations per render.
export const MIN_SAMPLING_DEPTH = 5
export const MAX_SAMPLING_DEPTH = 10

export { mathStyles } from './math-styles.ts'

/** `lookup` can throw (the scope reports unknown names); a missing binding
 * falls back to the declared coordinate instead of breaking the plane. */
const safeLookup = (lookup: RichNodeProps['lookup']) => (name: string) => {
  try { return lookup(name) } catch { return undefined }
}
const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

/** Ordered domain/range with sane defaults; degenerate input falls back. */
export function mathBounds(domain: unknown, range: unknown): { x: [number, number]; y: [number, number] } {
  const read = (value: unknown, fallback: [number, number]): [number, number] => {
    if (!Array.isArray(value)) return fallback
    const a = finite(value[0])
    const b = finite(value[1])
    if (a === undefined || b === undefined || a === b) return fallback
    return a < b ? [a, b] : [b, a]
  }
  return { x: read(domain, DEFAULT_DOMAIN), y: read(range, DEFAULT_RANGE) }
}

export type CompiledCurve = { label?: string; expression: string; tree?: FormulaTree; error?: string; parametric?: { x: FormulaTree; y: FormulaTree; t: [number, number] } }
/** A parametric curve without an interval runs one full turn. */
export const DEFAULT_PARAMETER: [number, number] = [0, 2 * Math.PI]
/** Every declared curve is kept: a failed one carries `error` and is skipped
 * at draw time instead of dropping the whole view. */
export function compileCurves(curves: unknown): CompiledCurve[] {
  if (!Array.isArray(curves)) return []
  const out: CompiledCurve[] = []
  for (const item of curves as MathCurve[]) {
    const label = typeof item?.label === 'string' ? item.label : undefined
    const parametric = item?.parametric
    if (parametric !== undefined && parametric !== null && typeof parametric === 'object') {
      const x = compileFormula(typeof parametric.x === 'string' ? parametric.x : '')
      const y = compileFormula(typeof parametric.y === 'string' ? parametric.y : '')
      const from = finite(parametric.t?.[0])
      const to = finite(parametric.t?.[1])
      const t: [number, number] = from !== undefined && to !== undefined && from !== to ? [from, to] : DEFAULT_PARAMETER
      out.push(x.error !== undefined || y.error !== undefined
        ? { label, expression: '', error: x.error ?? y.error }
        : { label, expression: '', parametric: { x: x.tree!, y: y.tree!, t } })
      continue
    }
    const expression = typeof item?.expression === 'string' ? item.expression : ''
    const compiled = compileFormula(expression)
    out.push(compiled.error === undefined ? { label, expression, tree: compiled.tree } : { label, expression, error: compiled.error })
  }
  return out
}

/** f(x) for one compiled expression. x binds the running variable; other names
 * read the view scope through `lookup`. Failures and non-finite results are
 * NaN so the plotter just breaks the line there. */
export function curveAt(curve: CompiledCurve, x: number, lookup: RichNodeProps['lookup']): number {
  if (curve.tree === undefined) return NaN
  const scope = (name: string) => {
    if (name === 'x') return x
    try { return lookup(name) } catch { return undefined }
  }
  const result = evaluate(curve.tree, scope)
  const value = result.error === undefined ? finite(result.value) : undefined
  return value === undefined ? NaN : value
}

/** (x(t), y(t)) for a compiled parametric curve; t is the running variable. */
export function parametricAt(curve: CompiledCurve, t: number, lookup: RichNodeProps['lookup']): [number, number] {
  const parametric = curve.parametric
  if (parametric === undefined) return [NaN, NaN]
  const scope = (name: string) => {
    if (name === 't') return t
    try { return lookup(name) } catch { return undefined }
  }
  const x = evaluate(parametric.x, scope)
  const y = evaluate(parametric.y, scope)
  const fx = x.error === undefined ? finite(x.value) : undefined
  const fy = y.error === undefined ? finite(y.value) : undefined
  return [fx ?? NaN, fy ?? NaN]
}

/** Uniform samples of a parametric curve; only finite pairs are kept. */
export function sampleParametric(curve: CompiledCurve, lookup: RichNodeProps['lookup'], samples = 64): [number, number][] {
  const parametric = curve.parametric
  if (parametric === undefined) return []
  const count = Math.max(2, Math.min(512, Math.floor(samples)))
  const [min, max] = parametric.t
  const out: [number, number][] = []
  for (let index = 0; index < count; index += 1) {
    const t = min + ((max - min) * index) / (count - 1)
    const point = parametricAt(curve, t, lookup)
    if (Number.isFinite(point[0]) && Number.isFinite(point[1])) out.push(point)
  }
  return out
}

/** Declared arrows, defensively filtered. */
export function mathVectors(node: ViewNode): MathVector[] {
  return (Array.isArray(node.vectors) ? node.vectors : []).filter((item): item is MathVector =>
    isRecord(item) && Array.isArray(item.from) && Array.isArray(item.to)
    && finite(item.from[0]) !== undefined && finite(item.from[1]) !== undefined
    && finite(item.to[0]) !== undefined && finite(item.to[1]) !== undefined)
}

/** Declared shaded x intervals, defensively filtered. */
export function mathIntervals(node: ViewNode): MathInterval[] {
  return (Array.isArray(node.intervals) ? node.intervals : []).filter((item): item is MathInterval =>
    isRecord(item) && finite(item.from) !== undefined && finite(item.to) !== undefined)
}

/** Uniform samples for tests and label placement; only finite values kept. */
export function sampleCurve(curve: CompiledCurve, domain: [number, number], lookup: RichNodeProps['lookup'], samples = 64): [number, number][] {
  const count = Math.max(2, Math.min(512, Math.floor(samples)))
  const [min, max] = domain
  const out: [number, number][] = []
  for (let index = 0; index < count; index += 1) {
    const x = min + ((max - min) * index) / (count - 1)
    const y = curveAt(curve, x, lookup)
    if (Number.isFinite(y)) out.push([x, y])
  }
  return out
}

export function pointBinding(id: string): { x: string; y: string } {
  return { x: `${id}X`, y: `${id}Y` }
}

/** The live position of one declared point: its published `<id>X`/`<id>Y`
 * bindings first, the declared x/y as the fallback. */
export function readPoint(point: MathPoint, lookup: RichNodeProps['lookup']): [number, number] {
  const binding = pointBinding(point.id)
  return [finite(lookup(binding.x)) ?? point.x, finite(lookup(binding.y)) ?? point.y]
}

/** The flat `<id>X`/`<id>Y` record the host's scope needs for its inputs. */
export function mathPointValues(points: readonly MathPoint[]): Record<string, number> {
  const values: Record<string, number> = {}
  for (const point of points) values[pointBinding(point.id).x] = point.x
  for (const point of points) values[pointBinding(point.id).y] = point.y
  return values
}

function curveLabelAt(curve: CompiledCurve, domain: [number, number], lookup: (name: string) => unknown): { at: [number, number]; text: string } | null {
  if (typeof curve.label !== 'string' || curve.label === '') return null
  const samples = sampleCurve(curve, domain, lookup, 40)
  const last = samples.at(-1)
  if (last === undefined) return null
  return { at: last, text: curve.label }
}

type BoundPoint = { spec: MathPoint; x: number; y: number; element: React.ReactElement }
// Each point is its own keyed component, so revisions may add, remove or
// reorder declared points without changing this component's hook count.
function useBoundPoint(point: MathPoint, lookup: (name: string) => unknown, setInput: RichNodeProps['setInput']): BoundPoint {
  const [declaredX, declaredY] = [finite(point.x) ?? 0, finite(point.y) ?? 0]
  const externalX = finite(lookup(pointBinding(point.id).x)) ?? declaredX
  const externalY = finite(lookup(pointBinding(point.id).y)) ?? declaredY
  const movable = useMovablePoint([externalX, externalY], {
    color: POINT_COLOR,
    ...(point.constrain === 'horizontal' || point.constrain === 'vertical' ? { constrain: point.constrain } : {}),
  })
  const { x, y, setPoint } = movable
  const localRef = useRef<[number, number]>([x, y])
  localRef.current = [x, y]
  useEffect(() => {
    setInput(pointBinding(point.id).x, x)
    setInput(pointBinding(point.id).y, y)
  }, [setInput, point.id, x, y])
  useEffect(() => {
    if (Math.abs(externalX - localRef.current[0]) > 1e-9 || Math.abs(externalY - localRef.current[1]) > 1e-9) {
      setPoint([externalX, externalY])
    }
  }, [externalX, externalY, setPoint])
  return { spec: point, x, y, element: movable.element }
}
const MATH_SUMMARY_MAX = 8
const MATH_PAN_FRACTION = 0.2
const MATH_ZOOM_IN_FACTOR = 0.8
const MATH_ZOOM_OUT_FACTOR = 1.25
const MATH_MIN_SPAN = 0.05
const MATH_MAX_SPAN = 1e6

function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0.5
  const mag = 10 ** Math.floor(Math.log10(raw))
  const norm = raw / mag
  const snap = norm <= 1.5 ? 1 : norm <= 3.5 ? 2 : norm <= 7.5 ? 5 : 10
  return Number((snap * mag).toPrecision(6))
}

function zoomSpan(prevSpan: number, factor: number): number {
  const scaled = prevSpan * factor
  if (factor < 1) return Math.min(prevSpan, Math.max(MATH_MIN_SPAN, scaled))
  if (factor > 1) return Math.max(prevSpan, Math.min(MATH_MAX_SPAN, scaled))
  return prevSpan
}

function stepCoordinate(current: number, delta: number): number {
  const raw = current + delta
  const rounded = Number(raw.toPrecision(12))
  if (delta !== 0 && (rounded - current) * delta <= 0) return raw
  return rounded === 0 ? 0 : rounded
}

function formatBoundsRange(bounds: { x: [number, number]; y: [number, number] }, t: ViewT): string {
  return t('x from {xMin} to {xMax}, y from {yMin} to {yMax}', {
    xMin: formatCoordinate(bounds.x[0]),
    xMax: formatCoordinate(bounds.x[1]),
    yMin: formatCoordinate(bounds.y[0]),
    yMax: formatCoordinate(bounds.y[1]),
  })
}

function readMafsSvgBounds(svg: SVGSVGElement): { bounds: { x: [number, number]; y: [number, number] }; size: [number, number] } | null {
  const vb = svg.getAttribute('viewBox')
  const transform = svg.style.getPropertyValue('--mafs-view-transform')
  if (!vb || !transform) return null
  const parts = vb.trim().split(/[\s,]+/).map(Number)
  const match = /matrix\(\s*([^,\s]+)\s*,\s*[^,\s]+\s*,\s*[^,\s]+\s*,\s*([^,\s]+)/.exec(transform)
  if (parts.length < 4 || !match) return null
  const [vbX, vbY, vbW, vbH] = parts as [number, number, number, number]
  const scaleX = Number(match[1])
  const scaleY = Number(match[2])
  if (!Number.isFinite(vbX) || !Number.isFinite(vbY) || !Number.isFinite(vbW) || !Number.isFinite(vbH) || !(scaleX > 0) || !(scaleY < 0)) {
    return null
  }
  const xMin = vbX / scaleX
  const xMax = (vbX + vbW) / scaleX
  const yMax = vbY / scaleY
  const yMin = (vbY + vbH) / scaleY
  if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || !Number.isFinite(yMin) || !Number.isFinite(yMax) || xMax <= xMin || yMax <= yMin) {
    return null
  }
  return {
    bounds: { x: [xMin, xMax], y: [yMin, yMax] },
    size: [vbW, vbH],
  }
}

function sameBounds(a: { x: [number, number]; y: [number, number] }, b: { x: [number, number]; y: [number, number] }, eps = 1e-3): boolean {
  return Math.abs(a.x[0] - b.x[0]) <= eps
    && Math.abs(a.x[1] - b.x[1]) <= eps
    && Math.abs(a.y[0] - b.y[0]) <= eps
    && Math.abs(a.y[1] - b.y[1]) <= eps
}

/** Concise structured text summary of a math plane for screen readers (WCAG 1.1.1 ARIA15). */
export function mathSummaryText({
  bounds,
  curves,
  intervals,
  vectors,
  points,
  t = english,
}: {
  bounds: { x: [number, number]; y: [number, number] }
  curves: readonly CompiledCurve[]
  intervals: readonly MathInterval[]
  vectors: readonly MathVector[]
  points: readonly { spec: MathPoint; x: number; y: number }[]
  t?: ViewT
}): string {
  const parts: string[] = [
    t('x from {xMin} to {xMax}, y from {yMin} to {yMax}', {
      xMin: formatCoordinate(bounds.x[0]),
      xMax: formatCoordinate(bounds.x[1]),
      yMin: formatCoordinate(bounds.y[0]),
      yMax: formatCoordinate(bounds.y[1]),
    }),
  ]
  if (curves.length > 0) {
    const names = curves.slice(0, MATH_SUMMARY_MAX).map(curve =>
      curve.label || (curve.parametric ? t('parametric curve') : curve.expression))
    const more = curves.length > MATH_SUMMARY_MAX ? `, ${t('+{n} more', { n: curves.length - MATH_SUMMARY_MAX })}` : ''
    parts.push(`${t('{n} curves', { n: curves.length })} (${names.join(', ')}${more})`)
  }
  if (intervals.length > 0) {
    const names = intervals.slice(0, MATH_SUMMARY_MAX).map(interval =>
      `${interval.label ? `${interval.label} ` : ''}[${formatCoordinate(interval.from)}, ${formatCoordinate(interval.to)}]`)
    const more = intervals.length > MATH_SUMMARY_MAX ? `, ${t('+{n} more', { n: intervals.length - MATH_SUMMARY_MAX })}` : ''
    parts.push(`${t('{n} intervals', { n: intervals.length })} (${names.join(', ')}${more})`)
  }
  if (vectors.length > 0) {
    const names = vectors.slice(0, MATH_SUMMARY_MAX).map(vector => {
      const from = `(${formatCoordinate(vector.from[0])}, ${formatCoordinate(vector.from[1])})`
      const to = `(${formatCoordinate(vector.to[0])}, ${formatCoordinate(vector.to[1])})`
      return `${vector.label ? `${vector.label} ` : ''}${t('{from} to {to}', { from, to })}`
    })
    const more = vectors.length > MATH_SUMMARY_MAX ? `, ${t('+{n} more', { n: vectors.length - MATH_SUMMARY_MAX })}` : ''
    parts.push(`${t('{n} vectors', { n: vectors.length })} (${names.join(', ')}${more})`)
  }
  if (points.length > 0) {
    const names = points.slice(0, MATH_SUMMARY_MAX).map(item =>
      t('{label} at ({x}, {y})', {
        label: item.spec.label || item.spec.id,
        x: formatCoordinate(item.x),
        y: formatCoordinate(item.y),
      }))
    const more = points.length > MATH_SUMMARY_MAX ? `, ${t('+{n} more', { n: points.length - MATH_SUMMARY_MAX })}` : ''
    parts.push(`${t('{n} points', { n: points.length })} (${names.join(', ')}${more})`)
  }
  return `${t('Math plane')}: ${parts.join('. ')}.`
}

function EditableMathPoint({ point, lookup, setInput, t = english }: { point: MathPoint; lookup: (name: string) => unknown; setInput: RichNodeProps['setInput']; t?: ViewT }) {
  const bound = useBoundPoint(point, lookup, setInput)
  const wrapRef = useRef<SVGGElement>(null)
  const name = point.label || point.id
  const handleLabel = `${name} (${formatCoordinate(bound.x)}, ${formatCoordinate(bound.y)})`
  const roleDescription = t('movable point')
  useLayoutEffect(() => {
    const root = wrapRef.current
    if (!root) return
    const handle = root.querySelector('.mafs-movable-point, [tabindex="0"]') ?? root.firstElementChild
    if (!handle) return
    handle.setAttribute('aria-label', handleLabel)
    handle.setAttribute('aria-roledescription', roleDescription)
  }, [handleLabel, roleDescription])
  return <g ref={wrapRef}>{bound.element}</g>
}

export type MathViewProps = RichNodeProps & {
  /** False freezes the plane: points become static dots and publish nothing. */
  editable?: boolean
}
export function MathView({ node, lookup, setInput, t = english, editable = true }: MathViewProps) {
  const summaryId = useId()
  const plotRef = useRef<HTMLDivElement>(null)
  const safe = safeLookup(lookup)
  const bounds = mathBounds(node.domain, node.range)
  const boundsKey = `${bounds.x[0]}:${bounds.x[1]}:${bounds.y[0]}:${bounds.y[1]}`
  const [viewBounds, setViewBounds] = useState(bounds)
  const [liveBounds, setLiveBounds] = useState(bounds)
  const [viewportStatus, setViewportStatus] = useState('')
  const liveBoundsRef = useRef(liveBounds)
  liveBoundsRef.current = liveBounds
  const baselineRef = useRef<{ bounds: { x: [number, number]; y: [number, number] }; size: [number, number] } | null>(null)
  const gestureDirtyRef = useRef(false)
  const [resetKey, setResetKey] = useState(0)
  useEffect(() => {
    baselineRef.current = null
    gestureDirtyRef.current = false
    liveBoundsRef.current = bounds
    setViewBounds(bounds)
    setLiveBounds(bounds)
    setViewportStatus('')
  }, [boundsKey])
  useEffect(() => {
    const Observer = typeof MutationObserver !== 'undefined'
      ? MutationObserver
      : (typeof window !== 'undefined' ? window.MutationObserver : undefined)
    if (node.panZoom !== true || !Observer) return undefined
    const container = plotRef.current
    if (!container) return undefined
    const syncFromSvg = () => {
      const svg = container.querySelector<SVGSVGElement>('.MafsView > svg, [data-testid="mafs"] > svg')
      if (!svg) return
      const observed = readMafsSvgBounds(svg)
      if (!observed) return
      const baseline = baselineRef.current
      if (baseline === null) {
        baselineRef.current = observed
        return
      }
      if (Math.abs(observed.size[0] - baseline.size[0]) > 1 || Math.abs(observed.size[1] - baseline.size[1]) > 1) {
        baselineRef.current = observed
        if (gestureDirtyRef.current) {
          liveBoundsRef.current = observed.bounds
          setLiveBounds(observed.bounds)
        }
        return
      }
      if (!gestureDirtyRef.current && sameBounds(observed.bounds, baseline.bounds)) return
      gestureDirtyRef.current = true
      setLiveBounds(prev => {
        const next = sameBounds(prev, observed.bounds) ? prev : observed.bounds
        liveBoundsRef.current = next
        return next
      })
    }
    syncFromSvg()
    const observer = new Observer(syncFromSvg)
    observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['viewBox', 'style'] })
    return () => observer.disconnect()
  }, [node.panZoom, viewBounds, resetKey])
  const commitToolbarBounds = useCallback((compute: (prev: { x: [number, number]; y: [number, number] }) => { x: [number, number]; y: [number, number] }) => {
    const next = compute(liveBoundsRef.current)
    liveBoundsRef.current = next
    baselineRef.current = null
    setViewBounds(next)
    setLiveBounds(next)
    setViewportStatus(formatBoundsRange(next, t))
    if (gestureDirtyRef.current) {
      gestureDirtyRef.current = false
      setResetKey(count => count + 1)
    }
  }, [t])
  const panMath = useCallback((dx: -1 | 0 | 1, dy: -1 | 0 | 1) => {
    commitToolbarBounds(prev => {
      const xSpan = prev.x[1] - prev.x[0]
      const ySpan = prev.y[1] - prev.y[0]
      const shiftX = dx * xSpan * MATH_PAN_FRACTION
      const shiftY = -dy * ySpan * MATH_PAN_FRACTION
      return {
        x: [prev.x[0] + shiftX, prev.x[1] + shiftX],
        y: [prev.y[0] + shiftY, prev.y[1] + shiftY],
      }
    })
  }, [commitToolbarBounds])
  const zoomMath = useCallback((factor: number) => {
    commitToolbarBounds(prev => {
      const xCenter = (prev.x[0] + prev.x[1]) / 2
      const yCenter = (prev.y[0] + prev.y[1]) / 2
      const nextXHalf = zoomSpan(prev.x[1] - prev.x[0], factor) / 2
      const nextYHalf = zoomSpan(prev.y[1] - prev.y[0], factor) / 2
      return {
        x: [xCenter - nextXHalf, xCenter + nextXHalf],
        y: [yCenter - nextYHalf, yCenter + nextYHalf],
      }
    })
  }, [commitToolbarBounds])
  const zoomInMath = useCallback(() => zoomMath(MATH_ZOOM_IN_FACTOR), [zoomMath])
  const zoomOutMath = useCallback(() => zoomMath(MATH_ZOOM_OUT_FACTOR), [zoomMath])
  const resetMath = useCallback(() => {
    baselineRef.current = null
    gestureDirtyRef.current = false
    liveBoundsRef.current = bounds
    setViewBounds(bounds)
    setLiveBounds(bounds)
    setViewportStatus(formatBoundsRange(bounds, t))
    setResetKey(count => count + 1)
  }, [boundsKey, t])
  const curves = compileCurves(node.curves)
  const declared = (Array.isArray(node.mathPoints) ? node.mathPoints : []).filter(point => isRecord(point) && isName(point.id))
  const points = declared.map(spec => ({ spec,
    x: finite(safe(pointBinding(spec.id).x)) ?? finite(spec.x) ?? 0,
    y: finite(safe(pointBinding(spec.id).y)) ?? finite(spec.y) ?? 0,
  }))
  const shown = curves.filter(curve => curve.tree !== undefined || curve.parametric !== undefined)
  const vectors = mathVectors(node)
  const intervals = mathIntervals(node)
  const readouts = points.filter(item => typeof item.spec.label === 'string' && item.spec.label !== '')
  const readoutSignature = readouts.map(item => `${item.spec.id}:${formatCoordinate(item.x)},${formatCoordinate(item.y)}`).join('|')
  const throttledSignature = useThrottledValue(readoutSignature, 250)
  const throttledReadouts = useMemo(() => {
    const coords = new Map(throttledSignature.split('|').filter(Boolean).map(entry => {
      const [id, pair] = entry.split(':')
      return [id, pair ?? ''] as const
    }))
    return readouts.map(item => ({
      id: item.spec.id,
      label: item.spec.label,
      coords: coords.get(item.spec.id) ?? `${formatCoordinate(item.x)},${formatCoordinate(item.y)}`,
    }))
  }, [throttledSignature, readouts])
  const summary = mathSummaryText({ bounds: liveBounds, curves: shown, intervals, vectors, points, t })
  const pointCoordsRef = useRef(new Map<string, { x: number; y: number }>())
  pointCoordsRef.current = new Map(points.map(item => [item.spec.id, { x: item.x, y: item.y }]))
  const stepPoint = (item: { spec: MathPoint; x: number; y: number }, dx: number, dy: number) => {
    const binding = pointBinding(item.spec.id)
    const current = pointCoordsRef.current.get(item.spec.id) ?? { x: item.x, y: item.y }
    let nextX = current.x
    let nextY = current.y
    const stepX = niceStep((liveBoundsRef.current.x[1] - liveBoundsRef.current.x[0]) / 20)
    const stepY = niceStep((liveBoundsRef.current.y[1] - liveBoundsRef.current.y[0]) / 20)
    if (dx !== 0 && item.spec.constrain !== 'vertical') {
      nextX = stepCoordinate(current.x, dx * stepX)
      pointCoordsRef.current.set(item.spec.id, { x: nextX, y: nextY })
      setInput(binding.x, nextX)
    }
    if (dy !== 0 && item.spec.constrain !== 'horizontal') {
      nextY = stepCoordinate(current.y, dy * stepY)
      pointCoordsRef.current.set(item.spec.id, { x: nextX, y: nextY })
      setInput(binding.y, nextY)
    }
  }
  const regionLabel = typeof node.caption === 'string' && node.caption !== '' ? node.caption : t('Math plane')
  return <figure className="dvui-math">
    <div id={summaryId} className="dvui-sr-only">{summary}</div>
    {node.panZoom === true ? <div className="dvui-sr-only dvui-math-viewport-status" role="status" aria-live="polite">{viewportStatus}</div> : null}
    <div ref={plotRef} className="dvui-math-plot" role="region" aria-label={regionLabel} aria-describedby={summaryId}>
      {node.panZoom === true ? <div className="dvui-math-toolbar">
        <ViewportControls label={t('Viewport controls')} onPan={panMath} onZoomIn={zoomInMath} onZoomOut={zoomOutMath} onReset={resetMath} t={t} />
      </div> : null}
      <Mafs key={resetKey} height={320} pan={node.panZoom === true} zoom={node.panZoom === true} viewBox={{ x: viewBounds.x, y: viewBounds.y, padding: 0 }}>
        <Coordinates.Cartesian />
        {intervals.map((interval, index) => <g key={`interval-${index}`}>
          <Polygon points={[[interval.from, liveBounds.y[0]], [interval.to, liveBounds.y[0]], [interval.to, liveBounds.y[1]], [interval.from, liveBounds.y[1]]]} color={curveColor(index)} fillOpacity={0.16} />
          {typeof interval.label === 'string' && interval.label !== '' ? <Text x={(interval.from + interval.to) / 2} y={liveBounds.y[1]} attach="s" attachDistance={8} color={curveColor(index)}>{interval.label}</Text> : null}
        </g>)}
        {shown.map((curve, index) => {
          const color = curveColor(index)
          if (curve.parametric !== undefined) {
            const last = sampleParametric(curve, safe, 40).at(-1)
            const label = typeof curve.label === 'string' && curve.label !== '' && last !== undefined ? { at: last, text: curve.label } : null
            return <g key={`parametric-${index}`}>
              <Plot.Parametric xy={(t: number) => parametricAt(curve, t, safe)} t={curve.parametric.t} color={color} minSamplingDepth={MIN_SAMPLING_DEPTH} maxSamplingDepth={MAX_SAMPLING_DEPTH} />
              {label ? <Text x={label.at[0]} y={label.at[1]} attach="ne" attachDistance={8} color={color}>{label.text}</Text> : null}
            </g>
          }
          const label = curveLabelAt(curve, liveBounds.x, safe)
          return <g key={`${curve.expression}-${index}`}>
            <Plot.OfX y={(x: number) => curveAt(curve, x, safe)} domain={liveBounds.x} color={color} minSamplingDepth={MIN_SAMPLING_DEPTH} maxSamplingDepth={MAX_SAMPLING_DEPTH} />
            {label ? <Text x={label.at[0]} y={label.at[1]} attach="ne" attachDistance={8} color={color}>{label.text}</Text> : null}
          </g>
        })}
        {vectors.map((vector, index) => <g key={`vector-${index}`}>
          <Vector tail={vector.from} tip={vector.to} color={curveColor(index)} />
          {typeof vector.label === 'string' && vector.label !== '' ? <Text x={(vector.from[0] + vector.to[0]) / 2} y={(vector.from[1] + vector.to[1]) / 2} attach="ne" attachDistance={8} color={curveColor(index)}>{vector.label}</Text> : null}
        </g>)}
        {points.map(item => editable
          ? <EditableMathPoint key={item.spec.id} point={item.spec} lookup={safe} setInput={setInput} t={t} />
          : <Point key={item.spec.id} x={item.x} y={item.y} color={POINT_COLOR} />)}
      </Mafs>
    </div>
    {readouts.length > 0 ? <div className="dvui-math-readout" role="status" aria-live="polite" aria-label={t('Point values')}>
      {throttledReadouts.map(item => {
        const [xText, yText] = item.coords.split(',')
        return <span key={item.id}><i style={{ background: POINT_COLOR }} />{item.label} ({xText}, {yText})</span>
      })}
    </div> : null}
    {editable && points.length > 0 ? <div className="dvui-math-steppers" role="group" aria-label={t('Point controls')}>
      {points.map(item => {
        const label = item.spec.label || item.spec.id
        return <div key={item.spec.id} className="dvui-math-stepper">
          <span className="dvui-math-stepper-label">{label}</span>
          {item.spec.constrain !== 'vertical' ? <>
            <button type="button" className="dvui-viewport-btn" aria-label={t('Move {label} left', { label })} onClick={() => stepPoint(item, -1, 0)}>←</button>
            <button type="button" className="dvui-viewport-btn" aria-label={t('Move {label} right', { label })} onClick={() => stepPoint(item, 1, 0)}>→</button>
          </> : null}
          {item.spec.constrain !== 'horizontal' ? <>
            <button type="button" className="dvui-viewport-btn" aria-label={t('Move {label} down', { label })} onClick={() => stepPoint(item, 0, -1)}>↓</button>
            <button type="button" className="dvui-viewport-btn" aria-label={t('Move {label} up', { label })} onClick={() => stepPoint(item, 0, 1)}>↑</button>
          </> : null}
        </div>
      })}
    </div> : null}
    {typeof node.caption === 'string' && node.caption !== '' ? <figcaption className="dvui-caption">{node.caption}</figcaption> : null}
  </figure>
}

function formatCoordinate(value: number): string {
  return Number.isFinite(value) ? String(Number(value.toPrecision(6))) : '—'
}
