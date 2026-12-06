import { describe, expect, it } from 'vitest'
import { checkShownView, compileFormula, createScope, evaluate, inputsSummary, validateViewAnswer, viewInputs, viewScope, resolve } from './core/index.js'

describe('bounded views and formulas', () => {
  it('accepts all supported display components and local input types', () => {
    const view = { type: 'stack', children: [
      { type: 'text', text: 'Text' }, { type: 'metric', label: 'M', value: 3, tone: 'accent' },
      { type: 'table', columns: [{ key: 'x', label: 'X' }], rows: [[1]], caption: 'Summary' },
      { type: 'chart', kind: 'bar', categories: ['A'], series: [{ values: [1] }] },
      { type: 'progress', percent: 25 }, { type: 'callout', text: 'Note' },
      { type: 'sources', items: [{ label: 'Source', url: 'https://example.com' }] },
      { type: 'slider', id: 's', label: 'S', min: 0, max: 10, value: 4 },
      { type: 'number', id: 'n', label: 'N', value: 3 },
      { type: 'choice', id: 'c', label: 'C', options: [{ label: 'One', value: 1 }] },
      { type: 'choice', id: 'mc', label: 'MC', multi: true, allowCustom: true, customPlaceholder: 'Other', options: [{ label: 'Alpha', value: 'a' }, { label: 'Beta', value: 'b' }], value: ['a'] },
      { type: 'toggle', id: 't', label: 'T', value: true },
    ] }
    expect(checkShownView('', view)).not.toHaveProperty('error')
  })
  it('rejects html and malformed formulas without executing source text', () => {
    expect(checkShownView('', { type: 'html', html: '', summary: 'x' }).error).toContain('unknown component')
    expect(checkShownView('', { type: 'text', text: { '=': 'globalThis.process' } }).error).toBeDefined()
    expect(compileFormula('(() => process.exit())()').error).toBeDefined()
  })
  it('calculates bounded expressions, exponentiation, math constants and linked inputs without eval', () => {
    const view = { type: 'stack', let: { total: 'price * count' }, children: [
      { type: 'number', id: 'price', label: 'Price', value: 4 },
      { type: 'slider', id: 'count', label: 'Count', min: 0, max: 10, value: 2 },
      { type: 'metric', label: 'Total', value: { '=': 'format(total, 2)' } },
    ] }
    const scope = viewScope(view, { count: 3 })
    // let formulas compile inside viewScope; the scope itself answers 12.
    expect(scope('total')).toBe(12)
    expect(resolve(view.let.total, scope)).toBe('price * count')
    expect(resolve(view.children[2].value, scope)).toBe('12.00')
    const emptyScope = createScope(new Map(), new Map())
    expect(evaluate(compileFormula('min(max(2, 4), 3)').tree!, emptyScope).value).toBe(3)
    expect(evaluate(compileFormula('2 ** 3 ** 2').tree!, emptyScope).value).toBe(512)
    expect(evaluate(compileFormula('-2^2 + 10').tree!, emptyScope).value).toBe(6)
    expect(evaluate(compileFormula('round(sin(PI / 2) + log2(8), 2)').tree!, emptyScope).value).toBe(4)
  })
  it('supports multi-select choice arrays in count, join and contains formulas and validates allowCustom', () => {
    const shown = checkShownView('Spec', {
      type: 'stack',
      children: [
        { type: 'choice', id: 'mods', label: 'Modules', multi: true, allowCustom: true, options: [{ label: 'Cache', value: 'cache' }, { label: 'Audit', value: 'audit' }], value: ['cache'] },
        { type: 'choice', id: 'env', label: 'Env', allowCustom: true, options: [{ label: 'Staging', value: 'stg' }, { label: 'Prod', value: 'prod' }] },
        { type: 'metric', label: 'Selected', value: { '=': 'count(mods)' } },
        { type: 'text', text: { '=': 'contains(mods, "audit") ? join(mods, " + ") : "basic"' } },
        { type: 'options', id: 'pick', multi: true, allowCustom: true, options: [{ label: 'Approve' }, { label: 'Review' }] },
      ],
    })
    if ('error' in shown) throw new Error(shown.error)
    const scope = viewScope(shown.view, { mods: ['cache', 'audit', 'Tracing'] })
    expect(resolve({ '=': 'count(mods)' }, scope)).toBe(3)
    expect(resolve({ '=': 'contains(mods, "audit") ? join(mods, " + ") : "basic"' }, scope)).toBe('cache + audit + Tracing')
    expect(inputsSummary(shown.view, { mods: ['cache', 'Tracing'], env: 'eu-west-1' })).toBe('Modules=Cache, Tracing; Env=eu-west-1')

    expect(validateViewAnswer(shown.view, 'pick', {
      selected: ['Approve', '  Need benchmark  '],
      inputs: { mods: ['cache', '  Tracing  '], env: '  eu-west-1  ' },
    })).toEqual({
      selected: ['Approve', 'Need benchmark'],
      inputs: { mods: ['cache', 'Tracing'], env: 'eu-west-1' },
    })
    expect(validateViewAnswer(shown.view, 'pick', {
      selected: ['Custom A', 'Custom B'],
    }).error).toContain('at most one custom')
    expect(validateViewAnswer(shown.view, 'pick', {
      selected: ['Approve'],
      inputs: { mods: ['cache', 'Custom 1', 'Custom 2'] },
    }).error).toContain('at most one custom')
  })
  it('accepts input, rank, range, rating, date and likert with their declared defaults', () => {
    const shown = checkShownView('Batch', { type: 'stack', children: [
      { type: 'input', id: 'note', label: 'Note', placeholder: 'Say more', value: 'hi', multiline: true, maxLength: 200 },
      { type: 'rank', id: 'order', label: 'Priority', items: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta', detail: 'Second' }] },
      { type: 'range', id: 'budget', label: 'Budget', min: 0, max: 100, step: 5, value: [20, 60], unit: '元' },
      { type: 'rating', id: 'score', label: 'Score', max: 10, value: 7 },
      { type: 'date', id: 'when', label: 'When', value: ['2026-01-01', '2026-01-31'], min: '2026-01-01', max: '2026-12-31' },
      { type: 'likert', id: 'survey', label: 'Survey', scale: [{ label: 'Low', value: 1 }, { label: 'High', value: 5 }], questions: [{ id: 'q1', label: 'Speed' }, { id: 'q2', label: 'Ease' }], value: { q1: 5 } },
      { type: 'actions', id: 'go', actions: [{ label: 'Approve', value: 'yes', tone: 'primary' }, { label: 'Reject', value: 'no', tone: 'danger' }] },
    ] })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.interactive).toBe(true)
    expect(viewScope(shown.view)('order')).toEqual(['a', 'b'])
    expect(viewScope(shown.view)('budget')).toEqual([20, 60])
    expect(viewScope(shown.view)('survey')).toEqual({ q1: 5 })
  })
  it('keeps a text input a string, links it to formulas and answers a read-only input as declared', () => {
    const shown = checkShownView('Note', { type: 'stack', children: [
      { type: 'input', id: 'note', label: 'Note', value: 'ship it' },
      { type: 'input', id: 'fixed', label: 'Fixed', value: 'declared', readOnly: true },
      { type: 'metric', label: 'Length', value: { '=': 'length(note)' } },
      { type: 'text', text: { '=': 'contains(note, "ship") ? "yes" : "no"' } },
      { type: 'submit', id: 'send' },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    const scope = viewScope(shown.view, { note: 'ship fast' })
    expect(resolve({ '=': 'length(note)' }, scope)).toBe(9)
    expect(resolve({ '=': 'contains(note, "ship") ? "yes" : "no"' }, scope)).toBe('yes')
    // A read-only input answers what the card declared, not what was sent.
    expect(validateViewAnswer(shown.view, 'send', { inputs: { note: 'ship fast', fixed: 'forged' } })).toEqual({ inputs: { note: 'ship fast', fixed: 'declared' } })
    expect(validateViewAnswer(shown.view, 'send', { inputs: { note: 7 } }).error).toContain('expected a string')
    expect(inputsSummary(shown.view, { note: 'ship\nfast', fixed: 'declared' })).toBe('Note=ship fast; Fixed=declared')
  })
  it('rejects a broken rank order, range, rating, date or likert answer', () => {
    expect(checkShownView('', { type: 'rank', id: 'r', label: 'R', items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], value: ['a'] }).error).toContain('every item id exactly once')
    expect(checkShownView('', { type: 'range', id: 'r', label: 'R', min: 0, max: 10, value: [8, 2] }).error).toContain('low no more than high')
    expect(checkShownView('', { type: 'rating', id: 'r', label: 'R', max: 5, value: 6 }).error).toContain('from 0 to 5')
    expect(checkShownView('', { type: 'date', id: 'd', label: 'D', value: '2026-02-30' }).error).toContain('ISO date')
    expect(checkShownView('', { type: 'likert', id: 'l', label: 'L', scale: [{ label: 'Low', value: 1 }, { label: 'High', value: 5 }], questions: [{ id: 'q1', label: 'Q' }], value: { q1: 3 } }).error).toContain('one of the scale values')
    expect(checkShownView('', { type: 'actions', id: 'go', actions: [{ label: 'Go', tone: 'warning' }] }).error).toContain('primary, secondary or danger')

    const shown = checkShownView('', { type: 'stack', children: [
      { type: 'rank', id: 'order', label: 'Order', items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] },
      { type: 'range', id: 'budget', label: 'Budget', min: 0, max: 100, value: [20, 60] },
      { type: 'rating', id: 'score', label: 'Score', value: 3 },
      { type: 'date', id: 'when', label: 'When', value: '2026-01-05', min: '2026-01-01' },
      { type: 'likert', id: 'survey', label: 'Survey', scale: [{ label: 'Low', value: 1 }, { label: 'High', value: 5 }], questions: [{ id: 'q1', label: 'Speed' }] },
      { type: 'submit', id: 'send' },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    expect(validateViewAnswer(shown.view, 'send', { inputs: { order: ['b', 'a'], budget: [30, 70], score: 5, when: '2026-02-01', survey: { q1: 1 } } })).toEqual({
      inputs: { order: ['b', 'a'], budget: [30, 70], score: 5, when: '2026-02-01', survey: { q1: 1 } },
    })
    expect(validateViewAnswer(shown.view, 'send', { inputs: { order: ['a', 'a'] } }).error).toContain('every item id exactly once')
    expect(validateViewAnswer(shown.view, 'send', { inputs: { budget: [10, 500] } }).error).toContain('from 0 to 100')
    expect(validateViewAnswer(shown.view, 'send', { inputs: { score: 9 } }).error).toContain('from 0 to 5')
    expect(validateViewAnswer(shown.view, 'send', { inputs: { when: '2025-12-31' } }).error).toContain('from 2026-01-01')
    expect(validateViewAnswer(shown.view, 'send', { inputs: { survey: { q2: 1 } } }).error).toContain('unknown question')
  })
  it('answers an actions group with the clicked button value', () => {
    const shown = checkShownView('Plan', { type: 'stack', children: [
      { type: 'text', text: 'Proceed?' },
      { type: 'actions', id: 'go', actions: [{ label: 'Continue', value: 'yes', tone: 'primary' }, { label: 'Not now', value: 'no' }] },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    expect(validateViewAnswer(shown.view, 'go', { chosen: 'yes' })).toEqual({ chosen: 'yes' })
    expect(validateViewAnswer(shown.view, 'go', { chosen: 'maybe' }).error).toContain('expected one of')
    expect(validateViewAnswer(shown.view, 'go', { confirmed: true }).error).toContain('values.chosen')
  })
  it('normalizes hyphenated ids, shorthand scales and action labels', () => {
    const shown = checkShownView('', { type: 'stack', children: [
      { type: 'rank', id: 'order', label: 'Order', items: [{ id: 'first-item', title: 'First' }, { id: 'second-item', title: 'Second' }], value: ['second-item', 'first-item'] },
      { type: 'likert', id: 'survey', label: 'Survey', scale: ['Low', 'Mid', 'High'], questions: [{ id: 'q-1', title: 'Speed' }] },
      { type: 'actions', id: 'go', actions: ['Approve', { label: 'Reject', tone: 'DANGER' }] },
      { type: 'input', id: 'code', label: 'Code', value: '007' },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    const [rank, likert, actions, input] = shown.view.children ?? []
    expect(rank?.items).toEqual([{ id: 'first_item', label: 'First' }, { id: 'second_item', label: 'Second' }])
    expect(rank?.value).toEqual(['second_item', 'first_item'])
    expect(likert?.scale).toEqual([{ label: 'Low', value: 1 }, { label: 'Mid', value: 2 }, { label: 'High', value: 3 }])
    expect(likert?.questions).toEqual([{ id: 'q_1', label: 'Speed' }])
    expect(actions?.actions).toEqual([{ label: 'Approve', value: 'Approve' }, { label: 'Reject', tone: 'danger' }])
    // A text default keeps its leading zeros: it is text, not a number.
    expect(input?.value).toBe('007')
  })
  it('accepts badge, gauge, compare, image, gallery and beforeAfter, including a badge inside a table cell', () => {
    const shown = checkShownView('Show', { type: 'stack', children: [
      { type: 'badge', text: 'Live', tone: 'good' },
      { type: 'gauge', label: '达成率', value: 72, max: 100, tone: 'accent', caption: '本季度' },
      { type: 'gauge', label: '健康度', value: 3, max: 5, shape: 'arc' },
      { type: 'compare', columns: [
        { label: '方案 A', highlight: '最快', pros: ['部署简单'], cons: ['成本高'], fit: '小团队', recommended: true },
        { label: '方案 B', pros: ['成本低'], fit: '大团队' },
      ], caption: '对比' },
      { type: 'image', src: 'https://example.com/a.png', alt: '架构图', caption: '图 1' },
      { type: 'gallery', images: [{ src: 'https://example.com/b.png', alt: 'B' }] },
      { type: 'beforeAfter', before: { text: '旧版', label: '之前' }, after: { text: '新版', label: '之后' } },
      { type: 'table', columns: [{ key: 'k', label: 'K' }], rows: [[{ type: 'badge', text: 'OK', tone: 'good' }]] },
    ] })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.interactive).toBe(false)
  })
  it('rejects an untrusted image source, a missing alt, a mixed beforeAfter and a broken badge cell', () => {
    expect(checkShownView('', { type: 'image', src: 'http://example.com/a.png', alt: 'A' }).error).toContain('https address')
    expect(checkShownView('', { type: 'image', src: 'https://example.com/a.png' }).error).toContain('alt')
    expect(checkShownView('', { type: 'gallery', images: [{ src: 'data:image/png;base64,AAA', alt: 'A' }] }).error).toContain('https address')
    expect(checkShownView('', { type: 'beforeAfter', before: { src: 'https://example.com/a.png', alt: 'A' }, after: { text: 'B' } }).error).toContain('both sides')
    expect(checkShownView('', { type: 'compare', columns: [{ label: 'A' }] }).error).toContain('2 to 3 columns')
    expect(checkShownView('', { type: 'gauge', value: 1, max: 0 }).error).toContain('more than 0')
    expect(checkShownView('', { type: 'table', columns: [{ key: 'k', label: 'K' }], rows: [[{ type: 'badge' }]] }).error).toContain('text')
  })
  it('normalizes compare column and gallery image aliases', () => {
    const shown = checkShownView('', { type: 'stack', children: [
      { type: 'compare', columns: [{ title: '方案 A', bestFor: '小团队', recommended: 'true' }, { name: '方案 B' }] },
      { type: 'gallery', images: [{ url: 'https://example.com/a.png', title: 'A' }] },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    const [compare, gallery] = shown.view.children ?? []
    expect(compare?.columns?.[0]).toEqual({ label: '方案 A', fit: '小团队', recommended: true })
    expect(gallery?.images?.[0]).toEqual({ src: 'https://example.com/a.png', alt: 'A' })
  })
  it('accepts a complete decision matrix and refuses an incomplete one', () => {
    const shown = checkShownView('Pick', { type: 'decision', label: '选型', options: [{ id: 'a', label: '方案 A' }, { id: 'b', label: '方案 B' }], criteria: [{ id: 'cost', label: '成本', weight: 60 }, { id: 'speed', label: '速度', weight: 40 }], scores: { a: { cost: 4, speed: 9 }, b: { cost: 9, speed: 4 } } })
    expect(shown).not.toHaveProperty('error')
    expect(checkShownView('', { type: 'decision', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], criteria: [{ id: 'cost', label: '成本', weight: 60 }], scores: { a: { cost: 4 } } }).error).toContain('expected a score row')
    expect(checkShownView('', { type: 'decision', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], criteria: [{ id: 'cost', label: '成本', weight: 60 }], scores: { a: { cost: 4 }, b: { cost: 9, speed: 1 } } }).error).toContain('unknown criterion')
    expect(checkShownView('', { type: 'decision', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], criteria: [{ id: 'cost', label: '成本', weight: 120 }], scores: { a: { cost: 4 }, b: { cost: 9 } } }).error).toContain('from 0 to 100')
    const aliased = checkShownView('', { type: 'decision', options: [{ id: 'plan-a', title: 'A' }, { id: 'plan-b', title: 'B' }], criteria: [{ id: 'unit-cost', title: '成本', weight: '60' }], scores: { 'plan-a': { 'unit-cost': '4' }, 'plan-b': { 'unit-cost': '9' } } })
    if ('error' in aliased) throw new Error(aliased.error)
    expect(aliased.view.scores).toEqual({ plan_a: { unit_cost: 4 }, plan_b: { unit_cost: 9 } })
  })
  it('accepts a calendar schedule and validates the picked event', () => {
    const shown = checkShownView('Plan', { type: 'stack', children: [
      { type: 'calendar', id: 'plan', label: '日程', view: 'week', start: '2026-01-05', events: [
        { id: 'standup', label: '站会', date: '2026-01-05', time: '09:30', tone: 'accent' },
        { id: 'review', label: '评审', date: '2026-01-07' },
      ] },
      { type: 'text', text: { '=': "plan == '' ? '未选择' : '已选择'" } },
      { type: 'submit', id: 'send' },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    expect(viewScope(shown.view)('plan')).toBe('')
    expect(resolve({ '=': "plan == '' ? '未选择' : '已选择'" }, viewScope(shown.view))).toBe('未选择')
    expect(validateViewAnswer(shown.view, 'send', { inputs: { plan: 'review' } })).toEqual({ inputs: { plan: 'review' } })
    expect(validateViewAnswer(shown.view, 'send', { inputs: { plan: 'missing' } }).error).toContain('expected a declared event id')
    expect(inputsSummary(shown.view, { plan: 'review' })).toBe('日程=评审')

    expect(checkShownView('', { type: 'calendar', id: 'c', events: [] }).error).toContain('1 to 60 events')
    expect(checkShownView('', { type: 'calendar', id: 'c', events: [{ id: 'a', label: 'A', date: '2026-02-30' }] }).error).toContain('ISO date')
    expect(checkShownView('', { type: 'calendar', id: 'c', events: [{ id: 'a', label: 'A', date: '2026-01-05', time: '25:00' }] }).error).toContain('HH:MM')
    expect(checkShownView('', { type: 'calendar', id: 'c', view: 'year', events: [{ id: 'a', label: 'A', date: '2026-01-05' }] }).error).toContain('week or month')
    // A hyphenated event id is rewritten, exactly as a flow node id is.
    const aliased = checkShownView('', { type: 'calendar', id: 'c', events: [{ id: 'team-standup', title: '站会', date: '2026-01-05' }] })
    if ('error' in aliased) throw new Error(aliased.error)
    expect(aliased.view.events).toEqual([{ id: 'team_standup', label: '站会', date: '2026-01-05' }])
  })
  it('keeps inputs and answer controls inside a wizard or carousel part of the view', () => {
    const shown = checkShownView('Survey', { type: 'wizard', id: 'survey', label: '问卷', children: [
      { type: 'stack', children: [{ type: 'input', id: 'name', label: 'Name', value: '' }] },
      { type: 'stack', children: [{ type: 'choice', id: 'plan', label: 'Plan', options: [{ label: 'Pro', value: 'pro' }] }] },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.interactive).toBe(true)
    // A container is walked like a layout, so its inputs reach the answer.
    expect(viewInputs(shown.view).map(node => node.id)).toEqual(['name', 'plan'])
    expect(validateViewAnswer(shown.view, 'survey', { inputs: { name: 'Ada', plan: 'pro' } })).toEqual({ inputs: { name: 'Ada', plan: 'pro' } })
    expect(validateViewAnswer(shown.view, 'survey', { inputs: { name: 'Ada', plan: 'nope' } }).error).toContain("expected one of the options' values")

    // A page may answer on its own: an answer control nested in a page is found too.
    const nested = checkShownView('', { type: 'wizard', id: 'w', children: [{ type: 'stack', children: [{ type: 'actions', id: 'go', actions: [{ label: 'Go' }] }] }, { type: 'stack', children: [{ type: 'text', text: 'End' }] }] })
    if ('error' in nested) throw new Error(nested.error)
    expect(validateViewAnswer(nested.view, 'go', { chosen: 'Go' })).toEqual({ chosen: 'Go' })

    expect(checkShownView('', { type: 'wizard', children: [{ type: 'text', text: 'Only page' }] }).error).toContain('2 to 8 pages')
    expect(checkShownView('', { type: 'wizard', id: 'w', pages: [] }).error).toContain('unknown property')
    expect(checkShownView('', { type: 'carousel', children: [{ type: 'metric', label: 'A', value: 1 }, { type: 'metric', label: 'B', value: 2 }] })).not.toHaveProperty('error')
    expect(checkShownView('', { type: 'carousel', children: [] }).error).toContain('1 to 16 children')
  })
  it('accepts the funnel, waterfall, histogram and boxplot kinds and rejects a broken one', () => {
    const shown = checkShownView('Charts', { type: 'stack', children: [
      { type: 'chart', kind: 'funnel', categories: ['Visits', 'Signups'], series: [{ values: [100, 40] }] },
      { type: 'chart', kind: 'waterfall', categories: ['Start', 'Up', 'Down'], series: [{ values: [100, 20, -35] }], unit: '元' },
      { type: 'chart', kind: 'histogram', categories: ['0-10', '10-20'], series: [{ values: [3, 7] }] },
      { type: 'chart', kind: 'boxplot', boxes: [{ label: 'A', min: 1, q1: 3, median: 5, q3: 7, max: 9 }], caption: '分布' },
    ] })
    expect(shown).not.toHaveProperty('error')
    expect(checkShownView('', { type: 'chart', kind: 'funnel', categories: ['A'], series: [{ values: [1] }, { values: [2] }] }).error).toContain('takes one series')
    expect(checkShownView('', { type: 'chart', kind: 'funnel', categories: ['A'], series: [{ values: [-1] }] }).error).toContain('from 0 up')
    expect(checkShownView('', { type: 'chart', kind: 'histogram', categories: ['A'], series: [{ values: [-1] }] }).error).toContain('from 0 up')
    expect(checkShownView('', { type: 'chart', kind: 'boxplot', boxes: [{ label: 'A', min: 5, q1: 3, median: 5, q3: 7, max: 9 }] }).error).toContain('min <= q1')
    expect(checkShownView('', { type: 'chart', kind: 'boxplot', categories: ['A'], series: [{ values: [1] }] }).error).toContain('1 to 12 boxes')
    // A kind that would need a second renderer stays unknown.
    expect(checkShownView('', { type: 'chart', kind: 'treemap', categories: ['A'], series: [{ values: [1] }] }).error).toContain('unknown chart')
    const aliased = checkShownView('', { type: 'chart', kind: 'boxplot', boxes: [{ name: 'A', min: '1', q1: 3, median: 5, q3: 7, max: 9 }] })
    if ('error' in aliased) throw new Error(aliased.error)
    expect(aliased.view.boxes).toEqual([{ label: 'A', min: 1, q1: 3, median: 5, q3: 7, max: 9 }])
  })
  it('takes an https address or a workspace image path for image and gallery', () => {
    const shown = checkShownView('', { type: 'stack', children: [
      { type: 'image', src: 'docs/shot.png', alt: 'Shot' },
      { type: 'gallery', images: [{ src: '.dsh/deep-view/a.webp', alt: 'A' }] },
    ] })
    expect(shown).not.toHaveProperty('error')
    expect(checkShownView('', { type: 'image', src: '../secret.png', alt: 'A' }).error).toContain('workspace image path')
    expect(checkShownView('', { type: 'image', src: '/etc/shot.png', alt: 'A' }).error).toContain('workspace image path')
    expect(checkShownView('', { type: 'image', src: 'notes.txt', alt: 'A' }).error).toContain('workspace image path')
    expect(checkShownView('', { type: 'image', src: 'docs/shot.png', alt: '' }).error).toContain('alt')
    // The beforeAfter slider draws its own pictures, so it stays https only.
    expect(checkShownView('', { type: 'beforeAfter', before: { src: 'docs/a.png', alt: 'A' }, after: { src: 'https://example.com/b.png', alt: 'B' } }).error).toContain('https address')
  })
  it('checks a wizard id like any other answer control and refuses a bad container label', () => {
    const pages = [{ type: 'stack', children: [{ type: 'text', text: 'A' }] }, { type: 'stack', children: [{ type: 'text', text: 'B' }] }]
    const clash = { type: 'stack', children: [
      { type: 'wizard', id: 'go', children: pages },
      { type: 'actions', id: 'go', actions: [{ label: 'Approve', value: 'yes' }] },
    ] }
    expect(checkShownView('', clash).error).toContain('duplicate id')
    expect(checkShownView('', { type: 'wizard', id: '', children: pages }).error).toContain('expected a non-empty string')
    expect(checkShownView('', { type: 'wizard', id: '__proto__', children: pages }).error).toContain('__proto__')
    expect(checkShownView('', { type: 'carousel', label: { bad: true }, children: [{ type: 'text', text: 'A' }] }).error).toContain('label: expected a string')
    const shown = checkShownView('', { type: 'wizard', id: 'w', children: pages })
    if ('error' in shown) throw new Error(shown.error)
    expect(validateViewAnswer(shown.view, 'w', {})).toEqual({})
  })
  it('folds a badge cell and a batch-two tone the way a metric folds them', () => {
    const shown = checkShownView('', { type: 'table', columns: [{ key: 'k', label: 'K' }], rows: [[{ type: 'Badge', text: 1, tone: 'Good' }]] })
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.view.rows?.[0]?.[0]).toEqual({ type: 'badge', text: '1', tone: 'good' })
    const gauge = checkShownView('', { type: 'gauge', value: 1, tone: 'Success' })
    if ('error' in gauge) throw new Error(gauge.error)
    expect(gauge.view.tone).toBe('good')
    const calendar = checkShownView('', { type: 'calendar', id: 'plan', events: [{ id: 'review', label: '评审', date: '2026-01-07', tone: 'good' }, { id: 'b', label: 'B', date: '2026-01-08', tone: 'Accent' }] })
    if ('error' in calendar) throw new Error(calendar.error)
    expect(calendar.view.events?.map(event => event.tone)).toEqual(['success', 'accent'])
  })
  it('takes a workspace image path with non-ASCII characters and refuses an escaping one', () => {
    expect(checkShownView('', { type: 'image', src: 'docs/架构图.png', alt: '架构图' })).not.toHaveProperty('error')
    expect(checkShownView('', { type: 'image', src: '../架构图.png', alt: 'A' }).error).toContain('workspace image path')
  })
  it('never matches text with an empty contains needle and counts length in maxLength units', () => {
    const shown = checkShownView('', { type: 'stack', children: [
      { type: 'input', id: 'note', label: 'Note', value: '' },
      { type: 'input', id: 'keyword', label: 'Keyword', value: '' },
      { type: 'text', text: { '=': 'contains(note, keyword) ? "hit" : "miss"' } },
      { type: 'metric', label: 'Length', value: { '=': 'length(note)' } },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    expect(resolve({ '=': 'contains(note, keyword) ? "hit" : "miss"' }, viewScope(shown.view, { note: 'hello', keyword: '' }))).toBe('miss')
    expect(resolve({ '=': 'contains(note, keyword) ? "hit" : "miss"' }, viewScope(shown.view, { note: 'hello', keyword: 'ell' }))).toBe('hit')
    // An emoji is two UTF-16 units, which is what maxLength and the answer check count.
    expect(resolve({ '=': 'length(note)' }, viewScope(shown.view, { note: '👍' }))).toBe(2)
  })
  it('rewrites a hyphenated id without colliding with a later valid id of that shape', () => {
    const shown = checkShownView('', { type: 'rank', id: 'order', label: 'Order', items: [{ id: 'first-item', label: 'A' }, { id: 'first_item', label: 'B' }], value: ['first-item', 'first_item'] })
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.view.items?.map(item => item.id)).toEqual(['first_item_2', 'first_item'])
    expect(shown.view.value).toEqual(['first_item_2', 'first_item'])
  })
  it('refuses a formula that yields a negative funnel or histogram value', () => {
    expect(checkShownView('', { type: 'chart', kind: 'funnel', categories: ['A'], series: [{ values: [{ '=': '0 - 3' }] }] }).error).toContain('expected a number from 0 up')
    expect(checkShownView('', { type: 'chart', kind: 'histogram', categories: ['A'], series: [{ values: [{ '=': '0 - 3' }] }] }).error).toContain('expected a number from 0 up')
    expect(checkShownView('', { type: 'chart', kind: 'funnel', categories: ['A'], series: [{ values: [{ '=': '2 + 1' }] }] })).not.toHaveProperty('error')
  })
  it('keeps an input within its declared maxLength', () => {
    expect(checkShownView('', { type: 'input', id: 'name', label: 'Name', value: 'hello world', maxLength: 5 }).error).toContain('exceeds maxLength')
    const shown = checkShownView('', { type: 'stack', children: [{ type: 'input', id: 'name', label: 'Name', value: 'hi', maxLength: 5 }, { type: 'submit', id: 'send' }] })
    if ('error' in shown) throw new Error(shown.error)
    expect(validateViewAnswer(shown.view, 'send', { inputs: { name: 'hello world' } }).error).toContain('exceeds maxLength')
    expect(validateViewAnswer(shown.view, 'send', { inputs: { name: 'hi' } })).toEqual({ inputs: { name: 'hi' } })
  })
  it('refuses __proto__ as a declared id and answers a likert without throwing', () => {
    expect(checkShownView('', { type: 'likert', id: 's', label: 'S', scale: [{ label: 'Low', value: 1 }, { label: 'High', value: 5 }], questions: [{ id: '__proto__', label: 'Q' }] }).error).toContain('unique safe question id')
    const shown = checkShownView('', { type: 'stack', children: [
      { type: 'likert', id: 's', label: 'S', scale: [{ label: 'Low', value: 1 }, { label: 'High', value: 5 }], questions: [{ id: 'q1', label: 'Q' }] },
      { type: 'submit', id: 'send' },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    expect(validateViewAnswer(shown.view, 'send', { inputs: { s: { q1: 5 } } })).toEqual({ inputs: { s: { q1: 5 } } })
  })
  it('validates answer values on the Host side', () => {
    const view = { type: 'stack', children: [
      { type: 'toggle', id: 'enabled', label: 'Enabled', value: true },
      { type: 'options', id: 'pick', options: [{ label: 'One' }, { label: 'Two' }] },
    ] }
    expect(validateViewAnswer(view, 'pick', { selected: ['One'], inputs: { enabled: false } })).toEqual({ selected: ['One'], inputs: { enabled: false } })
    expect(validateViewAnswer(view, 'pick', { selected: ['Forged'] }).error).toContain('select at least one')
    expect(validateViewAnswer(view, 'missing', {}).error).toContain('no interactive component')
  })
})
