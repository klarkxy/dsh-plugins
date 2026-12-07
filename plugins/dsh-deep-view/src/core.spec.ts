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
  it('accepts tabs, accordion and grid, keeps their nested inputs, and rejects a broken panel or span', () => {
    const shown = checkShownView('Long answer', { type: 'tabs', label: '方案', children: [
      { type: 'stack', label: '概览', children: [{ type: 'input', id: 'name', label: 'Name', value: '' }] },
      { type: 'stack', label: '细节', children: [{ type: 'text', text: '细节说明' }] },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    // A panel container is walked like a layout, so an input inside a tab answers too.
    expect(viewInputs(shown.view).map(node => node.id)).toEqual(['name'])
    expect(checkShownView('', { type: 'accordion', children: [
      { type: 'row', label: '一', children: [{ type: 'metric', label: 'A', value: 1 }] },
      { type: 'row', label: '二', children: [{ type: 'metric', label: 'B', value: 2 }] },
    ] })).not.toHaveProperty('error')

    // A panel without a title cannot fill a tab or an accordion header.
    expect(checkShownView('', { type: 'tabs', children: [{ type: 'stack', children: [{ type: 'text', text: 'A' }] }, { type: 'stack', label: 'B', children: [{ type: 'text', text: 'B' }] }] }).error).toContain('expected a non-empty label')
    expect(checkShownView('', { type: 'tabs', children: [{ type: 'text', text: 'A', label: 'A' }, { type: 'stack', label: 'B', children: [{ type: 'text', text: 'B' }] }] }).error).toContain('a panel is a stack or a row')
    expect(checkShownView('', { type: 'tabs', children: [{ type: 'stack', label: 'A', children: [{ type: 'text', text: 'A' }] }] }).error).toContain('2 to 8 panels')
    expect(checkShownView('', { type: 'accordion', children: [{ type: 'stack', label: 'A', children: [{ type: 'text', text: 'A' }] }, { type: 'stack', label: 'A', children: [{ type: 'text', text: 'B' }] }] }).error).toContain('duplicate label')

    const grid = checkShownView('', { type: 'grid', cols: '3', children: [
      { type: 'stack', span: '2', children: [{ type: 'metric', label: 'Wide', value: 1 }] },
      { type: 'metric', label: 'Narrow', value: 2 },
    ] })
    if ('error' in grid) throw new Error(grid.error)
    // A numeric string from a provider reads as the number it spells.
    expect(grid.view.cols).toBe(3)
    expect(grid.view.children?.[0]?.span).toBe(2)
    expect(checkShownView('', { type: 'grid', cols: 5, children: [{ type: 'metric', label: 'A', value: 1 }] }).error).toContain('whole number from 2 to 4')
    expect(checkShownView('', { type: 'grid', cols: 2, children: [{ type: 'stack', span: 3, children: [{ type: 'text', text: 'A' }] }] }).error).toContain('whole number from 1 to 2')
    // Only a layout may span, so a span on any other child stays unknown.
    expect(checkShownView('', { type: 'grid', children: [{ type: 'metric', label: 'A', value: 1, span: 2 }] }).error).toContain('unknown property')
  })
  it('accepts timeline, tree, kanban and diff, and bounds each of them', () => {
    const shown = checkShownView('Structure', { type: 'stack', children: [
      { type: 'timeline', items: [{ label: '提交', time: '09:30', detail: '合并到主干', tone: 'success' }, { label: '发布' }], caption: '发布记录' },
      { type: 'tree', items: [{ label: '根', children: [{ label: '子', detail: '说明' }] }] },
      { type: 'kanban', columns: [{ label: '待办', cards: [{ label: '写文档' }] }, { label: '完成' }] },
      { type: 'diff', original: 'a\nb', modified: 'a\nc', language: 'ts' },
    ] })
    expect(shown).not.toHaveProperty('error')

    expect(checkShownView('', { type: 'timeline', items: [] }).error).toContain('1 to 12 entries')
    expect(checkShownView('', { type: 'timeline', items: [{ label: 'A', when: 'now' }] }).error).toContain('unknown property')
    expect(checkShownView('', { type: 'timeline', items: [{ label: 'A', tone: 'purple' }] }).error).toContain('unsupported tone')
    // A tree is bounded by depth and by its own node budget.
    expect(checkShownView('', { type: 'tree', items: [{ label: '1', children: [{ label: '2', children: [{ label: '3', children: [{ label: '4', children: [{ label: '5' }] }] }] }] }] }).error).toContain('exceeds the limit of 4')
    expect(checkShownView('', { type: 'tree', items: [{ label: 'A', children: [] }] }).error).toContain('1 to 8 children')
    // Four roots of eight children stay inside the per-node child cap and still exceed the node budget.
    expect(checkShownView('', { type: 'tree', items: Array.from({ length: 4 }, (_, root) => ({ label: `r${root}`, children: Array.from({ length: 8 }, (_, child) => ({ label: `c${child}` })) })) }).error).toContain('more than 24 tree nodes')
    expect(checkShownView('', { type: 'kanban', columns: [] }).error).toContain('1 to 5 columns')
    expect(checkShownView('', { type: 'kanban', columns: [{ label: 'A' }, { label: 'A' }] }).error).toContain('duplicate label')
    expect(checkShownView('', { type: 'kanban', columns: [{ label: 'A', cards: [{ label: 'c', owner: 'x' }] }] }).error).toContain('unknown property')
    expect(checkShownView('', { type: 'diff', original: 1, modified: 'b' }).error).toContain('expected a string')
    expect(checkShownView('', { type: 'diff', original: 'a', modified: 'b', language: 'x'.repeat(41) }).error).toContain('at most 40 characters')
    expect(checkShownView('', { type: 'diff', original: Array.from({ length: 121 }, (_, index) => index).join('\n'), modified: 'b' }).error).toContain('at most 120 lines')
  })
  it('answers a follow-up chip with the text the composer receives', () => {
    const shown = checkShownView('', { type: 'suggestions', id: 'next', items: [
      { label: '展开配置项' },
      { label: '生成脚本', prompt: '生成隔离验收脚本' },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.interactive).toBe(true)
    // A chip answers with its prompt, and a chip without one answers with its label.
    expect(validateViewAnswer(shown.view, 'next', { chosen: '生成隔离验收脚本' })).toEqual({ chosen: '生成隔离验收脚本' })
    expect(validateViewAnswer(shown.view, 'next', { chosen: '展开配置项' })).toEqual({ chosen: '展开配置项' })
    expect(validateViewAnswer(shown.view, 'next', { chosen: '别的' }).error).toContain('expected one of')
    expect(validateViewAnswer(shown.view, 'next', { chosen: 1 }).error).toContain('expected the text of a declared follow-up')

    // The issue asks for two or three follow-ups, so one or four are refused.
    expect(checkShownView('', { type: 'suggestions', items: [{ label: 'A' }] }).error).toContain('2 to 3 follow-ups')
    expect(checkShownView('', { type: 'suggestions', items: [{ label: 'A' }, { label: 'B' }, { label: 'C' }, { label: 'D' }] }).error).toContain('2 to 3 follow-ups')
    expect(checkShownView('', { type: 'suggestions', items: [{ label: 'A', prompt: '同' }, { label: 'B', prompt: '同' }] }).error).toContain('duplicate follow-up text')
    expect(checkShownView('', { type: 'suggestions', items: [{ label: 'A', text: 'x' }, { label: 'B' }] }).error).toContain('unknown property')

    // A shorthand string list and a `query` alias become chips, and an omitted id is supplied.
    const shorthand = checkShownView('', { type: 'suggestions', items: ['继续', { label: '细化', query: '细化上一节' }] })
    if ('error' in shorthand) throw new Error(shorthand.error)
    expect(shorthand.view.id).toBe('suggestions_1')
    expect(shorthand.view.items).toEqual([{ label: '继续' }, { label: '细化', prompt: '细化上一节' }])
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
  it('accepts the radar and heatmap kinds within their grid bounds', () => {
    const shown = checkShownView('Charts', { type: 'stack', children: [
      { type: 'chart', kind: 'radar', categories: ['速度', '成本', '稳定'], series: [{ name: 'A', values: [3, 2, 5] }, { name: 'B', values: [1, 4, 2] }] },
      { type: 'chart', kind: 'heatmap', categories: ['一', '二'], series: [{ name: '行1', values: [1, 2] }, { name: '行2', values: [3, 4] }] },
    ] })
    expect(shown).not.toHaveProperty('error')
    // A radar needs three axes to enclose an area, and both grids stay bounded.
    expect(checkShownView('', { type: 'chart', kind: 'radar', categories: ['A', 'B'], series: [{ values: [1, 2] }] }).error).toContain('3 to 8 axes')
    expect(checkShownView('', { type: 'chart', kind: 'radar', categories: ['A', 'B', 'C'], series: [{ values: [1, 2, 3] }, { values: [1, 2, 3] }, { values: [1, 2, 3] }, { values: [1, 2, 3] }] }).error).toContain('at most 3 series')
    expect(checkShownView('', { type: 'chart', kind: 'radar', categories: ['A', 'B', 'C'], series: [{ values: [-1, 2, 3] }] }).error).toContain('from 0 up')
    expect(checkShownView('', { type: 'chart', kind: 'heatmap', categories: ['A'], series: Array.from({ length: 9 }, () => ({ name: 'r', values: [1] })) }).error).toContain('at most 8 rows')
    expect(checkShownView('', { type: 'chart', kind: 'heatmap', categories: Array.from({ length: 13 }, (_, index) => `c${index}`), series: [{ name: 'r', values: Array.from({ length: 13 }, () => 1) }] }).error).toContain('at most 12 columns')
    expect(checkShownView('', { type: 'chart', kind: 'heatmap', categories: ['A'], series: [{ name: 'r', values: [-1] }] }).error).toContain('from 0 up')
  })
  it('accepts an entity card and refuses an untrusted picture or a broken score', () => {
    const shown = checkShownView('Entity', { type: 'entity', label: 'DeepSeek-V3', subtitle: '模型', summary: '稀疏混合专家模型',
      image: { src: 'https://example.com/a.png', alt: '标志' }, rating: { value: 4.5, max: 5 }, tags: ['开源'],
      sources: [{ label: '官网', url: 'https://example.com' }] })
    expect(shown).not.toHaveProperty('error')
    // A picture is only fetched from an https address, and a card without one is fine.
    expect(checkShownView('', { type: 'entity', label: 'A', image: { src: 'http://example.com/a.png', alt: 'x' } }).error).toContain('expected an https address')
    expect(checkShownView('', { type: 'entity', label: 'A', image: { src: 'https://example.com/a.png' } }).error).toContain('expected a non-empty string')
    expect(checkShownView('', { type: 'entity', label: 'A' })).not.toHaveProperty('error')
    expect(checkShownView('', { type: 'entity', label: 'A', rating: { value: 6, max: 5 } }).error).toContain('from 0 to 5')
    expect(checkShownView('', { type: 'entity', label: 'A', rating: { value: 1, max: 0 } }).error).toContain('from 1 to 10')
    expect(checkShownView('', { type: 'entity', label: 'A', tags: Array.from({ length: 9 }, () => 't') }).error).toContain('at most 8 tags')
    expect(checkShownView('', { type: 'entity', label: 'A', sources: [{ label: 'x', url: 'ftp://nope' }] }).error).toContain('expected an http(s) address')
    expect(checkShownView('', { type: 'entity', label: '' }).error).toContain('expected a non-empty label')
  })
  it('accepts a bounded mermaid source and refuses an empty or oversized one', () => {
    expect(checkShownView('', { type: 'mermaid', code: 'graph TD; A-->B', caption: '调用链' })).not.toHaveProperty('error')
    expect(checkShownView('', { type: 'mermaid', code: '   ' }).error).toContain('non-empty Mermaid source')
    expect(checkShownView('', { type: 'mermaid' }).error).toContain('non-empty Mermaid source')
    expect(checkShownView('', { type: 'mermaid', code: 'x'.repeat(4001) }).error).toContain('exceeds the limit of 4000')
  })
  it('accepts sankey and gantt on their own data and bounds them', () => {
    const shown = checkShownView('Charts', { type: 'stack', children: [
      { type: 'chart', kind: 'sankey', links: [{ source: '访问', target: '注册', value: 120 }, { source: '注册', target: '付费', value: 40 }], unit: '人' },
      { type: 'chart', kind: 'gantt', tasks: [{ label: '设计', start: '2026-01-01', end: '2026-01-10' }, { label: '开发', start: '2026-01-08', end: '2026-02-01', tone: 'warn' }] },
    ] })
    expect(shown).not.toHaveProperty('error')
    // A sankey needs at least two flows, two distinct nodes and a positive value.
    expect(checkShownView('', { type: 'chart', kind: 'sankey', links: [{ source: 'A', target: 'B', value: 1 }] }).error).toContain('2 to 24 links')
    expect(checkShownView('', { type: 'chart', kind: 'sankey', links: [{ source: 'A', target: 'A', value: 1 }, { source: 'A', target: 'B', value: 1 }] }).error).toContain('two distinct nodes')
    expect(checkShownView('', { type: 'chart', kind: 'sankey', links: [{ source: 'A', target: 'B', value: 0 }, { source: 'B', target: 'C', value: 1 }] }).error).toContain('above 0')
    expect(checkShownView('', { type: 'chart', kind: 'sankey', links: [{ source: 'A', target: 'B', value: 1, label: 'x' }, { source: 'B', target: 'C', value: 1 }] }).error).toContain('unknown property')
    // A gantt bar cannot end before it starts, and its dates must be real.
    expect(checkShownView('', { type: 'chart', kind: 'gantt', tasks: [{ label: 'A', start: '2026-01-10', end: '2026-01-01' }] }).error).toContain('start on or before end')
    expect(checkShownView('', { type: 'chart', kind: 'gantt', tasks: [{ label: 'A', start: '2026-13-01', end: '2026-01-01' }] }).error).toContain('expected an ISO date')
    expect(checkShownView('', { type: 'chart', kind: 'gantt', tasks: [] }).error).toContain('1 to 20 tasks')
  })
  it('grades a quiz, walks a flashcard deck and steps a walkthrough', () => {
    const quiz = checkShownView('小测验', { type: 'quiz', id: 'quiz', questions: [
      { id: 'q1', label: '哪个更省', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], answer: 'b', explanation: 'B 的单位成本更低' },
      { id: 'q2', label: '哪个更快', options: [{ label: '快' }, { label: '慢' }], answer: '快' },
    ] })
    if ('error' in quiz) throw new Error(quiz.error)
    expect(quiz.interactive).toBe(true)
    // A quiz answers with one picked value per answered question.
    expect(validateViewAnswer(quiz.view, 'quiz', { answers: { q1: 'b', q2: '快' } })).toEqual({ answers: { q1: 'b', q2: '快' } })
    expect(validateViewAnswer(quiz.view, 'quiz', { answers: { q1: 'zzz' } }).error).toContain('expected one of')
    expect(validateViewAnswer(quiz.view, 'quiz', { answers: { q3: 'b' } }).error).toContain('unknown question')
    expect(validateViewAnswer(quiz.view, 'quiz', {}).error).toContain('expected an object of question ids')
    // The correct answer has to be one of the declared options.
    expect(checkShownView('', { type: 'quiz', questions: [{ id: 'q', label: 'Q', options: [{ label: 'A' }, { label: 'B' }], answer: 'C' }] }).error).toContain("expected one of the options' values")
    expect(checkShownView('', { type: 'quiz', questions: [{ id: 'q', label: 'Q', options: [{ label: 'A' }], answer: 'A' }] }).error).toContain('2 to 6 options')
    // A hyphenated question id is made safe, and an omitted card id is supplied.
    const loose = checkShownView('', { type: 'quiz', questions: [{ id: 'q-1', label: 'Q', options: [{ label: 'A' }, { label: 'B' }], answer: 'A' }] })
    if ('error' in loose) throw new Error(loose.error)
    expect(loose.view.questions[0].id).toBe('q_1')
    expect(loose.view.id).toBe('quiz_1')

    const deck = checkShownView('', { type: 'flashcard', id: 'deck', cards: [{ front: '术语', back: '解释', detail: '补充' }, { front: '二', back: '二释' }] })
    if ('error' in deck) throw new Error(deck.error)
    // A deck answers with how far the reader got.
    expect(validateViewAnswer(deck.view, 'deck', { seen: 2 })).toEqual({ seen: 2 })
    expect(validateViewAnswer(deck.view, 'deck', { seen: 3 }).error).toContain('from 1 to 2')
    expect(validateViewAnswer(deck.view, 'deck', { seen: 0 }).error).toContain('from 1 to 2')
    expect(checkShownView('', { type: 'flashcard', cards: [] }).error).toContain('1 to 12 cards')

    const walk = checkShownView('', { type: 'stepper', id: 'walk', items: [{ label: '第一步', detail: '说明' }, { label: '第二步', tone: 'success' }] })
    if ('error' in walk) throw new Error(walk.error)
    // A walkthrough answers with the stage the reader stopped on.
    expect(validateViewAnswer(walk.view, 'walk', { reached: 2 })).toEqual({ reached: 2 })
    expect(validateViewAnswer(walk.view, 'walk', { reached: 3 }).error).toContain('from 1 to 2')
    expect(checkShownView('', { type: 'stepper', items: [] }).error).toContain('1 to 12 steps')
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

  it('rejects forbidden prototype identifiers and unknown inline badge properties in tables', () => {
    for (const bad of ['__proto__', 'constructor', 'prototype']) {
      expect(checkShownView('', { type: 'slider', id: bad, label: 'X', min: 0, max: 10 }).error).toBeTruthy()
      expect(checkShownView('', { type: 'stack', let: { [bad]: '1' }, children: [{ type: 'text', text: 'hi' }] }).error).toBeTruthy()
      expect(checkShownView('', { type: 'flow', id: 'f', nodes: [{ id: bad, label: 'N' }], edges: [] }).error).toBeTruthy()
    }
    const badBadge = checkShownView('', {
      type: 'table',
      columns: [{ key: 's', label: 'Status' }],
      rows: [[{ type: 'badge', text: 'OK', extra: 'nope' }]],
    })
    expect(badBadge.error).toContain('unknown property')
  })
})
