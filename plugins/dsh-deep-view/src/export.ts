// Card exports: one card as a PNG image, and one card as a Markdown table.
//
// PNG: the card is rendered again from its declared view at declared defaults,
// never copied from the live DOM, so nothing the user typed or answered can
// reach the image, and answer controls (options, confirm, form, submit) are
// dropped outright. The rendered markup is serialized into an SVG foreignObject
// together with the plugin stylesheet and the host theme tokens resolved from
// the live document, so the image follows the current light or dark theme.
import { asText, resolve, viewScope } from './core/index.js'
import { chartData, chartMarkdown } from './chart.tsx'
import { applyDvuiColorScheme, serializeHostThemeDeclarations } from './canvas/theme-bridge.ts'
import { PLUGIN_NAME, type ViewNode } from './contracts.ts'
import { english, type ViewT } from './ui.tsx'

/** Answer controls: dropped from an export, because their values are the user's. */
const ANSWER_TYPES = new Set(['options', 'confirm', 'form', 'submit', 'actions', 'wizard', 'suggestions', 'quiz', 'flashcard', 'stepper'])

/**
 * The declared view without its answer controls. Local inputs stay, so a card
 * exports as the calculator it declares; the caller renders it with no values,
 * which leaves every input at its declared default.
 */
export function sanitizeViewForExport(view: ViewNode): ViewNode {
  const walk = (node: ViewNode): ViewNode | undefined => {
    if (ANSWER_TYPES.has(node.type)) return undefined
    const next: ViewNode = { ...node }
    if (Array.isArray(node.children)) {
      next.children = node.children.map(walk).filter((child): child is ViewNode => child !== undefined)
    }
    return next
  }
  // A card that is nothing but an answer control exports as its title alone.
  return walk(view) ?? { type: 'stack', children: [] }
}

/** Whether the card holds anything a Markdown table can carry. */
export function hasTabular(view: ViewNode): boolean {
  if (view.type === 'table' || view.type === 'chart' || view.type === 'explore') return true
  return (view.children ?? []).some(hasTabular)
}

const mdCell = (value: unknown): string => asText(value).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')

function cellMarkdownValue(cell: unknown, lookup: (name: string) => unknown): unknown {
  if (cell !== null && typeof cell === 'object' && !Array.isArray(cell) && (cell as { type?: unknown }).type === 'badge') {
    return resolve((cell as { text?: unknown }).text, lookup, '')
  }
  return resolve(cell, lookup, '')
}

function tableMarkdown(node: ViewNode, lookup: (name: string) => unknown): string | undefined {
  const columns = (Array.isArray(node.columns) ? node.columns : []) as { key?: string; label: string }[]
  const rows = (Array.isArray(node.rows) ? node.rows : []).map(row => (Array.isArray(row) ? row : []).map(cell => cellMarkdownValue(cell, lookup)))
  if (columns.length === 0 && rows.length === 0) return undefined
  const width = Math.max(columns.length, ...rows.map(row => row.length), 1)
  const line = (cells: string[]) => '| ' + Array.from({ length: width }, (_, index) => cells[index] ?? '').join(' | ') + ' |'
  return [
    line(columns.map(column => mdCell(column.label ?? column.key))),
    line(Array.from({ length: width }, () => '---')),
    ...rows.map(row => line(row.map(mdCell))),
  ].join('\n')
}

function dataRowsMarkdown(data: unknown): string | undefined {
  if (!Array.isArray(data) || data.length === 0) return undefined
  const keys: string[] = []
  const seen = new Set<string>()
  for (const row of data) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) continue
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) { seen.add(key); keys.push(key) }
    }
  }
  if (keys.length === 0) return undefined
  const line = (cells: string[]) => '| ' + cells.join(' | ') + ' |'
  return [
    line(keys.map(mdCell)),
    line(keys.map(() => '---')),
    ...data.map(row => {
      const rec = row !== null && typeof row === 'object' && !Array.isArray(row) ? row as Record<string, unknown> : {}
      return line(keys.map(key => mdCell(rec[key] ?? '')))
    }),
  ].join('\n')
}

