// Chart layout and interaction adapted from deep-view/src/react/chart.js (Apache-2.0).
// SVG is responsive, keyboard navigable, and uses the plugin's scoped --dvui-chart-* palette.
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import { asText, resolve } from './core/index.js'
import type { ViewNode } from './contracts.ts'
import { AskButton } from './ask.tsx'
import type { AskHandler, FollowupElement } from './followup.ts'
import { english, type ViewT } from './ui.tsx'

export const PALETTE_FALLBACKS = ['#3b82f6', '#10b981', '#8b5cf6', '#f59e0b', '#06b6d4', '#ec4899', '#84cc16', '#d946ef'] as const
export const PALETTE = PALETTE_FALLBACKS.map((hex, index) => `var(--dvui-chart-${index + 1}, ${hex})`)
const colorAt = (index: number) => PALETTE[index % PALETTE.length]
const TICK = 11
const LABEL = 12
const textWidth = (text: unknown, size: number) => [...String(text)].reduce((sum, char) => sum + (char.charCodeAt(0) > 0x2e80 ? size : size * 0.58), 0)
const fit = (text: unknown, room: number, size: number) => {
  if (textWidth(text, size) <= room) return String(text)
  let out = ''
  for (const char of String(text)) {
    if (textWidth(`${out}${char}…`, size) > room) break
    out += char
  }
  return out === '' ? '' : `${out}…`
}
export function formatNumber(value: number) {
  if (!Number.isFinite(value)) return asText(value)
  const abs = Math.abs(value)
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : 2
  return Number(value.toFixed(digits)).toLocaleString('en-US', { maximumFractionDigits: digits })
}
const withUnit = (value: number, unit: string) => unit ? (unit === '%' ? `${formatNumber(value)}%` : `${formatNumber(value)} ${unit}`) : formatNumber(value)

export function niceTicks(low: number, high: number) {
  let lo = low
  let hi = high
  if (lo === hi) { lo = Math.min(0, lo); hi = hi === 0 ? 1 : Math.max(0, hi) }
  if (lo === hi) hi = lo + 1
  const raw = (hi - lo) / 4
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(scale => scale * magnitude).find(candidate => candidate >= raw)!
  const start = Math.floor(lo / step + 1e-9) * step
  const end = Math.ceil(hi / step - 1e-9) * step
  const ticks = []
  for (let value = start; value <= end + step / 2; value += step) ticks.push(Number(value.toPrecision(12)))
  return ticks
}

export type ChartSeries = { name: string; color: string; values: number[]; type: 'bar' | 'line' }
export type ChartAnnotation = { label: string; value?: number; category?: string }
export type ChartBox = { label: string; min: number; q1: number; median: number; q3: number; max: number }
export type ChartLink = { source: string; target: string; value: number }
export type ChartTask = { label: string; start: string; end: string; detail: string; tone: string }
export type ChartData = { kind: string; categories: string[]; series: ChartSeries[]; unit: string; boxes: ChartBox[]; links: ChartLink[]; tasks: ChartTask[]; stacked: boolean; target?: number; annotations: ChartAnnotation[] }
const BOX_FIELDS = ['min', 'q1', 'median', 'q3', 'max'] as const
export function chartData(node: ViewNode, lookup: (name: string) => unknown): ChartData {
  const categories = (Array.isArray(node.categories) ? node.categories : []).map(asText)
  const series = (Array.isArray(node.series) ? node.series : []).map((item, index) => ({
    name: typeof item?.name === 'string' ? item.name : '', color: colorAt(index),
    // A series declared as a line rides over the bars: a combo chart.
    type: item?.type === 'line' ? 'line' as const : 'bar' as const,
    values: categories.map((_, at) => {
      const value = Number(resolve(Array.isArray(item?.values) ? item.values[at] : undefined, lookup, 0))
      return Number.isFinite(value) ? value : 0
    }),
  }))
  const finiteOrZero = (raw: unknown) => { const n = Number(raw); return Number.isFinite(n) ? n : 0 }
  const boxes = (Array.isArray(node.boxes) ? node.boxes : []).map(box => ({
    label: asText(box?.label),
    min: finiteOrZero(box?.min), q1: finiteOrZero(box?.q1), median: finiteOrZero(box?.median), q3: finiteOrZero(box?.q3), max: finiteOrZero(box?.max),
  }))
  const annotations = (Array.isArray(node.annotations) ? node.annotations : []).map(item => ({
    label: asText(item?.label),
    value: typeof item?.value === 'number' && Number.isFinite(item.value) ? item.value : undefined,
    category: item?.category === undefined ? undefined : asText(item.category),
  }))
  const links = (Array.isArray(node.links) ? node.links : []).map(link => ({
    source: asText(link?.source), target: asText(link?.target), value: finiteOrZero(link?.value),
  }))
  const tasks = (Array.isArray(node.tasks) ? node.tasks : []).map(task => ({
    label: asText(task?.label), start: asText(task?.start), end: asText(task?.end),
    detail: typeof task?.detail === 'string' ? task.detail : '', tone: typeof task?.tone === 'string' ? task.tone : 'accent',
  }))
  return {
    kind: node.kind ?? 'bar', categories, series, unit: typeof node.unit === 'string' ? node.unit : '', boxes, links, tasks,
    stacked: node.stacked === true,
    target: typeof node.target === 'number' && Number.isFinite(node.target) ? node.target : undefined,
    annotations,
  }
}
const isoMs = (iso: string) => { const [year, month, day] = iso.split('-').map(Number); return Date.UTC(year || 1970, (month || 1) - 1, day || 1) }
const msIso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const TONE_FILL: Record<string, string> = {
  neutral: 'var(--dvui-neutral-fg)', accent: 'var(--dvui-accent-fg)', success: 'var(--dvui-good-fg)', warn: 'var(--dvui-warn-fg)', bad: 'var(--dvui-bad-fg)',
}
const toneFill = (tone: string) => TONE_FILL[tone] ?? 'var(--dvui-accent-fg)'
const csvCell = (value: string) => /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
/** The chart as a header row plus its data rows; every copy path reads this. */
function chartCells({ categories, series, unit, kind, boxes, links, tasks }: ChartData, t: ViewT): string[][] {
  if (kind === 'sankey') {
    return [[t('source'), t('target'), t('value')], ...links.map(link => [link.source, link.target, String(link.value)])]
  }
  if (kind === 'gantt') {
    return [[t('label'), t('start'), t('end'), t('detail')], ...tasks.map(task => [task.label, task.start, task.end, task.detail])]
  }
  if (kind === 'boxplot') {
    return [['', ...BOX_FIELDS], ...boxes.map(box => [box.label, ...BOX_FIELDS.map(field => String(box[field]))])]
  }
  const head = ['', ...series.map((item, index) => item.name || (series.length === 1 ? unit || t('Value') : `${t('Series')} ${index + 1}`))]
  const rows = categories.map((label, at) => [label, ...series.map(item => String(item.values[at]))])
  return [head, ...rows]
}
export function chartCsv(data: ChartData, t: ViewT = english) {
  return chartCells(data, t).map(row => row.map(cell => csvCell(String(cell))).join(',')).join('\n')
}
const mdCell = (value: string) => value.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
/** The same data as a GitHub-flavoured Markdown table, for copying a card as a table. */
export function chartMarkdown(data: ChartData, t: ViewT = english) {
  const [head, ...rows] = chartCells(data, t)
  const line = (cells: string[]) => '| ' + cells.map(cell => mdCell(String(cell))).join(' | ') + ' |'
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n')
}

