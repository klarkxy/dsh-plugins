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
  it('accepts input and submit with their declared defaults', () => {
    const shown = checkShownView('Batch', { type: 'stack', children: [
      { type: 'input', id: 'note', label: 'Note', placeholder: 'Say more', value: 'hi', multiline: true, maxLength: 200 },
      { type: 'submit', id: 'go', label: 'Send' },
    ] })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.interactive).toBe(true)
    expect(viewScope(shown.view)('note')).toBe('hi')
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
  it('accepts badge and image, including a badge inside a table cell', () => {
    const shown = checkShownView('Show', { type: 'stack', children: [
      { type: 'badge', text: 'Live', tone: 'good' },
      { type: 'image', src: 'https://example.com/a.png', alt: '架构图', caption: '图 1' },
      { type: 'table', columns: [{ key: 'k', label: 'K' }], rows: [[{ type: 'badge', text: 'OK', tone: 'good' }]] },
    ] })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.interactive).toBe(false)
  })
  it('rejects an untrusted image source, a missing alt and a broken badge cell', () => {
    expect(checkShownView('', { type: 'image', src: 'http://example.com/a.png', alt: 'A' }).error).toContain('https address')
    expect(checkShownView('', { type: 'image', src: 'https://example.com/a.png' }).error).toContain('alt')
    expect(checkShownView('', { type: 'table', columns: [{ key: 'k', label: 'K' }], rows: [[{ type: 'badge' }]] }).error).toContain('text')
  })
  it('accepts tabs, keeps their nested inputs, and rejects a broken panel', () => {
    const shown = checkShownView('Long answer', { type: 'tabs', label: '方案', children: [
      { type: 'stack', label: '概览', children: [{ type: 'input', id: 'name', label: 'Name', value: '' }] },
      { type: 'stack', label: '细节', children: [{ type: 'text', text: '细节说明' }] },
    ] })
    if ('error' in shown) throw new Error(shown.error)
    // A panel container is walked like a layout, so an input inside a tab answers too.
    expect(viewInputs(shown.view).map(node => node.id)).toEqual(['name'])

    // A panel without a title cannot fill a tab header.
    expect(checkShownView('', { type: 'tabs', children: [{ type: 'stack', children: [{ type: 'text', text: 'A' }] }, { type: 'stack', label: 'B', children: [{ type: 'text', text: 'B' }] }] }).error).toContain('expected a non-empty label')
    expect(checkShownView('', { type: 'tabs', children: [{ type: 'text', text: 'A', label: 'A' }, { type: 'stack', label: 'B', children: [{ type: 'text', text: 'B' }] }] }).error).toContain('a panel is a stack or a row')
    expect(checkShownView('', { type: 'tabs', children: [{ type: 'stack', label: 'A', children: [{ type: 'text', text: 'A' }] }] }).error).toContain('2 to 8 panels')
  })
  it('accepts waterfall and histogram kinds and rejects broken ones', () => {
    const shown = checkShownView('Charts', { type: 'stack', children: [
      { type: 'chart', kind: 'waterfall', categories: ['Start', 'Up', 'Down'], series: [{ values: [100, 20, -35] }], unit: '元' },
      { type: 'chart', kind: 'histogram', categories: ['0-10', '10-20'], series: [{ values: [3, 7] }] },
    ] })
    expect(shown).not.toHaveProperty('error')
    expect(checkShownView('', { type: 'chart', kind: 'histogram', categories: ['A'], series: [{ values: [-1] }] }).error).toContain('from 0 up')
    expect(checkShownView('', { type: 'chart', kind: 'treemap', categories: ['A'], series: [{ values: [1] }] }).error).toContain('unknown chart')
  })
  it('takes an https address or a workspace image path for image', () => {
    const shown = checkShownView('', { type: 'stack', children: [
      { type: 'image', src: 'docs/shot.png', alt: 'Shot' },
      { type: 'image', src: '.dsh/deep-view/a.webp', alt: 'A' },
    ] })
    expect(shown).not.toHaveProperty('error')
    expect(checkShownView('', { type: 'image', src: '../secret.png', alt: 'A' }).error).toContain('workspace image path')
    expect(checkShownView('', { type: 'image', src: '/etc/shot.png', alt: 'A' }).error).toContain('workspace image path')
    expect(checkShownView('', { type: 'image', src: 'notes.txt', alt: 'A' }).error).toContain('workspace image path')
    expect(checkShownView('', { type: 'image', src: 'docs/shot.png', alt: '' }).error).toContain('alt')
  })
  it('folds a badge cell tone and preserves leading zeros in text input defaults', () => {
    const shown = checkShownView('', { type: 'table', columns: [{ key: 'k', label: 'K' }], rows: [[{ type: 'Badge', text: 1, tone: 'Good' }]] })
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.view.rows?.[0]?.[0]).toEqual({ type: 'badge', text: '1', tone: 'good' })
    const input = checkShownView('', { type: 'input', id: 'code', label: 'Code', value: '007' })
    if ('error' in input) throw new Error(input.error)
    expect(input.view.value).toBe('007')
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
  it('refuses a formula that yields a negative histogram value', () => {
    expect(checkShownView('', { type: 'chart', kind: 'histogram', categories: ['A'], series: [{ values: [{ '=': '0 - 3' }] }] }).error).toContain('expected a number from 0 up')
    expect(checkShownView('', { type: 'chart', kind: 'histogram', categories: ['A'], series: [{ values: [{ '=': '2 + 1' }] }] })).not.toHaveProperty('error')
  })
  it('keeps an input within its declared maxLength', () => {
    expect(checkShownView('', { type: 'input', id: 'name', label: 'Name', value: 'hello world', maxLength: 5 }).error).toContain('exceeds maxLength')
    const shown = checkShownView('', { type: 'stack', children: [{ type: 'input', id: 'name', label: 'Name', value: 'hi', maxLength: 5 }, { type: 'submit', id: 'send' }] })
    if ('error' in shown) throw new Error(shown.error)
    expect(validateViewAnswer(shown.view, 'send', { inputs: { name: 'hello world' } }).error).toContain('exceeds maxLength')
    expect(validateViewAnswer(shown.view, 'send', { inputs: { name: 'hi' } })).toEqual({ inputs: { name: 'hi' } })
  })
  it('refuses __proto__ as a declared id without throwing', () => {
    expect(checkShownView('', { type: 'input', id: '__proto__', label: 'S' }).error).toContain('__proto__')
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

  it('normalizes negative near-zero currency values without producing -$0.00', () => {
    const empty = viewScope({ type: 'stack', children: [{ type: 'text', text: 'x' }] })
    expect(resolve({ '=': 'currency(-0.001)' }, empty)).toBe('$0.00')
    expect(resolve({ '=': 'currency(-0.004, "USD")' }, empty)).toBe('$0.00')
    expect(resolve({ '=': 'currency(-0.005, "USD")' }, empty)).toBe('-$0.01')
    expect(resolve({ '=': 'currency(-0.4, "JPY")' }, empty)).toBe('¥0')
    expect(resolve({ '=': 'currency(-0.5, "JPY")' }, empty)).toBe('-¥1')
  })
})
