import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { OFFICIAL_THEME_TOKEN_NAMES, OFFICIAL_FOCUS_RING, officialElevation, officialFocus, officialUiCss } from './official-ui'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const pluginsRoot = join(repoRoot, 'plugins')

/**
 * Host-published custom properties that are structural rather than themed: the
 * primitives and the shell set them per instance, so a stylesheet reads them
 * without the theme ever declaring them.
 */
const STRUCTURAL_TOKENS = new Set([
  '--ds-transition-duration-slow',
  '--dsh-dockkit-strip-inline-start',
  '--dsh-frame-leading-clearance',
  '--dsh-menu-anchor',
  '--dsh-segment-count',
  '--dsh-segment-index',
  '--dsh-sidebar-width',
  '--dsh-toast-hold',
  '--dsh-windows-content-radius',
])

const ALLOWED = new Set([...OFFICIAL_THEME_TOKEN_NAMES, ...STRUCTURAL_TOKENS])

// These two adapters bridge the libraries' public CSS properties to host tokens.
// Keep exceptions local and explicit: they are not additional DSH theme tokens.
const LIBRARY_PROPERTIES = new Map<string, Set<string>>([
  ['plugins/dsh-deep-view/src/math-styles.ts', new Set([
    '--mafs-bg', '--mafs-fg', '--mafs-origin-color', '--mafs-line-color',
    '--mafs-axis-stroke-width', '--grid-line-subdivision-color',
    '--mafs-line-stroke-dash-style', '--mafs-pink',
    '--mafs-blue', '--mafs-green', '--mafs-yellow', '--mafs-red', '--mafs-violet',
    '--movable-point-color', '--movable-point-ring-size',
  ])],
  ['plugins/dsh-deep-view/src/rich-styles.ts', new Set([
    '--xy-edge-stroke-default', '--xy-edge-stroke-selected-default',
    '--xy-attribution-background-color-default', '--xy-minimap-background-color-default',
    '--xy-minimap-mask-background-color-default', '--xy-minimap-mask-stroke-color-default',
    '--xy-minimap-node-background-color-default', '--xy-background-pattern-dots-color-default',
    '--xy-node-color-default', '--xy-node-border-default', '--xy-node-background-color-default',
    '--xy-node-border-radius-default', '--xy-handle-background-color-default',
    '--xy-handle-border-color-default', '--xy-controls-button-background-color-default',
    '--xy-controls-button-background-color-hover-default', '--xy-controls-button-color-default',
    '--xy-controls-button-border-color-default', '--xy-edge-label-background-color-default',
    '--xy-edge-label-color-default',
  ])],
])

// dsh-deep-view owns a plugin-scoped `--dvui-*` palette and motion vocabulary
// (the sanctioned exception in plugins/AGENTS.md); the prefix is allowed in its sources.
const DEEP_VIEW_PALETTE_ROOT = 'plugins/dsh-deep-view/src/'

/** Build output and vendored dependencies carry no authored styling. */
const SKIP_DIRS = new Set(['node_modules', 'lib', 'dist', 'outDir', '.test-output', 'coverage'])

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry) || entry.startsWith('.')) continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) { sourceFiles(full, out); continue }
    if (/\.(tsx?|jsx?|mjs|css)$/.test(entry)) out.push(full)
  }
  return out
}