type Point = { x: number; y: number }
type Hit = { x: number; y: number; w: number; h: number }
type Drawn = { parts: React.ReactNode[]; height: number; points: Point[]; hits: Hit[]; size?: number; values?: number[]; total?: number }
function valueAxis(values: number[], zero: boolean) {
  const finite = values.length > 0 ? values : [0]
  const low = Math.min(...finite)
  const high = Math.max(...finite)
  if (zero) return niceTicks(Math.min(0, low), Math.max(0, high))
  const pad = (high - low) * 0.1 || Math.abs(high) * 0.1 || 1
  return niceTicks(low - pad, high + pad)
}
// A funnel stage is a centred bar that narrows downward; labels and values sit
// in their own gutters so no text is drawn over a fill.
function funnel({ categories, series, unit }: ChartData, width: number, active: number | null): Drawn {
  const values = (series[0]?.values ?? []).map(value => Math.max(0, value))
  const max = Math.max(...values, 1)
  const labelW = Math.min(width * 0.34, Math.ceil(Math.max(...categories.map(label => textWidth(label, LABEL)), 0)) + 12)
  const valueW = Math.ceil(Math.max(...values.map(value => textWidth(withUnit(value, unit), LABEL)), 0)) + 14
  const top = 6
  const rowH = 26
  const gap = 8
  const height = top + categories.length * (rowH + gap) + 4
  const plotW = Math.max(40, width - labelW - valueW)
  const parts: React.ReactNode[] = []
  const points: Point[] = []
  const hits: Hit[] = []
  categories.forEach((label, at) => {
    const value = values[at] ?? 0
    const wide = Math.max(2, (value / max) * plotW)
    const narrow = wide * 0.86
    const y = top + at * (rowH + gap)
    const xTop = labelW + (plotW - wide) / 2
    const xBottom = labelW + (plotW - narrow) / 2
    parts.push(<text key={`fl${at}`} className="dvui-chart-label" x={labelW - 10} y={y + rowH / 2 + 4} textAnchor="end">{fit(label, labelW - 12, LABEL)}</text>)
    parts.push(<path key={`f${at}`} className="dvui-chart-mark" data-dim={active !== null && active !== at ? '' : undefined} d={`M${xTop},${y}h${wide}L${xBottom + narrow},${y + rowH}h${-narrow}z`} style={{ fill: colorAt(at) }} />)
    parts.push(<text key={`fv${at}`} className="dvui-chart-value" x={labelW + plotW + 8} y={y + rowH / 2 + 4}>{withUnit(value, unit)}</text>)
    points.push({ x: labelW + plotW / 2, y: y + rowH / 2 })
    hits.push({ x: 0, y, w: width, h: rowH })
  })
  return { parts, height, points, hits, values, total: values.reduce((sum, value) => sum + value, 0) }
}

// Each category is a delta: the bar runs from the running total before it to the
// total after it, and a dashed connector carries the level into the next bar.
function waterfall(data: ChartData, width: number, active: number | null): Drawn {
  const { categories, series, unit, target, annotations } = data
  const deltas = series[0]?.values ?? []
  const from: number[] = []
  const running: number[] = []
  let at = 0
  for (const delta of deltas) { from.push(at); at += delta; running.push(at) }
  // A target line or an annotation has to be on the chart to mean anything, so
  // both join the levels the ticks are built from.
  const levels = [0, ...from, ...running, ...(target === undefined ? [] : [target])]
  for (const annotation of annotations) if (annotation.value !== undefined) levels.push(annotation.value)
  const ticks = niceTicks(Math.min(...levels), Math.max(...levels))
  const lo = ticks[0]
  const hi = ticks.at(-1)!
  const left = Math.ceil(Math.max(...ticks.map(tick => textWidth(withUnit(tick, unit), TICK)), 0)) + 12
  const top = 12
  const height = 216
  const bottom = 28
  const plot = { x: left, y: top, w: Math.max(40, width - left - 6), h: height - top - bottom }
  const y = (value: number) => plot.y + plot.h - ((value - lo) / (hi - lo)) * plot.h
  const band = plot.w / Math.max(1, categories.length)
  const barW = Math.max(2, Math.min(band * 0.6, 56))
  const parts: React.ReactNode[] = []
  for (const tick of ticks) {
    parts.push(<line key={`g${tick}`} className="dvui-chart-grid" x1={plot.x} x2={plot.x + plot.w} y1={y(tick)} y2={y(tick)} />)
    parts.push(<text key={`t${tick}`} className="dvui-chart-tick" x={plot.x - 8} y={y(tick) + 4} textAnchor="end">{withUnit(tick, unit)}</text>)
  }
  const points: Point[] = []
  const hits: Hit[] = []
  categories.forEach((label, index) => {
    const start = from[index] ?? 0
    const end = running[index] ?? 0
    const cx = plot.x + band * index + band / 2
    const x = cx - barW / 2
    const tall = Math.max(1, Math.abs(y(end) - y(start)))
    parts.push(<rect key={`w${index}`} className="dvui-chart-mark" data-dim={active !== null && active !== index ? '' : undefined} x={x} y={Math.min(y(start), y(end))} width={barW} height={tall} rx={Math.min(4, barW / 2, tall)} style={{ fill: end >= start ? 'var(--dvui-good-fg)' : 'var(--dvui-bad-fg)' }} />)
    if (index < categories.length - 1) parts.push(<line key={`c${index}`} className="dvui-chart-guide" x1={x + barW} x2={cx + band - barW / 2} y1={y(end)} y2={y(end)} />)
    parts.push(<text key={`wl${index}`} className="dvui-chart-label" x={cx} y={height - 8} textAnchor="middle">{fit(label, band - 4, LABEL)}</text>)
    points.push({ x: cx, y: y(Math.max(start, end)) })
    hits.push({ x: plot.x + band * index, y: plot.y, w: band, h: plot.h })
  })
  if (target !== undefined) {
    parts.push(<line key="target" className="dvui-chart-target" x1={plot.x} x2={plot.x + plot.w} y1={y(target)} y2={y(target)} />)
    parts.push(<text key="target-label" className="dvui-chart-annotation" x={plot.x + plot.w} y={y(target) - 5} textAnchor="end">{fit(withUnit(target, unit), plot.w, TICK)}</text>)
  }
  annotations.forEach((annotation, index) => {
    const at = annotation.category === undefined ? -1 : categories.indexOf(annotation.category)
    const ax = at >= 0 ? plot.x + band * at + band / 2 : plot.x + plot.w / 2
    const value = annotation.value ?? hi
    parts.push(<circle key={`an${index}`} className="dvui-chart-annotation-dot" cx={ax} cy={y(value)} r={3.5} />)
    const room = plot.x + plot.w - (ax + 7)
    const flip = room < 40
    parts.push(<text key={`at${index}`} className="dvui-chart-annotation" x={flip ? ax - 7 : ax + 7} y={y(value) - 6} textAnchor={flip ? 'end' : undefined}>{fit(annotation.label, Math.max(40, flip ? ax - 7 - plot.x : room), TICK)}</text>)
  })
  return { parts, height, points, hits, values: deltas, total: running.at(-1) ?? 0 }
}

// Whiskers, a box from q1 to q3 and a median line, one column per declared box.
/** Box-plot ticks follow the data; 0 joins them only when the boxes span it. */
export function boxplotTicks(numbers: number[]): number[] {
  if (numbers.length === 0) return niceTicks(0, 1)
  const low = Math.min(...numbers)
  const high = Math.max(...numbers)
  if (low < 0 && high > 0) return niceTicks(Math.min(0, low), Math.max(0, high))
  const pad = (high - low) * 0.1 || Math.abs(high) * 0.1 || 1
  return niceTicks(low - pad, high + pad)
}

