import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { resolve, viewScope } from '../core/index.js'
import { T, compileDeepUiLang, mergePatch, mergeStatements, parseDeepUiLang, patchRewritesTitle, tokenize, withTitleStatement } from './index.ts'
import type { ViewNode } from '../contracts.ts'

const lines = (...rows: string[]) => rows.join('\n')
const viewOf = (compiled: ReturnType<typeof compileDeepUiLang>): ViewNode => {
  if (compiled.state !== 'complete' && compiled.state !== 'partial') throw new Error('no view')
  if (!compiled.shown) throw new Error('no partial view')
  return compiled.shown.view
}

describe('deepui-lang streaming', () => {
  it('grows a card through forward references', () => {
    const head = 'root = Stack([a, b])\n'
    const waiting = compileDeepUiLang(head, false)
    expect(waiting.state).toBe('partial')
    expect(waiting.state === 'partial' && waiting.shown).toBeUndefined()

    const oneChild = compileDeepUiLang(`${head}a = Text("A")\n`, false)
    expect(oneChild.state).toBe('partial')
    expect(viewOf(oneChild).children?.map(child => child.type)).toEqual(['text'])
    expect(viewOf(oneChild).children?.[0]?.text).toBe('A')

    const both = compileDeepUiLang(`${head}a = Text("A")\nb = Text("B")\n`, false)
    expect(both.state).toBe('complete')
    expect(viewOf(both).children).toHaveLength(2)
  })

  it('neither errors nor renders half a node when a line is truncated', () => {
    for (const tail of ['b = Text("B', 'b = Text(', 'b = Metric("M", 1', 'b = Row([c']) {
      const compiled = compileDeepUiLang(lines('root = Stack([a, b])', 'a = Text("A")', tail), false)
      expect(compiled.state, tail).toBe('partial')
      expect(viewOf(compiled).children, tail).toHaveLength(1)
      expect(viewOf(compiled).children?.[0]?.text, tail).toBe('A')
    }
  })

  it('drops only the bad line and reports final errors with a line number', () => {
    const orphan = lines('root = Stack([a])', 'a = Text("A")', 'junk = ???')
    const compiled = compileDeepUiLang(orphan, true)
    expect(compiled.state).toBe('complete')
    expect(viewOf(compiled).children).toHaveLength(1)
    expect(parseDeepUiLang(orphan, true).dropped).toEqual([
      { line: 3, id: 'junk', reason: expect.stringContaining('unexpected') },
    ])

    // The error names the line that reads the missing name, not the broken one.
    const referenced = lines('root = Stack([a])', 'a = ???')
    const failed = compileDeepUiLang(referenced, true)
    expect(failed.state).toBe('invalid')
    expect(failed.state === 'invalid' && failed.error).toContain('unknown name a (line 1)')
  })

  it('keeps a streaming body partial while its tail is still open', () => {
    const source = lines('root = Stack([a])', 'a = Text("A")')
    expect(compileDeepUiLang(source, false).state).toBe('complete')
    expect(compileDeepUiLang(`${source}\nb = Text(`, false).state).toBe('partial')
  })

  it('ends an unclosed string at the newline so the finished lines still parse', () => {
    const head = lines('root = Stack([ok, later])', 'ok = Text("OK")')
    for (const bad of ['bad = Text("hello', "bad = Text('hello", 'bad = Text("hello\\']) {
      const compiled = compileDeepUiLang(lines(head, bad, 'later = Text("L")'), true)
      expect(compiled.state, bad).toBe('complete')
      expect(viewOf(compiled).children?.map(child => child.text), bad).toEqual(['OK', 'L'])
    }
  })

  it('keeps the statements after a title that misses its closing quote', () => {
    const compiled = compileDeepUiLang(lines(
      'title = "资源估算',
      'root = Stack([quantity, total])',
      'quantity = Slider("数量", 1, 100, 2)',
      'total = Metric("合计", quantity)',
    ), true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    expect(view.children?.map(child => child.type)).toEqual(['slider', 'metric'])
    expect(view.children?.[1]?.label).toBe('合计')
  })

  it('reuses the compiled result across incomplete mid-line chunks while streaming', () => {
    const prefix = 'root = Stack([a, b])\na = Text("A")\n'
    const first = compileDeepUiLang(`${prefix}b = Text("Hel`, false)
    const second = compileDeepUiLang(`${prefix}b = Text("Hello wor`, false)
    expect(first.state).toBe('partial')
    expect(second).toBe(first)
    const done = compileDeepUiLang(`${prefix}b = Text("Hello world")\n`, false)
    expect(done.state).toBe('complete')
    expect(viewOf(done).children?.[1]?.text).toBe('Hello world')
  })
})

describe('deepui-lang formulas', () => {
  const source = lines(
    'root = Stack([quantity, squared, caret, ratio, verdict])',
    'quantity = Slider("数量", 1, 10, 2)',
    'squared = Metric("平方", quantity ** 2)',
    'caret = Metric("幂", quantity ^ 2)',
    'ratio = Metric("比值", round(quantity / 3, 2))',
    'verdict = Text(quantity > 1 ? "多" : "少")',
  )
  it('lowers exponentiation, calls, ternaries and comparisons', () => {
    const compiled = compileDeepUiLang(source, true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    const scope = viewScope(view)
    const child = (type: string, index: number) => view.children?.filter(node => node.type === type)[index]
    expect(resolve(child('metric', 0)!.value, scope)).toBe(4)
    expect(resolve(child('metric', 1)!.value, scope)).toBe(4)
    expect(resolve(child('metric', 2)!.value, scope)).toBe(0.67)
    expect(resolve(child('text', 0)!.text, scope)).toBe('多')
  })
  it('reads the serialized formula back through the view interpreter', () => {
    const compiled = compileDeepUiLang(source, true)
    const view = viewOf(compiled)
    const squared = view.children?.find(node => node.label === '平方')
    expect(squared?.value).toEqual({ '=': 'quantity ** 2' })
    const ratio = view.children?.find(node => node.label === '比值')
    expect(ratio?.value).toEqual({ '=': 'round((quantity / 3), 2)' })
  })
  it('refuses a lowercase call that is not a formula function', () => {
    const compiled = compileDeepUiLang(lines('root = Stack([m])', 'm = Metric("x", nope(1))'), true)
    expect(compiled.state).toBe('invalid')
    expect(compiled.state === 'invalid' && compiled.error).toContain('unknown function "nope"')
    expect(compiled.state === 'invalid' && compiled.error).toContain('line 2')
  })
  it('refuses a lone & or | that the formula lexer rejects', () => {
    const single = lines('root = Text(2 & 1 ? "a" : "b")')
    expect(compileDeepUiLang(single, true).state).toBe('invalid')
    expect(parseDeepUiLang(single, true).dropped).toEqual([
      { line: 1, id: 'root', reason: expect.stringContaining('unexpected') },
    ])
    // Two characters still lower to the logical operators.
    const both = compileDeepUiLang(lines('root = Text(2 && 1 ? "a" : "b")'), true)
    expect(both.state).toBe('complete')
    expect(resolve(viewOf(both).text, viewScope(viewOf(both)))).toBe('a')
  })
  it('keeps a parenthesised negative base and a bare leading minus apart', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([n, sign, squared, bare])',
      'n = Slider("n", 0, 4, 2)',
      'sign = Metric("符号", (-1) ** n)',
      'squared = Metric("平方", 2 * (-2) ** 2)',
      'bare = Metric("裸", -1 ** n)',
    ), true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    const scope = viewScope(view)
    const metric = (label: string) => resolve(view.children?.find(node => node.label === label)?.value, scope)
    expect(metric('符号')).toBe(1)
    expect(metric('平方')).toBe(8)
    expect(metric('裸')).toBe(-1)
  })
  it('accepts the formula math constants', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([radius, around, euler])',
      'radius = Slider("半径", 0, 10, 1)',
      'around = Metric("周长", 2 * PI * radius)',
      'euler = Metric("常数", E + pi - PI)',
    ), true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    const scope = viewScope(view)
    expect(resolve(view.children?.[1]?.value, scope)).toBeCloseTo(2 * Math.PI, 10)
    expect(resolve(view.children?.[2]?.value, scope)).toBeCloseTo(Math.E, 10)
  })
})