/**
 * Every table and chart of a card as GitHub-flavoured Markdown tables, in card
 * order. Charts read the same data the chart's own copy-data action copies.
 * @param view - the card's view.
 * @param t - widget translator, for the unnamed-series headings.
 * @param lookup - value scope; defaults to the declared inputs.
 */
export function cardMarkdown(view: ViewNode, t: ViewT = english, lookup: (name: string) => unknown = viewScope(view)): string {
  const sections: string[] = []
  const walk = (node: ViewNode) => {
    if (node.type === 'table') {
      const table = tableMarkdown(node, lookup)
      if (table !== undefined) sections.push(table)
    } else if (node.type === 'explore' || (node.type === 'chart' && node.kind === 'scatter')) {
      const table = dataRowsMarkdown(node.data)
      if (table !== undefined) sections.push(table)
    } else if (node.type === 'chart') {
      const data = chartData(node, lookup)
      // A sankey, gantt or boxplot carries its rows outside `categories`.
      if (data.categories.length > 0 || data.boxes.length > 0 || data.links.length > 0 || data.tasks.length > 0) sections.push(chartMarkdown(data, t))
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(view)
  return sections.join('\n\n')
}

const escapeAttribute = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export type ExportSvgInput = {
  /** Serialized XHTML of the rendered card. */
  markup: string
  /** The plugin stylesheet in effect, so the image matches the live card. */
  css: string
  /** Resolved host theme declarations, including color-scheme. */
  declarations: string
  scheme: 'light' | 'dark'
  width: number
  height: number
}

/** Wrap rendered card markup in a self-contained SVG that a browser can rasterize. */
export function buildExportSvg({ markup, css, declarations, scheme, width, height }: ExportSvgInput): string {
  const sheet = css.replace(/]]>/g, ']] >')
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '">'
    + '<foreignObject x="0" y="0" width="' + width + '" height="' + height + '">'
    + '<div xmlns="http://www.w3.org/1999/xhtml" class="dvui-root" data-dvui-scheme="' + scheme + '" style="' + escapeAttribute(declarations) + '">'
    + '<style><![CDATA[' + sheet + ']]></style>' + markup + '</div></foreignObject></svg>'
}

/** The plugin stylesheet the live document injected, or an empty sheet. */
export function readPluginCss(doc: Document): string {
  return doc.querySelector('style[data-plugin="' + PLUGIN_NAME + '"]')?.textContent ?? ''
}

/**
 * A clone of the rendered export card that an SVG image can carry: a canvas
 * cannot travel in one, so it becomes a note, and an image that is not inline
 * data is dropped rather than left to fail inside the rasterizer.
 */
export function prepareExportNode(host: HTMLElement, doc: Document, note: string): HTMLElement {
  const clone = host.cloneNode(true) as HTMLElement
  // Strip offscreen hiding/positioning styles (e.g. opacity:0; left:-10000px) so
  // the serialized markup renders visibly inside the SVG foreignObject viewport.
  clone.removeAttribute('style')
  clone.removeAttribute('aria-hidden')
  for (const localNote of [...clone.querySelectorAll('.dvui-local-note')]) localNote.remove()
  for (const canvas of [...clone.querySelectorAll('canvas')]) {
    const placeholder = doc.createElement('p')
    placeholder.className = 'dvui-export-note'
    placeholder.textContent = note
    canvas.replaceWith(placeholder)
  }
  for (const image of [...clone.querySelectorAll('img')]) {
    if (!(image.getAttribute('src') ?? '').startsWith('data:')) image.remove()
  }
  // A cloned control keeps its attributes, not the value the browser holds, so
  // the declared default each control renders with is written back into the clone.
  const live = [...host.querySelectorAll('input, textarea, select')]
  const copies = [...clone.querySelectorAll('input, textarea, select')]
  live.forEach((source, index) => {
    const target = copies[index]
    if (target === undefined) return
    const tag = source.tagName.toLowerCase()
    const value = (source as HTMLInputElement).value
    if (tag === 'textarea') target.textContent = value
    else if (tag === 'select') {
      for (const option of [...target.querySelectorAll('option')]) {
        if (option.getAttribute('value') === value) option.setAttribute('selected', '')
      }
    } else {
      target.setAttribute('value', value)
      if ((source as HTMLInputElement).checked) target.setAttribute('checked', '')
    }
  })
  return clone
}