function boxplot({ boxes, unit }: ChartData, width: number, active: number | null): Drawn {
  const numbers = boxes.flatMap(box => [box.min, box.q1, box.median, box.q3, box.max])
  const ticks = boxplotTicks(numbers)
  const lo = ticks[0]
  const hi = ticks.at(-1)!
  const left = Math.ceil(Math.max(...ticks.map(tick => textWidth(withUnit(tick, unit), TICK)), 0)) + 12
  const top = 12
  const height = 216
  const bottom = 28
  const plot = { x: left, y: top, w: Math.max(40, width - left - 6), h: height - top - bottom }
  const y = (value: number) => plot.y + plot.h - ((value - lo) / (hi - lo)) * plot.h
  const band = plot.w / Math.max(1, boxes.length)
  const boxW = Math.max(6, Math.min(band * 0.5, 64))
  const parts: React.ReactNode[] = []
  for (const tick of ticks) {
    parts.push(<line key={`g${tick}`} className="dvui-chart-grid" x1={plot.x} x2={plot.x + plot.w} y1={y(tick)} y2={y(tick)} />)
    parts.push(<text key={`t${tick}`} className="dvui-chart-tick" x={plot.x - 8} y={y(tick) + 4} textAnchor="end">{withUnit(tick, unit)}</text>)
  }
  const points: Point[] = []
  const hits: Hit[] = []
  boxes.forEach((box, index) => {
    const cx = plot.x + band * index + band / 2
    const x = cx - boxW / 2
    const cap = boxW * 0.25
    parts.push(<line key={`w${index}`} className="dvui-chart-guide" x1={cx} x2={cx} y1={y(box.min)} y2={y(box.max)} />)
    parts.push(<line key={`lo${index}`} className="dvui-chart-guide" x1={x + cap} x2={x + boxW - cap} y1={y(box.min)} y2={y(box.min)} />)
    parts.push(<line key={`hi${index}`} className="dvui-chart-guide" x1={x + cap} x2={x + boxW - cap} y1={y(box.max)} y2={y(box.max)} />)
    parts.push(<rect key={`b${index}`} className="dvui-chart-mark" data-dim={active !== null && active !== index ? '' : undefined} x={x} y={y(box.q3)} width={boxW} height={Math.max(1, y(box.q1) - y(box.q3))} rx={3} style={{ fill: colorAt(index) }} />)
    parts.push(<line key={`m${index}`} className="dvui-chart-line" pathLength={1} x1={x} x2={x + boxW} y1={y(box.median)} y2={y(box.median)} style={{ stroke: 'var(--dsw-alias-bg-base)' }} />)
    parts.push(<text key={`l${index}`} className="dvui-chart-label" x={cx} y={height - 8} textAnchor="middle">{fit(box.label, band - 4, LABEL)}</text>)
    points.push({ x: cx, y: y(box.median) })
    hits.push({ x: plot.x + band * index, y: plot.y, w: band, h: plot.h })
  })
  return { parts, height, points, hits }
}
function columns(data: ChartData, width: number, active: number | null, shown: boolean[], gradientId = 'dvui-area'): Drawn {
  const { categories, series, unit, kind, stacked, target, annotations } = data
  const visible = series.filter((_, index) => shown[index])
  // A series declared as a line rides over the bars instead of stacking into
  // them, so it contributes neither a segment nor a total.
  const barSeries = visible.filter(item => item.type !== 'line')
  const lineSeries = visible.filter(item => item.type === 'line')
  // A stacked bar or area reaches the sum of its stacked series, and a target
  // line or an annotation has to be on the chart to mean anything. The axis
  // covers every position actually drawn: with mixed signs a positive and a
  // negative stack peak past the algebraic total, and an area layer peaks on
  // its way to that total.
  const stackedKind = stacked && (kind === 'bar' || kind === 'area')
  const extents = [...visible.flatMap(item => item.values), ...(target === undefined ? [] : [target])]
  for (const annotation of annotations) if (annotation.value !== undefined) extents.push(annotation.value)
  const stacks = categories.map(() => ({ positive: 0, negative: 0, peak: 0 }))
  if (stackedKind) {
    for (const item of barSeries) {
      item.values.forEach((value, at) => {
        if (kind === 'area') {
          stacks[at].peak += value
          extents.push(stacks[at].peak)
        } else if (value >= 0) {
          stacks[at].positive += value
          extents.push(stacks[at].positive)
        } else {
          stacks[at].negative += value
          extents.push(stacks[at].negative)
        }
      })
    }
  }
  const ticks = valueAxis(extents, kind !== 'line')
  const lo = ticks[0]
  const hi = ticks.at(-1)!
  const left = Math.ceil(Math.max(...ticks.map(tick => textWidth(withUnit(tick, unit), TICK)))) + 12
  const top = 12
  const height = 216
  const bottom = 28
  const plot = { x: left, y: top, w: Math.max(40, width - left - 6), h: height - top - bottom }
  const y = (value: number) => plot.y + plot.h - ((value - lo) / (hi - lo)) * plot.h
  const band = plot.w / Math.max(1, categories.length)
  const xs = categories.map((_, at) => plot.x + band * at + band / 2)
  const parts: React.ReactNode[] = []
  for (const tick of ticks) {
    parts.push(<line key={`g${tick}`} className="dvui-chart-grid" x1={plot.x} x2={plot.x + plot.w} y1={y(tick)} y2={y(tick)} />)
    parts.push(<text key={`t${tick}`} className="dvui-chart-tick" x={plot.x - 8} y={y(tick) + 4} textAnchor="end">{withUnit(tick, unit)}</text>)
  }
  const points: Point[] = []
  categories.forEach((label, at) => {
    const cx = xs[at]
    parts.push(<text key={`c${at}`} className="dvui-chart-label" x={cx} y={height - 8} textAnchor="middle">{fit(label, band - 4, LABEL)}</text>)
    // The tooltip rides on the top of what is drawn: for a stack that is the
    // stacked top, not the largest single value inside it.
    const top = stackedKind
      ? Math.max(0, stacks[at].positive, stacks[at].peak, ...visible.map(item => item.values[at]), lo)
      : Math.max(...visible.map(item => item.values[at]), lo)
    points.push({ x: cx, y: y(top) })
  })
  if (kind === 'histogram') {
    // Bins touch: a histogram has no gap between adjacent bins.
    const zero = y(Math.max(lo, Math.min(0, hi)))
    categories.forEach((_, at) => visible.forEach((item, row) => {
      const value = item.values[at]
      parts.push(<rect key={`h${at}-${row}`} className="dvui-chart-mark" data-dim={active !== null && active !== at ? '' : undefined} x={plot.x + band * at} y={Math.min(y(value), zero)} width={band} height={Math.max(1, Math.abs(y(value) - zero))} style={{ fill: item.color }} />)
    }))
  } else if (kind === 'bar' && stacked) {
    // One column per category, one segment per stacked series, positives and
    // negatives stacking away from zero on their own side. A line series is
    // left out of the stack and drawn over it below.
    const group = Math.min(band * 0.68, 44)
    categories.forEach((_, at) => {
      let positive = 0
      let negative = 0
      barSeries.forEach((item, row) => {
        const value = item.values[at]
        const from = value >= 0 ? positive : negative
        const to = from + value
        if (value >= 0) positive = to
        else negative = to
        parts.push(<rect key={`s${at}-${row}`} className="dvui-chart-mark" data-dim={active !== null && active !== at ? '' : undefined} x={plot.x + band * at + (band - group) / 2} y={Math.min(y(from), y(to))} width={group} height={Math.max(1, Math.abs(y(to) - y(from)))} style={{ fill: item.color }} />)
      })
    })
  } else if (kind === 'bar') {
    const bars = barSeries
    const group = Math.min(band * 0.68, bars.length * 44)
    const gap = bars.length > 1 ? 3 : 0
    const barW = Math.max(2, (group - gap * (bars.length - 1)) / Math.max(1, bars.length))
    const zero = y(Math.max(lo, Math.min(0, hi)))
    categories.forEach((_, at) => bars.forEach((item, row) => {
      const value = item.values[at]
      const x = plot.x + band * at + (band - group) / 2 + row * (barW + gap)
      const top2 = Math.min(y(value), zero)
      const tall = Math.max(1, Math.abs(y(value) - zero))
      const r = Math.min(5, barW / 2, tall)
      const d = value >= 0
        ? `M${x},${top2 + tall}V${top2 + r}q0,-${r} ${r},-${r}h${barW - 2 * r}q${r},0 ${r},${r}V${top2 + tall}z`
        : `M${x},${top2}V${top2 + tall - r}q0,${r} ${r},${r}h${barW - 2 * r}q${r},0 ${r},-${r}V${top2}z`
      parts.push(<path key={`b${at}-${row}`} className="dvui-chart-mark" data-dim={active !== null && active !== at ? '' : undefined} d={d} style={{ fill: item.color }} />)
    }))
    // A series declared as a line rides over the bars: a combo chart.
    lineSeries.forEach((item, row) => {
      const line = item.values.map((value, at) => `${at === 0 ? 'M' : 'L'}${xs[at]},${y(value)}`).join('')
      parts.push(<path key={`cl${row}`} className="dvui-chart-line" d={line} pathLength={1} style={{ stroke: item.color }} />)
      item.values.forEach((value, at) => parts.push(<circle key={`cp${row}-${at}`} className="dvui-chart-dot" cx={xs[at]} cy={y(value)} r={active === at ? 4.5 : 3} style={{ fill: item.color }} />))
    })
    if (active !== null) parts.unshift(<line key="guide" className="dvui-chart-guide" x1={xs[active]} x2={xs[active]} y1={plot.y} y2={plot.y + plot.h} />)
  } else {
    const running = categories.map(() => 0)
    const base = y(Math.max(lo, Math.min(0, hi)))
    visible.forEach((item, row) => {
      // Only the series that stack move up the running total; a line series
      // keeps its own values and simply rides over the stack.
      const stacksUp = stackedKind && item.type !== 'line'
      const values = stacksUp ? item.values.map((value, at) => running[at] + value) : item.values
      const line = values.map((value, at) => `${at === 0 ? 'M' : 'L'}${xs[at]},${y(value)}`).join('')
      if (kind === 'area') {
        const id = `${gradientId}-area-${row}`
        parts.push(<linearGradient key={`area-grad-${row}`} id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={item.color} stopOpacity={0.32} /><stop offset="100%" stopColor={item.color} stopOpacity={0} /></linearGradient>)
        // A stacked layer fills the band between its own line and the layer
        // below it, so the layers stay readable instead of painting over each
        // other all the way down to the zero baseline.
        const floor = stacksUp
          ? `L${running.map((value, at) => `${xs[at]},${y(value)}`).reverse().join('L')}z`
          : `L${xs.at(-1)},${base}L${xs[0]},${base}z`
        parts.push(<path key={`a${row}`} className="dvui-chart-area" d={`${line}${floor}`} style={{ fill: `url(#${id})` }} />)
      }
      parts.push(<path key={`l${row}`} className="dvui-chart-line" d={line} pathLength={1} style={{ stroke: item.color }} />)
      values.forEach((value, at) => parts.push(<circle key={`p${row}-${at}`} className="dvui-chart-dot" cx={xs[at]} cy={y(value)} r={active === at ? 4.5 : 3} style={{ fill: item.color }} />))
      if (stacksUp) item.values.forEach((value, at) => { running[at] += value })
    })
    if (active !== null) parts.unshift(<line key="guide" className="dvui-chart-guide" x1={xs[active]} x2={xs[active]} y1={plot.y} y2={plot.y + plot.h} />)
  }
  // The combo lines of a stacked bar chart keep their own values.
  if (kind === 'bar' && stacked) {
    lineSeries.forEach((item, row) => {
      const line = item.values.map((value, at) => `${at === 0 ? 'M' : 'L'}${xs[at]},${y(value)}`).join('')
      parts.push(<path key={`cl${row}`} className="dvui-chart-line" d={line} pathLength={1} style={{ stroke: item.color }} />)
      item.values.forEach((value, at) => parts.push(<circle key={`cp${row}-${at}`} className="dvui-chart-dot" cx={xs[at]} cy={y(value)} r={active === at ? 4.5 : 3} style={{ fill: item.color }} />))
    })
  }
  if (target !== undefined) {
    parts.push(<line key="target" className="dvui-chart-target" x1={plot.x} x2={plot.x + plot.w} y1={y(target)} y2={y(target)} />)
    parts.push(<text key="target-label" className="dvui-chart-annotation" x={plot.x + plot.w} y={y(target) - 5} textAnchor="end">{fit(withUnit(target, unit), plot.w, TICK)}</text>)
  }
  annotations.forEach((annotation, index) => {
    const at = annotation.category === undefined ? -1 : categories.indexOf(annotation.category)
    const x = at >= 0 ? xs[at] : plot.x + plot.w / 2
    const value = annotation.value ?? hi
    parts.push(<circle key={`an${index}`} className="dvui-chart-annotation-dot" cx={x} cy={y(value)} r={3.5} />)
    // Only the room that is actually left on the right is usable; near the
    // edge the label flips to the left of the dot instead of leaving the SVG.
    const room = plot.x + plot.w - (x + 7)
    const flip = room < 40
    parts.push(<text key={`at${index}`} className="dvui-chart-annotation" x={flip ? x - 7 : x + 7} y={y(value) - 6} textAnchor={flip ? 'end' : undefined}>{fit(annotation.label, Math.max(40, flip ? x - 7 - plot.x : room), TICK)}</text>)
  })
  return { parts, height, points, hits: categories.map((_, at) => ({ x: plot.x + band * at, y: plot.y, w: band, h: plot.h })) }
}
function rows(data: ChartData, width: number, active: number | null, shown: boolean[]): Drawn {
  const { categories, series, unit, stacked, target, annotations } = data
  const visible = series.filter((_, index) => shown[index])
  // A series declared as a line rides over the bars instead of stacking into
  // them, so it contributes neither a segment nor a total.
  const barSeries = visible.filter(item => item.type !== 'line')
  const lineSeries = visible.filter(item => item.type === 'line')
  // Positives and negatives stack away from zero on their own side, exactly as
  // the vertical stacked columns do, so the axis has to cover both running sums
  // rather than the algebraic total.
  const stack = categories.map(() => ({ positive: 0, negative: 0 }))
  const segments: { from: number; to: number }[][] = categories.map(() => [])
  const extents = [...visible.flatMap(item => item.values), ...(target === undefined ? [] : [target])]
  for (const annotation of annotations) if (annotation.value !== undefined) extents.push(annotation.value)
  if (stacked) {
    barSeries.forEach(item => item.values.forEach((value, at) => {
      const from = value >= 0 ? stack[at].positive : stack[at].negative
      const to = from + value
      if (value >= 0) stack[at].positive = to
      else stack[at].negative = to
      segments[at].push({ from, to })
      extents.push(to)
    }))
  }
  const ticks = valueAxis(extents, true)
  const lo = ticks[0]
  const hi = ticks.at(-1)!
  const labelW = Math.min(width * 0.38, Math.ceil(Math.max(...categories.map(label => textWidth(label, LABEL)), 0)) + 12)
  const valueW = Math.ceil(Math.max(...extents.map(value => textWidth(withUnit(value, unit), LABEL)), 0)) + 14
  const barH = 18
  const rowH = stacked || barSeries.length === 0 ? 12 + barH : 12 + barSeries.length * barH + (barSeries.length - 1) * 3
  const top = 6
  const height = top + rowH * categories.length + 26
  const plot = { x: labelW, y: top, w: Math.max(40, width - labelW - valueW), h: rowH * categories.length }
  const x = (value: number) => plot.x + ((value - lo) / (hi - lo)) * plot.w
  const parts: React.ReactNode[] = []
  for (const tick of ticks) {
    parts.push(<line key={`g${tick}`} className="dvui-chart-grid" x1={x(tick)} x2={x(tick)} y1={plot.y} y2={plot.y + plot.h} />)
    parts.push(<text key={`t${tick}`} className="dvui-chart-tick" x={x(tick)} y={height - 6} textAnchor="middle">{withUnit(tick, unit)}</text>)
  }
  const points: Point[] = []
  const zero = x(Math.max(lo, Math.min(0, hi)))
  const mid = (at: number) => plot.y + rowH * at + 6 + (rowH - 12) / 2 + 2
  categories.forEach((label, at) => {
    const rowY = plot.y + rowH * at + 6
    parts.push(<text key={`c${at}`} className="dvui-chart-label" x={labelW - 10} y={rowY + (rowH - 12) / 2 + 4} textAnchor="end">{fit(label, labelW - 12, LABEL)}</text>)
    if (stacked) {
      // One bar per category, one segment per stacked series, labelled with the
      // total. The segments butt together, so they carry no corner radius.
      const by = rowY + (rowH - 12 - barH) / 2
      segments[at].forEach((segment, row) => {
        const from = x(segment.from)
        const to = x(segment.to)
        const left = Math.min(from, to)
        const long = Math.max(1, Math.abs(to - from))
        parts.push(<rect key={`sb${at}-${row}`} className="dvui-chart-mark" data-dim={active !== null && active !== at ? '' : undefined} x={left} y={by} width={long} height={barH} style={{ fill: barSeries[row].color }} />)
      })
      // The total sits outside the bar, on the side the bar ends on.
      const total = stack[at].positive + stack[at].negative
      const forward = total >= 0
      const end = x(forward ? stack[at].positive : stack[at].negative)
      parts.push(<text key={`sv${at}`} className="dvui-chart-value" x={forward ? end + 6 : end - 6} y={by + barH - 4} textAnchor={forward ? undefined : 'end'}>{withUnit(total, unit)}</text>)
    } else {
      barSeries.forEach((item, row) => {
        const value = item.values[at]
        const by = rowY + row * (barH + 3)
        const left = Math.min(x(value), zero)
        const long = Math.max(1, Math.abs(x(value) - zero))
        parts.push(<rect key={`b${at}-${row}`} className="dvui-chart-mark" data-dim={active !== null && active !== at ? '' : undefined} x={left} y={by} width={long} height={barH} rx={Math.min(5, long / 2)} style={{ fill: item.color }} />)
        parts.push(<text key={`v${at}-${row}`} className="dvui-chart-value" x={left + long + 6} y={by + barH - 4}>{withUnit(value, unit)}</text>)
      })
    }
    points.push({ x: Math.max(...visible.map(item => x(item.values[at])), zero, stacked ? x(stack[at].positive) : -Infinity), y: rowY })
  })
  // A series declared as a line rides over the bars: a combo chart.
  lineSeries.forEach((item, row) => {
    const line = item.values.map((value, at) => `${at === 0 ? 'M' : 'L'}${x(value)},${mid(at)}`).join('')
    parts.push(<path key={`hl${row}`} className="dvui-chart-line" d={line} pathLength={1} style={{ stroke: item.color }} />)
    item.values.forEach((value, at) => parts.push(<circle key={`hp${row}-${at}`} className="dvui-chart-dot" cx={x(value)} cy={mid(at)} r={active === at ? 4.5 : 3} style={{ fill: item.color }} />))
  })
  if (target !== undefined) {
    parts.push(<line key="target" className="dvui-chart-target" x1={x(target)} x2={x(target)} y1={plot.y} y2={plot.y + plot.h} />)
    parts.push(<text key="target-label" className="dvui-chart-annotation" x={x(target)} y={plot.y - 2} textAnchor="middle">{fit(withUnit(target, unit), plot.w, TICK)}</text>)
  }
  annotations.forEach((annotation, index) => {
    const at = annotation.category === undefined ? -1 : categories.indexOf(annotation.category)
    const cy = at >= 0 ? mid(at) : plot.y + plot.h / 2
    const value = annotation.value ?? hi
    const ax = x(value)
    parts.push(<circle key={`an${index}`} className="dvui-chart-annotation-dot" cx={ax} cy={cy} r={3.5} />)
    const room = plot.x + plot.w - (ax + 7)
    const flip = room < 40
    parts.push(<text key={`at${index}`} className="dvui-chart-annotation" x={flip ? ax - 7 : ax + 7} y={cy - 6} textAnchor={flip ? 'end' : undefined}>{fit(annotation.label, Math.max(40, flip ? ax - 7 - plot.x : room), TICK)}</text>)
  })
  return { parts, height, points, hits: categories.map((_, at) => ({ x: 0, y: plot.y + rowH * at, w: width, h: rowH })) }
}
// A sparkline is the shape of a series and nothing else: no axes, no labels, no
// hover targets, so it can sit inside a metric tile or a table cell.
export function sparkline({ categories, series }: ChartData, width: number): Drawn {
  const values = series.flatMap(item => item.values)
  // A sparkline shows the shape of a series and nothing else, so the range
  // follows the data: zero joins it only when the series itself spans zero.
  const numbers = values.length > 0 ? values : [0]
  const low = Math.min(...numbers)
  const high = Math.max(...numbers)
  const spansZero = low < 0 && high > 0
  const room = (high - low) * 0.1 || Math.abs(high) * 0.1 || 1
  const lo = spansZero ? Math.min(0, low) : low - room
  const hi = spansZero ? Math.max(0, high) : high + room
  const span = hi - lo || 1
  const height = 44
  const pad = 4
  const plot = { x: pad, y: pad, w: Math.max(20, width - pad * 2), h: height - pad * 2 }
  const count = categories.length
  const xs = categories.map((_, at) => count <= 1 ? plot.x + plot.w / 2 : plot.x + (plot.w * at) / (count - 1))
  const y = (value: number) => plot.y + plot.h - ((value - lo) / span) * plot.h
  const parts: React.ReactNode[] = []
  series.forEach((item, row) => {
    const line = item.values.map((value, at) => `${at === 0 ? 'M' : 'L'}${xs[at]},${y(value)}`).join('')
    parts.push(<path key={`sl${row}`} className="dvui-chart-line" d={line} pathLength={1} style={{ stroke: item.color }} />)
  })
  const first = series[0]
  if (first !== undefined && count > 0) parts.push(<circle key="sdot" className="dvui-chart-dot" cx={xs[count - 1]} cy={y(first.values[count - 1] ?? 0)} r={3} style={{ fill: first.color }} />)
  return { parts, height, points: xs.map((x, at) => ({ x, y: y(series[0]?.values[at] ?? 0) })), hits: [] }
}

