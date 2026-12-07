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

  it('skeletons a required list that still misses a name and keeps its siblings', () => {
    const { shown, skeletons } = streaming(lines(
      'root = Stack([intro, chart])',
      'intro = Text("概览")',
      'chart = Chart("bar", ["Q1", "Q2"], [revenue])',
    ))
    // `revenue` has not arrived, so the series came back empty: the chart is
    // one skeleton of its own shape and the text beside it still shows.
    expect(shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(skeletons).toEqual([{ path: [], index: 1, shape: 'chart' }])
  })

  it('holds a box plot as a skeleton until every box is written', () => {
    const source = lines(
      'root = Stack([intro, plot])',
      'intro = Text("概览")',
      'plot = Chart("boxplot", { boxes: [a, b], caption: "分布" })',
    )
    const { shown, skeletons } = streaming(source)
    expect(shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(skeletons).toEqual([{ path: [], index: 1, shape: 'chart' }])
    // One written box is still not a chart: the missing box keeps the slot.
    const oneBox = streaming(source + '\na = Box("A", 1, 3, 5, 7, 9)')
    expect(oneBox.shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(oneBox.skeletons).toEqual([{ path: [], index: 1, shape: 'chart' }])
    const complete = compileDeepUiLang(source + '\na = Box("A", 1, 3, 5, 7, 9)\nb = Box("B", 2, 4, 6, 8, 10)', false)
    expect(complete.state).toBe('complete')
  })

  it('holds a wizard as one skeleton until two pages are written', () => {
    const { shown, skeletons } = streaming(lines(
      'root = Stack([intro, survey])',
      'intro = Text("开始")',
      'survey = Wizard("问卷", [page1, page2])',
      'page1 = Stack([name])',
      'name = Input("姓名")',
    ))
    expect(shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(skeletons).toEqual([{ path: [], index: 1, shape: 'block' }])
  })

  it('skeletons a series whose values have not arrived', () => {
    const { shown, skeletons } = streaming(lines(
      'root = Stack([note, chart])',
      'note = Text("N")',
      'chart = Chart("bar", ["Q1"], [Series("收入", revenue)])',
    ))
    // A series without values is half a node, never a chart the validator reads.
    expect(shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(skeletons).toEqual([{ path: [], index: 1, shape: 'chart' }])
  })

  it('skeletons a table whose rows still miss a name instead of drawing it short', () => {
    const { shown, skeletons } = streaming(lines(
      'root = Stack([title, table])',
      'title = Text("T")',
      'table = Table(["A"], [[1], missing])',
    ))
    // An empty or short rows array still validates, so the row that is missing
    // has to become a rows skeleton rather than a table with a row too few.
    expect(shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(skeletons).toEqual([{ path: [], index: 1, shape: 'rows' }])
  })

  it('skeletons an array property that lost an element to a missing name', () => {
    const { shown, skeletons } = streaming(lines(
      'root = Stack([note, curve])',
      'note = Text("N")',
      'curve = Math({ mathPoints: [p1, p2] })',
      'p1 = { id: "a", x: 0, y: 1 }',
    ))
    expect(shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(skeletons).toEqual([{ path: [], index: 1, shape: 'block' }])
  })

  it('skeletons a progress bar written with value and max while a number is missing', () => {
    const named = streaming(lines(
      'root = Stack([intro, bar])',
      'intro = Text("已完成")',
      'bar = Progress("加载", { value: done, max: 100 })',
    ))
    expect(named.shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(named.skeletons).toEqual([{ path: [], index: 1, shape: 'block' }])
    // `value` alone cannot render either: `max` has not arrived.
    const max = streaming(lines(
      'root = Stack([intro, bar])',
      'intro = Text("已完成")',
      'bar = Progress("加载", { value: 30, max: total })',
    ))
    expect(max.shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(max.skeletons).toEqual([{ path: [], index: 1, shape: 'block' }])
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

  it('shifts streaming skeleton paths when root lets wrap a non-stack container', () => {
    const { shown, skeletons } = streaming(lines(
      'root = Grid(2, [m1, m2])',
      'm1 = Metric("Total", total)',
      'total = 40 + 2',
    ))
    // `withLets` wraps the Grid root in a Stack carrying `let`, so the Grid lives
    // at path [0] and the missing `m2` skeleton must target path [0], index 1.
    expect(shown.view.type).toBe('stack')
    expect(shown.view.children?.[0]?.type).toBe('grid')
    expect(skeletons).toEqual([{ path: [0], index: 1, shape: 'block' }])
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

  it('fades children in at any depth only while the card is still streaming', () => {
    // A card that is not growing must not play the entrance: only the streaming
    // card may fade a nested stack or row child in.
    expect(viewStyles).toContain('.dvui-root .dvui-view[data-dvui-streaming] .dvui-stack > *,.dvui-root .dvui-view[data-dvui-streaming] .dvui-row > * { animation:dvui-card-in')
    expect(viewStyles).not.toContain('.dvui-root .dvui-stack > *,.dvui-root .dvui-row > * { animation:')
  })

  it('keeps the stagger cancelled once the fence has finished streaming', () => {
    // A delay that went from 0 back to 40-280ms would fade a node that is
    // already on screen in again, so the marker outlives the stream.
    expect(viewStyles).toContain('.dvui-root .dvui-view[data-dvui-instant] .dvui-body > .dvui-stack > *,.dvui-root .dvui-view[data-dvui-instant] .dvui-body > * { animation-delay:0s }')
    // It has to come after the nth-child delays it overrides.
    expect(viewStyles.indexOf('animation-delay:40ms')).toBeGreaterThan(-1)
    expect(viewStyles.indexOf('[data-dvui-instant]')).toBeGreaterThan(viewStyles.indexOf('animation-delay:40ms'))
  })

  it('promises each shape a height its component can fill', () => {
    expect(SKELETON_MIN_HEIGHT).toEqual({ block: 44, metric: 80, rows: 96, chart: 160 })
  })
})
