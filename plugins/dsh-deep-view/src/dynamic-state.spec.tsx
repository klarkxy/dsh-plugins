import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  ACTION_TYPES, ANSWER_TYPES, checkShownView, compileFormula, createScope, evaluate, hasActions,
  inputsSummary, resolve, validateViewAnswer, viewScope, viewState, viewSummary,
} from './core/index.js'
import { answerText, legacyAnswer } from './answer-text.ts'
import type { ViewNode } from './contracts.ts'
import { compileDeepUiLang, mergePatch, mergeStatements } from './lang/index.ts'
import { viewStyles } from './styles.ts'
import { WidgetCard } from './widget.tsx'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
})

const t = (key: string) => key
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
const lines = (...rows: string[]) => rows.join('\n')

afterEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
})

function compileOk(source: string): ViewNode {
  const compiled = compileDeepUiLang(source, true)
  if (compiled.state !== 'complete') throw new Error(compiled.state === 'invalid' ? compiled.error : compiled.state)
  return compiled.shown.view
}

describe('formula helpers: currency and compact', () => {
  const emptyScope = createScope(new Map(), new Map())
  const evalFormula = (expr: string) => {
    const compiled = compileFormula(expr)
    if (compiled.error !== undefined) throw new Error(compiled.error)
    const result = evaluate(compiled.tree, emptyScope)
    if (result.error !== undefined) throw new Error(result.error)
    return result.value
  }

  it('formats deterministic en-US currencies and validates ISO codes', () => {
    expect(evalFormula('currency(1234.5)')).toBe('$1,234.50')
    expect(evalFormula('currency(1234.5, "USD")')).toBe('$1,234.50')
    expect(evalFormula('currency(99, "EUR")')).toBe('€99.00')
    expect(evalFormula('currency(1500, "JPY")')).toBe('¥1,500')
    expect(evalFormula('currency(-42.5, "usd")')).toBe('-$42.50')
    expect(evalFormula('currency(-0)')).toBe('$0.00')

    const badCode = evaluate(compileFormula('currency(10, "INVALID")').tree!, emptyScope)
    expect(badCode.error).toContain('three-letter ISO code')
    const badType = evaluate(compileFormula('currency(10, 123)').tree!, emptyScope)
    expect(badType.error).toContain('three-letter ISO code')
  })

  it('formats compact numbers across K/M/B/T thresholds and rounding promotions', () => {
    expect(evalFormula('compact(0)')).toBe('0')
    expect(evalFormula('compact(-0)')).toBe('0')
    expect(evalFormula('compact(950)')).toBe('950')
    expect(evalFormula('compact(999.96, 1)')).toBe('1K')
    expect(evalFormula('compact(1000)')).toBe('1K')
    expect(evalFormula('compact(1200)')).toBe('1.2K')
    expect(evalFormula('compact(1234, 2)')).toBe('1.23K')
    expect(evalFormula('compact(1250, 0)')).toBe('1K')
    expect(evalFormula('compact(3400000)')).toBe('3.4M')
    expect(evalFormula('compact(1500000000)')).toBe('1.5B')
    expect(evalFormula('compact(2500000000000)')).toBe('2.5T')
    expect(evalFormula('compact(-2500)')).toBe('-2.5K')
    expect(evalFormula('compact(999999)')).toBe('1M')
  })

  it('works inside deepui-lang formulas', () => {
    const view = compileOk(lines(
      'state = State({ rev: 1250000 })',
      'root = Stack([Metric("ARR", currency(rev, "USD")), Metric("Short", compact(rev))])',
    ))
    const scope = viewScope(view)
    expect(resolve(view.children?.[0]?.value, scope)).toBe('$1,250,000.00')
    expect(resolve(view.children?.[1]?.value, scope)).toBe('1.3M')
  })
})

