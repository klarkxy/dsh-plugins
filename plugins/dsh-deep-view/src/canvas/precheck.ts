// Lightweight Host-side static precheck and non-echoing credential leak scan
// for `show_canvas` HTML files before or alongside first-paint rendering.
// The 5-pattern redacted secret scan floor is inspired by liliMozi/showcard
// (Agent Showcard 1.0 Specification §7.3, https://github.com/liliMozi/showcard).
import { Script } from 'node:vm'
import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { DEFAULT_ASSET_CONCURRENCY, mapWithConcurrency } from './concurrency.ts'
import { imageMimeOf, type CanvasAssetKind } from './html-source.ts'

type Document = DefaultTreeAdapterMap['document']
type Element = DefaultTreeAdapterMap['element']
type TextNode = DefaultTreeAdapterMap['textNode']

export type CanvasPrecheckCode =
  | 'js-syntax'
  | 'local-module-script'
  | 'base-href'
  | 'missing-asset'
  | 'svg-open-path-fill'
  | 'secret-pattern'
  | 'inline-viewport-unit'
  | 'inline-external-resource'

export type CanvasPrecheckFinding = {
  readonly code: CanvasPrecheckCode
  readonly severity: 'error' | 'warn'
  readonly file: string
  readonly line?: number
  readonly message: string
}

export type ReadPrecheckAsset = (
  relativePath: string,
  meta?: { readonly kind: CanvasAssetKind },
) => Promise<{
  readonly exists: boolean
  readonly text?: string
}>

export type PrecheckCanvasOptions = {
  readonly surface?: 'inline' | 'sidebar'
}

// 5-pattern credential floor adapted from liliMozi/showcard (Agent Showcard 1.0 §7.3).
// Matches are strictly redacted: only the rule category and 1-based line number are reported.
const SECRET_PATTERNS: readonly { id: string; pattern: RegExp }[] = [
  { id: 'AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/u },
  { id: 'sk-* API key', pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/u },
  { id: 'GitHub token', pattern: /\bghp_[A-Za-z0-9]{36}\b/u },
  { id: 'PEM private key', pattern: /-{5}BEGIN [A-Z ]*PRIVATE KEY-{5}/u },
  { id: 'Bearer token', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}\b/u },
]

const MAX_SECRETS_PER_FILE = 5
const MAX_SVG_WARNINGS = 3
const MAX_PRECHECK_ASSETS = 64
const MAX_SECRET_LINE_SCAN_CHARS = 65_536

function attribute(element: Element, name: string): string | undefined {
  return element.attrs.find(attr => attr.name === name)?.value
}

