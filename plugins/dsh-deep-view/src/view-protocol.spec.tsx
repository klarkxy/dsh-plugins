import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { checkShownView, normalizeView, validateView, validateViewAnswer, viewSummary } from './core/index.js'
import { answerText, legacyAnswer } from './answer-text.ts'
import { compileDeepUiLang, mergeStatements } from './lang/index.ts'
import { WidgetCard } from './widget.tsx'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => { createRoot = (await import('react-dom/client')).createRoot })
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })
const t = (key: string) => key
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }

describe('steps node protocol', () => {
  it('accepts 1-12 items with label, detail and status, including formulas', () => {
    const view = { type: 'stack', children: [
      { type: 'toggle', id: 'fast', label: 'Fast', value: true },
      { type: 'steps', items: [
        { label: 'Scope', detail: 'Goals and acceptance', status: 'done' },
        { label: 'Build', detail: { '=': 'fast ? "parallel" : "serial"' }, status: 'active' },
        { label: 'Verify', status: { '=': 'fast ? "pending" : "blocked"' } },
      ] },
    ] }
    const shown = checkShownView('Plan', view)
    expect(shown).not.toHaveProperty('error')
    expect(validateView(view)).toEqual({ ok: true, interactive: false })
    expect(viewSummary(shown.view)).toContain('steps: Scope/Build/Verify')
  })
  it('rejects empty items, too many steps, missing labels and bad statuses', () => {
    expect(validateView({ type: 'steps', items: [] }).error).toContain('items')
    // Twelve steps are the documented maximum; thirteen is too many.
    expect(validateView({ type: 'steps', items: Array.from({ length: 12 }, (_, i) => ({ label: `S${i}` })) }).ok).toBe(true)
    expect(validateView({ type: 'steps', items: Array.from({ length: 13 }, (_, i) => ({ label: `S${i}` })) }).error).toContain('exceeds the limit')
    expect(validateView({ type: 'steps', items: [{ detail: 'x' }] }).error).toContain('label')
    expect(validateView({ type: 'steps', items: [{ label: 'A', status: 'maybe' }] }).error).toContain('status')
    expect(validateView({ type: 'steps', items: [{ label: 'A', url: 'https://x' }] }).error).toContain('unknown property')
    expect(validateView({ type: 'steps', items: [{ label: 'A', status: { '=': '1' } }] }).error).toBeDefined()
  })
})

describe('form field extensions', () => {
  it('accepts value, multiline, readOnly and cancelLabel, and keeps a numeric-looking initial value as text', () => {
    const sent = { type: 'form', id: 'f', cancelLabel: '放弃', fields: [
      { id: 'name', label: 'Name', value: '42', readOnly: true },
      { id: 'note', label: 'Note', value: 'line1\nline2', multiline: true },
    ] }
    const shown = checkShownView('', sent)
    expect(shown).not.toHaveProperty('error')
    expect(shown.view.fields[0].value).toBe('42')
    // Outside form fields a numeric string still normalizes to a number.
    const normalized = normalizeView({ type: 'number', id: 'n', label: 'N', value: '42' })
    expect(normalized.value).toBe(42)
    expect(normalizeView(sent).fields[0].value).toBe('42')
  })
  it('rejects wrong field types', () => {
    const base = { type: 'form', id: 'f', fields: [{ id: 'a', label: 'A' }] }
    expect(validateView({ ...base, fields: [{ id: 'a', label: 'A', value: 42 }] }).error).toContain('value')
    expect(validateView({ ...base, fields: [{ id: 'a', label: 'A', multiline: 'yes' }] }).error).toContain('multiline')
    expect(validateView({ ...base, fields: [{ id: 'a', label: 'A', readOnly: 1 }] }).error).toContain('readOnly')
    expect(validateView({ ...base, cancelLabel: 3 }).error).toContain('cancelLabel')
  })
  it('validates canceled answers and snaps readOnly fields to declared values', () => {
    const view = { type: 'form', id: 'f', fields: [
      { id: 'name', label: 'Name', value: 'seed', readOnly: true },
      { id: 'note', label: 'Note' },
    ] }
    expect(validateViewAnswer(view, 'f', { canceled: true })).toEqual({ canceled: true })
    expect(validateViewAnswer(view, 'f', { fields: { name: 'forged', note: 'typed' } }))
      .toEqual({ fields: { name: 'seed', note: 'typed' } })
    // Cancel is a form answer only; other controls still take their own shape.
    const confirm = { type: 'confirm', id: 'c' }
    expect(validateViewAnswer(confirm, 'c', { canceled: true }).error).toContain('confirmed')
  })
})