describe('core validation: when, state, and action', () => {
  it('validates state, action, and when without marking action as an answer control', () => {
    const shown = checkShownView('Counter', {
      type: 'stack',
      state: { count: 0, tier: 'free', showExtra: false },
      let: { doubled: 'count * 2' },
      children: [
        { type: 'metric', label: 'Count', value: { '=': 'count' } },
        { type: 'text', text: 'Pro details', when: { '=': 'tier == "pro"' } },
        { type: 'callout', text: 'Extra', tone: 'info', when: { '=': 'showExtra' } },
        { type: 'action', label: '+1', tone: 'primary', set: { count: { '=': 'count + 1' } } },
        { type: 'action', label: 'Upgrade', tone: 'accent', set: { tier: 'pro', showExtra: true }, when: { '=': 'tier != "pro"' } },
      ],
    })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.interactive).toBe(false)
    expect(ACTION_TYPES.has('action')).toBe(true)
    expect(ANSWER_TYPES.has('action')).toBe(false)
    expect(hasActions(shown.view)).toBe(true)
    expect(viewState(shown.view)).toEqual({ count: 0, tier: 'free', showExtra: false })
    expect(viewScope(shown.view, { count: 4 })('doubled')).toBe(8)
  })

  it('preserves numeric-looking strings in state and action.set during normalization', () => {
    const shown = checkShownView('', {
      type: 'stack',
      state: { step: '007', value: '01' },
      children: [
        { type: 'action', label: 'Set', set: { step: '008', value: '02' } },
      ],
    })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.view.state).toEqual({ step: '007', value: '01' })
    expect(shown.view.children?.[0]?.set).toEqual({ step: '008', value: '02' })
  })

  it('enforces state safety, bounds, and collision checks', () => {
    // Only outermost layout may declare state
    expect(checkShownView('', {
      type: 'stack',
      children: [{ type: 'stack', state: { a: 1 }, children: [{ type: 'text', text: 'x' }] }],
    })).toHaveProperty('error', expect.stringContaining('outermost'))

    // Prototype / forbidden keys rejected
    for (const bad of ['__proto__', 'constructor', 'prototype']) {
      const state = Object.defineProperty({}, bad, { value: 1, enumerable: true })
      expect(checkShownView('', { type: 'stack', state, children: [{ type: 'text', text: 'x' }] })).toHaveProperty('error')
    }

    // Bounded key count (> 32 rejected)
    const tooMany = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`k${i}`, i]))
    expect(checkShownView('', { type: 'stack', state: tooMany, children: [{ type: 'text', text: 'x' }] }))
      .toHaveProperty('error', expect.stringContaining('exceeds the limit'))

    // Non-scalar state rejected
    expect(checkShownView('', { type: 'stack', state: { list: [1, 2] }, children: [{ type: 'text', text: 'x' }] }))
      .toHaveProperty('error', expect.stringContaining('string, a number or true/false'))

    // Collision with input or let rejected
    expect(checkShownView('', {
      type: 'stack',
      state: { count: 0 },
      children: [{ type: 'number', id: 'count', label: 'Count', value: 1 }],
    })).toHaveProperty('error', expect.stringContaining('already an input id'))
    expect(checkShownView('', {
      type: 'stack',
      state: { count: 0 },
      let: { count: '1 + 1' },
      children: [{ type: 'text', text: 'x' }],
    })).toHaveProperty('error', expect.stringContaining('already a state name'))
  })

  it('rejects invalid when and invalid action targets (let, readOnly, unknown, prototype)', () => {
    expect(checkShownView('', { type: 'text', text: 'Hi', when: 'yes' }))
      .toHaveProperty('error', expect.stringContaining('expected true, false or a formula'))
    expect(checkShownView('', { type: 'text', text: 'Hi', when: { '=': 'missingVar' } }))
      .toHaveProperty('error', expect.stringContaining('unknown name'))

    // Empty set rejected
    expect(checkShownView('', { type: 'action', label: 'Noop', set: {} }))
      .toHaveProperty('error', expect.stringContaining('expected 1 to 16'))

    // Targeting read-only let binding rejected
    expect(checkShownView('', {
      type: 'stack',
      state: { x: 1 },
      let: { doubled: 'x * 2' },
      children: [{ type: 'action', label: 'Mutate let', set: { doubled: 10 } }],
    })).toHaveProperty('error', expect.stringContaining('read-only let binding'))

    // Targeting readOnly input rejected
    expect(checkShownView('', {
      type: 'stack',
      children: [
        { type: 'input', id: 'locked', label: 'Locked', value: 'fixed', readOnly: true },
        { type: 'action', label: 'Edit', set: { locked: 'hacked' } },
      ],
    })).toHaveProperty('error', expect.stringContaining('unknown or read-only target'))

    // Targeting prototype key rejected
    const badSet = Object.defineProperty({}, '__proto__', { value: 1, enumerable: true })
    expect(checkShownView('', {
      type: 'stack',
      state: { x: 1 },
      children: [{ type: 'action', label: 'Bad', set: badSet }],
    })).toHaveProperty('error')

    // Targeting submit id rejected
    expect(checkShownView('', {
      type: 'stack',
      children: [
        { type: 'submit', id: 'send', label: 'Send' },
        { type: 'action', label: 'Bad', set: { send: 1 } },
      ],
    })).toHaveProperty('error', expect.stringContaining('unknown or read-only target'))
  })
})

