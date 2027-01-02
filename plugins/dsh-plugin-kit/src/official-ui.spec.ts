import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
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
  // The conversation shell's shared width axis for transcript, dock cards, composer and takeover cards.
  '--dsh-chat-content-width',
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
    const files = filesWithStyling()
    expect(files.length).toBeGreaterThan(0)
    expect(files.some(file => file.endsWith('.tsx'))).toBe(true)

    const offenders: string[] = []
    for (const file of files) {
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

    // Unclosed /* comment inside one template literal must not swallow later template literals.
    expect(findFocusOutlineOffenders(
      'const a = `.broken { /* unclosed`\nconst b = `.leaked { outline: none; }`\n',
      'unclosed-comment.ts',
    )).toEqual([
      'unclosed-comment.ts: .leaked sets outline: none/0 without a paired :focus-visible ring',
    ])

    // Quoted strings containing `}` and nested `${...}` object/regex literals must not close rules early.
    expect(findFocusOutlineOffenders(
      '.quoted { content: "}"; outline: none; }\n',
      'strings.css',
    )).toHaveLength(1)
    expect(findFocusOutlineOffenders(
      'const css = `.interp { color: ${compute({ value: 1 })}; outline: none; }\n'
      + '.regex { padding: ${s.replace(/}/g, "")}; outline: none; }\n'
      + '.regex-quote { padding: ${s.replace(/"/g, "")}; outline: none; }`\n',
      'interp-and-regex.ts',
    )).toHaveLength(3)

    // Escaped backticks inside a closed CSS comment in a template literal must not drop the rule.
    expect(findFocusOutlineOffenders(
      'const css = `.btn { /* keep \\`outline\\` in sync */ outline: none; }`\n',
      'comment-backtick.ts',
    )).toHaveLength(1)

    // Outer declarations placed *after* a nested block must still be checked.
    expect(findFocusOutlineOffenders(`
      .after-nested {
        &:hover { color: red; }
        outline: none;
      }
    `, 'after-nested.css')).toHaveLength(1)

    // Multi-branch :is()/:where(), nested :not(), narrowed restoring rules,
    // combinators/spaces inside :not()/:has(), and symmetric :not()/:has() pairing.
    expect(findFocusOutlineOffenders(`
      :is(.branch-a, .branch-b) { outline: none; }
      .branch-b:focus-visible { outline: 2px solid currentColor; }
      .nested-not:not(:is(.x, .y)) { outline: none; }
      .y:focus-visible { outline: 2px solid currentColor; }
      .narrow-not { outline: none; }
      .narrow-not:not(.disabled):focus-visible { outline: 2px solid currentColor; }
      .narrow-has { outline: none; }
      .narrow-has:has(> .icon):focus-visible { outline: 2px solid currentColor; }
      .narrow-extra { outline: none; }
      .narrow-extra.active:focus-visible { outline: 2px solid currentColor; }
    `, 'advanced-selectors.css')).toHaveLength(5)

    expect(findFocusOutlineOffenders(`
      .sym-not:not(.disabled) { outline: none; }
      .sym-not:not(.disabled):focus-visible { outline: 2px solid currentColor; }
      .sym-multi-not:not(.a, .b) { outline: none; }
      .sym-multi-not:not(.a,.b):focus-visible { outline: 2px solid currentColor; }
      .sym-has:has(> .icon) { outline: none; }
      .sym-has:has(>.icon):focus-visible { outline: 2px solid currentColor; }
      button:not(:disabled) { outline: none; }
      button:not(:disabled):focus-visible { outline: 2px solid currentColor; }
      button:has(> svg) { outline: none; }
      button:has(>svg):focus-visible { outline: 2px solid currentColor; }
      .with-self-ring { outline: none; }
      .with-self-ring:focus-visible,
      .with-self-ring:has(:focus-visible) { outline: 2px solid currentColor; }
    `, 'symmetric-constraints.css')).toEqual([])

    // Descendant-only `:has(...)` and negated `:focus-visible` rules must never
    // satisfy a restoring `:focus-visible` ring on the suppressed element itself.
    expect(findFocusOutlineOffenders(`
      .negated { outline: none; }
      .negated:not(:focus-visible) { outline: 2px solid currentColor; }
      .container { outline: none; }
      .container:has(:focus-visible) { outline: 2px solid currentColor; }
      .container-child { outline: none; }
      .container-child:has(> .child:focus-visible) { outline: 2px solid currentColor; }
      div { outline: none; }
      div:has(:focus-visible) { outline: 2px solid currentColor; }
      .negated-in-has { outline: none; }
      .negated-in-has:has(:not(:focus-visible)) { outline: 2px solid currentColor; }
    `, 'non-self-focus-visible.css')).toHaveLength(5)

    // TSX files with JSX syntax must still parse via the TSX branch and catch outline suppression.
    expect(findFocusOutlineOffenders(
      'export const View = () => <div className="box"><style>{`.box { outline: none; }`}</style></div>\n',
      'component.tsx',
    )).toEqual([
      'component.tsx: .box sets outline: none/0 without a paired :focus-visible ring',
    ])
  })
})