function donut({ series }: ChartData, width: number, active: number | null, hover: (at: number) => void): Drawn {
  const values = (series[0]?.values ?? []).map(value => Math.max(0, value))
  const total = values.reduce((sum, value) => sum + value, 0)
  const size = Math.min(188, Math.max(132, width * 0.44))
  const r = size / 2
  const inner = r * 0.62
  const cx = r
  const cy = r
  const parts: React.ReactNode[] = []
  const points: Point[] = []
  let angle = -Math.PI / 2
  values.forEach((value, at) => {
    const sweep = total > 0 ? (value / total) * Math.PI * 2 : 0
    const end = angle + sweep
    const mid = angle + sweep / 2
    points.push({ x: cx + Math.cos(mid) * (r - (r - inner) / 2), y: cy + Math.sin(mid) * (r - (r - inner) / 2) })
    if (sweep > 0) {
      const large = sweep > Math.PI ? 1 : 0
      const full = sweep >= Math.PI * 2 - 1e-6
      const p = (radius: number, theta: number) => `${cx + Math.cos(theta) * radius},${cy + Math.sin(theta) * radius}`
      const d = full
        ? `M${p(r, angle)}A${r},${r} 0 1 1 ${p(r, angle + Math.PI)}A${r},${r} 0 1 1 ${p(r, angle)}M${p(inner, angle)}A${inner},${inner} 0 1 0 ${p(inner, angle + Math.PI)}A${inner},${inner} 0 1 0 ${p(inner, angle)}z`
        : `M${p(r, angle)}A${r},${r} 0 ${large} 1 ${p(r, end)}L${p(inner, end)}A${inner},${inner} 0 ${large} 0 ${p(inner, angle)}z`
      parts.push(<path key={`s${at}`} className="dvui-chart-mark" data-dim={active !== null && active !== at ? '' : undefined} d={d} fillRule="evenodd" style={{ fill: colorAt(at) }} onPointerEnter={() => hover(at)} />)
    }
    angle = end
  })
  return { parts, height: size, size, points, total, values, hits: [] }
}
// One polygon per series over a shared set of axes: every value is a radius, so
// a series is compared by shape rather than by bar length.
function radar({ categories, series }: ChartData, width: number, active: number | null, shown: boolean[]): Drawn {
  // A series the legend hides is not drawn, and the radius is scaled to the
  // series that are left so the shapes stay comparable.
  const visible = series.filter((_, index) => shown[index])
  const rows = visible.map(item => item.values.map(value => Math.max(0, value)))
  const max = Math.max(...rows.flat(), 1)
  const axes = categories.length
  const rawLabelW = Math.ceil(Math.max(...categories.map(label => textWidth(label, LABEL)), 0)) + 16
  const labelW = Math.min(rawLabelW, Math.max(36, Math.floor((width - 120) / 2)))
  const size = Math.max(120, Math.min(width - labelW * 2, 260))
  const cx = width / 2
  const cy = size / 2 + 10
  const radius = size / 2 - 6
  const at = (index: number, value: number) => {
    const angle = -Math.PI / 2 + (index / Math.max(1, axes)) * Math.PI * 2
    const distance = (value / max) * radius
    return { x: cx + Math.cos(angle) * distance, y: cy + Math.sin(angle) * distance }
  }
  const parts: React.ReactNode[] = []
  for (const ring of [0.25, 0.5, 0.75, 1]) {
    const points = categories.map((_, index) => { const p = at(index, max * ring); return `${p.x},${p.y}` }).join(' ')
    parts.push(<polygon key={`ring${ring}`} className="dvui-chart-grid" points={points} style={{ fill: 'none' }} />)
  }
  const points: Point[] = []
  const hits: Hit[] = []
  categories.forEach((label, index) => {
    const end = at(index, max)
    parts.push(<line key={`spoke${index}`} className="dvui-chart-grid" x1={cx} y1={cy} x2={end.x} y2={end.y} />)
    const out = at(index, max * 1.14)
    parts.push(<text key={`l${index}`} className="dvui-chart-label" x={out.x} y={out.y + 4} textAnchor="middle">{fit(label, labelW, LABEL)}</text>)
    points.push(end)
    hits.push({ x: end.x - 16, y: end.y - 16, w: 32, h: 32 })
  })
  rows.forEach((row, rowIndex) => {
    const path = row.map((value, index) => { const p = at(index, value); return `${p.x},${p.y}` }).join(' ')
    parts.push(<polygon key={`s${rowIndex}`} className="dvui-chart-mark" points={path} style={{ fill: visible[rowIndex]!.color, fillOpacity: 0.18, stroke: visible[rowIndex]!.color }} />)
  })
  return { parts, height: size + 20, points, hits }
}