describe('deepui-lang lowering', () => {
  it('gives an input component the statement name as its id', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([quantity, toggle])',
      'quantity = Slider("数量", 1, 10, 2)',
      'toggle = Toggle("开关", true)',
    ), true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    expect(view.children?.[0]?.id).toBe('quantity')
    expect(view.children?.[1]?.id).toBe('toggle')
  })
  it('keeps an explicit id and resolves Edge references to node ids', () => {
    const compiled = compileDeepUiLang(lines(
      'title = "调用链"',
      'root = Flow([client, gateway], [link])',
      'client = Node("客户端", "发起请求", "accent")',
      'gateway = Node("网关", "鉴权", { id: "gw" })',
      'link = Edge(client, gateway, "HTTPS")',
    ), true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    expect(view.type).toBe('flow')
    expect(view.nodes?.map(node => node.id)).toEqual(['client', 'gw'])
    expect(view.edges?.[0]).toMatchObject({ source: 'client', target: 'gw', label: 'HTTPS' })
    expect(compiled.state === 'complete' && compiled.shown.title).toBe('调用链')
  })
  it('lowers input and answer components with their statement ids', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([note, count, pick, send])',
      'note = Input("备注", "写点什么", "ship it")',
      'count = Number("数量", 3, 1, 10, 1, "个")',
      'pick = Choice("模式", [Option("快速", "fast"), Option("精确", "exact")], "fast")',
      'send = Submit("确认提交")',
    ), true)
    expect(compiled.state).toBe('complete')
    const [note, count, pick, send] = viewOf(compiled).children ?? []
    expect(note).toMatchObject({ type: 'input', id: 'note', label: '备注', placeholder: '写点什么', value: 'ship it' })
    expect(count).toMatchObject({ type: 'number', id: 'count', label: '数量', value: 3, min: 1, max: 10, step: 1, unit: '个' })
    expect(pick).toMatchObject({ type: 'choice', id: 'pick', label: '模式', value: 'fast' })
    expect(send).toMatchObject({ type: 'submit', id: 'send', label: '确认提交' })
  })
  it('lowers display components and their items', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([tag, shot, items, refs])',
      'tag = Badge("Live", "good")',
      'shot = Image("https://example.com/a.png", "架构图")',
      'items = Steps([Step("准备", "done"), Step("运行", "active")])',
      'refs = Sources([Source("文档", "https://example.com/docs")])',
    ), true)
    expect(compiled.state).toBe('complete')
    const [tag, shot, items, refs] = viewOf(compiled).children ?? []
    expect(tag).toMatchObject({ type: 'badge', text: 'Live', tone: 'good' })
    expect(shot).toMatchObject({ type: 'image', src: 'https://example.com/a.png', alt: '架构图' })
    expect(items?.items).toEqual([{ label: '准备', status: 'done' }, { label: '运行', status: 'active' }])
    expect(refs?.items).toEqual([{ label: '文档', url: 'https://example.com/docs' }])
  })
  it('lowers a badge written inside a table cell', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([table])',
      'table = Table([Col("svc", "服务"), Col("state", "状态")], [["api", Badge("通过", "good")], ["web", tag]])',
      'tag = Badge("观察", "warn")',
    ), true)
    expect(compiled.state).toBe('complete')
    const table = viewOf(compiled).children?.[0]
    expect(table?.rows).toEqual([
      ['api', { type: 'badge', text: '通过', tone: 'good' }],
      ['web', { type: 'badge', text: '观察', tone: 'warn' }],
    ])
  })
  it('lowers flow groups whose members name node statements', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([flow])',
      'flow = Flow([a, b], [e1], "链路", {direction: "LR", groups: [{id: "gate", label: "门禁", nodes: [a, b]}]})',
      'a = Node("提交", "PR")',
      'b = Node("构建", "CI")',
      'e1 = Edge(a, b, "push")',
    ), true)
    expect(compiled.state).toBe('complete')
    const flow = viewOf(compiled).children?.[0]
    expect(flow?.groups).toMatchObject([{ id: 'gate', label: '门禁', nodes: ['a', 'b'] }])
  })
  it('takes Tabs with no label as one props object', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Tabs({ children: [p1, p2] })',
      'p1 = Stack([Text("A")], {label: "一"})',
      'p2 = Stack([Text("B")], {label: "二"})',
    ), true)
    expect(compiled.state).toBe('complete')
    expect(viewOf(compiled).children?.map(child => child.label)).toEqual(['一', '二'])
  })
  it('refuses to inline one component twice or around a cycle', () => {
    const twice = compileDeepUiLang(lines('root = Stack([a, a])', 'a = Text("A")'), true)
    expect(twice.state).toBe('invalid')
    expect(twice.state === 'invalid' && twice.error).toContain('used more than once')

    const cycle = compileDeepUiLang(lines('root = Stack([a])', 'a = Stack([b])', 'b = Stack([a])'), true)
    expect(cycle.state).toBe('invalid')
    expect(cycle.state === 'invalid' && cycle.error).toContain('refers to itself')
  })
  it('wraps a non-layout root in a stack so it can carry let', () => {
    const compiled = compileDeepUiLang(lines('root = Metric("总计", total)', 'total = round(1 / 3, 2)'), true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    expect(view.type).toBe('stack')
    expect(view.let).toEqual({ total: 'round((1 / 3), 2)' })
    expect(view.children?.[0]?.type).toBe('metric')
    expect(resolve(view.children?.[0]?.value, viewScope(view))).toBe(0.33)
  })
  it('inlines a literal statement and ignores an orphan', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([caption])',
      'caption = Text(greeting)',
      'greeting = "你好"',
      'orphan = Metric("无人引用", 1)',
    ), true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    expect(view.children).toHaveLength(1)
    expect(view.children?.[0]?.text).toBe('你好')
  })
  it('reads item constructors, string shorthands and named props', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([steps, table, chart])',
      'steps = Steps([Step("一", "done", "完成"), Step("二")])',
      'table = Table(["方案", "耗时"], [["A", 1]])',
      'chart = Chart("bar", ["一月"], [Series("收入", [1])], "元")',
    ), true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    const [steps, table, chart] = view.children ?? []
    expect(steps?.items).toEqual([
      { label: '一', status: 'done', detail: '完成' },
      { label: '二' },
    ])
    expect(table?.columns).toEqual([{ key: 'c0', label: '方案' }, { key: 'c1', label: '耗时' }])
    expect(chart?.series).toEqual([{ name: '收入', values: [1] }])
  })
  it('lowers tabs with labelled panels', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Tabs("方案", [overview, details])',
      'overview = Stack([Text("概览")], {label: "概览"})',
      'details = Stack([Text("细节")], {label: "细节"})',
    ), true)
    expect(compiled.state).toBe('complete')
    const tabs = viewOf(compiled)
    expect(tabs?.type).toBe('tabs')
    expect(tabs?.children?.map(child => child.label)).toEqual(['概览', '细节'])
  })
  it('rejects an unknown component', () => {
    const compiled = compileDeepUiLang(lines('root = Stack([x])', 'x = Widget("nope")'), true)
    expect(compiled.state).toBe('invalid')
    expect(compiled.state === 'invalid' && compiled.error).toContain('unknown component Widget')
  })
  it('reads 10., .5 and 1e the way the formula lexer does', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([quantity, half])',
      'quantity = Slider("数量", 1, 10., 2)',
      'half = Metric("一半", .5)',
    ), true)
    expect(compiled.state).toBe('complete')
    const view = viewOf(compiled)
    expect(view.children?.[0]?.max).toBe(10)
    expect(resolve(view.children?.[1]?.value, viewScope(view))).toBe(0.5)
    // `1e` is `1` and then a name, so the line cannot parse; no NaN reaches a view.
    expect(compileDeepUiLang(lines('root = Table(["v"], [[1e]])'), true).state).toBe('invalid')
    expect(tokenize('x = 1e999').some(token => token.t === T.Num)).toBe(false)
  })
  it('lets the same data list and series feed a second place', () => {
    const compiled = compileDeepUiLang(lines(
      's = Series("收入", [1, quantity, 3])',
      'quantity = Slider("q", 0, 10, 1)',
      'root = Stack([quantity, Chart("bar", ["a", "b", "c"], [s]), Chart("line", ["a", "b", "c"], [s])])',
    ), true)
    expect(compiled.state).toBe('complete')
    const charts = viewOf(compiled).children?.filter(node => node.type === 'chart') ?? []
    expect(charts).toHaveLength(2)
    expect(charts[0]?.series?.[0]?.name).toBe('收入')
    expect(charts[0]?.series).toEqual(charts[1]?.series)

    const shared = compileDeepUiLang(lines(
      'root = Stack([quantity, first, second])',
      'quantity = Slider("q", 0, 10, 1)',
      'vals = [quantity, 2]',
      'first = Table(["v"], [vals])',
      'second = Table(["v"], [vals])',
    ), true)
    expect(shared.state).toBe('complete')
    const tables = viewOf(shared).children?.filter(node => node.type === 'table') ?? []
    expect(tables).toHaveLength(2)
    expect(tables[0]?.rows).toEqual(tables[1]?.rows)
  })
  it('refuses a forbidden key inside a literal object', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Chart("scatter", {id: "plot", data: [{__proto__: {admin: true}, day: 1, cost: 2}], xKey: "day", yKey: "cost"})',
    ), true)
    expect(compiled.state).toBe('invalid')
    expect(compiled.state === 'invalid' && compiled.error).toContain('"__proto__" cannot be a property name')
    expect(({} as Record<string, unknown>).admin).toBeUndefined()
  })
  it('takes a single child written as a reference, like the inline call', () => {
    const compiled = compileDeepUiLang(lines('root = Stack(body)', 'body = Text("你好")'), true)
    expect(compiled.state).toBe('complete')
    expect(viewOf(compiled).children?.map(child => child.text)).toEqual(['你好'])

    const steps = compileDeepUiLang(lines('root = Steps(first)', 'first = Step("一")'), true)
    expect(steps.state).toBe('complete')
    expect(viewOf(steps).items).toEqual([{ label: '一' }])

    // A value that is neither a list nor a node is still refused.
    const refused = compileDeepUiLang(lines('root = Stack(body)', 'body = 1 + 1'), true)
    expect(refused.state).toBe('invalid')
    expect(refused.state === 'invalid' && refused.error).toContain('"body" is not a list')
  })
  it('renames a named value inside an options node, like the positional one', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Options([Option({label: "生成脚本", value: "输出用例"})])',
    ), true)
    expect(compiled.state).toBe('complete')
    expect(viewOf(compiled).options).toEqual([{ label: '生成脚本', description: '输出用例' }])

    // Choice keeps `value`: that is already the field the validator reads.
    const choice = compileDeepUiLang(lines(
      'root = Choice("方案", [Option({label: "A", value: "a"})], "a")',
    ), true)
    expect(choice.state).toBe('complete')
    expect(viewOf(choice).options).toEqual([{ label: 'A', value: 'a' }])
  })
  it('expands a literal statement used as props, id and math points', () => {
    const props = compileDeepUiLang(lines(
      'config = {id: "plot", mathPoints: [{id: "a", x: 0, y: 1}], domain: [-1, 1], range: [-1, 1]}',
      'root = Math(config)',
    ), true)
    expect(props.state).toBe('complete')
    const math = viewOf(props)
    expect(math.type).toBe('math')
    expect(math.id).toBe('plot')
    expect(math.mathPoints).toEqual([{ id: 'a', x: 0, y: 1 }])

    const points = compileDeepUiLang(lines(
      'root = Stack([plot, read])',
      'pts = [{id: "a", x: 0, y: 1}]',
      'plot = Math({id: "plot", mathPoints: pts})',
      'read = Metric("x", aX)',
    ), true)
    expect(points.state).toBe('complete')
    const withPoints = viewOf(points)
    expect(resolve(withPoints.children?.[1]?.value, viewScope(withPoints))).toBe(0)

    const named = compileDeepUiLang(lines(
      'root = Stack([q, total])',
      'myId = "qty"',
      'q = Slider("N", 0, 10, 1, {id: myId})',
      'total = Metric("合计", qty * 2)',
    ), true)
    expect(named.state).toBe('complete')
    const withId = viewOf(named)
    expect(withId.children?.[0]?.id).toBe('qty')
    expect(resolve(withId.children?.[1]?.value, viewScope(withId))).toBe(2)
  })
})

