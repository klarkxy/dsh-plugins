import { describe, expect, it } from 'vitest'
import { checkShownView } from '../core/index.js'
import { parseDeepUi } from '../parser.ts'
import { viewStyles } from '../styles.ts'
import { compileDeepUiLang } from './index.ts'
import { SKELETON_MIN_HEIGHT } from './skeleton.ts'

const lines = (...rows: string[]) => rows.join('\n')

/** A streaming compile that mounted a card, with the slots it still owes. */
function streaming(source: string) {
  const compiled = compileDeepUiLang(source, false)
  if (compiled.state !== 'partial' || compiled.shown === undefined) throw new Error(`expected a partial card, got ${compiled.state}`)
  return { shown: compiled.shown, skeletons: compiled.skeletons ?? [] }
}

describe('deepui-lang streaming skeletons', () => {
  it('keeps an undefined reference in the slot it will fill', () => {
    const { shown, skeletons } = streaming(lines('root = Stack([a, b])', 'a = Text("A")'))
    // The validated view carries only what resolved; the slot is a skeleton.
    expect(shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(skeletons).toEqual([{ path: [], index: 1, shape: 'block' }])
  })

  it('replaces the skeleton in place once the definition arrives', () => {
    const source = lines('root = Stack([a, b])', 'a = Text("A")')
    expect(streaming(source).skeletons).toHaveLength(1)
    const complete = compileDeepUiLang(`${source}\nb = Text("B")`, false)
    expect(complete.state).toBe('complete')
    // Same slot, same order: the card does not move when b arrives.
    expect(complete.state === 'complete' && complete.shown.view.children?.map(child => child.text)).toEqual(['A', 'B'])
  })

  it('gives a skeleton the shape of the component it stands for', () => {
    const { shown, skeletons } = streaming(lines(
      'root = Stack([m, t, c, plain])',
      'plain = Text("P")',
      'm = Metric("M", total)',
      't = Table(cols, rows)',
      'c = Chart("bar", cats, series)',
      'cols = ["A"]',
      'cats = ["Jan"]',
    ))
    expect(skeletons).toEqual([
      { path: [], index: 0, shape: 'metric' },
      { path: [], index: 1, shape: 'rows' },
      { path: [], index: 2, shape: 'chart' },
    ])
    expect(shown.view.children?.map(child => child.type)).toEqual(['text'])
  })

  it('keeps a component whose optional property has not arrived', () => {
    const { shown, skeletons } = streaming(lines('root = Stack([m])', 'm = Metric("M", 1, unit)'))
    expect(skeletons).toEqual([])
    expect(shown.view.children?.[0]?.type).toBe('metric')
  })

  it('records a skeleton at the depth it belongs to', () => {
    const { skeletons } = streaming(lines('root = Stack([row])', 'row = Row([a, b])', 'a = Text("A")'))
    expect(skeletons).toEqual([{ path: [0], index: 1, shape: 'block' }])
  })

  it('collapses a layout whose every child is still a skeleton into one', () => {
    const { shown, skeletons } = streaming(lines('root = Stack([group, tail])', 'tail = Text("T")', 'group = Stack([x, y])'))
    expect(skeletons).toEqual([{ path: [], index: 0, shape: 'block' }])
    expect(shown.view.children?.map(child => child.type)).toEqual(['text'])
  })

  it('never lets a skeleton reach a final body, a reply part or a validated view', () => {
    const source = lines('root = Stack([a, b])', 'a = Text("A")')

    // A final body keeps #75's rules: an unresolved name is an error with its line.
    const final = compileDeepUiLang(source, true)
    expect(final.state).toBe('invalid')
    expect(final.state === 'invalid' && final.error).toContain('unknown name b (line 1)')
    expect(final).not.toHaveProperty('skeletons')

    // What a snapshot, an answer or a revision keeps is the validated view, and
    // it is placeholder-free: the skeletons live beside it, never inside it.
    const { shown } = streaming(source)
    expect(JSON.stringify(shown.view)).not.toContain('skeleton')
    expect(checkShownView(shown.title, shown.view)).not.toHaveProperty('error')

    // A closed fence in a reply is compiled as final, so it stays Markdown.
    expect(parseDeepUi(`\`\`\`deepui\n${source}\n\`\`\``).map(part => part.kind)).toEqual(['markdown'])
  })
})

describe('streaming skeleton styles', () => {
  it('keeps every skeleton rule inside .dvui-root', () => {
    const rules = viewStyles.match(/\.dvui-root [^{}]*\.dvui-skeleton[^{}]*\{[^}]*\}/g) ?? []
    expect(rules.length).toBeGreaterThan(0)
    for (const rule of rules) expect(rule.startsWith('.dvui-root')).toBe(true)
  })

  it('stops the skeleton entrance and shimmer under prefers-reduced-motion', () => {
    // Both are ordinary animations on .dvui-root descendants, so the sheet's
    // single reduced-motion rule already covers them.
    expect(viewStyles).toMatch(/\.dvui-root \.dvui-skeleton \{[^}]*animation:dvui-card-in/)
    expect(viewStyles).toMatch(/\.dvui-root \.dvui-skeleton::after \{[^}]*animation:dvui-shimmer/)
    const reduced = viewStyles.slice(viewStyles.indexOf('@media (prefers-reduced-motion:reduce)'))
    expect(reduced).toContain('.dvui-root *,.dvui-root *::before,.dvui-root *::after { animation:none !important; transition:none !important')
  })

  it('promises each shape a height its component can fill', () => {
    expect(SKELETON_MIN_HEIGHT).toEqual({ block: 44, metric: 80, rows: 96, chart: 160 })
  })
})
