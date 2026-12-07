// Read-only bridge serializing the host's active official `--dsw-*` CSS custom
// properties and `color-scheme` into the opaque sandboxed canvas document so
// inline and sidebar HTML/SVG cards adapt seamlessly to light and dark themes.
import { OFFICIAL_THEME_TOKEN_NAMES } from '@klarkxy/dsh-plugin-kit/official-ui'

function parseColorRgb(raw: string): [number, number, number] | undefined {
  const value = raw.trim()
  if (value.startsWith('#')) {
    const hex = value.slice(1)
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16)
      const g = Number.parseInt(hex[1]! + hex[1]!, 16)
      const b = Number.parseInt(hex[2]! + hex[2]!, 16)
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b]
    } else if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16)
      const g = Number.parseInt(hex.slice(2, 4), 16)
      const b = Number.parseInt(hex.slice(4, 6), 16)
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b]
    }
    return undefined
  }
  const rgbMatch = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/iu.exec(value)
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])]
  }
  return undefined
}

function readCssProperty(element: Element | null | undefined, style: CSSStyleDeclaration | undefined, name: string): string {
  const computed = style?.getPropertyValue(name)?.trim()
  if (computed) return computed
  const inline = (element as HTMLElement | null | undefined)?.style?.getPropertyValue?.(name)?.trim()
  return inline ?? ''
}

export function inferColorScheme(
  doc: Document,
  rootStyle: CSSStyleDeclaration | undefined,
  scopedTarget?: Element | null,
  scopedStyle?: CSSStyleDeclaration,
): 'light' | 'dark' {
  const root = doc.documentElement
  const attrTheme = (root.getAttribute('data-theme') ?? root.getAttribute('data-color-scheme') ?? '').toLowerCase()
  if (attrTheme.includes('dark')) return 'dark'
  if (attrTheme.includes('light')) return 'light'
  if (root.classList.contains('dark')) return 'dark'
  if (root.classList.contains('light')) return 'light'
  const rawScheme = readCssProperty(scopedTarget, scopedStyle, 'color-scheme')
    || readCssProperty(root, rootStyle, 'color-scheme')
    || scopedStyle?.colorScheme
    || rootStyle?.colorScheme
    || ''
  const cssScheme = rawScheme.toLowerCase()
  if (cssScheme.includes('dark') && !cssScheme.includes('light')) return 'dark'
  if (cssScheme.includes('light') && !cssScheme.includes('dark')) return 'light'
  const bg = readCssProperty(scopedTarget, scopedStyle, '--dsw-alias-bg-base')
    || readCssProperty(root, rootStyle, '--dsw-alias-bg-base')
  const rgb = parseColorRgb(bg)
  if (rgb) {
    const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
    return lum < 128 ? 'dark' : 'light'
  }
  const view = doc.defaultView
  const matchMediaFn = typeof view?.matchMedia === 'function'
    ? view.matchMedia.bind(view)
    : (typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia.bind(globalThis) : undefined)
  if (matchMediaFn && matchMediaFn('(prefers-color-scheme: dark)').matches) {
    return 'dark'
  }
  return 'light'
}

function safeCssValue(value: string): boolean {
  return value.length > 0 && value.length <= 240 && !/[{};<>\\\r\n]/u.test(value)
}

function stampDvuiScheme(root: Element, scheme: 'light' | 'dark'): void {
  if (root.getAttribute('data-dvui-scheme') !== scheme) root.setAttribute('data-dvui-scheme', scheme)
  const style = (root as { style?: CSSStyleDeclaration }).style
  if (style && style.colorScheme !== scheme) style.colorScheme = scheme
}

function readHostColorScheme(doc: Document): 'light' | 'dark' {
  const view = doc.defaultView
  const compute = typeof view?.getComputedStyle === 'function'
    ? view.getComputedStyle.bind(view)
    : (typeof getComputedStyle === 'function' ? getComputedStyle : undefined)
  const rootStyle = compute ? compute(doc.documentElement) : undefined
  // Infer from the host document, not the widget: `.dvui-root { color-scheme: light }`
  // is the default we are about to override.
  return inferColorScheme(doc, rootStyle)
}

/** Tag a `.dvui-root` with the host's light/dark scheme so `--dvui-*` follow it. */
export function applyDvuiColorScheme(root: Element, doc: Document = root.ownerDocument ?? document): 'light' | 'dark' {
  const scheme = readHostColorScheme(doc)
  stampDvuiScheme(root, scheme)
  return scheme
}

/** Keep every `.dvui-root` in `doc` in sync with host theme changes. */
export function watchDvuiColorScheme(doc: Document): () => void {
  const syncAll = () => {
    const roots = doc.querySelectorAll('.dvui-root')
    if (roots.length === 0) return
    const scheme = readHostColorScheme(doc)
    for (const root of roots) stampDvuiScheme(root, scheme)
  }
  syncAll()
  const onMutation = (records: MutationRecord[]) => {
    let themeChanged = false
    const addedRoots: Element[] = []
    for (const record of records) {
      if (record.type === 'attributes') {
        themeChanged = true
        break
      }
      if (record.type === 'childList') {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue
          const el = node as Element
          if (el.classList?.contains('dvui-root')) addedRoots.push(el)
          if (typeof el.querySelectorAll === 'function') {
            for (const nested of el.querySelectorAll('.dvui-root')) addedRoots.push(nested)
          }
        }
      }
    }
    if (themeChanged) {
      syncAll()
    } else if (addedRoots.length > 0) {
      const scheme = readHostColorScheme(doc)
      for (const root of addedRoots) stampDvuiScheme(root, scheme)
    }
  }
  const observer = typeof MutationObserver === 'function' ? new MutationObserver(onMutation) : undefined
  observer?.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'] })
  if (doc.body) observer?.observe(doc.body, { childList: true, subtree: true })
  const mq = typeof doc.defaultView?.matchMedia === 'function'
    ? doc.defaultView.matchMedia('(prefers-color-scheme: dark)')
    : undefined
  mq?.addEventListener?.('change', syncAll)
  return () => {
    observer?.disconnect()
    mq?.removeEventListener?.('change', syncAll)
  }
}

/**
 * Snapshot computed official DSH theme tokens and `color-scheme` from the host DOM
 * as semicolon-delimited CSS declarations suitable for `html { ... }` inside the sandbox.
 */
export function serializeHostThemeDeclarations(doc?: Document, scopeElement?: Element | null): string {
  if (!doc?.documentElement) return ''
  const view = doc.defaultView
  const compute = typeof view?.getComputedStyle === 'function'
    ? view.getComputedStyle.bind(view)
    : (typeof getComputedStyle === 'function' ? getComputedStyle : undefined)
  const rootStyle = compute ? compute(doc.documentElement) : undefined
  const scopedTarget = scopeElement ?? doc.querySelector('.dvui-root')
  const scopedStyle = compute && scopedTarget ? compute(scopedTarget) : undefined
  const scheme = inferColorScheme(doc, rootStyle, scopedTarget, scopedStyle)
  const declarations: string[] = [`color-scheme:${scheme}`]
  for (const token of OFFICIAL_THEME_TOKEN_NAMES) {
    const value = readCssProperty(scopedTarget, scopedStyle, token) || readCssProperty(doc.documentElement, rootStyle, token)
    if (safeCssValue(value)) declarations.push(`${token}:${value}`)
  }
  return declarations.join(';')
}