// A grid of cells: each series is a row, each category a column, and the fill
// carries the value so a whole matrix reads at a glance.
function heatmap({ categories, series }: ChartData, width: number, active: number | null, shown: boolean[], t: ViewT): Drawn {
  // A hidden series drops its row, and the fill scale is read from the rows
  // that are left so a hidden row cannot stretch the colours.
  const visible = series.map((item, index) => ({ item, index })).filter(entry => shown[entry.index])
  const rowName = (entry: { item: ChartSeries; index: number }) => entry.item.name || `${t('Series')} ${entry.index + 1}`
  const values = visible.flatMap(entry => entry.item.values)
  const high = Math.max(...values, 1)
  const low = Math.min(...values, 0)
  const labelW = Math.min(width * 0.3, Math.ceil(Math.max(...visible.map(entry => textWidth(rowName(entry), LABEL)), 0)) + 12)
  const top = 6
  const cellH = 26
  const height = top + visible.length * cellH + 22
  const band = Math.max(40, width - labelW - 6) / Math.max(1, categories.length)
  const parts: React.ReactNode[] = []
  visible.forEach((entry, rowIndex) => {
    const item = entry.item
    const y = top + rowIndex * cellH
    parts.push(<text key={`r${rowIndex}`} className="dvui-chart-label" x={labelW - 8} y={y + cellH / 2 + 4} textAnchor="end">{fit(rowName(entry), labelW - 10, LABEL)}</text>)
    item.values.forEach((value, colIndex) => {
      const share = high > low ? (value - low) / (high - low) : 0
      parts.push(<rect key={`c${rowIndex}-${colIndex}`} className="dvui-chart-mark" data-dim={active !== null && active !== colIndex ? '' : undefined}
        x={labelW + colIndex * band + 1} y={y + 1} width={Math.max(1, band - 2)} height={cellH - 2} rx={3}
        style={{ fill: colorAt(0), fillOpacity: 0.14 + share * 0.72 }} />)
    })
  })
  const points: Point[] = []
  const hits: Hit[] = []
  categories.forEach((label, colIndex) => {
    const x = labelW + colIndex * band + band / 2
    parts.push(<text key={`cl${colIndex}`} className="dvui-chart-label" x={x} y={height - 6} textAnchor="middle">{fit(label, band - 4, LABEL)}</text>)
    points.push({ x, y: top })
    hits.push({ x: labelW + colIndex * band, y: top, w: band, h: visible.length * cellH })
  })
  return { parts, height, points, hits }
}