describe('deepui-lang lowering: State, Action, when, merge, and diagnostics', () => {
  it('lowers State, Action, when, and preserves State across mergeStatements/mergePatch', () => {
    const src = lines(
      'title = "Plan"',
      'state = State({ seats: 5, annual: false })',
      'price = seats * (annual ? 18 : 24)',
      'root = Stack([summary, controls, banner])',
      'summary = Metric("Monthly", currency(price, "USD"))',
      'controls = Row([inc, toggleAnnual])',
      'inc = Action("+1", { set: { seats: seats + 1 }, tone: "primary" })',
      'toggleAnnual = Action("Annual", { set: { annual: !annual }, tone: "accent" })',
      'banner = Callout("25% off", "good", { when: annual })',
    )
    const view = compileOk(src)
    expect(view.state).toEqual({ seats: 5, annual: false })
    expect(view.let).toEqual({ price: 'seats * (annual ? 18 : 24)' })
    expect(view.children?.[2]).toMatchObject({ type: 'callout', when: { '=': 'annual' } })

    const patched = mergePatch(src, 'banner = Callout("30% off", "good", { when: annual })')
    expect('source' in patched).toBe(true)
    if (!('source' in patched)) throw new Error(patched.error)
    expect(patched.source).toContain('state = State({ seats: 5, annual: false })')
    const patchedView = compileOk(patched.source)
    expect(patchedView.state).toEqual({ seats: 5, annual: false })
    expect(patchedView.children?.[2]?.text).toBe('30% off')

    const merged = mergeStatements(src, 'summary = Metric("Total", currency(price, "USD"))')
    expect(merged).toContain('State({ seats: 5, annual: false })')
  })

  it('wraps a non-layout root once when carrying both State and let', () => {
    const view = compileOk(lines(
      'state = State({ n: 2 })',
      'doubled = n * 2',
      'root = Metric("Doubled", doubled)',
    ))
    expect(view.type).toBe('stack')
    expect(view.state).toEqual({ n: 2 })
    expect(view.let).toEqual({ doubled: 'n * 2' })
    expect(view.children).toHaveLength(1)
    expect(view.children?.[0]?.type).toBe('metric')
  })

  it('emits actionable diagnostics for typos, aliases, JSX syntax, and misplaced State', () => {
    const typoComp = compileDeepUiLang('root = Metirc("M", 1)', true)
    expect(typoComp.state).toBe('invalid')
    expect(typoComp.state === 'invalid' && typoComp.error).toContain('did you mean Metric?')

    const aliasButton = compileDeepUiLang('root = Button("Go")', true)
    expect(aliasButton.state).toBe('invalid')
    expect(aliasButton.state === 'invalid' && aliasButton.error).toContain('Action (local state) or Submit (reply)')

    const aliasCard = compileDeepUiLang('root = Card([Text("Hi")])', true)
    expect(aliasCard.state).toBe('invalid')
    expect(aliasCard.state === 'invalid' && aliasCard.error).toContain('did you mean Stack?')

    const jsxRoot = compileDeepUiLang('<Stack><Text>Hello</Text></Stack>', true)
    expect(jsxRoot.state).toBe('invalid')
    expect(jsxRoot.state === 'invalid' && jsxRoot.error).toContain('JSX/HTML tags are not valid')

    const jsxExpr = compileDeepUiLang('root = <Stack><Text>Hello</Text></Stack>', true)
    expect(jsxExpr.state).toBe('invalid')
    expect(jsxExpr.state === 'invalid' && jsxExpr.error).toContain('JSX/HTML tags are not valid')

    const nestedState = compileDeepUiLang('root = Stack([State({ count: 0 })])', true)
    expect(nestedState.state).toBe('invalid')
    expect(nestedState.state === 'invalid' && nestedState.error).toContain('top level')

    const typoFn = compileDeepUiLang(lines('root = Metric("Cost", money(10))'), true)
    expect(typoFn.state).toBe('invalid')
    expect(typoFn.state === 'invalid' && typoFn.error).toContain('did you mean currency?')
  })

  it('rejects top-level formula statements that collide with a State key', () => {
    const colliding = compileDeepUiLang(lines(
      'state = State({ count: 0 })',
      'count = 1 + 1',
      'root = Stack([Metric("Count", count)])',
    ), true)
    expect(colliding.state).toBe('invalid')
    expect(colliding.state === 'invalid' && colliding.error).toContain('"count" is already a state name')

    const propColliding = compileDeepUiLang(lines(
      'count = 2 * 3',
      'root = Stack([Metric("Count", count)], { state: { count: 0 } })',
    ), true)
    expect(propColliding.state).toBe('invalid')
    expect(propColliding.state === 'invalid' && propColliding.error).toContain('"count" is already a state name')
  })
})