describe('deepui-lang statement patches', () => {
  const card = lines(
    'title = "部署进度"',
    'root = Steps([step1, step2, step3])',
    'step1 = Step("构建", "done")',
    'step2 = Step("测试", "active")',
    'step3 = Step("部署", "pending")',
  )
  it('replaces a statement by name and keeps the rest, title included', () => {
    const compiled = compileDeepUiLang(mergeStatements(card, 'step3 = Step("部署", "done")'), true)
    expect(compiled.state).toBe('complete')
    expect(compiled.state === 'complete' && compiled.shown.title).toBe('部署进度')
    expect(viewOf(compiled).items).toEqual([
      { label: '构建', status: 'done' },
      { label: '测试', status: 'active' },
      { label: '部署', status: 'done' },
    ])
  })
  it('adds a statement the card does not have and deletes one sent as null', () => {
    const added = compileDeepUiLang(mergeStatements(card, lines(
      'root = Steps([step1, step2, step3, step4])',
      'step4 = Step("验收", "pending")',
    )), true)
    expect(added.state).toBe('complete')
    expect(viewOf(added).items).toHaveLength(4)

    const removed = compileDeepUiLang(mergeStatements(card, lines('root = Steps([step1, step2])', 'step3 = null')), true)
    expect(removed.state).toBe('complete')
    expect(viewOf(removed).items?.map(item => item.label)).toEqual(['构建', '测试'])
  })
  it('drops what nothing reaches but keeps title and what it reads', () => {
    expect(mergeStatements(lines(card, 'orphan = Metric("无人引用", 1)'), 'step2 = Step("测试", "done")')).not.toContain('orphan')

    const aliased = lines('title = heading', 'heading = "部署进度"', 'root = Steps([step1])', 'step1 = Step("构建", "pending")')
    const compiled = compileDeepUiLang(mergeStatements(aliased, 'step1 = Step("构建", "done")'), true)
    expect(compiled.state).toBe('complete')
    expect(compiled.state === 'complete' && compiled.shown.title).toBe('部署进度')
  })
  it('keeps an unreadable patch line instead of deleting its name', () => {
    const merged = mergeStatements(card, 'step3 = ???')
    expect(merged).toContain('step3 = ???')
    const compiled = compileDeepUiLang(merged, true)
    expect(compiled.state).toBe('invalid')
    expect(compiled.state === 'invalid' && compiled.error).toContain('unknown name step3')
  })
  it('refuses a patch that yields no statement and one that drops a line beside its statements', () => {
    // A line `split` drops never reaches the statement table, so its name would
    // keep its old definition behind a successful update.
    for (const patch of [
      '- step3 = Step("部署", "done")',
      'step3 Step("部署", "done")',
      'step3 =',
      '# step3 = Step("部署", "done")',
    ]) {
      expect(mergePatch(card, patch), patch).toEqual({ error: expect.stringContaining('(line 1)') })
    }
    expect(mergePatch(card, lines('step2 = Step("测试", "done")', 'step3 Step("部署", "done")')))
      .toEqual({ error: expect.stringContaining('(line 2)') })
    expect(mergePatch(card, lines('step2 = Step("测试", "done")', 'step3 =')))
      .toEqual({ error: expect.stringContaining('(line 2)') })
  })
  it('still merges a readable patch, an unreadable expression and a fenced patch', () => {
    expect(mergePatch(card, 'step3 = Step("部署", "done")'))
      .toEqual({ source: mergeStatements(card, 'step3 = Step("部署", "done")') })
    // `name = ???` is a statement, so it stays in the program and the compile reports it.
    expect(mergePatch(card, 'step3 = ???')).toEqual({ source: expect.stringContaining('step3 = ???') })
    // The fence around a patch that does parse stays ignorable.
    expect(mergePatch(card, lines('```deepui', 'step3 = Step("部署", "done")', '```')))
      .toEqual({ source: expect.stringContaining('step3 = Step("部署", "done")') })
  })
  it('reports whether a patch touches the title and writes the shown title back into the source', () => {
    expect(patchRewritesTitle('title = "新标题"')).toBe(true)
    expect(patchRewritesTitle('title = null')).toBe(true)
    expect(patchRewritesTitle('step3 = Step("部署", "done")')).toBe(false)

    // A source that already says the shown title is left exactly as it is.
    expect(withTitleStatement(card, '部署进度')).toBe(card)
    const untitled = lines('root = Steps([step1])', 'step1 = Step("构建", "done")')
    const titled = withTitleStatement(untitled, '部署进度')
    expect(titled.startsWith('title = "部署进度"')).toBe(true)
    const compiled = compileDeepUiLang(titled, true)
    expect(compiled.state).toBe('complete')
    expect(compiled.state === 'complete' && compiled.shown.title).toBe('部署进度')

    const inner = withTitleStatement(lines('title = "内部标题"', 'root = Steps([step1])', 'step1 = Step("构建", "done")'), '部署进度')
    expect(inner).not.toContain('内部标题')
    expect(inner).toContain('title = "部署进度"')
  })
})