// A flow diagram: each node is a bar whose height carries its flow, and each
// link is a band whose thickness carries its value. Nodes are placed in columns
// by their longest path from a source, so a link always runs left to right.
function sankey({ links, unit }: ChartData, width: number, active: number | null): Drawn {
  const names: string[] = []
  for (const link of links) {
    if (!names.includes(link.source)) names.push(link.source)
    if (!names.includes(link.target)) names.push(link.target)
  }
  // A link that closes a cycle would push every node it touches to the same
  // capped depth, so the edges that point back at a node still on the walk are
  // set aside and the layering runs over the acyclic rest. They are still
  // drawn; only the column each node stands in is decided without them.
  const back = new Set<number>()
  const mark = new Map<string, 0 | 1 | 2>()
  const walk = (name: string) => {
    mark.set(name, 1)
    links.forEach((link, index) => {
      if (link.source !== name || back.has(index)) return
      const seen = mark.get(link.target) ?? 0
      if (seen === 1) back.add(index)
      else if (seen === 0) walk(link.target)
    })
    mark.set(name, 2)
  }
  for (const name of names) if ((mark.get(name) ?? 0) === 0) walk(name)
  const forward = links.filter((_, index) => !back.has(index))
  const depth = new Map<string, number>(names.map(name => [name, 0]))
  for (let pass = 0; pass < names.length; pass += 1) {
    for (const link of forward) {
      const next = (depth.get(link.source) ?? 0) + 1
      if ((depth.get(link.target) ?? 0) < next) depth.set(link.target, next)
    }
  }
  // Spend the column width on the depths that actually hold a node: the depths
  // that occur are renumbered 0..n-1, so no node is drawn past the last column.
  const columnOf = new Map([...new Set(depth.values())].sort((a, b) => a - b).map((value, index) => [value, index]))
  const columns = new Map<number, string[]>()
  for (const name of names) {
    const at = columnOf.get(depth.get(name) ?? 0) ?? 0
    const list = columns.get(at) ?? []
    list.push(name)
    columns.set(at, list)
  }
  const inflow = new Map<string, number>()
  const outflow = new Map<string, number>()
  for (const link of links) {
    outflow.set(link.source, (outflow.get(link.source) ?? 0) + link.value)
    inflow.set(link.target, (inflow.get(link.target) ?? 0) + link.value)
  }
  const flow = (name: string) => Math.max(inflow.get(name) ?? 0, outflow.get(name) ?? 0)
  const gap = 6
  const top = 8
  const height = 216
  const available = height - top - 24
  let scale = Number.POSITIVE_INFINITY
  for (const list of columns.values()) {
    const totalFlow = list.reduce((sum, name) => sum + flow(name), 0)
    const usable = Math.max(20, available - Math.max(0, list.length - 1) * gap)
    if (totalFlow > 0) scale = Math.min(scale, usable / totalFlow)
  }
  if (!Number.isFinite(scale)) scale = 1
  const band = Math.max(48, width - 24) / Math.max(1, columns.size)
  const nodeW = Math.min(14, band * 0.3)
  const geometry = new Map<string, { x: number; y: number; h: number; inAt: number; outAt: number }>()
  for (const [at, list] of columns) {
    let cursor = top
    for (const name of list) {
      const h = Math.max(2, flow(name) * scale)
      geometry.set(name, { x: 12 + at * band, y: cursor, h, inAt: cursor, outAt: cursor })
      cursor += h + gap
    }
  }
  const parts: React.ReactNode[] = []
  for (const [name, box] of geometry) {
    parts.push(<rect key={`n${name}`} className="dvui-chart-mark" x={box.x} y={box.y} width={nodeW} height={box.h} rx={2} style={{ fill: colorAt(0) }} />)
    parts.push(<text key={`l${name}`} className="dvui-chart-label" x={box.x + nodeW + 6} y={box.y + Math.min(box.h, 14)}>{fit(name, band - nodeW - 10, LABEL)}</text>)
  }
  const points: Point[] = []
  const hits: Hit[] = []
  links.forEach((link, index) => {
    const from = geometry.get(link.source)
    const to = geometry.get(link.target)
    if (from === undefined || to === undefined) return
    const thick = Math.max(1, link.value * scale)
    const y1 = from.outAt + thick / 2
    const y2 = to.inAt + thick / 2
    from.outAt += thick
    to.inAt += thick
    const x1 = from.x + nodeW
    const x2 = to.x
    const mid = (x1 + x2) / 2
    const d = `M${x1},${y1 - thick / 2}C${mid},${y1 - thick / 2} ${mid},${y2 - thick / 2} ${x2},${y2 - thick / 2}L${x2},${y2 + thick / 2}C${mid},${y2 + thick / 2} ${mid},${y1 + thick / 2} ${x1},${y1 + thick / 2}Z`
    parts.push(<path key={`k${index}`} className="dvui-chart-mark" data-dim={active !== null && active !== index ? '' : undefined} d={d} style={{ fill: colorAt(0), fillOpacity: 0.28 }} />)
    points.push({ x: mid, y: (y1 + y2) / 2 })
    hits.push({ x: Math.min(x1, x2), y: Math.min(y1, y2) - thick, w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) + thick * 2 })
  })
  void unit
  return { parts, height, points, hits }
}

