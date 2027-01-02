// Non-form widgets adapted from deep-view/src/react/card.js (Apache-2.0).
import { useEffect, useState, type ComponentType } from 'react'
import { asText, isNodeVisible, resolve } from './core/index.js'
import { isSourceItem, isStepItem, type ViewNode } from './contracts.ts'
import { PALETTE, formatNumber, sparkline } from './chart.tsx'
import { InfoIcon, LinkIcon, english, type ViewT } from './ui.tsx'
import { useRowFollowup } from './ask.tsx'
import type { AskHandler, FollowupElement } from './followup.ts'
import type { MarkdownProps, ViewLabels } from './widget.tsx'
import { subscribeWorkspaceImageReader } from './workspace-image.ts'

const TONES = ['good', 'warn', 'bad', 'accent']
const CALLOUT_TONES = ['info', 'good', 'warn', 'bad']
const BADGE_TONES = new Set(['neutral', 'good', 'warn', 'bad', 'accent'])
const sourcesOf = (node: ViewNode) => (Array.isArray(node.items) ? node.items : []).filter(isSourceItem)
const stepsOf = (node: ViewNode) => (Array.isArray(node.items) ? node.items : []).filter(isStepItem)
const cellText = (value: unknown) => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') {
    if (!Array.isArray(value) && (value as { type?: unknown }).type === 'badge') {
      return asText((value as { text?: unknown }).text ?? '')
    }
    return JSON.stringify(value)
  }
  return asText(value)
}
const NUMERIC_CELL = /^[-+]?[\d.,]+\s?(%|[a-zA-Z]{1,4})?$/
const parseNumericCell = (value: unknown) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const leading = /^[-+]?[\d.,]+/.exec(value.trim())
  if (leading === null) return null
  const parsed = Number(leading[0].replace(/,/g, ''))
  return Number.isFinite(parsed) ? parsed : null
}
const RICH_MARKDOWN_CELL = /[*`\[_~]/
export const grouped = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-US', { maximumFractionDigits: 6 }) : asText(value)

export function WidgetTable({ node, lookup, Markdown, labels, ask, t }: { node: ViewNode; lookup: (name: string) => unknown; Markdown: ComponentType<MarkdownProps>; labels: ViewLabels; ask?: AskHandler; t: ViewT }) {
  const renderRow = useRowFollowup(ask, t, node.rows)
  const columns = (Array.isArray(node.columns) ? node.columns : []) as { key?: string; label: string; format?: string; currency?: string }[]
  const rawRows = (Array.isArray(node.rows) ? node.rows : []).map(row => (Array.isArray(row) ? row : []).map(cell => resolve(cell, lookup, '')))
  const numeric = columns.map((_, index) => {
    const cells = rawRows.map(row => row[index]).filter(cell => cell !== undefined && cell !== '')
    return cells.length > 0 && cells.every(cell => typeof cell === 'number' || (typeof cell === 'string' && NUMERIC_CELL.test(cell.trim())))
  })
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  const sortable = node.sortable === true
  const frozen = node.freezeFirstColumn === true
  const highlight = new Set(Array.isArray(node.highlightRows) ? node.highlightRows : [])
  const [sort, setSort] = useState<{ index: number; desc: boolean } | null>(null)
  const sortBy = (index: number) => setSort(current => current === null || current.index !== index ? { index, desc: false } : current.desc ? null : { index, desc: true })
  const maxima = columns.map((_, index) => Math.max(0, ...rawRows.map(row => {
    const value = Number(row[index])
    return Number.isFinite(value) ? Math.abs(value) : 0
  })))
  const order = rawRows.map((_, index) => index)
  if (sortable && sort !== null && sort.index < columns.length) {
    const direction = sort.desc ? -1 : 1
    order.sort((left, right) => {
      const a = rawRows[left]![sort.index]
      const b = rawRows[right]![sort.index]
      if (numeric[sort.index]) {
        const leftNum = parseNumericCell(a)
        const rightNum = parseNumericCell(b)
        if (leftNum !== null && rightNum !== null) return (leftNum - rightNum) * direction
        return leftNum === null && rightNum === null ? 0 : leftNum === null ? 1 : -1
      }
      if (typeof a === 'number' && typeof b === 'number') return (a - b) * direction
      return String(cellText(a)).localeCompare(String(cellText(b))) * direction
    })
  }
  const renderCell = (raw: unknown, column: { format?: string; currency?: string }, index: number) => {
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && (raw as { type?: unknown }).type === 'badge') {
      return isNodeVisible(raw as ViewNode, lookup) ? <BadgeNode node={raw as ViewNode} lookup={lookup} /> : null
    }
    const format = column.format
    if (format === 'sparkline' && Array.isArray(raw)) {
      const values = raw.map(item => Number(item)).filter(item => Number.isFinite(item))
      if (values.length >= 2) {
        const parts = sparkline({
          kind: 'sparkline', categories: values.map((_, at) => String(at)),
          series: [{ name: '', color: PALETTE[0]!, values, type: 'bar' }],
          unit: '', stacked: false, annotations: [],
        }, 72).parts
        return <svg className="dvui-table-spark" viewBox="0 0 72 44" role="img" aria-label={values.map(item => formatNumber(item)).join(', ')}>{parts}</svg>
      }
    }
    if (format === 'bar' && typeof raw === 'number' && Number.isFinite(raw)) {
      const max = maxima[index] || 1
      return <span className="dvui-table-bar" role="img" aria-label={formatNumber(raw)}><i style={{ width: `${Math.max(0, Math.min(100, (Math.abs(raw) / max) * 100))}%` }} /></span>
    }
    if (format === 'badge') return <span className="dvui-badge" data-tone="neutral">{cellText(raw)}</span>
    if ((format === 'number' || format === 'currency' || format === 'percent') && typeof raw === 'number' && Number.isFinite(raw)) {
      if (format === 'currency') {
        try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: column.currency ?? 'USD' }).format(raw) } catch { return formatNumber(raw) }
      }
      return format === 'percent' ? `${formatNumber(raw)}%` : formatNumber(raw)
    }
    const text = cellText(raw)
    if (text !== '' && RICH_MARKDOWN_CELL.test(text)) return <Markdown text={text} labels={labels} variant="compact" />
    return text
  }
  const rowElement = (row: unknown[]): FollowupElement => ({
    label: cellText(row[0]),
    detail: columns.slice(1).map((column, index) => {
      const text = cellText(row[index + 1])
      return text === '' ? '' : `${column.label} ${text}`
    }).filter(Boolean).join(' · '),
  })
  const cellClass = (index: number) => `${numeric[index] ? 'dvui-num' : ''}${frozen && index === 0 ? ' dvui-table-sticky' : ''}`.trim() || undefined
  return <div className={`dvui-table-wrap${frozen ? ' dvui-table-frozen' : ''}`}>
    <div className="dvui-table"><table><thead><tr>{columns.map((column, index) => {
      const sorted = sort?.index === index ? (sort.desc ? 'descending' : 'ascending') : 'none'
      return <th key={column.key ?? index} scope="col" aria-sort={sortable ? sorted : undefined} className={cellClass(index)}>
        {sortable
          ? <button type="button" className="dvui-table-sort" onClick={() => sortBy(index)}>{column.label}<span aria-hidden="true">{sort?.index === index ? (sort.desc ? '↓' : '↑') : '↕'}</span></button>
          : column.label}
      </th>
    })}</tr></thead><tbody>{order.map(rowIndex => renderRow(rowIndex, rowElement(rawRows[rowIndex]!), toggle =>
      columns.map((column, index) => <td key={column.key ?? index} className={cellClass(index)}>
        {index === 0 && toggle
          ? <div className="dvui-row-lead">{toggle}<div className="dvui-row-cell">{renderCell(rawRows[rowIndex]![index], column, index)}</div></div>
          : renderCell(rawRows[rowIndex]![index], column, index)}
      </td>),
      columns.length, highlight.has(rowIndex)))}</tbody></table></div>
    {caption !== '' ? <div className="dvui-caption">{caption}</div> : null}
  </div>
}

export function WidgetProgress({ node, lookup, t }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT }) {
  const tone = resolve(node.tone, lookup)
  const toneAttr = TONES.includes(String(tone)) ? String(tone) : undefined
  const right = node.valueLabel !== undefined ? asText(resolve(node.valueLabel, lookup, '')) : undefined
  if (Array.isArray(node.segments) && node.segments.length > 0) {
    const parts = node.segments.map(segment => ({
      label: typeof segment?.label === 'string' ? segment.label : '',
      tone: typeof segment?.tone === 'string' ? segment.tone : undefined,
      value: Math.max(0, Number(resolve(segment?.value, lookup, 0)) || 0),
    }))
    const total = parts.reduce((sum, part) => sum + part.value, 0) || 1
    const summary = parts.map(part => `${part.label !== '' ? `${part.label} ` : ''}${Math.round((part.value / total) * 100)}%`).join(', ')
    return <div className="dvui-progress dvui-progress-segmented" data-tone={toneAttr}>
      {node.label !== undefined || right !== undefined ? <span className="dvui-progress-label"><span>{node.label}</span>{right !== undefined ? <span>{right}</span> : null}</span> : null}
      <div className="dvui-progress-track dvui-progress-segments" role="img" aria-label={`${node.label ?? t('Progress')}: ${summary}`} aria-roledescription={t('Segmented bar')}>
        {parts.map((part, index) => <div key={index} className="dvui-progress-fill" data-tone={part.tone} style={{ flexGrow: part.value, flexBasis: 0 }} />)}
      </div>
      {parts.some(part => part.label !== '') ? <div className="dvui-progress-legend">{parts.filter(part => part.label !== '').map((part, index) => <span key={index}><i data-tone={part.tone} />{part.label} {Math.round((part.value / total) * 100)}%</span>)}</div> : null}
    </div>
  }
  let percent: number
  if (node.percent !== undefined) percent = Number(resolve(node.percent, lookup, 0))
  else {
    const max = Number(resolve(node.max, lookup, 0))
    percent = max > 0 ? (Number(resolve(node.value, lookup, 0)) / max) * 100 : 0
  }
  percent = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
  const text = right ?? `${Math.round(percent)}%`
  if (node.variant === 'ring') {
    const size = 96
    const stroke = 10
    const radius = (size - stroke) / 2
    const circumference = 2 * Math.PI * radius
    return <div className="dvui-progress dvui-progress-ring" data-tone={toneAttr}>
      <div className="dvui-progress-ring-figure">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} aria-label={node.label ?? t('Progress')} aria-valuetext={text}>
          <circle className="dvui-progress-ring-track" cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} />
          <circle className="dvui-progress-ring-fill" cx={size / 2} cy={size / 2} r={radius} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(circumference * percent) / 100} ${circumference}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        </svg>
        <span className="dvui-progress-ring-value">{text}</span>
      </div>
      {node.label !== undefined ? <span className="dvui-progress-label"><span>{node.label}</span></span> : null}
    </div>
  }
  return <div className="dvui-progress" data-tone={toneAttr}><span className="dvui-progress-label"><span>{node.label}</span><span>{text}</span></span><div className="dvui-progress-track" role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100} aria-label={node.label ?? t('Progress')} aria-valuetext={text}><div className="dvui-progress-fill" style={{ width: `${percent}%` }} /></div></div>
}

export function WidgetMetric({ node, lookup, t = english }: { node: ViewNode; lookup: (name: string) => unknown; t?: ViewT }) {
  const tone = resolve(node.tone, lookup)
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  const resolved = resolve(node.value, lookup, '—')
  const unit = node.unit === undefined ? '' : asText(resolve(node.unit, lookup, ''))
  const numeric = typeof resolved === 'number' && Number.isFinite(resolved)
  const display = `${numeric ? grouped(resolved) : asText(resolved)}${unit ? ` ${unit}` : ''}`
  const deltaValue = node.delta === undefined ? undefined : resolve(node.delta, lookup, undefined)
  const delta = typeof deltaValue === 'number' && Number.isFinite(deltaValue) ? deltaValue : undefined
  const deltaToneValue = resolve(node.deltaTone, lookup, undefined)
  const deltaTone = deltaToneValue === 'good' || deltaToneValue === 'bad' || deltaToneValue === 'neutral'
    ? deltaToneValue
    : delta === undefined ? undefined : delta > 0 ? 'good' : delta < 0 ? 'bad' : 'neutral'
  const deltaLabel = node.deltaLabel === undefined ? '' : asText(resolve(node.deltaLabel, lookup, ''))
  const trend = Array.isArray(node.trend) ? node.trend.map(item => Number(resolve(item, lookup, 0))).filter(item => Number.isFinite(item)) : []
  const trendParts = trend.length >= 2
    ? sparkline({
      kind: 'sparkline', categories: trend.map((_, index) => String(index)),
      series: [{ name: '', color: PALETTE[0]!, values: trend, type: 'bar' }],
      unit: '', stacked: false, annotations: [],
    }, 120).parts
    : null
  const targetValue = node.target === undefined ? undefined : resolve(node.target, lookup, undefined)
  const target = typeof targetValue === 'number' && Number.isFinite(targetValue) ? targetValue : undefined
  const attainment = target !== undefined && numeric && target !== 0 ? Math.round(((resolved as number) / target) * 100) : undefined
  return <div className="dvui-metric" data-tone={TONES.includes(String(tone)) ? String(tone) : undefined}>
    <span className="dvui-metric-label">{node.label}</span>
    <span className="dvui-metric-value">{display}</span>
    {delta !== undefined ? <span className="dvui-metric-delta" data-tone={deltaTone}><span aria-hidden="true">{delta > 0 ? '▲' : delta < 0 ? '▼' : '■'}</span>{formatNumber(Math.abs(delta))}{deltaLabel !== '' ? ` ${deltaLabel}` : ''}</span> : null}
    {trendParts !== null ? <span className="dvui-metric-trend"><svg viewBox="0 0 120 44" role="img" aria-label={t('Trend')}>{trendParts}</svg></span> : null}
    {target !== undefined ? <span className="dvui-metric-target">
      <span className="dvui-metric-target-bar"><i style={{ width: `${Math.max(0, Math.min(100, attainment ?? 0))}%` }} /></span>
      <span>{attainment === undefined ? `${formatNumber(target)}${unit ? ` ${unit}` : ''}` : t('{percent}% of {target}', { percent: attainment, target: `${formatNumber(target)}${unit ? ` ${unit}` : ''}` })}</span>
    </span> : null}
    {caption !== '' ? <span className="dvui-caption">{caption}</span> : null}
  </div>
}

export function WidgetCallout({ node, lookup, Markdown, labels }: { node: ViewNode; lookup: (name: string) => unknown; Markdown: ComponentType<MarkdownProps>; labels: ViewLabels }) {
  const tone = resolve(node.tone, lookup)
  const live = resolve(node.live, lookup)
  const role = live === 'polite' ? 'status' : live === 'assertive' ? 'alert' : undefined
  return <div className="dvui-callout" role={role} data-tone={CALLOUT_TONES.includes(String(tone)) ? String(tone) : 'info'}><span className="dvui-callout-icon" aria-hidden="true"><InfoIcon /></span><div><Markdown text={asText(resolve(node.text, lookup, ''))} labels={labels} variant="compact" /></div></div>
}

export function sourceHost(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

export function WidgetSources({ node, t }: { node: ViewNode; t: ViewT }) {
  const items = sourcesOf(node)
  if (node.numbered !== true) {
    return <div className="dvui-sources" role="list" aria-label={t('Sources')}>{items.map((item, index) => <a key={`${item.url}-${index}`} role="listitem" className="dvui-source" href={item.url} target="_blank" rel="noopener noreferrer" title={item.url}><LinkIcon />{item.label}</a>)}</div>
  }
  const anchor = typeof node.id === 'string' ? node.id.replace(/[\s#]/g, '') : ''
  return <div className="dvui-sources dvui-sources-numbered" role="list" aria-label={t('Sources')}>{items.map((item, index) => {
    const host = sourceHost(item.url)
    return <a key={`${item.url}-${index}`} id={anchor !== '' ? `dvui-source-${anchor}-${index + 1}` : undefined} role="listitem" className="dvui-source" href={item.url} target="_blank" rel="noopener noreferrer" title={item.url}>
      <span className="dvui-source-number">{index + 1}</span>
      <span className="dvui-source-label">{item.label}</span>
      {host !== '' ? <span className="dvui-source-domain">{host}</span> : null}
    </a>
  })}</div>
}

const STEP_STATUSES = new Set(['done', 'active', 'blocked', 'pending'])
const STEP_LABEL: Record<string, React.CSSProperties> = {
  active: { color: 'var(--dsw-alias-label-primary)', fontWeight: 600 },
  blocked: { color: 'var(--dsw-alias-state-error-primary)' },
  pending: { color: 'var(--dsw-alias-label-secondary)' },
  done: { color: 'var(--dsw-alias-label-primary)' },
}

export function WidgetSteps({ node, lookup, t }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT }) {
  const items = stepsOf(node)
  return <ol className="dvui-steps" role="list" aria-label={t('Steps')} aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 2, margin: 0, padding: 0, listStyle: 'none' }}>{items.map((item, index) => {
    const status = resolve(item.status, lookup, 'pending')
    const state = typeof status === 'string' && STEP_STATUSES.has(status) ? status : 'pending'
    const detail = item.detail === undefined ? '' : asText(resolve(item.detail, lookup, ''))
    const time = item.time === undefined ? '' : asText(resolve(item.time, lookup, ''))
    const last = index === items.length - 1
    return <li key={`${item.label}-${index}`} className="dvui-step" data-status={state} aria-current={state === 'active' ? 'step' : undefined}
      style={{ display: 'flex', gap: 10, minWidth: 0 }}>
      <span aria-hidden="true" style={{ flex: 'none', width: 12, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <span className="dvui-step-dot" style={{ flex: 'none', width: 9, height: 9, marginTop: 6, borderRadius: '50%' }} />
        {last ? null : <span className="dvui-step-line" style={{ flex: '1 1 auto', minHeight: 8, margin: '2px 0 -2px' }} />}
      </span>
      <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1, paddingBottom: last ? 0 : 10 }}>
        <span style={{ fontSize: 13, lineHeight: '20px', fontWeight: 500, overflowWrap: 'anywhere', ...STEP_LABEL[state] }}>{item.label}{time !== '' ? <span className="dvui-step-time">{time}</span> : null}</span>
        {detail === '' ? null : node.collapsible === true
          ? <details className="dvui-step-detail"><summary>{t('Details')}</summary><span className="dvui-option-desc">{detail}</span></details>
          : <span className="dvui-option-desc">{detail}</span>}
      </span>
    </li>
  })}</ol>
}

export function BadgeNode({ node, lookup }: { node: ViewNode; lookup: (name: string) => unknown }) {
  const tone = resolve(node.tone, lookup)
  return <span className="dvui-badge" data-tone={typeof tone === 'string' && BADGE_TONES.has(tone) ? tone : undefined}>{asText(resolve(node.text, lookup, ''))}</span>
}

function CardImage({ src, alt, caption, t, resolveImage }: { src: string; alt: string; caption?: string; t: ViewT; resolveImage?: (src: string) => Promise<string | undefined> }) {
  const remote = /^https:\/\//i.test(src)
  const [url, setUrl] = useState<string | undefined>(remote ? src : undefined)
  const [failed, setFailed] = useState(false)
  const [readerTick, setReaderTick] = useState(0)
  useEffect(() => subscribeWorkspaceImageReader(() => setReaderTick(tick => tick + 1)), [])
  useEffect(() => {
    setFailed(false)
    if (remote) { setUrl(src); return undefined }
    setUrl(undefined)
    if (resolveImage === undefined) { setFailed(true); return undefined }
    let live = true
    void Promise.resolve(resolveImage(src)).then(
      next => { if (live) { setUrl(next); setFailed(next === undefined) } },
      () => { if (live) setFailed(true) },
    )
    return () => { live = false }
  }, [src, remote, resolveImage, readerTick])
  return <figure className="dvui-image">
    {failed
      ? <div className="dvui-image-fallback" role="img" aria-label={alt}>{alt || t('Image unavailable')}</div>
      : url === undefined ? null
        : <img className="dvui-image-img" src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} />}
    {caption ? <figcaption className="dvui-caption">{caption}</figcaption> : null}
  </figure>
}

export function ImageNode({ node, lookup, t, resolveImage }: { node: ViewNode; lookup: (name: string) => unknown; t: ViewT; resolveImage?: (src: string) => Promise<string | undefined> }) {
  const caption = node.caption === undefined ? '' : asText(resolve(node.caption, lookup, ''))
  return <CardImage src={String(node.src ?? '')} alt={typeof node.alt === 'string' ? node.alt : ''} caption={caption} t={t} resolveImage={resolveImage} />
}

// Host-built cards bypass the model-facing validator, so the code and diff
// renderers treat every prop as untrusted shape: coerce text, ignore malformed
// lines, cap only the scroll window (never the content) and emit plain text.
const CODE_LINE_HEIGHT = 20
const DEFAULT_CODE_MAX_LINES = 24
const DEFAULT_DIFF_MAX_LINES = 24
const MAX_RENDERED_MAX_LINES = 10000

function lineLimit(value: unknown, fallback: number): number {
  const raw = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN
  if (!Number.isFinite(raw) || raw <= 0) return fallback
  return Math.max(1, Math.min(MAX_RENDERED_MAX_LINES, Math.floor(raw)))
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : value === null || value === undefined ? '' : asText(value))

function codeLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines.length === 0 ? [''] : lines
}

export function CodeNode({ node, lookup, t = english }: { node: ViewNode; lookup: (name: string) => unknown; t?: ViewT }) {
  const code = textOf(resolve(node.code, lookup, ''))
  const language = textOf(resolve(node.language, lookup, ''))
  const title = textOf(resolve(node.title, lookup, ''))
  const lineNumbers = node.lineNumbers === true
  const wrap = node.wrap === true
  const maxHeight = lineLimit(node.maxLines, DEFAULT_CODE_MAX_LINES) * CODE_LINE_HEIGHT
  const lines = lineNumbers ? codeLines(code) : []
  const labelTitle = title.trim()
  const labelLang = language.trim()
  const scrollLabel = labelTitle !== '' && labelLang !== ''
    ? `${labelTitle} (${labelLang})`
    : labelTitle !== ''
      ? labelTitle
      : labelLang !== ''
        ? `${t('Code')} (${labelLang})`
        : t('Code')
  return <div className="dvui-code" data-wrap={wrap ? '' : undefined} data-line-numbers={lineNumbers ? '' : undefined}>
    {title !== '' || language !== '' ? <div className="dvui-code-head">
      {title !== '' ? <span className="dvui-code-title">{title}</span> : null}
      {language !== '' ? <span className="dvui-code-lang">{language}</span> : null}
    </div> : null}
    <div className="dvui-code-scroll" role="region" aria-label={scrollLabel} tabIndex={0} style={{ maxHeight: `${maxHeight}px` }}>
      {lineNumbers
        ? <div className="dvui-code-lines">{lines.map((line, index) => <div className="dvui-code-row" key={index}>
          <span className="dvui-code-lineno" aria-hidden="true">{index + 1}</span>
          <span className="dvui-code-text">{line}</span>
        </div>)}</div>
        : <pre className="dvui-code-pre"><code>{code}</code></pre>}
    </div>
  </div>
}

type SafeDiffLine = { type: 'context' | 'add' | 'del'; text: string }
type SafeDiffHunk = { header?: string; lines: SafeDiffLine[] }

function diffHunksOf(value: unknown): SafeDiffHunk[] {
  if (!Array.isArray(value)) return []
  const hunks: SafeDiffHunk[] = []
  for (const rawHunk of value) {
    if (rawHunk === null || typeof rawHunk !== 'object' || Array.isArray(rawHunk)) continue
    const hunk = rawHunk as Record<string, unknown>
    const lines: SafeDiffLine[] = []
    if (Array.isArray(hunk.lines)) {
      for (const rawLine of hunk.lines) {
        if (rawLine !== null && typeof rawLine === 'object' && !Array.isArray(rawLine)) {
          const line = rawLine as Record<string, unknown>
          const type = line.type === 'add' || line.type === 'del' ? line.type : 'context'
          lines.push({ type, text: textOf(line.text) })
        } else if (typeof rawLine === 'string') {
          lines.push({ type: 'context', text: rawLine })
        }
      }
    }
    const header = typeof hunk.header === 'string' ? hunk.header : undefined
    hunks.push(header === undefined ? { lines } : { header, lines })
  }
  return hunks
}

function diffTotals(stat: unknown, hunks: readonly SafeDiffHunk[]): { added: number; removed: number; declared: boolean } {
  if (stat !== null && typeof stat === 'object' && !Array.isArray(stat)) {
    const record = stat as Record<string, unknown>
    const added = Number(record.added), removed = Number(record.removed)
    if (Number.isFinite(added) || Number.isFinite(removed)) {
      return {
        added: Number.isFinite(added) ? Math.max(0, Math.floor(added)) : 0,
        removed: Number.isFinite(removed) ? Math.max(0, Math.floor(removed)) : 0,
        declared: true,
      }
    }
  }
  let added = 0, removed = 0
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.type === 'add') added += 1
      else if (line.type === 'del') removed += 1
    }
  }
  return { added, removed, declared: false }
}

export function DiffNode({ node, t = english }: { node: ViewNode; t?: ViewT }) {
  const hunks = diffHunksOf(node.hunks)
  const totals = diffTotals(node.stat, hunks)
  const showStat = totals.declared || totals.added > 0 || totals.removed > 0
  const maxHeight = lineLimit(node.maxLines, DEFAULT_DIFF_MAX_LINES) * CODE_LINE_HEIGHT
  const scrollLabel = showStat
    ? t('Diff, {added} added, {removed} removed', { added: totals.added, removed: totals.removed })
    : t('Diff')
  return <div className="dvui-diff">
    {showStat ? <div className="dvui-diff-head">
      <span className="dvui-diff-stat">
        <span className="dvui-diff-count dvui-diff-added">+{totals.added}</span>
        <span className="dvui-diff-count dvui-diff-removed">-{totals.removed}</span>
      </span>
    </div> : null}
    <div className="dvui-diff-scroll" role="region" aria-label={scrollLabel} tabIndex={0} style={{ maxHeight: `${maxHeight}px` }}>
      {hunks.map((hunk, hunkIndex) => <div className="dvui-diff-hunk" key={hunkIndex}>
        {hunk.header !== undefined ? <div className="dvui-diff-hunk-header">{hunk.header}</div> : null}
        {hunk.lines.map((line, lineIndex) => <div className="dvui-diff-line" data-type={line.type} key={lineIndex}>
          <span className="dvui-diff-sign" aria-hidden="true">{line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}</span>
          {line.type === 'add'
            ? <><span className="dvui-sr-only">{`${t('Added')} `}</span><ins className="dvui-diff-text">{line.text}</ins></>
            : line.type === 'del'
              ? <><span className="dvui-sr-only">{`${t('Removed')} `}</span><del className="dvui-diff-text">{line.text}</del></>
              : <span className="dvui-diff-text">{line.text}</span>}
        </div>)}
      </div>)}
    </div>
  </div>
}