const OUTLINE_SUPPRESSION_RE = /\boutline(?:-style|-width)?\s*:\s*(?:none|0(?:\.0+)?(?:[a-z%]+)?)(?![A-Za-z0-9_.-])/i
const VISIBLE_OUTLINE_RE = /\boutline\s*:(?!\s*(?:none|0(?:\.0+)?(?:[a-z%]+)?)(?![A-Za-z0-9_.-]))/i

interface CssRule {
  prelude: string
  selector: string
  body: string
}

function extractCssChunks(text: string, label: string): string[] {
  if (!/\.(?:[cm]?tsx?|[cm]?jsx?)$/i.test(label)) return [text]
  const scriptKind = label.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : label.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : /\.[cm]?js$/i.test(label)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS
  const sf = ts.createSourceFile(label, text, ts.ScriptTarget.Latest, false, scriptKind)
  const chunks: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isNoSubstitutionTemplateLiteral(node)) {
      if (node.text.includes('{')) chunks.push(node.text)
      return
    }
    if (ts.isTemplateExpression(node)) {
      let css = node.head.text
      for (const span of node.templateSpans) {
        const exprText = text.slice(span.expression.getStart(sf), span.expression.getEnd())
        css += /\bofficialFocus\s*\(/.test(exprText)
          ? 'officialFocus()'
          : /--dsw-focus-ring-width\b/.test(exprText)
            ? 'var(--dsw-focus-ring-width)'
            : '/*interp*/'
        css += span.literal.text
        visit(span.expression)
      }
      if (css.includes('{')) chunks.push(css)
      return
    }
    if (ts.isStringLiteral(node)) {
      if (node.text.includes('{') && node.text.includes('}')) chunks.push(node.text)
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return chunks
}

function skipQuotedString(text: string, start: number): number {
  const quote = text[start]
  let i = start + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') { i += 2; continue }
    if (ch === quote) return i + 1
    if (ch === '\n' || ch === '\r') return i
    i++
  }
  return text.length
}