// A schedule: one row per task, its bar running from start to end on a date axis.
function gantt({ tasks }: ChartData, width: number, active: number | null): Drawn {
  if (tasks.length === 0) return { parts: [], height: 48, points: [], hits: [] }
  const starts = tasks.map(task => isoMs(task.start))
  const ends = tasks.map(task => isoMs(task.end))
  const low = Math.min(...starts, ...ends)
  const high = Math.max(...starts, ...ends)
  const span = Math.max(1, high - low)
  const labelW = Math.min(width * 0.34, Math.ceil(Math.max(...tasks.map(task => textWidth(task.label, LABEL)), 0)) + 12)
  const rowH = 26
  const top = 8
  const height = top + tasks.length * rowH + 24
  const plotW = Math.max(40, width - labelW - 12)
  const x = (ms: number) => labelW + ((ms - low) / span) * plotW
  const parts: React.ReactNode[] = []
  // One date is about `dateW` wide, so the plot only holds as many ticks as
  // fit without the labels overlapping. The first and last are anchored to the
  // plot edges, so neither can hang outside the chart.
  const dateW = textWidth(msIso(low), TICK)
  const ticks = Math.max(1, Math.min(6, Math.floor(plotW / (dateW + 8))))
  for (let index = 0; index <= ticks; index += 1) {
    const ms = low + (span * index) / ticks
    parts.push(<line key={`g${index}`} className="dvui-chart-grid" x1={x(ms)} x2={x(ms)} y1={top} y2={top + tasks.length * rowH} />)
    parts.push(<text key={`t${index}`} className="dvui-chart-tick" x={x(ms)} y={height - 8}
      textAnchor={index === 0 ? 'start' : index === ticks ? 'end' : 'middle'}>{fit(msIso(ms), plotW / ticks, TICK)}</text>)
  }
  const points: Point[] = []
  const hits: Hit[] = []
  tasks.forEach((task, index) => {
    const y = top + index * rowH + 4
    const from = x(isoMs(task.start))
    const to = x(isoMs(task.end))
    parts.push(<text key={`l${index}`} className="dvui-chart-label" x={labelW - 8} y={y + 13} textAnchor="end">{fit(task.label, labelW - 12, LABEL)}</text>)
    parts.push(<rect key={`b${index}`} className="dvui-chart-mark" data-dim={active !== null && active !== index ? '' : undefined} x={from} y={y} width={Math.max(2, to - from)} height={18} rx={4} style={{ fill: toneFill(task.tone) }} />)
    points.push({ x: (from + to) / 2, y })
    hits.push({ x: 0, y: top + index * rowH, w: width, h: rowH })
  })
  return { parts, height, points, hits }
}