describe('answer text and legacy restore for cancels', () => {
  const card = { id: 'v', title: '订单', view: { type: 'form', id: 'f', cancelLabel: '放弃', fields: [{ id: 'name', label: 'Name' }] } }
  it('renders and restores a canceled form answer', () => {
    const values = { canceled: true }
    const text = answerText(card, 'f', values)
    expect(text).toBe('订单\n放弃')
    expect(legacyAnswer(card, text)).toEqual({ id: 'v', action: 'f', values })
  })
  it('keeps the ordinary field-lines restore intact', () => {
    const values = { fields: { name: 'Ada' } }
    const text = answerText(card, 'f', values)
    expect(text).toBe('订单\nName: Ada')
    expect(legacyAnswer(card, text)).toEqual({ id: 'v', action: 'f', values })
    expect(legacyAnswer(card, '订单\nCancel')).toBeNull()
  })
})

describe('widget rendering for steps and forms', () => {
  it('renders steps with dots, a rail and aria-current on the active step', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'steps' as const, items: [
      { label: 'Scope', detail: 'Goals', status: 'done' },
      { label: 'Build', status: 'active' },
      { label: 'Verify', status: 'pending' },
      { label: 'Blocked gate', status: 'blocked' },
    ] }
    await act(async () => root.render(<WidgetCard title="Plan" view={view} t={t} labels={labels} />))
    const list = document.querySelector('ol.dvui-steps')!
    expect(list.getAttribute('aria-label')).toBe('Steps')
    const items = list.querySelectorAll('li.dvui-step')
    expect(items).toHaveLength(4)
    expect(items[1].getAttribute('aria-current')).toBe('step')
    expect(items[0].getAttribute('data-status')).toBe('done')
    expect(items[3].getAttribute('data-status')).toBe('blocked')
    expect(list.textContent).toContain('Goals')
    // Every item but the last draws a rail segment.
    expect(items[0].querySelectorAll('span[aria-hidden] > span')).toHaveLength(2)
    expect(items[3].querySelectorAll('span[aria-hidden] > span')).toHaveLength(1)
    await act(async () => root.unmount())
  })
  it('renders a metric unit beside its resolved value', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'metric', label: 'Total', value: 1152, unit: '元' }} t={t} labels={labels} />))
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('1,152 元')
    await act(async () => root.unmount())
  })
  it('renders a metric unit resolved from a formula', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'metric', label: 'Total', value: 1152, unit: { '=': '"元"' } }} t={t} labels={labels} />))
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('1,152 元')
    await act(async () => root.unmount())
  })
  it('fills initial values, renders multiline and readOnly fields, and cancels', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'form' as const, id: 'f', cancelLabel: '放弃', fields: [
      { id: 'name', label: 'Name', value: 'seed', readOnly: true },
      { id: 'note', label: 'Note', value: 'l1\nl2', multiline: true },
      { id: 'city', label: 'City', placeholder: 'Where' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} />))
    const inputs = [...document.querySelectorAll('input.dvui-input')] as HTMLInputElement[]
    const area = document.querySelector('textarea.dvui-input') as HTMLTextAreaElement
    expect(area.value).toBe('l1\nl2')
    const name = inputs.find(input => input.getAttribute('aria-label') === 'Name')!
    const city = inputs.find(input => input.getAttribute('aria-label') === 'City')!
    expect(name.value).toBe('seed')
    expect(name.readOnly).toBe(true)
    // Type into the editable field and submit: readOnly keeps its declared value.
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(city, 'Shanghai'); city.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('f', { fields: { name: 'seed', note: 'l1\nl2', city: 'Shanghai' } })
    // Cancel sends its own value shape.
    await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === '放弃')!.click())
    expect(onSubmit).toHaveBeenLastCalledWith('f', { canceled: true })
    await act(async () => root.unmount())
  })
  it('restores multiline form answers filled through the composer', () => {
    const card = { id: 'v', title: '反馈', view: { type: 'form' as const, id: 'f', fields: [
      { id: 'name', label: '姓名' },
      { id: 'note', label: '备注', multiline: true },
      { id: 'city', label: '城市' },
    ] } }
    const values = { fields: { name: 'Ada', note: '第一行\n第二行\n第三行', city: '上海' } }
    const text = answerText(card, 'f', values)
    expect(text).toBe('反馈\n姓名: Ada\n备注: 第一行\n第二行\n第三行\n城市: 上海')
    expect(legacyAnswer(card, text)).toEqual({ id: 'v', action: 'f', values })
  })
  it('shows a compact receipt once a form is settled', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'form' as const, id: 'f', cancelLabel: '放弃', submitLabel: '发送', fields: [{ id: 'name', label: 'Name', value: 'seed' }] }
    const answer = { id: 'v', action: 'f', values: { fields: { name: 'seed' } } }
    await act(async () => root.render(<WidgetCard view={view} settled answer={answer} t={t} labels={labels} />))
    expect(document.querySelector('input')).toBeNull()
    expect(document.body.textContent).toContain('发送')
    await act(async () => root.unmount())
    const root2 = createRoot(document.getElementById('root')!)
    await act(async () => root2.render(<WidgetCard view={view} settled answer={{ ...answer, values: { canceled: true } }} t={t} labels={labels} />))
    expect(document.body.textContent).toContain('放弃')
    await act(async () => root2.unmount())
  })
  it('offers a fill-composer action separate from submit', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn(), onFillDraft = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'options' as const, id: 'pick', options: [{ label: 'One' }, { label: 'Two' }] },
      { type: 'confirm' as const, id: 'ok', confirmLabel: 'Go', cancelLabel: 'Stop' },
      { type: 'form' as const, id: 'f', fields: [{ id: 'a', label: 'A' }] },
      { type: 'submit' as const, id: 'send', label: 'Send' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} onSubmit={onSubmit} onFillDraft={onFillDraft} t={t} labels={labels} />))
    const fills = [...document.querySelectorAll('button')].filter(b => b.textContent === 'Fill composer')
    expect(fills.length).toBe(4)
    // Options become pick-then-act when filling is possible.
    await act(async () => (document.querySelector('button.dvui-option') as HTMLButtonElement).click())
    expect(onSubmit).not.toHaveBeenCalled()
    await act(async () => fills[0].click())
    expect(onFillDraft).toHaveBeenCalledWith('pick', { selected: ['One'] })
    await act(async () => fills[1].click())
    expect(onFillDraft).toHaveBeenCalledWith('ok', { confirmed: true })
    await act(async () => fills[2].click())
    expect(onFillDraft).toHaveBeenCalledWith('f', { fields: { a: '' } })
    await act(async () => fills[3].click())
    expect(onFillDraft).toHaveBeenCalledWith('send', {})
    await act(async () => root.unmount())
  })
})