describe('WidgetCard runtime: State, Action, when, clamping, swaps, and streaming', () => {
  it('runs local State/Action/when cards without onSubmit or onFillDraft and never submits', async () => {
    const view = compileOk(lines(
      'state = State({ count: 0, showNote: false })',
      'root = Stack([kpi, note, actions])',
      'kpi = Metric("Count", count)',
      'note = Callout("High count!", "warn", { when: count >= 2 || showNote })',
      'actions = Row([inc, reveal, reset])',
      'inc = Action("+1", { set: { count: count + 1 }, tone: "primary" })',
      'reveal = Action("Toggle Note", { set: { showNote: !showNote }, tone: "accent" })',
      'reset = Action("Reset", { set: { count: 0, showNote: false }, tone: "bad", when: count > 0 || showNote })',
    ))

    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} noMotion />))

    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('0')
    expect(document.querySelector('.dvui-callout')).toBeNull()
    expect([...document.querySelectorAll('button.dvui-action')].map(b => b.textContent)).toEqual(['+1', 'Toggle Note'])
    expect(document.body.textContent).not.toContain('Local preview only')

    const incBtn = [...document.querySelectorAll<HTMLButtonElement>('button.dvui-action')].find(b => b.textContent === '+1')!
    expect(incBtn.disabled).toBe(false)
    expect(incBtn.dataset.tone).toBe('primary')

    await act(async () => incBtn.click())
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('1')
    expect(document.querySelector('.dvui-callout')).toBeNull()
    expect([...document.querySelectorAll('button.dvui-action')].map(b => b.textContent)).toEqual(['+1', 'Toggle Note', 'Reset'])

    await act(async () => incBtn.click())
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('2')
    expect(document.querySelector('.dvui-callout')?.textContent).toContain('High count!')

    const resetBtn = [...document.querySelectorAll<HTMLButtonElement>('button.dvui-action')].find(b => b.textContent === 'Reset')!
    await act(async () => resetBtn.click())
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('0')
    expect(document.querySelector('.dvui-callout')).toBeNull()
    expect(viewStyles).toContain('.dvui-root .dvui-action')

    await act(async () => root.unmount())
  })

  it('evaluates multi-update Action sets from a single snapshot (deterministic swap) and clamps bounded inputs', async () => {
    const view = compileOk(lines(
      'state = State({ a: 1, b: 9 })',
      'root = Stack([mA, mB, qty, Row([swap, boost, drop])])',
      'mA = Metric("A", a)',
      'mB = Metric("B", b)',
      'qty = Slider("Qty", 0, 10, 5)',
      'swap = Action("Swap", { set: { a: b, b: a } })',
      'boost = Action("Boost", { set: { qty: qty + 50 } })',
      'drop = Action("Drop", { set: { qty: qty - 50 } })',
    ))

    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} noMotion />))

    const metrics = () => [...document.querySelectorAll('.dvui-metric-value')].map(el => el.textContent)
    const range = () => document.querySelector<HTMLInputElement>('input[type=range]')!
    const btn = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('button.dvui-action')].find(b => b.textContent === label)!

    expect(metrics()).toEqual(['1', '9'])
    await act(async () => btn('Swap').click())
    expect(metrics()).toEqual(['9', '1'])

    await act(async () => btn('Boost').click())
    expect(range().value).toBe('10')

    await act(async () => btn('Drop').click())
    expect(range().value).toBe('0')

    await act(async () => root.unmount())
  })

  it('keeps hidden inputs registered for formulas and hides conditional Tabs panels cleanly', async () => {
    const view = compileOk(lines(
      'state = State({ advanced: false })',
      'root = Stack([toggleBtn, hiddenSlider, total, tabs])',
      'toggleBtn = Action("Advanced", { set: { advanced: !advanced } })',
      'hiddenSlider = Slider("Bonus", 0, 100, 25, { when: advanced })',
      'total = Metric("Total", hiddenSlider + 10)',
      'tabs = Tabs("Modes", [basicTab, advTab])',
      'basicTab = Stack([Text("Basic body")], { label: "Basic" })',
      'advTab = Stack([Text("Advanced body")], { label: "Advanced", when: advanced })',
    ))

    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} noMotion />))

    // Slider is hidden, yet the metric referencing it still evaluates 25 + 10 = 35
    expect(document.querySelector('input[type=range]')).toBeNull()
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('35')
    expect([...document.querySelectorAll('[role=tab]')].map(el => el.textContent)).toEqual(['Basic'])

    await act(async () => document.querySelector<HTMLButtonElement>('button.dvui-action')!.click())
    expect(document.querySelector('input[type=range]')).not.toBeNull()
    expect([...document.querySelectorAll('[role=tab]')].map(el => el.textContent)).toEqual(['Basic', 'Advanced'])

    await act(async () => root.unmount())
  })

  it('preserves touched State values across streaming updates and keeps State out of Submit answers', async () => {
    const v1 = compileOk(lines(
      'state = State({ count: 0 })',
      'root = Stack([Metric("Count", count), Action("+1", { set: { count: count + 1 } })])',
    ))
    const v2 = compileOk(lines(
      'state = State({ count: 0, tag: "v2" })',
      'root = Stack([Metric("Count", count), Badge(tag, "accent"), qty, Action("+1", { set: { count: count + 1 } }), send])',
      'qty = Number("Qty", 3, 0, 10)',
      'send = Submit("Apply")',
    ))

    const onSubmit = vi.fn()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={v1} t={t} labels={labels} streaming noMotion onSubmit={onSubmit} />))

    await act(async () => document.querySelector<HTMLButtonElement>('button.dvui-action')!.click())
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('1')
    expect(onSubmit).not.toHaveBeenCalled()

    // Stream update arrives: touched `count` stays 1, new `tag` state initializes to "v2"
    await act(async () => root.render(<WidgetCard view={v2} t={t} labels={labels} streaming={false} noMotion onSubmit={onSubmit} />))
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('1')
    expect(document.querySelector('.dvui-badge')?.textContent).toBe('v2')

    // Submitting sends ONLY declared inputs (`qty`), not internal `state` keys (`count`, `tag`)
    const submitBtn = [...document.querySelectorAll<HTMLButtonElement>('.dvui-actions button')].find(b => b.textContent === 'Apply')!
    await act(async () => submitBtn.click())
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { qty: 3 } })
    expect(validateViewAnswer(v2, 'send', { inputs: { qty: 3 } })).toEqual({ inputs: { qty: 3 } })

    // Closed/settled disables Action buttons
    await act(async () => root.render(<WidgetCard view={v2} t={t} labels={labels} closed noMotion onSubmit={onSubmit} />))
    expect(document.querySelector<HTMLButtonElement>('button.dvui-action')!.disabled).toBe(true)

    await act(async () => root.unmount())
  })

  it('caps Action string updates to MAX_TEXT (2000) for state and inputs while honoring smaller maxLength', async () => {
    const chunk = 'a'.repeat(800)
    const view: ViewNode = {
      type: 'stack',
      state: { note: chunk },
      children: [
        { type: 'input', id: 'unbounded', label: 'Unbounded', value: '' },
        { type: 'input', id: 'bounded', label: 'Bounded', value: '', maxLength: 10 },
        { type: 'metric', label: 'StateLen', value: { '=': 'length(note)' } },
        {
          type: 'action',
          label: 'Grow',
          set: {
            note: { '=': 'note + note + note' },
            unbounded: { '=': 'note + note + note' },
            bounded: { '=': 'note + note + note' },
          },
        },
      ],
    }

    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} noMotion />))

    await act(async () => document.querySelector<HTMLButtonElement>('button.dvui-action')!.click())
    const inputs = [...document.querySelectorAll<HTMLInputElement>('input[type=text]')]
    expect(inputs[0]!.value).toHaveLength(2000)
    expect(inputs[1]!.value).toHaveLength(10)
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('2,000')

    await act(async () => root.unmount())
  })

  it('skips hidden nodes in viewSummary, inputsSummary, and answerText/legacyAnswer round-trips', () => {
    const view: ViewNode = {
      type: 'stack',
      state: { showSecret: false },
      children: [
        { type: 'text', text: 'Visible note' },
        { type: 'text', text: 'Hidden note', when: { '=': 'showSecret' } },
        { type: 'toggle', id: 'advanced', label: 'Advanced', value: false },
        { type: 'slider', id: 'bonus', label: 'Bonus', min: 0, max: 100, value: 25, when: { '=': 'advanced' } },
        { type: 'submit', id: 'hiddenSend', label: 'Hidden', when: false },
        { type: 'submit', id: 'send', label: 'Apply' },
      ],
    }
    const summary = viewSummary(view)
    expect(summary).toContain('Visible note')
    expect(summary).not.toContain('Hidden note')
    expect(summary).not.toContain('Bonus')
    expect(summary).not.toContain('Hidden')

    expect(inputsSummary(view, { advanced: false, bonus: 25 })).toBe('Advanced=off')
    expect(inputsSummary(view, { advanced: true, bonus: 40 })).toBe('Advanced=on; Bonus=40')

    const card = { id: 'c1', title: 'Config', view }
    const basicText = answerText(card, 'send', { inputs: { advanced: false, bonus: 25 } })
    expect(basicText).toBe('Config\nAdvanced=off\nApply')
    expect(legacyAnswer(card, basicText)).toEqual({
      id: 'c1', action: 'send', values: { inputs: { advanced: false, bonus: 25 } },
    })

    const advText = answerText(card, 'send', { inputs: { advanced: true, bonus: 40 } })
    expect(advText).toBe('Config\nAdvanced=on; Bonus=40\nApply')
    expect(legacyAnswer(card, advText)).toEqual({
      id: 'c1', action: 'send', values: { inputs: { advanced: true, bonus: 40 } },
    })
  })

  it('keeps the active Tabs panel stable when an earlier panel toggles visibility', async () => {
    const view = compileOk(lines(
      'state = State({ showFirst: false })',
      'root = Stack([toggleFirst, tabs])',
      'toggleFirst = Action("Toggle First", { set: { showFirst: !showFirst } })',
      'tabs = Tabs("Sections", [first, overview, details])',
      'first = Stack([Text("First panel body")], { label: "First", when: showFirst })',
      'overview = Stack([Text("Overview panel body")], { label: "Overview" })',
      'details = Stack([Text("Details panel body")], { label: "Details" })',
    ))

    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} noMotion />))

    const selectedTab = () => document.querySelector<HTMLButtonElement>('[role=tab][aria-selected="true"]')?.textContent
    expect(selectedTab()).toBe('Overview')

    // Pick Details, then reveal First ahead of it: active tab must stay on Details
    const detailsTab = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')].find(el => el.textContent === 'Details')!
    await act(async () => detailsTab.click())
    expect(selectedTab()).toBe('Details')

    const toggleBtn = document.querySelector<HTMLButtonElement>('button.dvui-action')!
    await act(async () => toggleBtn.click())
    expect([...document.querySelectorAll('[role=tab]')].map(el => el.textContent)).toEqual(['First', 'Overview', 'Details'])
    expect(selectedTab()).toBe('Details')

    // Pick First, then hide First: clamps cleanly to first remaining visible tab (Overview)
    const firstTab = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')].find(el => el.textContent === 'First')!
    await act(async () => firstTab.click())
    expect(selectedTab()).toBe('First')
    await act(async () => toggleBtn.click())
    expect(selectedTab()).toBe('Overview')

    await act(async () => root.unmount())
  })

  it('does not let untouched controlled defaults shadow updated defaults in a later view revision', async () => {
    const rev1 = compileOk(lines(
      'state = State({ count: 0, note: "rev1" })',
      'root = Stack([Metric("Count", count), Badge(note, "accent"), Action("+1", { set: { count: count + 1 } })])',
    ))
    const rev2 = compileOk(lines(
      'state = State({ count: 0, note: "rev2" })',
      'root = Stack([Metric("Count", count), Badge(note, "accent"), Action("+1", { set: { count: count + 1 } })])',
    ))

    let stored: Record<string, unknown> | undefined
    const root = createRoot(document.getElementById('root')!)
    const renderRev = (view: ViewNode) => root.render(
      <WidgetCard
        view={view}
        t={t}
        labels={labels}
        noMotion
        values={stored}
        onValuesChange={next => { stored = next; renderRev(view) }}
      />,
    )

    await act(async () => renderRev(rev1))
    await act(async () => document.querySelector<HTMLButtonElement>('button.dvui-action')!.click())
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('1')
    expect(document.querySelector('.dvui-badge')?.textContent).toBe('rev1')
    // Only the touched key (`count`) is stored, not untouched `note`
    expect(stored).toEqual({ count: 1 })

    // Simulate a legacy full-snapshot controlled store that ALSO captured untouched `note: "rev1"`
    stored = { count: 1, note: 'rev1' }
    await act(async () => renderRev(rev1))
    await act(async () => renderRev(rev2))
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('1')
    expect(document.querySelector('.dvui-badge')?.textContent).toBe('rev2')

    await act(async () => root.unmount())
  })

  it('syncs Choice(allowCustom: true) customDraft when Action sets a custom string', async () => {
    const view: ViewNode = {
      type: 'stack',
      children: [
        {
          type: 'choice',
          id: 'env',
          label: 'Env',
          allowCustom: true,
          options: [{ label: 'Staging', value: 'stg' }, { label: 'Prod', value: 'prod' }],
          value: 'stg',
        },
        { type: 'action', label: 'Use EU', set: { env: 'eu-west-1' } },
      ],
    }

    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} noMotion />))

    const customInput = () => document.querySelector<HTMLInputElement>('.dvui-custom-input')!
    expect(customInput().value).toBe('')

    await act(async () => document.querySelector<HTMLButtonElement>('button.dvui-action')!.click())
    expect(customInput().value).toBe('eu-west-1')
    const customRadio = document.querySelector<HTMLButtonElement>('.dvui-custom-row [role=radio]')!
    expect(customRadio.getAttribute('aria-checked')).toBe('true')

    await act(async () => root.unmount())
  })

  it('never submits a hidden Submit via TextInput Enter when hidden by when on itself or an ancestor', async () => {
    const view: ViewNode = {
      type: 'stack',
      state: { ready: false },
      children: [
        { type: 'input', id: 'note', label: 'Note', value: 'hello' },
        { type: 'action', label: 'Unlock', set: { ready: true } },
        {
          type: 'stack',
          when: { '=': 'ready' },
          children: [{ type: 'submit', id: 'send', label: 'Send' }],
        },
      ],
    }

    const onSubmit = vi.fn()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} noMotion onSubmit={onSubmit} />))

    const input = document.querySelector<HTMLInputElement>('input[type=text]')!
    await act(async () => {
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onSubmit).not.toHaveBeenCalled()

    // Unlock makes ancestor Stack (and Submit) visible; Enter now submits cleanly
    await act(async () => document.querySelector<HTMLButtonElement>('button.dvui-action')!.click())
    await act(async () => {
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { note: 'hello' } })

    await act(async () => root.unmount())
  })
})