function useWidth(box: React.RefObject<HTMLDivElement | null>, initial: number) {
  const [width, setWidth] = useState(initial)
  useLayoutEffect(() => {
    const node = box.current
    if (!node || typeof ResizeObserver !== 'function') return undefined
    const measure = () => { const next = Math.round(node.clientWidth); if (next > 0) setWidth(next) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [box])
  return width
}

export type ChartHandle = { label: string | null; asTable: boolean; toggleTable(): void; copy(): void }
export function ChartTable({ data, t = english, ask }: { data: ChartData; t?: ViewT; ask?: AskHandler }) {
  const { categories, series, unit, kind, boxes, links, tasks } = data
  if (kind === 'sankey') return <div className="dvui-table"><table><thead><tr><th scope="col">{t('source')}</th><th scope="col">{t('target')}</th><th scope="col" className="dvui-num">{t('value')}</th></tr></thead><tbody>{links.map((link, index) => <tr key={index}><th scope="row">{link.source}</th><td>{link.target}</td><td className="dvui-num">{withUnit(link.value, unit)}</td></tr>)}</tbody></table></div>
  if (kind === 'gantt') return <div className="dvui-table"><table><thead><tr><th scope="col" /><th scope="col">{t('start')}</th><th scope="col">{t('end')}</th><th scope="col">{t('detail')}</th></tr></thead><tbody>{tasks.map((task, index) => <tr key={index}><th scope="row">{task.label}</th><td>{task.start}</td><td>{task.end}</td><td>{task.detail}</td></tr>)}</tbody></table></div>
  if (kind === 'boxplot') return <div className="dvui-table"><table><thead><tr><th scope="col" />{BOX_FIELDS.map(field => <th key={field} scope="col" className="dvui-num">{t(field)}</th>)}</tr></thead><tbody>{boxes.map(box => <tr key={box.label}><th scope="row">{box.label}</th>{BOX_FIELDS.map(field => <td key={field} className="dvui-num">{withUnit(box[field], unit)}</td>)}</tr>)}</tbody></table></div>
  const heads = series.map((item, index) => item.name || (series.length === 1 ? unit || t('Value') : `${t('Series')} ${index + 1}`))
  const rowElement = (at: number): FollowupElement => ({
    label: categories[at] ?? '',
    value: series.map((item, index) => `${heads[index]} ${withUnit(item.values[at], series.length === 1 && !item.name ? '' : unit)}`).join(' · '),
  })
  return <div className="dvui-table"><table><thead><tr><th scope="col" />{heads.map((head, index) => <th key={index} scope="col" className="dvui-num">{head}</th>)}{ask ? <th scope="col" className="dvui-ask-cell" /> : null}</tr></thead><tbody>{categories.map((label, at) => <tr key={`${at}-${label}`}><th scope="row">{label}</th>{series.map((item, index) => <td key={index} className="dvui-num">{withUnit(item.values[at], series.length === 1 && !item.name ? '' : unit)}</td>)}{ask ? <td className="dvui-ask-cell"><AskButton ask={ask} element={rowElement(at)} t={t} /></td> : null}</tr>)}</tbody></table></div>
}
export function WidgetChart({ node, lookup, registerChart, refreshCharts, t = english, ask }: { node: ViewNode; lookup: (name: string) => unknown; registerChart?: (key: string, handle: ChartHandle) => (() => void) | void; refreshCharts?: () => void; t?: ViewT; ask?: AskHandler }) {
  const data = chartData(node, lookup)
  const { kind, categories, series, unit } = data
  const box = useRef<HTMLElement>(null)
  const width = useWidth(box as React.RefObject<HTMLDivElement | null>, 520)
  const [active, setActive] = useState<number | null>(null)
  const [hidden, setHidden] = useState<number[]>([])
  const [asTable, setAsTable] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => { if (copyTimer.current !== undefined) clearTimeout(copyTimer.current) }, [])
  const labelId = useId()
  const gradientId = useId().replace(/:/g, '')
  const menuKey = useId()
  const table = useRef(asTable)
  table.current = asTable
  const validHidden = hidden.filter(index => index < series.length)
  const shown = series.map((_, index) => !validHidden.includes(index))
  if (series.length > 0 && !shown.some(Boolean)) shown.fill(true)
  const label = typeof node.caption === 'string' && node.caption !== '' ? node.caption : t('Chart')
  const isDonut = kind === 'donut'
  const legendBeside = isDonut && width >= 360
  // A box plot walks its boxes, a sankey its links and a gantt its tasks; every other kind walks the categories.
  const count = kind === 'boxplot' ? data.boxes.length : kind === 'sankey' ? data.links.length : kind === 'gantt' ? data.tasks.length : categories.length
  const safeActive = active !== null && active >= 0 && active < count ? active : null
  const drawn = isDonut ? donut(data, legendBeside ? width - 200 : width, safeActive, setActive)
    : kind === 'hbar' ? rows(data, width, safeActive, shown)
      : kind === 'funnel' ? funnel(data, width, safeActive)
        : kind === 'waterfall' ? waterfall(data, width, safeActive)
          : kind === 'boxplot' ? boxplot(data, width, safeActive)
            : kind === 'sparkline' ? sparkline(data, width)
              : kind === 'radar' ? radar(data, width, safeActive, shown)
                : kind === 'heatmap' ? heatmap(data, width, safeActive, shown, t)
                  : kind === 'sankey' ? sankey(data, width, safeActive)
                    : kind === 'gantt' ? gantt(data, width, safeActive)
                      : columns(data, width, safeActive, shown, gradientId)
  const svgWidth = isDonut ? drawn.size! : width
  const move = (event: KeyboardEvent<SVGSVGElement>) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
    if (event.key === 'Escape') { setActive(null); return }
    if (keys[event.key] === undefined || count === 0) return
    event.preventDefault()
    setActive(current => current === null || current < 0 || current >= count ? 0 : (current + keys[event.key] + count) % count)
  }
  const point = safeActive === null ? null : drawn.points[safeActive]
  const share = (at: number) => unit === '%' ? withUnit(drawn.values![at], unit) : `${withUnit(drawn.values![at], unit)} · ${drawn.total! > 0 ? Math.round((drawn.values![at] / drawn.total!) * 100) : 0}%`
  const link = kind === 'sankey' ? data.links[safeActive ?? 0] : undefined
  const task = kind === 'gantt' ? data.tasks[safeActive ?? 0] : undefined
  const tipRows = safeActive === null || isDonut ? []
    : kind === 'boxplot' ? BOX_FIELDS.map(field => ({ color: colorAt(0), name: t(field), value: withUnit(data.boxes[safeActive]?.[field] ?? 0, unit) }))
      : kind === 'sankey' ? [{ color: colorAt(0), name: '', value: withUnit(link?.value ?? 0, unit) }]
        : kind === 'gantt' ? [{ color: toneFill(task?.tone ?? 'accent'), name: '', value: task ? `${task.start} – ${task.end}` : '' }, ...(task?.detail ? [{ color: toneFill(task.tone), name: t('detail'), value: task.detail }] : [])]
          : series.filter((_, index) => shown[index]).map(item => ({ color: item.color, name: item.name, value: withUnit(item.values[safeActive], unit) }))
  const tipTitle = safeActive === null ? ''
    : kind === 'boxplot' ? data.boxes[safeActive]?.label ?? ''
      : kind === 'sankey' ? (link ? `${link.source} → ${link.target}` : '')
        : kind === 'gantt' ? task?.label ?? ''
          : categories[safeActive] ?? ''
  const tipStyle: CSSProperties | undefined = point
    ? {
      left: point.x,
      top: point.y,
      '--_dvui-tip-x': point.x < 72 ? '0%' : point.x > svgWidth - 72 ? '-100%' : '-50%',
      '--_dvui-tip-y': point.y < 44 ? '12px' : 'calc(-100% - 8px)',
    } as CSSProperties
    : undefined
  const copy = () => {
    void navigator.clipboard?.writeText(chartCsv(data, t)).then(() => {
      if (copyTimer.current !== undefined) clearTimeout(copyTimer.current)
      setCopied(true)
      copyTimer.current = setTimeout(() => { copyTimer.current = undefined; setCopied(false) }, 1200)
    }).catch(() => {})
  }
  const toggleTable = () => { table.current = !table.current; setAsTable(table.current) }
  const action = useRef<ChartHandle>({ label: null, asTable: false, toggleTable, copy })
  action.current = { label: typeof node.caption === 'string' && node.caption !== '' ? node.caption : null, get asTable() { return table.current }, toggleTable, copy }
  useLayoutEffect(() => registerChart?.(menuKey, { get label() { return action.current.label }, get asTable() { return action.current.asTable }, toggleTable: () => action.current.toggleTable(), copy: () => action.current.copy() }), [registerChart, menuKey])
  useLayoutEffect(() => { refreshCharts?.() }, [refreshCharts, asTable, label])
  const legend = isDonut
    ? <div className="dvui-chart-legend dvui-chart-legend-list">{categories.map((name, at) => <div key={`${at}-${name}`} className="dvui-chart-key" data-dim={safeActive !== null && safeActive !== at ? '' : undefined} onPointerEnter={() => setActive(at)} onPointerLeave={() => setActive(null)}><i style={{ background: colorAt(at) }} /><span className="dvui-chart-key-name">{name}</span><span className="dvui-chart-key-value">{share(at)}</span></div>)}</div>
    : series.length > 1 ? <div className="dvui-chart-legend">{series.map((item, index) => <button key={`${index}-${item.name}`} type="button" className="dvui-chart-key" aria-pressed={shown[index]} onClick={() => setHidden(before => { const clean = before.filter(i => i < series.length); return clean.includes(index) ? clean.filter(i => i !== index) : shown.filter(Boolean).length > 1 ? [...clean, index] : clean })}><i style={{ background: item.color }} />{item.name || `${t('Series')} ${index + 1}`}</button>)}</div> : null
  // The follow-up describes what the tip itself shows, so a box plot box, a sankey
  // link and a gantt task read the same way as a category.
  const askElement = (at: number): FollowupElement => ({
    label: isDonut ? categories[at] ?? '' : tipTitle,
    value: isDonut ? share(at) : tipRows.map(row => `${row.name ? `${row.name} ` : ''}${row.value}`).join(' · '),
  })
  // Leaving the plot (not just the svg) clears the active point, so the pointer
  // can travel into the tip box and focus can move to its button.
  const plot = <div className="dvui-chart-plot" style={isDonut ? { width: svgWidth } : undefined} onPointerLeave={() => setActive(null)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setActive(null) }}>
    <svg className="dvui-chart-svg" width={svgWidth} height={drawn.height} viewBox={`0 0 ${svgWidth} ${drawn.height}`} role="img" aria-labelledby={labelId} tabIndex={0} onKeyDown={move}>
      {drawn.parts}
      {isDonut ? (safeActive === null
        ? <text className="dvui-chart-center" x={svgWidth / 2} y={drawn.height / 2 + 5} textAnchor="middle">{unit === '%' ? '' : withUnit(drawn.total!, unit)}</text>
        : <Fragment><text className="dvui-chart-center-name" x={svgWidth / 2} y={drawn.height / 2 - 4} textAnchor="middle">{fit(categories[safeActive] ?? '', drawn.size! * 0.56, LABEL)}</text><text className="dvui-chart-center" x={svgWidth / 2} y={drawn.height / 2 + 14} textAnchor="middle">{share(safeActive)}</text></Fragment>)
        : drawn.hits.map((hit, at) => <rect key={`h${at}`} className="dvui-chart-hit" x={hit.x} y={hit.y} width={hit.w} height={hit.h} onPointerEnter={() => setActive(at)} />)}
    </svg>
    {point && !asTable && (!isDonut || ask !== undefined) ? <div className="dvui-chart-tip-box" style={tipStyle}>
      {!isDonut ? <div className="dvui-chart-tip" role="status"><b>{tipTitle}</b>{tipRows.map((row, index) => <span key={index}><i style={{ background: row.color }} />{row.name ? `${row.name}  ` : ''}{row.value}</span>)}</div> : null}
      <AskButton ask={ask} element={askElement(safeActive!)} t={t} className="dvui-chart-ask" />
    </div> : null}
  </div>
  return <figure ref={box} className="dvui-chart" data-kind={kind}>
    <span id={labelId} hidden>{label}</span>
    {asTable ? <ChartTable data={data} t={t} ask={ask} /> : isDonut ? <div className={legendBeside ? 'dvui-chart-donut dvui-chart-donut-beside' : 'dvui-chart-donut'} onPointerLeave={() => setActive(null)}>{plot}{legend}</div> : <Fragment>{legend}{plot}</Fragment>}
    {copied ? <span className="dvui-chart-copied" role="status">{t('Copied')}</span> : null}
    {typeof node.caption === 'string' && node.caption !== '' ? <figcaption className="dvui-caption">{node.caption}</figcaption> : null}
  </figure>
}