describe('deepui-lang tool payloads', () => {
  it('renders the card a Deep View Lang string compiles to, and its statement patch', async () => {
    const source = [
      'title = "部署进度"',
      'root = Steps([step1, step2, step3])',
      'step1 = Step("构建", "done")',
      'step2 = Step("测试", "active")',
      'step3 = Step("部署", "pending")',
    ].join('\n')
    const created = compileDeepUiLang(source, true)
    expect(created.state).toBe('complete')
    const patched = compileDeepUiLang(mergeStatements(source, 'step3 = Step("部署", "done")'), true)
    expect(patched.state).toBe('complete')
    if (patched.state !== 'complete') throw new Error('the statement patch did not compile')
    const view = patched.shown.view
    expect(validateView(view)).toEqual({ ok: true, interactive: false })
    expect(viewSummary(view)).toContain('部署')
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard title={patched.shown.title} view={view} t={t} labels={labels} />))
    const items = document.querySelectorAll('li.dvui-step')
    expect(items).toHaveLength(3)
    expect(items[1].getAttribute('aria-current')).toBe('step')
    expect(items[2].getAttribute('data-status')).toBe('done')
    await act(async () => root.unmount())
  })
})

describe('component review fixes', () => {
  it('coerces the reviewed numeric and boolean props a provider sent as strings', () => {
    const shown = checkShownView('', {
      type: 'stack',
      children: [
        { type: 'metric', id: 'm', label: 'Revenue', value: '120', delta: '-8', target: '100', trend: ['1', '2', '3'] },
        { type: 'chart', id: 'c', kind: 'bar', categories: ['A'], series: [{ values: [1] }], stacked: 'true', target: '5', annotations: [{ label: 'Goal', value: '5' }] },
        { type: 'table', id: 't', columns: [{ key: 'a', label: 'A' }], rows: [[1]], sortable: 'true', freezeFirstColumn: 'true', highlightRows: ['0'] },
        { type: 'steps', id: 's', items: [{ label: 'One' }], collapsible: 'true' },
        { type: 'sources', id: 'src', items: [{ label: 'Doc', url: 'https://example.test/a' }], numbered: 'true' },
        { type: 'math', id: 'p', mathPoints: [{ id: 'a', x: 0, y: 0 }], panZoom: 'true', vectors: [{ from: ['0', '1'], to: ['2', '3'] }], intervals: [{ from: '-1', to: '1' }], curves: [{ parametric: { x: 'cos(t)', y: 'sin(t)', t: ['0', '6.28'] } }] },
        { type: 'flow', id: 'f', nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], edges: [{ id: 'e', source: 'a', target: 'b', width: '3' }] },
        { type: 'progress', id: 'pr', segments: [{ label: 'Used', value: '2' }] },
      ],
    })
    expect(shown).not.toHaveProperty('error')
    const byType = new Map(shown.view.children.map(node => [node.type, node]))
    expect(byType.get('metric')).toMatchObject({ delta: -8, target: 100, trend: [1, 2, 3] })
    expect(byType.get('chart')).toMatchObject({ stacked: true, target: 5 })
    expect(byType.get('chart').annotations[0].value).toBe(5)
    expect(byType.get('table')).toMatchObject({ sortable: true, freezeFirstColumn: true, highlightRows: [0] })
    expect(byType.get('steps').collapsible).toBe(true)
    expect(byType.get('sources').numbered).toBe(true)
    expect(byType.get('math')).toMatchObject({ panZoom: true, vectors: [{ from: [0, 1], to: [2, 3] }], intervals: [{ from: -1, to: 1 }] })
    expect(byType.get('math').curves[0].parametric.t).toEqual([0, 6.28])
    expect(byType.get('flow').edges[0].width).toBe(3)
    expect(byType.get('progress').segments[0].value).toBe(2)
  })

  it('still fills a column key and folds its title when the column declares format or currency', () => {
    const shown = checkShownView('', {
      type: 'table',
      columns: [{ title: 'Revenue', format: 'currency', currency: 'USD' }],
      rows: [{ Revenue: 10 }],
    })
    expect(shown).not.toHaveProperty('error')
    expect(shown.view.columns[0]).toEqual({ key: 'col_0', label: 'Revenue', format: 'currency', currency: 'USD' })
    expect(shown.view.rows[0]).toEqual([10])
  })

  it('wraps a single group, annotation, vector, interval or segment object in an array', () => {
    const shown = checkShownView('', {
      type: 'stack',
      children: [
        { type: 'flow', id: 'f', nodes: [{ id: 'a', label: 'A' }], groups: { id: 'core', nodes: ['a'] } },
        { type: 'chart', id: 'c', kind: 'bar', categories: ['A'], series: [{ values: [1] }], annotations: { label: 'Goal', value: 1 } },
        { type: 'math', id: 'p', mathPoints: [{ id: 'a', x: 0, y: 0 }], vectors: { from: [0, 0], to: [1, 1] }, intervals: { from: -1, to: 1 } },
        { type: 'progress', id: 'pr', segments: { label: 'Used', value: 2 } },
      ],
    })
    expect(shown).not.toHaveProperty('error')
    const byType = new Map(shown.view.children.map(node => [node.type, node]))
    expect(byType.get('flow').groups.map(group => group.id)).toEqual(['core'])
    expect(byType.get('chart').annotations).toHaveLength(1)
    expect(byType.get('math').vectors).toHaveLength(1)
    expect(byType.get('math').intervals).toHaveLength(1)
    expect(byType.get('progress').segments).toHaveLength(1)
  })

  it('rejects an empty group id instead of throwing', () => {
    const shown = checkShownView('', { type: 'flow', id: 'f', nodes: [{ id: 'a', label: 'A' }], groups: [{ id: '', nodes: ['a'] }] })
    expect(shown.error).toContain('group id')
  })

  it('rejects duplicate group ids instead of merging them', () => {
    const shown = checkShownView('', { type: 'flow', id: 'f', nodes: [{ id: 'a', label: 'A' }], groups: [
      { id: 'core', label: 'One', nodes: ['a'] },
      { id: 'core', label: 'Two', nodes: ['a'] },
    ] })
    expect(shown.error).toContain('group id')
  })

  it('remaps a group member id when the node id was made safe', () => {
    const shown = checkShownView('', { type: 'flow', id: 'f', nodes: [{ id: 'api-gateway', label: 'Gateway' }], groups: [{ id: 'core', nodes: ['api-gateway'] }] })
    expect(shown).not.toHaveProperty('error')
    expect(shown.view.nodes[0].id).toBe('api_gateway')
    expect(shown.view.groups[0].nodes).toEqual(['api_gateway'])
  })

  it('keeps the scatter payload when the chart kind is not spelled exactly scatter', () => {
    for (const kind of ['Scatter', ' SCATTER ', 'scatter']) {
      const shown = checkShownView('', { type: 'chart', kind, id: 'plot', data: [{ day: 1, cost: 12 }], xKey: 'day', yKey: 'cost' })
      expect(shown, kind).not.toHaveProperty('error')
      expect(shown.view.type, kind).toBe('explore')
      expect(shown.view.data, kind).toHaveLength(1)
    }
  })

  it('requires a value on every progress segment', () => {
    expect(validateView({ type: 'progress', segments: [{ label: 'Used' }, { label: 'Left', value: 5 }] }).error).toContain('value')
  })

  it('refuses a target line or an annotation on a chart kind with no value axis', () => {
    const base = { type: 'chart', kind: 'donut', categories: ['A'], series: [{ values: [1] }] }
    expect(validateView({ ...base, target: 1 }).error).toContain('target or annotations')
    expect(validateView({ ...base, annotations: [{ label: 'Goal', value: 1 }] }).error).toContain('target or annotations')
    expect(validateView({ ...base, kind: 'hbar', target: 1 }).ok).toBe(true)
    expect(validateView({ ...base, kind: 'waterfall', annotations: [{ label: 'Goal', value: 1 }] }).ok).toBe(true)
  })
})
