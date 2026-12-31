import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { compileDeepUi, parseDeepUi } from './parser.ts'
import { CHART_KINDS, COMPONENTS, REMOVED_CHART_KINDS, REMOVED_COMPONENT_TYPES, resolve, viewScope } from './core/index.js'
import { DEEP_VIEW_POLICY, DEEP_VIEW_PROMPT } from './prompt.ts'
import { DEEP_VIEW_SKILL } from './skill.ts'

const examples = (text: string) => [...text.matchAll(/```deepui\n([\s\S]*?)\n```/g)].map(match => match[1]!)

describe('model-facing Deep View protocols', () => {
  it.each([
    ['direct prompt', DEEP_VIEW_PROMPT],
    ['reference skill', DEEP_VIEW_SKILL],
  ])('compiles every example in the %s through the real reply parser', (_name, text) => {
    const bodies = examples(text)
    expect(bodies.length).toBeGreaterThanOrEqual(2)
    for (const body of bodies) {
      const compiled = compileDeepUi(body)
      expect(compiled, body).toMatchObject({ state: 'complete' })
      const reply = `Explanation\n\n\`\`\`deepui\n${body}\n\`\`\`\n\nSource and caveat`
      const parts = parseDeepUi(reply)
      expect(parts.map(part => part.kind)).toEqual(['markdown', 'view', 'markdown'])
      expect(parts[0]!.text).toContain('Explanation')
      expect(parts[2]!.text).toContain('Source and caveat')
    }
  })

  it('documents no optional DSL argument in front of a required one', () => {
    const tick = String.fromCharCode(96)
    const rows = [DEEP_VIEW_PROMPT, DEEP_VIEW_SKILL]
      .flatMap(text => text.split('\n'))
      .filter(line => line.startsWith('| ' + tick))
    expect(rows.length).toBeGreaterThanOrEqual(15)
    for (const row of rows) {
      const signature = row.split(tick)[1] ?? ''
      const inside = signature.slice(signature.indexOf('(') + 1, signature.lastIndexOf(')'))
      const params = inside.split(',').map(part => part.trim()).filter(Boolean)
      const optional = params.findIndex(part => part.endsWith('?'))
      const required = params.findIndex(part => !part.endsWith('?'))
      if (optional !== -1 && required !== -1) expect(optional, row).toBeGreaterThan(required)
    }
  })

  it('attaches the callout live values to Callout, not to the last Badge signature', () => {
    expect(DEEP_VIEW_PROMPT).toContain('Callout(text, tone?, live?) live: polite/assertive')
    expect(DEEP_VIEW_PROMPT).not.toContain('Badge(text, tone?) live')
    expect(DEEP_VIEW_PROMPT).toContain('Badge(text, tone?)')
  })

  it('keeps both resident sections under 4.5 KB and delegates advanced details', () => {
    expect(Buffer.byteLength(DEEP_VIEW_POLICY + DEEP_VIEW_PROMPT, 'utf8')).toBeLessThan(4500)
    expect(DEEP_VIEW_PROMPT).not.toContain('flow: "forward"')
    expect(DEEP_VIEW_SKILL).not.toContain(DEEP_VIEW_PROMPT)
    expect(DEEP_VIEW_SKILL).not.toContain('### When to use Deep View')
  })

  it('teaches embedding workspace-local images via Image(src, alt, caption?)', () => {
    expect(DEEP_VIEW_PROMPT).toContain('workspace image paths')
    expect(DEEP_VIEW_SKILL).toContain('workspace-relative image path')
    expect(DEEP_VIEW_SKILL).toContain('Image("docs/perf-flamegraph.png"')
  })

  it('keeps canvas visual and motion rules in the on-demand skill only', () => {
    for (const expected of ['Canvas visual and motion discipline', 'prefers-reduced-motion: reduce', 'tabular-nums', '140–240ms', '`transition: all`', 'WCAG AA']) {
      expect(DEEP_VIEW_SKILL).toContain(expected)
    }
    expect(DEEP_VIEW_PROMPT).toContain('Load the `deep-view` skill')
    for (const unexpected of ['tabular-nums', 'prefers-reduced-motion', 'Canvas visual and motion discipline']) {
      expect(DEEP_VIEW_PROMPT).not.toContain(unexpected)
    }
  })

  it('documents Tier 1 native cards and Tier 2 deepui-html/show_canvas cleanly without retired tools or SDK methods', () => {
    expect(DEEP_VIEW_PROMPT).toContain('Tier 1')
    expect(DEEP_VIEW_PROMPT).toContain('Tier 2')
    expect(DEEP_VIEW_PROMPT).toContain('deepui-html')
    expect(DEEP_VIEW_PROMPT).toContain('show_canvas')
    expect(DEEP_VIEW_PROMPT).toContain('window.dv')
    expect(DEEP_VIEW_SKILL).toContain('Sandbox runtime SDK')
    expect(DEEP_VIEW_SKILL).toContain('dv-btn')
    for (const expected of ['when', 'State(', 'Action(', 'currency', 'compact', 'dv-height', 'getState', 'setState', '.dv-c-blue', '.dv-svg-label']) {
      expect(DEEP_VIEW_SKILL, expected).toContain(expected)
    }
    for (const text of [DEEP_VIEW_POLICY, DEEP_VIEW_PROMPT, DEEP_VIEW_SKILL]) {
      for (const removed of ['show_widget', 'dv.state', 'dv.answer', 'Pin to board', 'Export PNG']) {
        expect(text, removed).not.toContain(removed)
      }
      for (const component of REMOVED_COMPONENT_TYPES) {
        expect(text, component).not.toMatch(new RegExp('`' + component + '`'))
      }
      for (const chart of REMOVED_CHART_KINDS) {
        expect(text, chart).not.toMatch(new RegExp('`' + chart + '`'))
      }
    }
    const tick = String.fromCharCode(96)
    for (const kind of CHART_KINDS) {
      expect(DEEP_VIEW_PROMPT).toContain(kind)
    }
    for (const comp of COMPONENTS) {
      expect(DEEP_VIEW_PROMPT.toLowerCase()).toContain(comp.toLowerCase())
    }
    expect(DEEP_VIEW_PROMPT).not.toContain(tick + 'interval' + tick)
    expect(DEEP_VIEW_SKILL).toContain('click-to-select categories')
    for (const token of ['--dsw-alias-bg-base', '--dsw-alias-bg-layer-1', '--dsw-alias-label-primary', '--dsw-alias-label-secondary', '--dsw-alias-border-l2', '--dsw-alias-brand-primary']) {
      expect(DEEP_VIEW_SKILL).toContain(token)
    }
    for (const cls of ['dv-card', 'dv-btn', 'dv-table']) {
      expect(DEEP_VIEW_SKILL).toContain(cls)
    }
    expect(DEEP_VIEW_PROMPT).not.toContain('.dsh/deep-view/')
  })

  it('keeps the inline card example script parseable', () => {
    const bodies = [...DEEP_VIEW_SKILL.matchAll(/```deepui-html\n([\s\S]*?)\n```/g)].map(match => match[1]!)
    expect(bodies.length).toBeGreaterThan(0)
    const scripts = bodies.flatMap(body => [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]!))
    expect(scripts.length).toBeGreaterThan(0)
    for (const code of scripts) expect(() => new Script(code)).not.toThrow()
  })

  it('states the 131072-char inline HTML limit without retired features in READMEs', () => {
    const packageDir = fileURLToPath(new URL('../', import.meta.url))
    const zh = readFileSync(`${packageDir}README.md`, 'utf8')
    const en = readFileSync(`${packageDir}README.en.md`, 'utf8')
    for (const text of [zh, en]) {
      expect(text).toContain('131072')
      expect(text).not.toContain('show_widget')
      expect(text).not.toContain('Pin to board')
      expect(text).not.toContain('Export PNG')
      expect(text).not.toContain('dv.state')
      expect(text).not.toContain('dv.answer')
    }
  })

  it('provides concise architecture and recalculating estimate examples', () => {
    const views = examples(DEEP_VIEW_PROMPT).map(body => compileDeepUi(body))
    expect(views.every(res => res.state === 'complete')).toBe(true)
    const hasSlider = (node: unknown): boolean => Boolean(node && typeof node === 'object' && ((node as { type?: string }).type === 'slider' || ((node as { children?: unknown[] }).children?.some(hasSlider) ?? false)))
    const estimate = views.find(res => res.state === 'complete' && hasSlider(res.shown.view))
    expect(estimate?.state).toBe('complete')
    if (estimate?.state !== 'complete') throw new Error('Missing estimate example')
    const view = estimate.shown.view
    const metric = view.children?.find(node => node.type === 'metric')
    expect(metric).toBeDefined()
    expect(resolve(metric!.value, viewScope(view))).toBe(480)
    expect(resolve(metric!.value, viewScope(view, { nodes: 3 }))).toBe(360)
    expect(estimate.shown.interactive).toBe(false)
  })
})

describe('deepui-lang prompt and skill examples', () => {
  it('compiles every deepui-lang example to a complete card', () => {
    const bodies = [...examples(DEEP_VIEW_PROMPT), ...examples(DEEP_VIEW_SKILL)].filter(body => /^[A-Za-z_]\w*\s*=/.test(body.trim()))
    expect(bodies.length).toBeGreaterThanOrEqual(7)
    for (const body of bodies) expect(compileDeepUi(body), body).toMatchObject({ state: 'complete' })
  })
})