function isRelativeReference(reference: string): boolean {
  return reference.length > 0 && !/^(?:[a-z][a-z\d+.-]*:|[/#?\\])/iu.test(reference) && !reference.includes('\0')
}

function isExternalNetworkReference(reference: string): boolean {
  return /^(?:https?:)?\/\//iu.test(reference.trim())
}

function hasRelativeModuleImport(code: string): boolean {
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/(?:^|[^:])\/\/.*$/gmu, '')
  return /\b(?:import|export)\b[^;'"]*?\bfrom\s*['"]\.\.?\//u.test(stripped)
    || /\bimport\s*\(\s*['"]\.\.?\//u.test(stripped)
    || /\bimport\s*['"]\.\.?\//u.test(stripped)
}

function normalizeRelativeAssetPath(reference: string): string {
  const index = reference.search(/[?#]/u)
  const withoutSuffix = index === -1 ? reference : reference.slice(0, index)
  return withoutSuffix.replace(/^(?:\.\/)+/u, '')
}

function hasExplicitFill(element: Element): boolean {
  if (attribute(element, 'fill') !== undefined) return true
  const style = attribute(element, 'style')
  return style !== undefined && /(?:^|;)\s*fill\s*:/iu.test(style)
}

function hasExplicitStroke(element: Element): boolean {
  if (attribute(element, 'stroke') !== undefined) return true
  const style = attribute(element, 'style')
  return style !== undefined && /(?:^|;)\s*stroke\s*:/iu.test(style)
}

function hasUngatedViewportHeightCss(cssText: string, inlineAttr = false): boolean {
  const stripped = cssText.replace(/\/\*[\s\S]*?\*\//gu, '')
  if (!/\b100d?vh\b/iu.test(stripped)) return false
  if (inlineAttr) return /(?:min-)?height\s*:[^;{}]*\b100d?vh\b/iu.test(stripped)
  for (const rawBlock of stripped.split('}')) {
    const braceIdx = rawBlock.lastIndexOf('{')
    if (braceIdx === -1) continue
    const selector = rawBlock.slice(0, braceIdx)
    const body = rawBlock.slice(braceIdx + 1)
    if (/data-card-sizing\s*=\s*['"]?viewport/iu.test(selector)) continue
    if (/(?:min-)?height\s*:[^;{}]*\b100d?vh\b/iu.test(body)) return true
  }
  return false
}

/** Scan text for common hardcoded secret shapes without ever echoing matched secret text. */
export function scanCanvasSecrets(text: string, fileLabel: string): CanvasPrecheckFinding[] {
  const findings: CanvasPrecheckFinding[] = []
  const lines = text.split(/\r?\n/u)
  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx]!
    if (rawLine.length === 0) continue
    const lineText = rawLine.length > MAX_SECRET_LINE_SCAN_CHARS ? rawLine.slice(0, MAX_SECRET_LINE_SCAN_CHARS) : rawLine
    for (const rule of SECRET_PATTERNS) {
      if (rule.pattern.test(lineText)) {
        const line = idx + 1
        findings.push({
          code: 'secret-pattern',
          severity: 'warn',
          file: fileLabel,
          line,
          message: `Potential hardcoded credential (${rule.id}) detected at ${fileLabel}:${line} [redacted — remove secrets from canvas files].`,
        })
        if (findings.length >= MAX_SECRETS_PER_FILE) return findings
      }
    }
  }
  return findings
}

/** Parse-only classic JavaScript syntax check via `node:vm` (never executes user code). */
export function checkClassicScriptSyntax(code: string, fileLabel: string, lineOffset = 0): CanvasPrecheckFinding | undefined {
  if (code.trim() === '') return undefined
  try {
    void new Script(code, { filename: fileLabel, lineOffset })
    return undefined
  } catch (error) {
    const rawStack = error instanceof Error && typeof error.stack === 'string' ? error.stack : ''
    const locMatch = new RegExp(`${escapeRegExp(fileLabel)}:(\\d+)`, 'u').exec(rawStack)
    const line = locMatch ? Number(locMatch[1]) : (lineOffset > 0 ? lineOffset + 1 : undefined)
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    return {
      code: 'js-syntax',
      severity: 'error',
      file: fileLabel,
      ...(line !== undefined && Number.isFinite(line) ? { line } : {}),
      message: `JavaScript syntax error in ${fileLabel}${line !== undefined ? `:${line}` : ''} — ${reason}`,
    }
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function inlineTextOf(element: Element): string {
  let out = ''
  for (const child of element.childNodes) {
    if (child.nodeName === '#text') out += (child as TextNode).value
  }
  return out
}

/**
 * Run fast static prechecks on an HTML document and its packed relative classic
 * `.js` / `.css` / static image dependencies before returning `show_canvas` to the model.
 */
export async function precheckCanvasHtml(
  html: string,
  filePath: string,
  readAsset?: ReadPrecheckAsset,
  options?: PrecheckCanvasOptions,
): Promise<CanvasPrecheckFinding[]> {
  const findings: CanvasPrecheckFinding[] = [...scanCanvasSecrets(html, filePath)]
  const doc = parse(html, { sourceCodeLocationInfo: true })
  const queuedAssets: { kind: CanvasAssetKind; rawRef: string; cleanPath: string; line?: number }[] = []
  const seenAssets = new Set<string>()
  let hasBaseHref = false
  let svgWarnings = 0
  let inlineVhWarned = false
  const isInline = options?.surface === 'inline'

  const flagInlineExternal = (tagLabel: string, rawUrl: string, line?: number) => {
    findings.push({
      code: 'inline-external-resource',
      severity: 'error',
      file: filePath,
      ...(line !== undefined ? { line } : {}),
      message: `Inline card references external ${tagLabel} "${rawUrl.slice(0, 140)}" at ${filePath}${line !== undefined ? `:${line}` : ''}, which is blocked by the inline self-contained CSP; inline the asset/library or switch show_canvas to surface: "sidebar".`,
    })
  }

  const visit = (node: Document | Element, inSvg: boolean, inheritedFill: boolean, inheritedStroke: boolean): void => {
    for (const child of node.childNodes) {
      const element = child as Element
      if (element.tagName === undefined) continue
      const tag = element.tagName.toLowerCase()
      const line = element.sourceCodeLocation?.startLine
      const nextSvg = inSvg || tag === 'svg'
      const nextFill = (nextSvg && hasExplicitFill(element)) || (inSvg && inheritedFill)
      const nextStroke = (nextSvg && hasExplicitStroke(element)) || (inSvg && inheritedStroke)

      if (isInline && !inlineVhWarned) {
        const inlineStyle = attribute(element, 'style')
        if (inlineStyle !== undefined && hasUngatedViewportHeightCss(inlineStyle, true)) {
          inlineVhWarned = true
          findings.push({
            code: 'inline-viewport-unit',
            severity: 'warn',
            file: filePath,
            ...(line !== undefined ? { line } : {}),
            message: `Inline card uses 100vh/100dvh at ${filePath}${line !== undefined ? `:${line}` : ''}; prefer intrinsic content height or gate full-viewport rules under html[data-card-sizing="viewport"].`,
          })
        } else if (tag === 'style') {
          const css = inlineTextOf(element)
          if (hasUngatedViewportHeightCss(css)) {
            inlineVhWarned = true
            findings.push({
              code: 'inline-viewport-unit',
              severity: 'warn',
              file: filePath,
              ...(line !== undefined ? { line } : {}),
              message: `Inline card <style> uses 100vh/100dvh at ${filePath}${line !== undefined ? `:${line}` : ''}; prefer intrinsic content height or gate full-viewport rules under html[data-card-sizing="viewport"].`,
            })
          }
        }
      }

      if (tag === 'base' && attribute(element, 'href') !== undefined) {
        if (!hasBaseHref) {
          findings.push({
            code: 'base-href',
            severity: 'warn',
            file: filePath,
            ...(line !== undefined ? { line } : {}),
            message: `<base href> at ${filePath}${line !== undefined ? `:${line}` : ''} disables local .js/.css/<img> packing in the sandboxed canvas; remove <base> to pack relative files.`,
          })
        }
        hasBaseHref = true
      } else if (tag === 'script') {
        const type = attribute(element, 'type')?.trim().toLowerCase() ?? ''
        const src = attribute(element, 'src')?.trim()
        const isClassic = type === '' || type === 'text/javascript' || type === 'application/javascript'
        if (src !== undefined && src !== '') {
          if (isInline && isExternalNetworkReference(src)) {
            flagInlineExternal('<script>', src, line)
          } else if (type === 'module' && isRelativeReference(src)) {
            findings.push({
              code: 'local-module-script',
              severity: 'warn',
              file: filePath,
              ...(line !== undefined ? { line } : {}),
              message: `Local ES module script "${src}" at ${filePath}${line !== undefined ? `:${line}` : ''} is skipped by the opaque Blob sandbox; inline the script or use a classic <script src="...">.`,
            })
          } else if (isClassic && isRelativeReference(src)) {
            const cleanPath = normalizeRelativeAssetPath(src)
            if (/\.js$/iu.test(cleanPath) && !seenAssets.has(`script:${cleanPath}`) && queuedAssets.length < MAX_PRECHECK_ASSETS) {
              seenAssets.add(`script:${cleanPath}`)
              queuedAssets.push({ kind: 'script', rawRef: src, cleanPath, ...(line !== undefined ? { line } : {}) })
            }
          }
        } else if (isClassic) {
          const code = inlineTextOf(element)
          const startLine = element.sourceCodeLocation?.startTag?.endLine ?? line ?? 1
          const syntaxError = checkClassicScriptSyntax(code, filePath, Math.max(0, startLine - 1))
          if (syntaxError !== undefined) findings.push(syntaxError)
        } else if (type === 'module') {
          const code = inlineTextOf(element)
          if (hasRelativeModuleImport(code)) {
            findings.push({
              code: 'local-module-script',
              severity: 'warn',
              file: filePath,
              ...(line !== undefined ? { line } : {}),
              message: `Inline <script type="module"> at ${filePath}${line !== undefined ? `:${line}` : ''} imports a relative module path, which cannot resolve inside the opaque Blob sandbox; inline module code or use classic <script src="...">.`,
            })
          }
        }
      } else if (tag === 'link') {
        const rel = attribute(element, 'rel')?.toLowerCase().split(/\s+/u) ?? []
        const href = attribute(element, 'href')?.trim()
        if (rel.includes('stylesheet') && href !== undefined && href !== '') {
          if (isInline && isExternalNetworkReference(href)) {
            flagInlineExternal('<link rel="stylesheet">', href, line)
          } else if (isRelativeReference(href)) {
            const cleanPath = normalizeRelativeAssetPath(href)
            if (/\.css$/iu.test(cleanPath) && !seenAssets.has(`stylesheet:${cleanPath}`) && queuedAssets.length < MAX_PRECHECK_ASSETS) {
              seenAssets.add(`stylesheet:${cleanPath}`)
              queuedAssets.push({ kind: 'stylesheet', rawRef: href, cleanPath, ...(line !== undefined ? { line } : {}) })
            }
          }
        }
      } else if (tag === 'img') {
        const src = attribute(element, 'src')?.trim()
        if (src !== undefined && src !== '') {
          if (isInline && isExternalNetworkReference(src)) {
            flagInlineExternal('<img>', src, line)
          } else if (isRelativeReference(src)) {
            const cleanPath = normalizeRelativeAssetPath(src)
            if (imageMimeOf(cleanPath) !== undefined && !seenAssets.has(`image:${cleanPath}`) && queuedAssets.length < MAX_PRECHECK_ASSETS) {
              seenAssets.add(`image:${cleanPath}`)
              queuedAssets.push({ kind: 'image', rawRef: src, cleanPath, ...(line !== undefined ? { line } : {}) })
            }
          }
        }
      } else if (nextSvg && svgWarnings < MAX_SVG_WARNINGS && !nextFill) {
        if (tag === 'polyline' && (attribute(element, 'points') ?? '').trim() !== '') {
          svgWarnings += 1
          findings.push({
            code: 'svg-open-path-fill',
            severity: 'warn',
            file: filePath,
            ...(line !== undefined ? { line } : {}),
            message: `SVG <polyline> at ${filePath}${line !== undefined ? `:${line}` : ''} omits fill="none" and will render with a default black fill.`,
          })
        } else if (tag === 'path' && nextStroke) {
          const d = (attribute(element, 'd') ?? '').trim()
          if (d !== '' && !/[zZ]\s*$/u.test(d)) {
            svgWarnings += 1
            findings.push({
              code: 'svg-open-path-fill',
              severity: 'warn',
              file: filePath,
              ...(line !== undefined ? { line } : {}),
              message: `Open SVG <path> with stroke at ${filePath}${line !== undefined ? `:${line}` : ''} omits fill="none" and may render as a solid black shape.`,
            })
          }
        }
      }

      visit(element, nextSvg, nextFill, nextStroke)
    }
  }

  visit(doc, false, false, false)

  const normalizedFindings = hasBaseHref
    ? findings.filter(item => item.code !== 'local-module-script')
    : findings

  if (!hasBaseHref && readAsset !== undefined && queuedAssets.length > 0) {
    const htmlInlineVhWarned = inlineVhWarned
    const checkedAssets = await mapWithConcurrency(
      queuedAssets,
      async (item): Promise<{
        readonly findings: CanvasPrecheckFinding[]
        readonly inlineVhFinding?: CanvasPrecheckFinding
      }> => {
        let decodedRef = item.cleanPath
        try {
          decodedRef = decodeURIComponent(item.cleanPath)
        } catch {
          // Keep raw cleanPath when malformed percent-encoding appears.
        }
        const dep = await readAsset(decodedRef, { kind: item.kind })
        if (!dep.exists) {
          return {
            findings: [{
              code: 'missing-asset',
              severity: 'error',
              file: filePath,
              ...(item.line !== undefined ? { line: item.line } : {}),
              message: `Relative ${item.kind} "${item.rawRef}" referenced at ${filePath}${item.line !== undefined ? `:${item.line}` : ''} is missing or unreadable.`,
            }],
          }
        }
        if (dep.text === undefined || item.kind === 'image') {
          return { findings: [] }
        }
        const itemFindings: CanvasPrecheckFinding[] = scanCanvasSecrets(dep.text, decodedRef)
        if (item.kind === 'script') {
          const syntaxError = checkClassicScriptSyntax(dep.text, decodedRef, 0)
          if (syntaxError !== undefined) itemFindings.push(syntaxError)
          return { findings: itemFindings }
        }
        if (isInline && !htmlInlineVhWarned && hasUngatedViewportHeightCss(dep.text)) {
          return {
            findings: itemFindings,
            inlineVhFinding: {
              code: 'inline-viewport-unit',
              severity: 'warn',
              file: decodedRef,
              message: `Inline card stylesheet "${decodedRef}" uses 100vh/100dvh; prefer intrinsic content height or gate full-viewport rules under html[data-card-sizing="viewport"].`,
            },
          }
        }
        return { findings: itemFindings }
      },
      { concurrency: DEFAULT_ASSET_CONCURRENCY },
    )
    for (const result of checkedAssets) {
      normalizedFindings.push(...result.findings)
      if (!inlineVhWarned && result.inlineVhFinding !== undefined) {
        inlineVhWarned = true
        normalizedFindings.push(result.inlineVhFinding)
      }
    }
  }

  return normalizedFindings
}