/** Every `var(--token` reference, plus every `--token:` custom-property set. */
function customProperties(text: string): string[] {
  return [...text.matchAll(/var\(\s*(--[a-z0-9_-]+)/g), ...text.matchAll(/(--[a-z0-9_-]+)\s*:/g)]
    .map(match => match[1]!)
}

/**
 * The contract and this spec define the vocabulary rather than consume it, so
 * they are the one place allowed to mention a token outside the allowlist —
 * the allowlist itself, and the interpolated elevation prefix.
 */
const DEFINITIONS = new Set([
  'plugins/dsh-plugin-kit/src/official-ui.ts',
  'plugins/dsh-plugin-kit/src/official-ui.spec.ts',
])

function filesWithStyling(): string[] {
  return sourceFiles(pluginsRoot)
    .filter(file => /--ds[wh]-/.test(readFileSync(file, 'utf8')))
    .filter(file => !DEFINITIONS.has(file.slice(repoRoot.length).replaceAll('\\', '/')))
}

describe('official UI contract', () => {
  it('names only real theme tokens', () => {
    // A typo in the allowlist would quietly widen what the guard test accepts.
    // The prefixes are the host's three families: themed (dsw), host-published
    // structural (dsh) and plain host (ds).
    for (const name of OFFICIAL_THEME_TOKEN_NAMES) expect(name).toMatch(/^--(dsw|dsh|ds)-[a-z0-9-]+$/)
    expect(new Set(OFFICIAL_THEME_TOKEN_NAMES).size).toBe(OFFICIAL_THEME_TOKEN_NAMES.length)
  })

  it('lets plugin styling reference nothing but official tokens', () => {
    const offenders: string[] = []
    for (const file of filesWithStyling()) {
      const relative = file.slice(repoRoot.length)
      for (const token of new Set(customProperties(readFileSync(file, 'utf8')))) {
        // Private `--_name` custom properties (e.g. a component's animated
        // position channel, `--_p`) are author-owned values, not theme tokens.
        if (token.startsWith('--_')) continue
        const rel = relative.replaceAll('\\', '/')
        if (token.startsWith('--dvui-') && rel.startsWith(DEEP_VIEW_PALETTE_ROOT)) continue
        if (!ALLOWED.has(token) && !LIBRARY_PROPERTIES.get(rel)?.has(token)) offenders.push(`${relative}: ${token}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('scopes every rule to the caller roots and closes what it opens', () => {
    const css = officialUiCss(['a-root', 'b-root'])
    expect(css).toContain('.a-root, .b-root {')
    // Every rule after the scope opener must nest with the parent selector.
    // A rule written as a bare `.dsh-ui-x` would be global, which is the one
    // way this stylesheet could style a neighbouring plugin's markup.
    const body = css.slice(css.indexOf('.a-root, .b-root {') + '.a-root, .b-root {'.length)
    // A rule that does not start with the parent selector is global, which is
    // the one way this stylesheet could reach a neighbouring plugin's markup.
    const global_ = body.split('\n')
      .map(line => line.trim())
      .filter(line => /^[a-zA-Z.#\[][^{]*\{$/.test(line) && !line.startsWith('&'))
    expect(global_).toEqual([])
    // The scope rule stays open for the sheet and closes at the very end, so an
    // unbalanced brace would silently drop every rule after the break.
    const open = (css.match(/{/g) ?? []).length
    expect((css.match(/}/g) ?? []).length).toBe(open)
    expect(css.trimEnd().endsWith('}\n}')).toBe(true)
  })

  it('lets a recipe class style the root element itself, not only a descendant', () => {
    const css = officialUiCss('dsh-fixture')
    // The commonest arrangement is one element that is both the scope and the
    // surface — a card carrying the root class, or a portaled dialog. A
    // descendant-only rule matches neither, and fails silently.
    expect(css).toContain('&.dsh-ui-card, & .dsh-ui-card {')
    expect(css).toContain('&.dsh-ui-surface, & .dsh-ui-surface {')
    expect(css).toContain('&.dsh-ui-field, & .dsh-ui-field {')
    expect(css).toContain('&.dsh-ui-textarea, & .dsh-ui-textarea {')
    // A sibling rule is a different thing and must keep its own shape.
    expect(css).toContain('& .dsh-ui-field + .dsh-ui-field {')
    expect(css).toContain('&.dsh-ui-form > .dsh-ui-field, & .dsh-ui-form > .dsh-ui-field { padding: 12px 0; }')
    expect(css).not.toContain('&.dsh-ui-field, & .dsh-ui-field + .dsh-ui-field')
    expect(css).not.toContain('&.dsh-ui-control, & .dsh-ui-control[aria-invalid')
    expect(css.indexOf('& .dsh-ui-fields-grid > .dsh-ui-field {')).toBeGreaterThan(css.indexOf('& .dsh-ui-field + .dsh-ui-field {'))
    // Every recipe the sheet defines must be reachable from the root.
    const recipes = [...new Set([...css.matchAll(/\.dsh-ui-[a-z0-9-]+/g)].map(m => m[0]))]
    const unreachable = recipes.filter(name => !css.includes(`&${name},`))
    expect(unreachable).toEqual([])
  })

  it('keeps the focus ring and elevation on the host tokens', () => {
    expect(officialFocus()).toBe(`outline: ${OFFICIAL_FOCUS_RING}; outline-offset: 2px`)
    expect(officialFocus('1px')).toContain('outline-offset: 1px')
    expect(officialElevation('prominent')).toBe('border: 0; box-shadow: var(--dsw-elevation-prominent)')
    const css = officialUiCss('dsh-fixture')
    expect(css).toContain(':focus-visible')
    expect(css).toContain(`& .dsh-ui-select:focus-visible { ${officialFocus('1px')}; border-color: var(--dsw-alias-state-business-primary); }`)
    expect(css).toContain('box-shadow: var(--dsw-elevation-stroke)')
    expect(css).not.toMatch(/\boutline(?:-style|-width)?\s*:\s*(?:none|0(?:\.0+)?(?:[a-z%]+)?)(?![A-Za-z0-9_.-])/i)
  })

  it('styles a native textarea with the select shell and only official tokens', () => {
    const css = officialUiCss('dsh-fixture')
    const block = css.slice(css.indexOf('&.dsh-ui-textarea, & .dsh-ui-textarea {'))
    const rule = block.slice(0, block.indexOf('}'))
    expect(rule).toContain('box-sizing: border-box')
    expect(rule).toContain('width: 100%')
    expect(rule).toContain('min-width: 0')
    expect(rule).toContain('resize: vertical')
    expect(rule).toContain('border: 0.5px solid var(--dsw-alias-border-l4)')
    expect(rule).toContain('border-radius: var(--dsw-radius-md)')
    expect(rule).toContain('background: var(--dsw-alias-bg-layer-3)')
    expect(rule).toContain('font-size: 13px')
    expect(rule).toContain('line-height: 1.5')
    expect(rule).toContain('color: var(--dsw-alias-label-primary)')
    expect(css).toContain(`& .dsh-ui-textarea:focus-visible { ${officialFocus('1px')}; border-color: var(--dsw-alias-state-business-primary); }`)
    expect(css).toContain('& .dsh-ui-textarea:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }')
    expect(css).toContain('& .dsh-ui-textarea::placeholder { color: var(--dsw-alias-label-dimmed); }')
    const textareaCss = css.slice(css.indexOf('&.dsh-ui-textarea'), css.indexOf('/* Long panels'))
    for (const token of new Set(customProperties(textareaCss))) expect(ALLOWED.has(token), token).toBe(true)
    expect(textareaCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('never carries a literal colour fallback behind a theme token', () => {
    // The host publishes light and dark, so a colour literal pins one of them
    // and a plugin stylesheet holding one is quietly keeping a private theme.
    // Two things are deliberately not that: a fallback that is itself a token
    // (the focus ring falling back to the business accent, copied from the host)
    // and a font stack, where the fallback names local faces rather than a
    // colour. Deciding this in code rather than in one clever regex: a regex
    // with a negative lookahead silently backtracks into the fallback itself.
    const offenders: string[] = []
    for (const file of filesWithStyling()) {
      const relative = file.slice(repoRoot.length)
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/var\(\s*(--ds[wh]?[a-z0-9-]*)\s*,\s*([^)]+)\)/g)) {
        const [, token, fallback] = match
        if (!token.startsWith('--ds')) continue
        if (fallback!.trimStart().startsWith('var(')) continue
        if (token === '--ds-font-family-code') continue
        // These owner-published layout switches contain display keywords, not colours.
        if (token === '--dsh-composer-model-icon-display' && fallback.trim() === 'none') continue
        if (token === '--dsh-composer-model-text-display' && fallback.trim() === 'inline') continue
        offenders.push(`${relative}: var(${token}, <literal>)`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('never suppresses focus outlines without a paired :focus-visible indicator', () => {
    const offenders: string[] = []
    for (const file of filesWithStyling()) {
      const relative = file.slice(repoRoot.length).replaceAll('\\', '/')
      offenders.push(...findFocusOutlineOffenders(readFileSync(file, 'utf8'), relative))
    }
    expect(offenders).toEqual([])
  })

  it('catches class prefix collisions, tag-only rules, outline variants, and comment cross-talk in focus guard', () => {
    expect(findFocusOutlineOffenders(`
      .foo { outline: none; }
      .foo-bar:focus-visible { outline: 2px solid currentColor; }
      .fooBar:focus-visible { outline: 2px solid currentColor; }
    `, 'prefix.css')).toHaveLength(1)

    expect(findFocusOutlineOffenders(`
      button { outline: none; }
      input:focus { outline: 0; }
    `, 'tags.css')).toHaveLength(2)

    expect(findFocusOutlineOffenders(`
      button { outline: none; }
      button:focus-visible { outline: 2px solid currentColor; }
      input:focus { outline: 0px; }
      .scope input:focus-visible { ${officialFocus()}; }
    `, 'tags-paired.css')).toEqual([])

    expect(findFocusOutlineOffenders(`
      .a { outline: 0px; }
      .b { outline-style: none; }
      .c { outline-width: 0; }
      .d { outline: 0.5px solid currentColor; }
    `, 'variants.css')).toHaveLength(3)

    expect(findFocusOutlineOffenders(`
      /* focus-outline-ok: restored in another file */
      .allowed { outline: none; }
      .leaked { outline: none; }
    `, 'comment-scope.css')).toEqual([
      'comment-scope.css: .leaked sets outline: none/0 without a paired :focus-visible ring',
    ])

    expect(findFocusOutlineOffenders(
      '\n/* focus-outline-ok: restored in sibling sheet, see foo.ts */\n.col0 { outline: none; }\n'
      + '/* focus-outline-ok: inline */ .inline { outline: none; }\n'
      + '.unexempt { outline: none; }\n',
      'comment-col0.css',
    )).toEqual([
      'comment-col0.css: .unexempt sets outline: none/0 without a paired :focus-visible ring',
    ])

    expect(findFocusOutlineOffenders(`
      .btn:not(.disabled) { outline: none; }
      .disabled:focus-visible { outline: 2px solid currentColor; }
      .parent { outline: none; }
      .parent .child:focus-visible { outline: 2px solid currentColor; }
      .nested {
        outline: none;
        &:hover { color: red; }
      }
    `, 'selector-precision.css')).toHaveLength(3)
  })
})

const OUTLINE_SUPPRESSION_RE = /\boutline(?:-style|-width)?\s*:\s*(?:none|0(?:\.0+)?(?:[a-z%]+)?)(?![A-Za-z0-9_.-])/i
const VISIBLE_OUTLINE_RE = /\boutline\s*:(?!\s*(?:none|0(?:\.0+)?(?:[a-z%]+)?)(?![A-Za-z0-9_.-]))/i

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

interface CssRule {
  prelude: string
  selector: string
  body: string
}

function extractCssRules(text: string): CssRule[] {
  const rules: CssRule[] = []
  let preludeStart = 0
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
      continue
    }
    if (ch === '$' && text[i + 1] === '{') {
      const end = text.indexOf('}', i + 2)
      i = end === -1 ? text.length : end + 1
      continue
    }
    if (ch === ';' || ch === '}' || ch === '`') {
      preludeStart = i + 1
      i++
      continue
    }
    if (ch === '{') {
      const prelude = text.slice(preludeStart, i)
      const selector = prelude.replace(/\/\*[\s\S]*?\*\//g, '').trim()
      let j = i + 1
      let lastSemi = -1
      let closed = false
      while (j < text.length) {
        const c = text[j]
        if (c === '/' && text[j + 1] === '*') {
          const end = text.indexOf('*/', j + 2)
          j = end === -1 ? text.length : end + 2
          continue
        }
        if (c === '$' && text[j + 1] === '{') {
          const end = text.indexOf('}', j + 2)
          j = end === -1 ? text.length : end + 1
          continue
        }
        if (c === ';') {
          lastSemi = j
          j++
          continue
        }
        if (c === '{') {
          // Non-leaf block (e.g. @media or native CSS nesting): capture any
          // outer declarations before the nested rule, then descend inside.
          if (selector && lastSemi > i) {
            rules.push({ prelude, selector, body: text.slice(i + 1, lastSemi + 1) })
          }
          break
        }
        if (c === '}') {
          if (selector) {
            rules.push({ prelude, selector, body: text.slice(i + 1, j) })
          }
          i = j + 1
          preludeStart = i
          closed = true
          break
        }
        j++
      }
      if (!closed) {
        preludeStart = i + 1
        i++
      }
      continue
    }
    i++
  }
  return rules
}

function splitTopLevelSelectors(selectorList: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < selectorList.length; i++) {
    const ch = selectorList[i]
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      const part = selectorList.slice(start, i).trim()
      if (part) parts.push(part)
      start = i + 1
    }
  }
  const tail = selectorList.slice(start).trim()
  if (tail) parts.push(tail)
  return parts
}

function extractTarget(selector: string): { className?: string; tagName?: string } {
  const unwrapped = selector
    .replace(/:not\([^()]*\)/gi, '')
    .replace(/:(?:where|is)\(([^()]+)\)/g, ' $1 ')
  const lastCompound = unwrapped.trim().split(/[\s>+~]+/).at(-1) ?? ''
  const classes = [...lastCompound.matchAll(/\.[A-Za-z0-9_-]+/g)].map(m => m[0])
  if (classes.length > 0) return { className: classes.at(-1) }
  const stripped = lastCompound
    .replace(/\[[^\]]*\]/g, '')
    .replace(/::?[A-Za-z-]+(?:\([^)]*\))?/g, '')
    .replace(/#[A-Za-z0-9_-]+/g, '')
    .trim()
  const tagName = stripped.match(/^([A-Za-z][A-Za-z0-9-]*)$/)?.[1]?.toLowerCase()
  return tagName ? { tagName } : {}
}

// Removing native focus outlines (`outline: none` / `outline: 0` / `outline: 0px` /
// `outline-style: none` / `outline-width: 0`) without a visible `:focus-visible`
// ring violates WCAG 2.2 SC 2.4.7 (Failure F78). If a component legitimately
// resets outline on a base rule and restores it in another file, annotate that
// rule with `/* focus-outline-ok: <reason> */`.
function findFocusOutlineOffenders(text: string, label: string): string[] {
  if (!OUTLINE_SUPPRESSION_RE.test(text)) return []

  const hasVisibleFocusRing = (body: string) =>
    VISIBLE_OUTLINE_RE.test(body)
    || /\bofficialFocus\s*\(/.test(body)
    || /\bbox-shadow\s*:[^;]*--dsw-focus-ring-width\b/i.test(body)
    || /\bstroke-opacity\s*:\s*1\b/.test(body)

  const matchesClass = (selector: string, className: string) => {
    const unwrapped = selector
      .replace(/:not\([^()]*\)/gi, '')
      .replace(/:(?:where|is)\(([^()]+)\)/g, ' $1 ')
    const classRe = new RegExp(`${escapeRegExp(className)}(?![A-Za-z0-9_-])`)
    return unwrapped
      .trim()
      .split(/[\s>+~]+/)
      .some(compound => /:focus-visible\b/i.test(compound) && classRe.test(compound))
  }

  const matchesTagFocusVisible = (selector: string, tagName: string) =>
    new RegExp(`(?:^|[\\s>+~(])${escapeRegExp(tagName)}(?![A-Za-z0-9_-])[^\\s>+~]*:focus-visible\\b`, 'i').test(selector)

  const rules = extractCssRules(text)
  const restoringSelectors = rules
    .filter(rule => rule.selector.includes(':focus-visible') && hasVisibleFocusRing(rule.body))
    .flatMap(rule => splitTopLevelSelectors(rule.selector).filter(sel => sel.includes(':focus-visible')))

  const offenders: string[] = []
  for (const rule of rules) {
    if (!OUTLINE_SUPPRESSION_RE.test(rule.body)) continue
    if (
      /\/\*\s*focus-outline-ok:/i.test(rule.body)
      || /\/\*\s*focus-outline-ok:/i.test(rule.prelude)
    ) continue

    for (const sel of splitTopLevelSelectors(rule.selector)) {
      if (sel.includes(':focus-visible')) {
        offenders.push(`${label}: ${sel} suppresses :focus-visible outline`)
        continue
      }

      const { className, tagName } = extractTarget(sel)
      const paired = restoringSelectors.some(restoring => {
        if (className) {
          if (matchesClass(restoring, className)) return true
          // Allow element-level `:focus-visible` rules (e.g. `input:focus-visible`)
          // to pair with a base input class such as `.dvui-input`.
          const suffix = className.match(/-(input|textarea|select|button|summary)$/)?.[1]
          return suffix ? matchesTagFocusVisible(restoring, suffix) : false
        }
        if (tagName) return matchesTagFocusVisible(restoring, tagName)
        return false
      })

      if (!paired) {
        offenders.push(`${label}: ${sel} sets outline: none/0 without a paired :focus-visible ring`)
      }
    }
  }

  return offenders
}