async function settle(ms: number): Promise<void> {
  const frame = (): Promise<void> => new Promise(resolve => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { resolve() })
    else setTimeout(resolve, 16)
  })
  // Two frames let a chart measure its width, then the wait covers the views
  // that mount asynchronously (a node graph layout, a scatter plot).
  await frame()
  await frame()
  if (ms > 0) await new Promise<void>(resolve => { setTimeout(resolve, ms) })
}

async function rasterize(svg: string, width: number, height: number, scale: number, doc: Document): Promise<Blob | undefined> {
  const view = doc.defaultView as (Window & typeof globalThis) | null
  const ImageCtor = view?.Image
  if (typeof ImageCtor !== 'function') return undefined
  const image = new ImageCtor()
  const loaded = await new Promise<boolean>(resolve => {
    image.onload = () => { resolve(true) }
    image.onerror = () => { resolve(false) }
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  })
  if (!loaded) return undefined
  const canvas = doc.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d')
  if (context === null) return undefined
  context.scale(scale, scale)
  context.drawImage(image, 0, 0, width, height)
  return await new Promise<Blob | undefined>(resolve => {
    try {
      canvas.toBlob(blob => { resolve(blob ?? undefined) }, 'image/png')
    } catch {
      // A browser that taints the canvas for an SVG foreignObject cannot export.
      resolve(undefined)
    }
  })
}

function download(blob: Blob, fileName: string, doc: Document): boolean {
  const view = doc.defaultView as (Window & typeof globalThis) | null
  const url = view?.URL
  if (url === undefined || typeof url.createObjectURL !== 'function') return false
  const href = url.createObjectURL(blob)
  const anchor = doc.createElement('a')
  anchor.href = href
  anchor.download = fileName
  anchor.rel = 'noopener'
  doc.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => { url.revokeObjectURL(href) }, 1000)
  return true
}

/** The download name for a card: its title as a slug, or a neutral fallback. */
export function exportFileName(title: string): string {
  const slug = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
  return (slug === '' ? 'deep-view-card' : slug) + '.png'
}

export type ExportPngResult = 'exported' | 'empty' | 'failed'

/**
 * Rasterize an already rendered export card and hand the PNG to the browser.
 * @param host - the offscreen root holding the card rendered at declared defaults.
 * @param options - file name, pixel scale, settle wait and the note that replaces a canvas.
 */
export async function exportCardPng(
  host: HTMLElement,
  options: { fileName?: string; scale?: number; settleMs?: number; note?: string; signal?: AbortSignal } = {},
): Promise<ExportPngResult> {
  const doc = host.ownerDocument
  if (!doc?.body) return 'failed'
  try {
    const scheme = applyDvuiColorScheme(host, doc)
    await settle(options.settleMs ?? 350)
    if (options.signal?.aborted) return 'failed'
    const rect = host.getBoundingClientRect()
    const width = Math.round(rect.width || host.scrollWidth)
    const height = Math.round(host.scrollHeight || rect.height)
    if (width <= 1 || height <= 1) return 'empty'
    const view = doc.defaultView as (Window & typeof globalThis) | null
    const Serializer = view?.XMLSerializer
    if (typeof Serializer !== 'function') return 'failed'
    const markup = new Serializer().serializeToString(prepareExportNode(host, doc, options.note ?? 'Interactive view is not included in the image.'))
    const svg = buildExportSvg({ markup, css: readPluginCss(doc), declarations: serializeHostThemeDeclarations(doc, host), scheme, width, height })
    const png = await rasterize(svg, width, height, options.scale ?? 2, doc)
    if (png === undefined || options.signal?.aborted) return 'failed'
    return download(png, options.fileName ?? 'deep-view-card.png', doc) ? 'exported' : 'failed'
  } catch {
    return 'failed'
  }
}