describe('deepui-lang chart ids', () => {
  it('binds a scatter chart statement name to its id and leaves other charts alone', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([plot, bars])',
      'plot = Chart("scatter", { data: [{ day: 1, cost: 2 }], xKey: "day", yKey: "cost" })',
      'bars = Chart("bar", ["A"], [Series("收入", [1])])',
    ), true)
    expect(compiled.state).toBe('complete')
    const [plot, bars] = viewOf(compiled).children ?? []
    expect(plot?.type).toBe('chart')
    expect(plot?.kind).toBe('scatter')
    expect(plot?.id).toBe('plot')
    // A bar chart publishes no selection, so its statement name is not an id.
    expect(bars?.type).toBe('chart')
    expect(bars?.id).toBeUndefined()
  })

  it('refuses a non-scatter chart statement in a value position', () => {
    const compiled = compileDeepUiLang(lines(
      'root = Stack([bars, total])',
      'bars = Chart("bar", ["A"], [Series("收入", [1])])',
      'total = Metric("合计", bars)',
    ), true)
    expect(compiled.state).toBe('invalid')
    expect(compiled.state === 'invalid' && compiled.error).toContain('cannot be used as a value')
  })

  it('keeps URLs intact after an unclosed quote on an earlier line, preserves Math curve lets, and guards depth and size', () => {
    // Unclosed quote on line 1 must not invert quote state on line 2 (`https://`).
    const urlRes = compileDeepUiLang(lines(
      'a = Text("unclosed',
      'root = Sources([Source("Docs", "https://example.com/docs")])',
    ), false)
    expect(urlRes.state).not.toBe('invalid')
    if (urlRes.state === 'complete' || urlRes.state === 'streaming') {
      expect(JSON.stringify(urlRes.shown.view)).toContain('https://example.com/docs')
    }

    // `let` bindings referenced inside Math curve expressions are kept during lowering and patch GC.
    const mathSrc = lines(
      'root = Math({ id: "p", mathPoints: [{ id: "a", x: 1, y: 1 }], curves: [{ expression: "slope * x + aX" }] })',
      'slope = 2 + 1',
    )
    const mathCompiled = compileDeepUiLang(mathSrc, true)
    expect(mathCompiled.state).toBe('complete')
    expect(viewOf(mathCompiled).let).toHaveProperty('slope')
    const patchedMath = mergePatch(mathSrc, 'slope = 4 + 1')
    expect('source' in patchedMath && patchedMath.source).toContain('slope = 4 + 1')

    // Broken `title` patch is refused instead of silently dropping the title.
    expect(mergePatch('title = "Old"\nroot = Text("hi")', 'title = ???')).toHaveProperty('error')

    // Deep expression nesting and oversized source fail cleanly without stack overflow.
    const deep = `root = Text(${'('.repeat(120)}1${')'.repeat(120)})`
    expect(compileDeepUiLang(deep, true).state).toBe('invalid')
    const huge = `root = Text("${'a'.repeat(300000)}")`
    expect(compileDeepUiLang(huge, true).state).toBe('invalid')
  })
})