function extractCssRules(css: string): CssRule[] {
  interface BlockFrame {
    prelude: string
    selector: string
    ownBody: string
    declStart: number
    lastSemi: number
  }

  const rules: CssRule[] = []
  const stack: BlockFrame[] = []
  let preludeStart = 0
  let i = 0

  while (i < css.length) {
    const ch = css[i]
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end === -1 ? css.length : end + 2
      continue
    }
    if (ch === '"' || ch === "'") {
      i = skipQuotedString(css, i)
      continue
    }
    if (ch === ';') {
      if (stack.length > 0) stack[stack.length - 1]!.lastSemi = i
      else preludeStart = i + 1
      i++
      continue
    }
    if (ch === '{') {
      let prelude: string
      if (stack.length > 0) {
        const parent = stack[stack.length - 1]!
        if (parent.lastSemi >= parent.declStart) {
          parent.ownBody += css.slice(parent.declStart, parent.lastSemi + 1)
          prelude = css.slice(parent.lastSemi + 1, i)
        } else {
          prelude = css.slice(parent.declStart, i)
        }
      } else {
        prelude = css.slice(preludeStart, i)
      }
      const selector = prelude.replace(/\/\*[\s\S]*?\*\//g, '').trim()
      stack.push({ prelude, selector, ownBody: '', declStart: i + 1, lastSemi: -1 })
      i++
      continue
    }
    if (ch === '}') {
      if (stack.length > 0) {
        const frame = stack.pop()!
        frame.ownBody += css.slice(frame.declStart, i)
        if (frame.selector && frame.ownBody.trim()) {
          rules.push({ prelude: frame.prelude, selector: frame.selector, body: frame.ownBody })
        }
        if (stack.length > 0) {
          const parent = stack[stack.length - 1]!
          parent.declStart = i + 1
          parent.lastSemi = -1
        } else {
          preludeStart = i + 1
        }
      } else {
        preludeStart = i + 1
      }
      i++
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
    if (ch === '"' || ch === "'") { i = skipQuotedString(selectorList, i) - 1; continue }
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

function splitTopLevelCompounds(selector: string): string[] {
  const compounds: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (ch === '"' || ch === "'") { i = skipQuotedString(selector, i) - 1; continue }
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    else if (depth === 0 && /[\s>+~]/.test(ch!)) {
      const part = selector.slice(start, i).trim()
      if (part) compounds.push(part)
      start = i + 1
    }
  }
  const tail = selector.slice(start).trim()
  if (tail) compounds.push(tail)
  return compounds
}

function findBalancedEnd(text: string, openIndex: number, openChar: '(' | '['): number {
  const closeChar = openChar === '(' ? ')' : ']'
  let depth = 0
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"' || ch === "'") { i = skipQuotedString(text, i) - 1; continue }
    if (ch === openChar) depth++
    else if (ch === closeChar) {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

function expandWhereIs(selector: string): string[] {
  let depth = 0
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (ch === '"' || ch === "'") { i = skipQuotedString(selector, i) - 1; continue }
    if (ch === '(' || ch === '[') { depth++; continue }
    if (ch === ')' || ch === ']') { depth = Math.max(0, depth - 1); continue }
    if (depth === 0 && ch === ':') {
      const match = /^:(?:where|is)\(/i.exec(selector.slice(i))
      if (!match) continue
      const openIdx = i + match[0].length - 1
      const closeIdx = findBalancedEnd(selector, openIdx, '(')
      if (closeIdx === -1) return [selector]
      const prefix = selector.slice(0, i)
      const inner = selector.slice(openIdx + 1, closeIdx)
      const suffix = selector.slice(closeIdx + 1)
      return splitTopLevelSelectors(inner).flatMap(branch => expandWhereIs(`${prefix}${branch}${suffix}`))
    }
  }
  return [selector]
}

function normalizeConstraintInner(inner: string): string {
  let out = ''
  let i = 0
  while (i < inner.length) {
    const ch = inner[i]!
    if (ch === '"' || ch === "'") {
      const end = skipQuotedString(inner, i)
      out += inner.slice(i, end)
      i = end
      continue
    }
    if (/\s/.test(ch)) {
      while (i < inner.length && /\s/.test(inner[i]!)) i++
      out += ' '
      continue
    }
    if (ch === '>' || ch === '+' || ch === '~' || ch === ',') {
      if (out.endsWith(' ')) out = out.slice(0, -1)
      out += ch
      i++
      while (i < inner.length && /\s/.test(inner[i]!)) i++
      continue
    }
    out += ch
    i++
  }
  return out.trim()
}

function extractConstraints(compound: string): string[] {
  const constraints: string[] = []
  let depth = 0
  for (let i = 0; i < compound.length; i++) {
    const ch = compound[i]
    if (ch === '"' || ch === "'") { i = skipQuotedString(compound, i) - 1; continue }
    if (ch === '(' || ch === '[') { depth++; continue }
    if (ch === ')' || ch === ']') { depth = Math.max(0, depth - 1); continue }
    if (depth === 0 && ch === ':') {
      const match = /^:(not|has)\(/i.exec(compound.slice(i))
      if (!match) continue
      const openIdx = i + match[0].length - 1
      const closeIdx = findBalancedEnd(compound, openIdx, '(')
      if (closeIdx === -1) break
      const name = match[1]!.toLowerCase()
      const inner = normalizeConstraintInner(compound.slice(openIdx + 1, closeIdx))
      // Ignore the host's post-selection focus-return exclusion.
      if (!(name === 'not' && inner === '[data-selection-focus]')) {
        constraints.push(`:${name}(${inner})`)
      }
      i = closeIdx
    }
  }
  return constraints
}

function stripFunctionalPseudosAndAttrs(compound: string): string {
  let result = ''
  for (let i = 0; i < compound.length; i++) {
    const ch = compound[i]
    if (ch === '[') {
      const closeIdx = findBalancedEnd(compound, i, '[')
      if (closeIdx === -1) return result
      i = closeIdx
      continue
    }
    if (ch === ':') {
      const match = /^::?[A-Za-z-]+\(/.exec(compound.slice(i))
      if (match) {
        const openIdx = i + match[0].length - 1
        const closeIdx = findBalancedEnd(compound, openIdx, '(')
        if (closeIdx === -1) return result
        i = closeIdx
        continue
      }
    }
    result += ch
  }
  return result
}

interface SelectorTarget {
  classes: string[]
  tagName?: string
  constraints: string[]
}

function extractTargets(selector: string): SelectorTarget[] {
  const targets: SelectorTarget[] = []
  for (const branch of expandWhereIs(selector)) {
    const lastCompound = splitTopLevelCompounds(branch).at(-1) ?? ''
    const constraints = extractConstraints(lastCompound)
    const bare = stripFunctionalPseudosAndAttrs(lastCompound)
    const classes = [...bare.matchAll(/\.[A-Za-z0-9_-]+/g)].map(m => m[0])
    if (classes.length > 0) {
      targets.push({ classes, constraints })
      continue
    }
    const stripped = bare
      .replace(/::?[A-Za-z-]+/g, '')
      .replace(/#[A-Za-z0-9_-]+/g, '')
      .trim()
    const tagName = stripped.match(/^([A-Za-z][A-Za-z0-9-]*)$/)?.[1]?.toLowerCase()
    if (tagName) targets.push({ classes: [], tagName, constraints })
    else targets.push({ classes: [], constraints })
  }
  return targets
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

  const matchesClass = (restoringSelector: string, target: SelectorTarget) =>
    expandWhereIs(restoringSelector).some(branch =>
      splitTopLevelCompounds(branch).some(compound => {
        const bare = stripFunctionalPseudosAndAttrs(compound)
        if (!/:focus-visible\b/i.test(bare)) return false
        const restoringConstraints = extractConstraints(compound)
        if (!restoringConstraints.every(c => target.constraints.includes(c))) return false
        const restoringClasses = [...bare.matchAll(/\.[A-Za-z0-9_-]+/g)].map(m => m[0])
        return restoringClasses.length > 0 && restoringClasses.every(cls => target.classes.includes(cls))
      }),
    )

  const matchesTagFocusVisible = (restoringSelector: string, tagName: string, targetConstraints: string[]) =>
    expandWhereIs(restoringSelector).some(branch =>
      splitTopLevelCompounds(branch).some(compound => {
        const bare = stripFunctionalPseudosAndAttrs(compound)
        if (!/:focus-visible\b/i.test(bare)) return false
        const restoringConstraints = extractConstraints(compound)
        if (!restoringConstraints.every(c => targetConstraints.includes(c))) return false
        if (/\.[A-Za-z0-9_-]+/.test(bare)) return false
        const stripped = bare
          .replace(/::?[A-Za-z-]+/g, '')
          .replace(/#[A-Za-z0-9_-]+/g, '')
          .trim()
        return stripped.toLowerCase() === tagName
      }),
    )

  const rules = extractCssChunks(text, label).flatMap(extractCssRules)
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

      const targets = extractTargets(sel)
      const paired = targets.length > 0 && targets.every(target =>
        restoringSelectors.some(restoring => {
          if (target.classes.length > 0) {
            if (matchesClass(restoring, target)) return true
            // Allow element-level `:focus-visible` rules (e.g. `input:focus-visible`)
            // to pair with a base input class such as `.dvui-input`.
            const lastClass = target.classes.at(-1)!
            const suffix = lastClass.match(/-(input|textarea|select|button|summary)$/)?.[1]
            return suffix ? matchesTagFocusVisible(restoring, suffix, target.constraints) : false
          }
          if (target.tagName) return matchesTagFocusVisible(restoring, target.tagName, target.constraints)
          return false
        }),
      )

      if (!paired) {
        offenders.push(`${label}: ${sel} sets outline: none/0 without a paired :focus-visible ring`)
      }
    }
  }

  return offenders
}