describe('deepui-lang vendoring', () => {
  const langDir = fileURLToPath(new URL('.', import.meta.url))
  const read = (name: string) => readFileSync(`${langDir}${name}`, 'utf8')
  it('keeps the MIT notice, the copyright line and the upstream path in every vendored file', () => {
    const upstream: Record<string, string> = {
      'tokens.ts': 'packages/lang-core/src/parser/tokens.ts',
      'lexer.ts': 'packages/lang-core/src/parser/lexer.ts',
      'statements.ts': 'packages/lang-core/src/parser/statements.ts',
      'expressions.ts': 'packages/lang-core/src/parser/expressions.ts',
      'ast.ts': 'packages/lang-core/src/parser/ast.ts',
      'parser.ts': 'packages/lang-core/src/parser/parser.ts',
      'merge.ts': 'packages/lang-core/src/parser/merge.ts',
    }
    for (const [file, path] of Object.entries(upstream)) {
      const text = read(file)
      expect(text, file).toContain('Copyright (c) 2011-2024 Thesys Inc.')
      expect(text, file).toContain('Permission is hereby granted, free of charge')
      expect(text, file).toContain('THE SOFTWARE IS PROVIDED "AS IS"')
      expect(text, file).toContain('@openuidev/lang-core@1.2.1')
      expect(text, file).toContain(path)
    }
  })
  it('attributes the vendored parser in NOTICE', () => {
    const notice = readFileSync(`${langDir}../../NOTICE`, 'utf8')
    expect(notice).toContain('thesysdev/openui')
    expect(notice).toContain('@openuidev/lang-core')
    expect(notice).toContain('Copyright (c) 2011-2024 Thesys Inc.')
    expect(notice).toContain('src/lang/lexer.ts')
  })
})
