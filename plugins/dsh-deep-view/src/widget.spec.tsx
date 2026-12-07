import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ComposerActions, InputSnapshot } from './draft.ts'
import { WidgetCard, WidgetView } from './widget.tsx'
import { viewStyles } from './styles.ts'
import { themeStyles } from './theme-styles.ts'
import { richStyles } from './rich-styles.ts'

// The diagram runtime is never loaded for real in this file either.
const mermaidMocks = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn() }))
vi.mock('mermaid', () => ({ default: { initialize: mermaidMocks.initialize, render: mermaidMocks.render } }))

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
// react-dom latches isInputEventSupported while the module loads. A static
// import runs before these globals exist, canUseDOM stays false, and a range
// `input` event takes the IE polyfill path that never calls onChange.
let createRoot: typeof import('react-dom/client').createRoot
let createCards: typeof import('./client.tsx').createCards
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  createCards = (await import('./client.tsx')).createCards
})
const t = (key: string) => key
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
const chartNode = { type: 'chart' as const, kind: 'line' as const, categories: ['A', 'B'], series: [{ name: 'One', values: [1, 2] }] }
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

describe('widget interactions without a browser', () => {
  it('keeps local formulas editable in a display card exposed to plugin chats', async () => {
    const root = createRoot(document.getElementById('root')!)
    const Card = createCards(vi.fn(), undefined).Card
    const view = { type: 'stack' as const, children: [
      { type: 'number' as const, id: 'price', label: 'Price', value: 2 },
      { type: 'number' as const, id: 'count', label: 'Count', value: 5 },
      { type: 'metric' as const, label: 'Total', value: { '=': 'price * count' } },
    ] }
    await act(async () => root.render(<Card sessionId="s" callId="c" presentation={{ owner: 'dsh-deep-view', title: 'Budget', view, interactive: false, awaitReply: false }} />))
    const input = document.querySelector('input[type=number]')! as HTMLInputElement
    expect(input.disabled).toBe(false)
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('10')
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(input, '3'); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('15')
    await act(async () => root.unmount())
  })
  it('updates formula-backed metrics from local inputs', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'slider' as const, id: 'count', label: 'Count', min: 0, max: 10, value: 2 },
      { type: 'metric' as const, label: 'Total', value: { '=': 'count * 3' } },
      { type: 'options' as const, id: 'pick', options: [{ label: 'One' }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} localOnly />))
    expect(document.body.textContent).toContain('6')
    const range = document.querySelector('input[type=range]')! as HTMLInputElement
    // React intercepts the native setter's change tracker; direct assignment
    // alone is ignored, so go through the prototype setter before dispatching.
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(range, '4'); range.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect(document.body.textContent).toContain('12')
    expect((document.querySelector('input[type=range]')! as HTMLInputElement).disabled).toBe(false)
    expect(document.querySelector('button.dvui-option')).toBeNull()
    expect(document.querySelector('.dvui-option')!.getAttribute('role')).not.toBe('button')
    expect(document.body.textContent).toContain('Local preview only; this card does not send an answer.')
    await act(async () => root.unmount())
  })
  it('disables answer controls and gives honest local-only feedback without onSubmit', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'confirm', id: 'answer' }} localOnly t={t} labels={labels} />))
    expect(document.body.textContent).toContain('Local preview only; this card does not send an answer.')
    expect([...document.querySelectorAll('button')].every(button => (button as HTMLButtonElement).disabled)).toBe(true)
    await act(async () => root.unmount())
  })
  it('shows only the real fill action in fill-only mode', async () => {
    const root = createRoot(document.getElementById('root')!)
    const fillDraft = vi.fn()
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'form' as const, id: 'ask', fields: [{ id: 'name', label: 'Name' }], cancelLabel: 'Skip' },
      { type: 'confirm' as const, id: 'go' },
      { type: 'options' as const, id: 'pick', options: [{ label: 'One' }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} onFillDraft={fillDraft} onSubmit={undefined} />))
    const labels_ = [...document.querySelectorAll('button')].map(button => button.textContent)
    expect(labels_).toContain('Fill composer')
    expect(labels_).not.toContain('Submit')
    expect(labels_).not.toContain('Confirm')
    expect(labels_).not.toContain('Cancel')
    expect(labels_).not.toContain('Skip')
    // The form's primary action is the fill itself; it must not call onSubmit.
    await act(async () => (document.querySelector('form') as HTMLFormElement).dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })))
    expect(fillDraft).toHaveBeenCalledWith('ask', { fields: { name: '' } })
    expect(onSubmit).not.toHaveBeenCalled()
    // Picking an option enables its fill path without a fake Submit button.
    await act(async () => (document.querySelector('.dvui-option') as HTMLButtonElement).click())
    const fills = [...document.querySelectorAll('.dvui-actions button')].filter(button => button.textContent === 'Fill composer')
    await act(async () => (fills.at(-1) as HTMLButtonElement).click())
    expect(fillDraft).toHaveBeenCalledWith('pick', { selected: ['One'] })
    await act(async () => root.unmount())
  })
  it('uses the task-specific label for a fill-only submit node', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onFillDraft = vi.fn()
    await act(async () => root.render(<WidgetCard view={{ type: 'submit', id: 'plan', label: 'Use these assumptions' }} t={t} labels={labels} onFillDraft={onFillDraft} />))
    const button = [...document.querySelectorAll('button')].find(button => button.textContent === 'Use these assumptions')! as HTMLButtonElement
    await act(async () => button.click())
    expect(onFillDraft).toHaveBeenCalledWith('plan', {})
    await act(async () => root.unmount())
  })
  it('keeps direct submit when only onSubmit is given', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    await act(async () => root.render(<WidgetCard view={{ type: 'confirm', id: 'go' }} t={t} labels={labels} onSubmit={onSubmit} />))
    const confirm = [...document.querySelectorAll('button')].find(button => button.textContent === 'Confirm')! as HTMLButtonElement
    await act(async () => confirm.click())
    expect(onSubmit).toHaveBeenCalledWith('go', { confirmed: true })
    await act(async () => root.unmount())
  })
  it('right-aligns numeric table headers but not text headers', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'table', columns: [
      { key: 'team', label: 'Team' }, { key: 'count', label: 'Count' }, { key: 'growth', label: 'Growth' },
    ], rows: [['Core', 68, '+23.6%'], ['Edge', 47, '+20.5%']] }} t={t} labels={labels} />))
    const headers = [...document.querySelectorAll('.dvui-table thead th')]
    expect(headers[0]?.classList.contains('dvui-num')).toBe(false)
    expect(headers[1]?.classList.contains('dvui-num')).toBe(true)
    expect(headers[2]?.classList.contains('dvui-num')).toBe(true)
    await act(async () => root.unmount())
  })
  it('switches a chart to a table and back through its chart options', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={chartNode} t={t} labels={labels} />))
    await act(async () => (document.querySelector('.dvui-more') as HTMLButtonElement).click())
    await act(async () => [...document.querySelectorAll('[role=menuitem]')].find(button => button.textContent === 'View as table')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect(document.querySelector('.dvui-table')).toBeTruthy()
    await act(async () => (document.querySelector('.dvui-more') as HTMLButtonElement).click())
    await act(async () => [...document.querySelectorAll('[role=menuitem]')].find(button => button.textContent === 'View as chart')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect(document.querySelector('svg')).toBeTruthy()
    await act(async () => root.unmount())
  })
  it('renders a closed confirm read-only with no action row and one local note', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    await act(async () => root.render(<WidgetCard view={{ type: 'confirm', id: 'go', confirmLabel: 'Confirm', cancelLabel: 'Cancel' }} t={t} labels={labels} onSubmit={onSubmit} closed localNote="This card expired." />))
    expect(document.querySelectorAll('button').length).toBe(0)
    expect(document.querySelector('.dvui-view.dvui-closed')).toBeTruthy()
    expect(document.body.textContent!.split('This card expired.').length - 1).toBe(1)
    expect(onSubmit).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })
  it('keeps the recorded answer badge on a closed confirm', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'confirm', id: 'go', confirmLabel: 'Confirm' }} t={t} labels={labels} closed answer={{ id: 'go', action: 'go', values: { confirmed: true } }} />))
    expect(document.querySelector('.dvui-badge')!.textContent).toBe('Confirm')
    expect(document.querySelectorAll('button').length).toBe(0)
    await act(async () => root.unmount())
  })
  it('renders no action row for a closed submit node', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'submit', id: 'plan', label: 'Send' }} t={t} labels={labels} onSubmit={vi.fn()} closed />))
    expect(document.querySelector('.dvui-actions')).toBeNull()
    await act(async () => root.unmount())
  })
  it('marks an embedded card and exports the embedded shell rule', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'confirm', id: 'go' }} t={t} labels={labels} embedded />))
    expect(document.querySelector('.dvui-view.dvui-embedded')).toBeTruthy()
    expect(viewStyles).toContain('.dvui-view.dvui-embedded')
    await act(async () => root.unmount())
  })
  it('enforces closed on a directly rendered WidgetView confirm', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const onFillDraft = vi.fn()
    await act(async () => root.render(<WidgetView view={{ type: 'confirm', id: 'go' }} t={t} labels={labels} onSubmit={onSubmit} onFillDraft={onFillDraft} closed registerChart={() => {}} refreshCharts={() => {}} />))
    expect(document.querySelectorAll('button').length).toBe(0)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(onFillDraft).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })
  it('enforces closed on directly rendered WidgetView options', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const onFillDraft = vi.fn()
    const view = { type: 'options' as const, id: 'pick', options: [{ label: 'One' }, { label: 'Two' }] }
    await act(async () => root.render(<WidgetView view={view} t={t} labels={labels} onSubmit={onSubmit} onFillDraft={onFillDraft} closed registerChart={() => {}} refreshCharts={() => {}} />))
    expect(document.querySelectorAll('.dvui-actions button').length).toBe(0)
    for (const option of document.querySelectorAll<HTMLElement>('.dvui-option')) {
      await act(async () => option.click())
    }
    expect(onSubmit).not.toHaveBeenCalled()
    expect(onFillDraft).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })
  it('restores the answer inputs on a closed card', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'number' as const, id: 'price', label: 'Price', value: 2 },
      { type: 'metric' as const, label: 'Total', value: { '=': 'price * 5' } },
      { type: 'confirm' as const, id: 'go', confirmLabel: 'Confirm' },
    ] }
    const answer = { id: 'v', action: 'go', values: { confirmed: true, inputs: { price: 3 } } }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} closed answer={answer} />))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('15')
    expect((document.querySelector('input[type=number]') as HTMLInputElement).value).toBe('3')
    expect(document.querySelector('.dvui-badge')!.textContent).toBe('Confirm')
    expect(document.querySelectorAll('button').length).toBe(0)
    await act(async () => root.unmount())
  })
  it('keeps default inputs on the same view without closed or settled', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'number' as const, id: 'price', label: 'Price', value: 2 },
      { type: 'metric' as const, label: 'Total', value: { '=': 'price * 5' } },
      { type: 'confirm' as const, id: 'go', confirmLabel: 'Confirm' },
    ] }
    const answer = { id: 'v', action: 'go', values: { confirmed: true, inputs: { price: 3 } } }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} answer={answer} />))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('10')
    expect((document.querySelector('input[type=number]') as HTMLInputElement).value).toBe('2')
    await act(async () => root.unmount())
  })
  it('enforces closed on a directly rendered WidgetView form', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const onFillDraft = vi.fn()
    const view = { type: 'form' as const, id: 'ask', fields: [{ id: 'name', label: 'Name' }] }
    await act(async () => root.render(<WidgetView view={view} t={t} labels={labels} onSubmit={onSubmit} onFillDraft={onFillDraft} closed registerChart={() => {}} refreshCharts={() => {}} />))
    expect(document.querySelectorAll('.dvui-actions button').length).toBe(0)
    for (const field of document.querySelectorAll<HTMLElement>('.dvui-field')) {
      await act(async () => field.click())
    }
    expect(onSubmit).not.toHaveBeenCalled()
    expect(onFillDraft).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })
  it('supports multi-select choice checkboxes with custom input and collapses settled cards by default', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'choice' as const, id: 'mods', label: 'Modules', multi: true, allowCustom: true, customPlaceholder: 'Other module', options: [{ label: 'Cache', value: 'cache' }, { label: 'Audit', value: 'audit' }], value: ['cache'] },
      { type: 'metric' as const, label: 'Count', value: { '=': 'count(mods)' } },
      { type: 'submit' as const, id: 'go', label: 'Apply' },
    ] }
    await act(async () => root.render(<WidgetCard title="Setup" view={view} t={t} labels={labels} onSubmit={onSubmit} />))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('1')
    const checkboxes = [...document.querySelectorAll('button[role=checkbox]')] as HTMLButtonElement[]
    await act(async () => checkboxes[1]!.click())
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('2')
    const customInput = document.querySelector('input.dvui-custom-input') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(customInput, 'Tracing'); customInput.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('3')
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('go', { inputs: { mods: ['cache', 'audit', 'Tracing'] } })

    const answer = { id: 'v1', action: 'go', values: { inputs: { mods: ['cache', 'Tracing'] } } }
    await act(async () => root.render(<WidgetCard title="Setup" view={view} t={t} labels={labels} settled answer={answer} />))
    const bar = document.querySelector('button.dvui-settled-bar') as HTMLButtonElement
    expect(bar).toBeTruthy()
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.dvui-view.dvui-collapsed')).toBeTruthy()
    expect(bar.textContent).toContain('Setup')
    expect(bar.textContent).toContain('Cache, Tracing')
    await act(async () => bar.click())
    expect(bar.getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('.dvui-view.dvui-collapsed')).toBeNull()
    await act(async () => root.unmount())
  })
  it('counts a metric up in whole units for an integer target and retargets from the shown value', async () => {
    // A deterministic frame pump: rAF callbacks are queued and flushed by hand,
    // and performance.now is frozen at the test's own clock.
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextId = 0
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { nextId += 1; callbacks.set(nextId, callback); return nextId })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { callbacks.delete(id) })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    let now = 1000
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const restore = () => {
      clock.mockRestore()
      vi.unstubAllGlobals()
      vi.stubGlobal('window', dom.window)
      vi.stubGlobal('document', dom.window.document)
      vi.stubGlobal('navigator', dom.window.navigator)
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    }
    try {
      const root = createRoot(document.getElementById('root')!)
      const card = (value: number) => <WidgetCard view={{ type: 'metric' as const, label: 'Total', value }} t={t} labels={labels} />
      const text = () => document.querySelector('.dvui-metric-value')!.textContent!
      const pump = async (ms: number) => {
        now += ms
        const batch = [...callbacks.values()]
        callbacks.clear()
        await act(async () => { for (const callback of batch) callback(now) })
      }
      await act(async () => root.render(card(100)))
      // 100ms into the 600ms count-up: eased ratio ≈ 0.42, and an integer
      // target must not gain fractional digits on the way.
      await pump(100)
      expect(text()).toBe('42')
      expect(text()).not.toContain('.')
      // Retarget mid-animation: the new run continues from 42 on screen, not
      // from the previous target or zero.
      await act(async () => root.render(card(200)))
      await pump(0)
      expect(text()).toBe('42')
      await pump(600)
      expect(text()).toBe('200')
      await act(async () => root.unmount())
    } finally {
      restore()
    }
  })
  it('lets the stylesheet own step rail colours and keeps untitled callouts frameless', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'steps', items: [
      { label: 'Done', status: 'done' }, { label: 'Now', status: 'active' }, { label: 'Next', status: 'pending' },
    ] }} t={t} labels={labels} />))
    const line = document.querySelector('.dvui-step-line') as HTMLElement
    expect(line.style.background).toBe('')
    expect(line.style.width).toBe('')
    expect(document.querySelector('.dvui-step[data-status=active] .dvui-step-line')).not.toBeNull()
    await act(async () => root.render(<WidgetCard view={{ type: 'callout', text: 'Note', tone: 'info' }} t={t} labels={labels} />))
    expect(document.querySelector('.dvui-view.dvui-bare-inline')).not.toBeNull()
    await act(async () => root.unmount())
  })
})

describe('streaming skeleton slots', () => {
  it('keys a node by its slot so a skeleton filling ahead of it does not move it', async () => {
    const root = createRoot(document.getElementById('root')!)
    const later = { type: 'metric' as const, label: '后到', value: 10 }
    const earlier = { type: 'metric' as const, label: '先到', value: 80 }
    await act(async () => root.render(<WidgetCard view={{ type: 'stack', children: [later] }} skeletons={[{ path: [], index: 0, shape: 'metric' }]} t={t} labels={labels} />))
    // The slot ahead of it is still a skeleton, so this node is drawn second.
    const before = document.querySelectorAll('.dvui-metric')[0]!
    await act(async () => root.render(<WidgetCard view={{ type: 'stack', children: [earlier, later] }} t={t} labels={labels} />))
    const after = document.querySelectorAll('.dvui-metric')
    expect(after).toHaveLength(2)
    // The node that was already on screen keeps its slot and its own element;
    // the node that filled the skeleton is the new one.
    expect(after[1]).toBe(before)
    expect(after[1]!.querySelector('.dvui-metric-label')!.textContent).toBe('后到')
    expect(after[0]).not.toBe(before)
    expect(after[0]!.querySelector('.dvui-metric-label')!.textContent).toBe('先到')
    await act(async () => root.unmount())
  })
})

describe('batch-two input and answer components', () => {
  // The widget layer's t() substitutes {name} params; the module-level stub does not.
  const tp = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
  it('types into a local text input and submits it with the card inputs', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'input' as const, id: 'note', label: 'Note', value: 'ship it' },
      { type: 'metric' as const, label: 'Length', value: { '=': 'length(note)' } },
      { type: 'submit' as const, id: 'send', label: 'Send' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} onSubmit={onSubmit} />))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('7')
    const input = document.querySelector('input.dvui-input')! as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(input, 'ship fast'); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('9')
    // Enter sends the card's own submit control, exactly as a form field does.
    await act(async () => input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { note: 'ship fast' } })
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledTimes(2)
    await act(async () => root.unmount())
  })
  it('answers an actions group with the clicked value and keeps a settled receipt', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'text' as const, text: 'Proceed?' },
      { type: 'actions' as const, id: 'go', actions: [{ label: 'Continue', value: 'yes', tone: 'primary' }, { label: 'Delete', value: 'no', tone: 'danger' }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} onSubmit={onSubmit} />))
    const buttons = [...document.querySelectorAll('.dvui-actions button')] as HTMLButtonElement[]
    expect(buttons.map(button => button.textContent)).toEqual(['Continue', 'Delete'])
    expect(buttons[1]!.className).toContain('dvui-danger')
    await act(async () => buttons[0]!.click())
    expect(onSubmit).toHaveBeenCalledWith('go', { chosen: 'yes' })

    await act(async () => root.render(<WidgetCard title="Plan" view={view} t={t} labels={labels} settled answer={{ id: 'v', action: 'go', values: { chosen: 'no' } }} />))
    expect(document.querySelector('.dvui-badge')!.textContent).toBe('Delete')
    expect(document.querySelector('.dvui-settled-bar')!.textContent).toContain('Delete')

    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} onSubmit={onSubmit} closed localNote="This card expired." />))
    expect(document.querySelectorAll('button').length).toBe(0)
    expect(document.body.textContent).toContain('This card expired.')
    await act(async () => root.unmount())
  })
  it('reorders a rank list from its keyboard buttons and submits the new order', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'rank' as const, id: 'order', label: 'Priority', items: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }, { id: 'c', label: 'Gamma' }] },
      { type: 'submit' as const, id: 'send', label: 'Send' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={tp} labels={labels} onSubmit={onSubmit} />))
    const rows = () => [...document.querySelectorAll('.dvui-rank-item .dvui-option-label')].map(node => node.textContent)
    expect(rows()).toEqual(['Alpha', 'Beta', 'Gamma'])
    const move = (label: string, direction: 'up' | 'down') => [...document.querySelectorAll('.dvui-rank-move')].find(button => button.getAttribute('aria-label') === `Move ${label} ${direction}`) as HTMLButtonElement
    expect(document.querySelectorAll('.dvui-rank-move[aria-label]')).toHaveLength(6)
    await act(async () => move('Gamma', 'up').click())
    expect(rows()).toEqual(['Alpha', 'Gamma', 'Beta'])
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { order: ['a', 'c', 'b'] } })
    await act(async () => root.unmount())
  })
  it('keeps a range pair ordered when a handle moves past the other', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'range' as const, id: 'budget', label: 'Budget', min: 0, max: 100, step: 10, value: [20, 60], unit: '元' },
      { type: 'submit' as const, id: 'send' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={tp} labels={labels} onSubmit={onSubmit} />))
    const sliders = [...document.querySelectorAll('input[type=range]')] as HTMLInputElement[]
    expect(sliders).toHaveLength(2)
    expect(sliders[0]!.getAttribute('aria-label')).toBe('Budget minimum')
    expect(sliders[1]!.getAttribute('aria-label')).toBe('Budget maximum')
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(sliders[0]!, '80'); sliders[0]!.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { budget: [60, 60] } })
    await act(async () => root.unmount())
  })
  it('lights every star up to the chosen one and moves the selection with the arrow keys', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'rating' as const, id: 'score', label: 'Score', value: 2 }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    const stars = () => [...document.querySelectorAll('.dvui-star')] as HTMLButtonElement[]
    const group = () => document.querySelector('.dvui-rating') as HTMLDivElement
    const press = (key: string) => act(async () => { group().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true })) })
    await act(async () => stars()[2]!.click())
    // Three of five lights the whole prefix, not the single chosen star.
    expect(stars().map(star => star.hasAttribute('data-lit'))).toEqual([true, true, true, false, false])
    expect(viewStyles).toContain('.dvui-root .dvui-star[data-lit] { color: var(--dvui-warn-fg); }')
    // The group keeps one tab stop, on the checked star.
    expect(stars().map(star => star.tabIndex)).toEqual([-1, -1, 0, -1, -1])
    await press('ArrowRight')
    expect(stars().map(star => star.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'true', 'false'])
    expect(document.activeElement).toBe(stars()[3])
    // Up and left step back, down and right step forward, as they do on a chart.
    await press('ArrowUp')
    expect(stars()[2]!.getAttribute('aria-checked')).toBe('true')
    await press('ArrowDown')
    expect(stars()[3]!.getAttribute('aria-checked')).toBe('true')
    // The selection wraps around the ends instead of stopping.
    await press('ArrowLeft')
    await press('ArrowLeft')
    await press('ArrowLeft')
    await press('ArrowLeft')
    expect(stars()[4]!.getAttribute('aria-checked')).toBe('true')
    expect(stars().map(star => star.tabIndex)).toEqual([-1, -1, -1, -1, 0])
    await act(async () => root.unmount())
  })
  it('rates with stars up to five and a numbered scale above it', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'rating' as const, id: 'score', label: 'Score', value: 2 },
      { type: 'rating' as const, id: 'nps', label: 'NPS', max: 10, value: 7 },
      { type: 'submit' as const, id: 'send' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={tp} labels={labels} onSubmit={onSubmit} />))
    expect(document.querySelectorAll('.dvui-star')).toHaveLength(5)
    expect(document.querySelectorAll('.dvui-rating-point')).toHaveLength(11)
    const stars = () => [...document.querySelectorAll('.dvui-star')] as HTMLButtonElement[]
    expect(stars()[2]!.getAttribute('aria-checked')).toBe('false')
    expect(stars()[2]!.getAttribute('aria-label')).toBe('3 of 5')
    await act(async () => stars()[2]!.click())
    expect(stars()[2]!.getAttribute('aria-checked')).toBe('true')
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { score: 3, nps: 7 } })
    await act(async () => root.unmount())
  })
  it('edits a single date and a date range with native date inputs', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'date' as const, id: 'day', label: 'Day', value: '2026-01-05' },
      { type: 'date' as const, id: 'window', label: 'Window', value: ['2026-01-01', '2026-01-31'] },
      { type: 'submit' as const, id: 'send' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={tp} labels={labels} onSubmit={onSubmit} />))
    const dates = [...document.querySelectorAll('input[type=date]')] as HTMLInputElement[]
    expect(dates).toHaveLength(3)
    expect(dates[1]!.getAttribute('aria-label')).toBe('Window start')
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(dates[1]!, '2026-01-10'); dates[1]!.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { day: '2026-01-05', window: ['2026-01-10', '2026-01-31'] } })
    await act(async () => root.unmount())
  })
  it('rates every likert question against the shared scale', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'likert' as const, id: 'survey', label: 'Survey', scale: [{ label: 'Low', value: 1 }, { label: 'Mid', value: 3 }, { label: 'High', value: 5 }], questions: [{ id: 'q1', label: 'Speed' }, { id: 'q2', label: 'Ease' }] },
      { type: 'submit' as const, id: 'send' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} onSubmit={onSubmit} />))
    const radios = [...document.querySelectorAll('input.dvui-likert-radio')] as HTMLInputElement[]
    expect(radios).toHaveLength(6)
    expect(radios[0]!.getAttribute('aria-label')).toBe('Speed: Low')
    await act(async () => radios[2]!.click())
    await act(async () => radios[4]!.click())
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { survey: { q1: 5, q2: 3 } } })
    await act(async () => root.unmount())
  })
})

describe('batch-two display components', () => {
  it('renders badges, gauges, a compare card and a badge inside a table cell', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'badge' as const, text: 'Live', tone: 'good' as const },
      { type: 'gauge' as const, label: 'Rate', value: 72, max: 100, tone: 'accent' as const },
      { type: 'gauge' as const, label: 'Health', value: 3, max: 5, shape: 'arc' as const },
      { type: 'compare' as const, columns: [
        { label: 'Plan A', highlight: 'Fastest', pros: ['Simple'], cons: ['Costly'], fit: 'Small teams', recommended: true },
        { label: 'Plan B', pros: ['Cheap'], fit: 'Large teams' },
      ] },
      { type: 'table' as const, columns: [{ key: 'k', label: 'K' }], rows: [[{ type: 'badge', text: 'OK', tone: 'good' }]] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    const badges = [...document.querySelectorAll('.dvui-badge')].map(node => node.textContent)
    expect(badges).toEqual(['Live', 'Recommended', 'OK'])
    expect(document.querySelector('.dvui-badge[data-tone=good]')).toBeTruthy()
    expect(document.querySelectorAll('.dvui-gauge')).toHaveLength(2)
    expect(document.querySelector('.dvui-gauge[data-shape=arc]')).toBeTruthy()
    expect(document.querySelector('.dvui-gauge-text')!.textContent).toBe('72%')
    expect(document.querySelector('.dvui-compare-col[data-recommended] .dvui-compare-title')!.textContent).toBe('Plan A')
    expect(document.querySelectorAll('.dvui-compare-list[data-kind=pro] li')).toHaveLength(2)
    expect(document.querySelectorAll('.dvui-compare-list[data-kind=con] li')).toHaveLength(1)
    // A badge cell is drawn as a badge, not as JSON text.
    expect(document.querySelector('.dvui-table td .dvui-badge')!.textContent).toBe('OK')
    await act(async () => root.unmount())
  })
  it('takes the weights a card update declares and keeps the one the reader dragged', async () => {
    const tp = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    const root = createRoot(document.getElementById('root')!)
    const base = { type: 'decision' as const, label: 'Pick', options: [{ id: 'a', label: 'Plan A' }, { id: 'b', label: 'Plan B' }], criteria: [{ id: 'cost', label: 'Cost', weight: 60 }, { id: 'speed', label: 'Speed', weight: 40 }], scores: { a: { cost: 4, speed: 9 }, b: { cost: 9, speed: 4 } } }
    const shown = () => [...document.querySelectorAll('.dvui-decision-weight')].map(node => node.textContent)
    await act(async () => root.render(<WidgetCard view={base} t={tp} labels={labels} />))
    expect(shown()).toEqual(['60', '40'])
    const slider = document.querySelector('.dvui-decision input[type=range]') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(slider, '10'); slider.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect(shown()).toEqual(['10', '40'])
    // An in-place card update adds a criterion and moves a declared default.
    const updated = { ...base, criteria: [{ id: 'cost', label: 'Cost', weight: 60 }, { id: 'speed', label: 'Speed', weight: 30 }, { id: 'risk', label: 'Risk', weight: 10 }], scores: { a: { cost: 4, speed: 9, risk: 5 }, b: { cost: 9, speed: 4, risk: 2 } } }
    await act(async () => root.render(<WidgetCard view={updated} t={tp} labels={labels} />))
    expect(shown()).toEqual(['10', '30', '10'])
    await act(async () => root.unmount())
  })
  it('re-ranks a decision matrix when a criterion weight moves', async () => {
    const tp = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'decision' as const, label: 'Pick', options: [{ id: 'a', label: 'Plan A' }, { id: 'b', label: 'Plan B' }], criteria: [{ id: 'cost', label: 'Cost', weight: 60 }, { id: 'speed', label: 'Speed', weight: 40 }], scores: { a: { cost: 4, speed: 9 }, b: { cost: 9, speed: 4 } } }
    await act(async () => root.render(<WidgetCard view={view} t={tp} labels={labels} />))
    const names = () => [...document.querySelectorAll('.dvui-decision tbody th')].map(node => node.firstChild?.textContent)
    const totals = () => [...document.querySelectorAll('.dvui-decision-total')].map(node => node.textContent)
    // Weighted 60/40: Plan B leads on cost, so it ranks first at 7 against 6.
    expect(names()).toEqual(['Plan B', 'Plan A'])
    expect(totals()).toEqual(['7', '6'])
    expect(document.querySelector('.dvui-decision tr[data-best] th')!.textContent).toContain('Best')
    const slider = document.querySelector('.dvui-decision input[type=range]') as HTMLInputElement
    expect(slider.getAttribute('aria-label')).toBe('Cost weight')
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    // Cost at 0 leaves speed alone: Plan A leads at 9 against 4.
    await act(async () => { setter.call(slider, '0'); slider.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect(names()).toEqual(['Plan A', 'Plan B'])
    expect(totals()).toEqual(['9', '4'])
    await act(async () => root.unmount())
  })
  it('shows the detail of the calendar event the reader picked', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [{ type: 'calendar' as const, id: 'plan', label: 'Schedule', view: 'week' as const, start: '2026-01-05', events: [
      { id: 'standup', label: 'Standup', date: '2026-01-05', time: '09:30', detail: '十五分钟同步' },
      { id: 'review', label: 'Review', date: '2026-01-07' },
    ] }] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    const events = () => [...document.querySelectorAll('.dvui-calendar-event')] as HTMLButtonElement[]
    // Nothing is picked yet, so no detail is drawn.
    expect(document.querySelector('.dvui-calendar-detail')).toBeNull()
    await act(async () => events()[0]!.click())
    const detail = document.querySelector('.dvui-calendar-detail')!
    expect(detail.getAttribute('role')).toBe('status')
    expect([...detail.querySelectorAll('span')].map(node => node.textContent)).toEqual(['Standup', '十五分钟同步'])
    // An event without a detail shows none.
    await act(async () => events()[1]!.click())
    expect(document.querySelector('.dvui-calendar-detail')).toBeNull()
    await act(async () => root.unmount())
  })
  it('draws a week and a month schedule and picks an event for the card', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'calendar' as const, id: 'plan', label: 'Schedule', view: 'week' as const, start: '2026-01-05', events: [
        { id: 'standup', label: 'Standup', date: '2026-01-05', time: '09:30' },
        { id: 'review', label: 'Review', date: '2026-01-07' },
      ] },
      { type: 'text' as const, text: { '=': "plan == '' ? 'none' : plan" } },
      { type: 'submit' as const, id: 'send' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} onSubmit={onSubmit} />))
    // A Monday-based week: 2026-01-05 is a Monday, so the row is 5 to 11 January.
    expect(document.querySelector('.dvui-calendar-range')!.textContent).toBe('2026-01-05 – 2026-01-11')
    expect(document.querySelectorAll('.dvui-calendar tbody tr')).toHaveLength(1)
    const events = () => [...document.querySelectorAll('.dvui-calendar-event')] as HTMLButtonElement[]
    expect(events().map(button => button.getAttribute('aria-label'))).toEqual(['Standup 2026-01-05 09:30', 'Review 2026-01-07'])
    expect(document.body.textContent).toContain('none')
    await act(async () => events()[1]!.click())
    expect(events()[1]!.getAttribute('aria-pressed')).toBe('true')
    expect(document.body.textContent).toContain('review')
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { plan: 'review' } })

    const month = { type: 'calendar' as const, id: 'plan', view: 'month' as const, start: '2026-01-05', events: [{ id: 'standup', label: 'Standup', date: '2026-01-05' }] }
    await act(async () => root.render(<WidgetCard view={month} t={t} labels={labels} />))
    expect(document.querySelector('.dvui-calendar-range')!.textContent).toBe('2026-01')
    // January 2026 starts on a Thursday and ends on a Saturday: five whole weeks.
    expect(document.querySelectorAll('.dvui-calendar tbody tr')).toHaveLength(5)
    expect(document.querySelectorAll('.dvui-calendar td[data-outside]').length).toBeGreaterThan(0)
    await act(async () => root.unmount())
  })
  it('pages a wizard and submits every input from its last page', async () => {
    const tp = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'wizard' as const, id: 'survey', label: 'Send', children: [
      { type: 'stack' as const, children: [{ type: 'input' as const, id: 'name', label: 'Name', value: '' }] },
      { type: 'stack' as const, children: [{ type: 'toggle' as const, id: 'fast', label: 'Fast', value: false }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={tp} labels={labels} onSubmit={onSubmit} />))
    const steps = () => [...document.querySelectorAll('.dvui-wizard-step')] as HTMLButtonElement[]
    expect(steps()).toHaveLength(2)
    expect(steps()[0]!.getAttribute('aria-current')).toBe('step')
    expect(document.querySelector('.dvui-wizard-count')!.textContent).toBe('Page 1 of 2')
    expect(document.querySelector('input.dvui-input')).toBeTruthy()
    expect(document.querySelector('.dvui-switch')).toBeNull()
    // Previous is disabled on the first page; Next moves forward.
    const actions = () => [...document.querySelectorAll('.dvui-wizard .dvui-actions button')] as HTMLButtonElement[]
    expect(actions()[0]!.disabled).toBe(true)
    await act(async () => actions()[1]!.click())
    expect(document.querySelector('.dvui-wizard-count')!.textContent).toBe('Page 2 of 2')
    expect(document.querySelector('input.dvui-input')).toBeNull()
    expect(document.querySelector('.dvui-switch')).toBeTruthy()
    expect(steps()[1]!.getAttribute('aria-current')).toBe('step')
    // The last page carries the submit, and it sends the values from every page.
    const input = document.querySelector('.dvui-switch') as HTMLButtonElement
    await act(async () => input.click())
    expect(actions()[1]!.textContent).toBe('Send')
    await act(async () => actions()[1]!.click())
    expect(onSubmit).toHaveBeenCalledWith('survey', { inputs: { name: '', fast: true } })
    // A settled wizard keeps its pages readable and its submit disabled.
    await act(async () => root.render(<WidgetCard title="Survey" view={view} t={tp} labels={labels} settled answer={{ id: 'v', action: 'survey', values: { inputs: { name: 'Ada', fast: true } } }} />))
    expect(document.querySelector('.dvui-settled-bar')!.textContent).toContain('Send')
    expect([...document.querySelectorAll('.dvui-wizard .dvui-actions button')].at(-1)!.disabled).toBe(true)
    await act(async () => root.unmount())
  })
  it('lays a carousel out as a labelled scrollable row', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'carousel' as const, label: 'Options', children: [
      { type: 'metric' as const, label: 'A', value: 1 },
      { type: 'metric' as const, label: 'B', value: 2 },
      { type: 'metric' as const, label: 'C', value: 3 },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    const carousel = document.querySelector('.dvui-carousel') as HTMLElement
    expect(carousel.getAttribute('role')).toBe('group')
    expect(carousel.getAttribute('aria-label')).toBe('Options')
    expect(carousel.tabIndex).toBe(0)
    expect(carousel.querySelectorAll('.dvui-metric')).toHaveLength(3)
    await act(async () => root.unmount())
  })
  it('draws the funnel, waterfall, histogram and boxplot kinds', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'chart' as const, kind: 'funnel' as const, categories: ['Visits', 'Signups'], series: [{ values: [100, 40] }] },
      { type: 'chart' as const, kind: 'waterfall' as const, categories: ['Start', 'Up', 'Down'], series: [{ values: [100, 20, -35] }] },
      { type: 'chart' as const, kind: 'histogram' as const, categories: ['0-10', '10-20'], series: [{ values: [3, 7] }] },
      { type: 'chart' as const, kind: 'boxplot' as const, boxes: [{ label: 'A', min: 1, q1: 3, median: 5, q3: 7, max: 9 }, { label: 'B', min: 2, q1: 4, median: 6, q3: 8, max: 10 }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    for (const kind of ['funnel', 'waterfall', 'histogram', 'boxplot']) expect(document.querySelector(`.dvui-chart[data-kind=${kind}]`)).toBeTruthy()
    expect(document.querySelectorAll('.dvui-chart[data-kind=funnel] .dvui-chart-mark')).toHaveLength(2)
    expect(document.querySelectorAll('.dvui-chart[data-kind=waterfall] .dvui-chart-mark')).toHaveLength(3)
    expect(document.querySelectorAll('.dvui-chart[data-kind=histogram] .dvui-chart-mark')).toHaveLength(2)
    expect(document.querySelectorAll('.dvui-chart[data-kind=boxplot] .dvui-chart-mark')).toHaveLength(2)

    const box = { type: 'chart' as const, kind: 'boxplot' as const, boxes: [{ label: 'A', min: 1, q1: 3, median: 5, q3: 7, max: 9 }] }
    await act(async () => root.render(<WidgetCard view={box} t={t} labels={labels} />))
    await act(async () => (document.querySelector('.dvui-more') as HTMLButtonElement).click())
    await act(async () => [...document.querySelectorAll('[role=menuitem]')].find(button => button.textContent === 'View as table')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect([...document.querySelectorAll('.dvui-table thead th')].map(node => node.textContent)).toEqual(['', 'min', 'q1', 'median', 'q3', 'max'])
    await act(async () => root.unmount())
  })
  it('resolves a workspace image path and falls back to alt text when it cannot', async () => {
    const root = createRoot(document.getElementById('root')!)
    const resolveImage = vi.fn(async (src: string) => src === 'docs/shot.png' ? 'blob:shot' : undefined)
    const view = { type: 'stack' as const, children: [
      { type: 'image' as const, src: 'docs/shot.png', alt: 'Shot' },
      { type: 'image' as const, src: 'docs/missing.png', alt: 'Missing' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} resolveImage={resolveImage} />))
    await act(async () => { await new Promise(done => setTimeout(done, 0)) })
    const images = [...document.querySelectorAll('img.dvui-image-img')] as HTMLImageElement[]
    expect(images.map(image => image.getAttribute('src'))).toEqual(['blob:shot'])
    expect(resolveImage).toHaveBeenCalledWith('docs/shot.png')
    expect(resolveImage).toHaveBeenCalledWith('docs/missing.png')
    expect([...document.querySelectorAll('.dvui-image-fallback')].map(node => node.textContent)).toEqual(['Missing'])
    // Without a resolver a workspace path shows its alt text.
    await act(async () => root.render(<WidgetCard view={{ type: 'image' as const, src: 'docs/shot.png', alt: 'Shot' }} t={t} labels={labels} />))
    expect(document.querySelector('.dvui-image-fallback')!.textContent).toBe('Shot')
    await act(async () => root.unmount())
  })
  it('keeps a cleared date and orders a crossed date range', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const tp = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    const view = { type: 'stack' as const, children: [
      { type: 'date' as const, id: 'day', label: 'Day', value: '2026-01-05' },
      { type: 'date' as const, id: 'window', label: 'Window', value: ['2026-01-01', '2026-01-31'] },
      { type: 'submit' as const, id: 'send' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={tp} labels={labels} onSubmit={onSubmit} />))
    const dates = () => [...document.querySelectorAll('input[type=date]')] as HTMLInputElement[]
    // Each field of a range is bounded by the other one.
    expect(dates()[1]!.getAttribute('max')).toBe('2026-01-31')
    expect(dates()[2]!.getAttribute('min')).toBe('2026-01-01')
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    // An emptied native field keeps the last legal date.
    await act(async () => { setter.call(dates()[0]!, ''); dates()[0]!.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    // A start that passes the end moves the end with it.
    await act(async () => { setter.call(dates()[1]!, '2026-02-10'); dates()[1]!.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    await act(async () => (document.querySelector('button.dvui-submit') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('send', { inputs: { day: '2026-01-05', window: ['2026-02-10', '2026-02-10'] } })
    await act(async () => root.unmount())
  })
  it('keeps both beforeAfter sides in one grid cell so the taller side is not clipped', () => {
    expect(viewStyles).toContain('.dvui-root .dvui-ba-stage { position: relative; display: grid;')
    expect(viewStyles).toContain('.dvui-root .dvui-ba-layer { grid-area: 1 / 1;')
    expect(viewStyles).not.toContain('.dvui-ba-layer[data-side=before] { position: absolute')
  })
  it('resolves a workspace image again when the Host reader arrives', async () => {
    const { createWorkspaceImageResolver, getWorkspaceImageReader, setWorkspaceImageReader } = await import('./workspace-image.ts')
    const original = URL.createObjectURL
    // @ts-expect-error a test double for the object-URL factory
    URL.createObjectURL = () => 'blob:late'
    const root = createRoot(document.getElementById('root')!)
    try {
      setWorkspaceImageReader(undefined)
      await act(async () => root.render(<WidgetCard view={{ type: 'image' as const, src: 'docs/shot.png', alt: 'Shot' }} t={t} labels={labels} resolveImage={createWorkspaceImageResolver(getWorkspaceImageReader, 's1')} />))
      await act(async () => { await new Promise(done => setTimeout(done, 0)) })
      expect(document.querySelector('.dvui-image-fallback')!.textContent).toBe('Shot')
      setWorkspaceImageReader(async () => ({ ok: true as const, value: { data: new Uint8Array([1]) } }))
      await act(async () => { await new Promise(done => setTimeout(done, 0)) })
      expect((document.querySelector('img.dvui-image-img') as HTMLImageElement).getAttribute('src')).toBe('blob:late')
      await act(async () => root.unmount())
    } finally {
      setWorkspaceImageReader(undefined)
      URL.createObjectURL = original
    }
  })
  it('translates the box-plot table headers like the tooltip', async () => {
    const root = createRoot(document.getElementById('root')!)
    const table: Record<string, string> = { min: '最小值', q1: '下四分位', median: '中位数', q3: '上四分位', max: '最大值' }
    const zh = (key: string) => table[key] ?? key
    const box = { type: 'chart' as const, kind: 'boxplot' as const, boxes: [{ label: 'A', min: 1, q1: 3, median: 5, q3: 7, max: 9 }] }
    await act(async () => root.render(<WidgetCard view={box} t={zh} labels={labels} />))
    await act(async () => (document.querySelector('.dvui-more') as HTMLButtonElement).click())
    await act(async () => [...document.querySelectorAll('[role=menuitem]')].find(button => button.textContent === 'View as table')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect([...document.querySelectorAll('.dvui-table thead th')].map(node => node.textContent)).toEqual(['', '最小值', '下四分位', '中位数', '上四分位', '最大值'])
    await act(async () => root.unmount())
  })
  it('announces the value a gauge with a unit shows', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'gauge' as const, label: 'Rate', value: 36, max: 50, unit: 'kg' }} t={t} labels={labels} />))
    expect(document.querySelector('.dvui-gauge-text')!.textContent).toBe('36 kg')
    expect(document.querySelector('.dvui-gauge-svg')!.getAttribute('aria-label')).toBe('Rate 36 kg')
    await act(async () => root.unmount())
  })
  it('draws the radar and heatmap kinds', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'chart' as const, kind: 'radar' as const, categories: ['速度', '成本', '稳定'], series: [{ name: 'A', values: [3, 2, 5] }] },
      { type: 'chart' as const, kind: 'heatmap' as const, categories: ['一', '二'], series: [{ name: '行1', values: [1, 2] }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    // A radar draws its four axis rings plus one polygon per series.
    expect(document.querySelectorAll('.dvui-chart-svg polygon').length).toBe(5)
    // A heatmap draws one cell per value, and the hit areas are not cells.
    expect(document.querySelectorAll('.dvui-chart-svg rect.dvui-chart-mark').length).toBe(2)
    await act(async () => root.unmount())
  })
  it('draws a mermaid diagram through the lazily loaded view', async () => {
    mermaidMocks.render.mockResolvedValue({ svg: '<svg id="drawn"></svg>' })
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'mermaid' as const, code: 'graph TD; A-->B', caption: '调用链' }} t={t} labels={labels} />))
    // The lazy view, then the runtime, then the draw each answer on a later tick.
    for (let attempt = 0; attempt < 20 && !document.querySelector('.dvui-mermaid-svg svg'); attempt += 1) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    }
    expect(document.querySelector('.dvui-mermaid-svg svg')!.id).toBe('drawn')
    expect(document.querySelector('.dvui-caption')!.textContent).toBe('调用链')
    await act(async () => root.unmount())
  })
  it('draws the sankey and gantt kinds', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'chart' as const, kind: 'sankey' as const, links: [{ source: 'A', target: 'B', value: 3 }, { source: 'A', target: 'C', value: 1 }] },
      { type: 'chart' as const, kind: 'gantt' as const, tasks: [{ label: '设计', start: '2026-01-01', end: '2026-01-10' }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    // Three sankey node bars and one gantt bar are marks; the two flows are bands.
    expect(document.querySelectorAll('.dvui-chart-svg rect.dvui-chart-mark').length).toBe(4)
    expect(document.querySelectorAll('.dvui-chart-svg path.dvui-chart-mark').length).toBe(2)
    await act(async () => root.unmount())
  })
  it('answers a quiz from its last question and marks the pick once settled', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const view = { type: 'quiz' as const, id: 'quiz', questions: [
      { id: 'q1', label: '哪个更省', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], answer: 'b', explanation: 'B 更省' },
      { id: 'q2', label: '哪个更快', options: [{ label: '快' }, { label: '慢' }], answer: '快' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} onSubmit={onSubmit} />))
    expect(document.querySelector('.dvui-quiz-question')!.textContent).toBe('哪个更省')
    const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.dvui-actions button')]
    await act(async () => { buttons().find(button => button.textContent === 'Next')!.click() })
    expect(document.querySelector('.dvui-quiz-question')!.textContent).toBe('哪个更快')
    await act(async () => { document.querySelectorAll<HTMLButtonElement>('.dvui-option')[0]!.click() })
    expect(buttons().find(button => button.textContent === 'Submit')!.disabled).toBe(false)
    await act(async () => { buttons().find(button => button.textContent === 'Submit')!.click() })
    expect(onSubmit).toHaveBeenCalledWith('quiz', { answers: { q2: '快' } })
    await act(async () => root.unmount())
  })
  it('walks a flashcard deck to its last card and submits from there', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const deck = { type: 'flashcard' as const, id: 'deck', cards: [{ front: '术语', back: '解释', detail: '补充' }, { front: '二', back: '二释' }] }
    await act(async () => root.render(<WidgetCard view={deck} t={t} labels={labels} onSubmit={onSubmit} />))
    expect(document.querySelector('.dvui-flashcard-text')!.textContent).toBe('术语')
    await act(async () => { document.querySelector<HTMLButtonElement>('.dvui-flashcard-face')!.click() })
    expect(document.querySelector('.dvui-flashcard-text')!.textContent).toBe('解释')
    const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.dvui-actions button')]
    await act(async () => { buttons().find(button => button.textContent === 'Next')!.click() })
    expect(document.querySelector('.dvui-flashcard-text')!.textContent).toBe('二')
    await act(async () => { buttons().find(button => button.textContent === 'Submit')!.click() })
    expect(onSubmit).toHaveBeenCalledWith('deck', { seen: 2 })
    await act(async () => root.unmount())
  })
  it('marks a settled quiz pick against the answer the card declared', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'quiz' as const, id: 'quiz', questions: [
      { id: 'q1', label: 'Q', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], answer: 'b', explanation: '因为 B' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} settled answer={{ id: 'quiz', action: 'quiz', values: { answers: { q1: 'a' } } }} />))
    expect(document.querySelectorAll('.dvui-option[data-right]').length).toBe(1)
    expect(document.querySelectorAll('.dvui-option[data-wrong]').length).toBe(1)
    expect(document.querySelector('.dvui-quiz-explanation')!.textContent).toBe('因为 B')
    await act(async () => root.unmount())
  })
  it('falls back to alt text when a picture fails and clips a beforeAfter slider', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'image' as const, src: 'https://example.com/a.png', alt: 'Architecture diagram' },
      { type: 'beforeAfter' as const, before: { text: 'Old', label: 'Before' }, after: { text: 'New', label: 'After' } },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    const image = document.querySelector('img.dvui-image-img') as HTMLImageElement
    expect(image.getAttribute('src')).toBe('https://example.com/a.png')
    await act(async () => image.dispatchEvent(new dom.window.Event('error')))
    const fallback = document.querySelector('.dvui-image-fallback')!
    expect(fallback.textContent).toBe('Architecture diagram')
    expect(fallback.getAttribute('aria-label')).toBe('Architecture diagram')

    const before = document.querySelector('.dvui-ba-layer[data-side=before]') as HTMLElement
    expect(before.style.clipPath).toBe('inset(0 50% 0 0)')
    const slider = document.querySelector('.dvui-ba input[type=range]') as HTMLInputElement
    expect(slider.getAttribute('aria-label')).toBe('Comparison')
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(slider, '20'); slider.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect((document.querySelector('.dvui-ba-layer[data-side=before]') as HTMLElement).style.clipPath).toBe('inset(0 80% 0 0)')
    await act(async () => root.unmount())
  })
})

describe('issue 80 batch one: tabs, accordion, grid and suggestions', () => {
  it('shows one tab panel at a time and keeps the others reachable', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'tabs' as const, label: '方案', children: [
      { type: 'stack' as const, label: '概览', children: [{ type: 'text' as const, text: '概览内容' }] },
      { type: 'stack' as const, label: '细节', children: [{ type: 'text' as const, text: '细节内容' }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')]
    expect(tabs.map(tab => tab.textContent)).toEqual(['概览', '细节'])
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true')
    // Every panel stays mounted so an input the reader has not sent yet
    // survives a trip to another tab; only the chosen one is shown.
    const panels = [...document.querySelectorAll<HTMLElement>('[role=tabpanel]')]
    expect(panels.map(panel => panel.hidden)).toEqual([false, true])
    expect(panels[0]!.textContent).toContain('概览内容')
    expect(panels[1]!.textContent).toContain('细节内容')
    await act(async () => { tabs[1]!.click() })
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true')
    expect(panels.map(panel => panel.hidden)).toEqual([true, false])
    await act(async () => root.unmount())
  })
  it('expands accordion panels on demand and spans a grid child across columns', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'accordion' as const, children: [
        { type: 'stack' as const, label: '一', children: [{ type: 'text' as const, text: '第一段' }] },
        { type: 'stack' as const, label: '二', children: [{ type: 'text' as const, text: '第二段' }] },
      ] },
      { type: 'grid' as const, cols: 3, children: [
        { type: 'stack' as const, span: 2, children: [{ type: 'text' as const, text: '宽格' }] },
        { type: 'metric' as const, label: '窄格', value: 1 },
      ] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    // The first panel opens by default; the second stays folded until asked,
    // but both bodies stay mounted so a folded panel keeps what was typed in it.
    const bodies = [...document.querySelectorAll<HTMLElement>('.dvui-accordion-body')]
    expect(bodies.map(body => body.hidden)).toEqual([false, true])
    const heads = [...document.querySelectorAll<HTMLButtonElement>('.dvui-accordion-head')]
    expect(heads.map(head => head.getAttribute('aria-expanded'))).toEqual(['true', 'false'])
    await act(async () => { heads[1]!.click() })
    expect(bodies.map(body => body.hidden)).toEqual([false, false])
    await act(async () => { heads[0]!.click() })
    expect(bodies.map(body => body.hidden)).toEqual([true, false])
    // Every grid child is its own cell, and the declared span reaches the cell.
    const cells = [...document.querySelectorAll<HTMLElement>('.dvui-grid-cell')]
    expect(cells).toHaveLength(2)
    expect(cells[0]!.getAttribute('style')).toContain('span 2')
    expect(cells[1]!.getAttribute('style')).toBeNull()
    await act(async () => root.unmount())
  })
  it('fills the composer with the prompt of a clicked follow-up chip', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onFillDraft = vi.fn()
    const view = { type: 'suggestions' as const, id: 'next', items: [
      { label: '展开配置项' },
      { label: '生成脚本', prompt: '生成隔离验收脚本' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} onFillDraft={onFillDraft} />))
    const chips = [...document.querySelectorAll<HTMLButtonElement>('.dvui-suggestion')]
    expect(chips.map(chip => chip.textContent)).toEqual(['展开配置项', '生成脚本'])
    await act(async () => { chips[1]!.click() })
    // A chip without a prompt fills the composer with its own label.
    expect(onFillDraft).toHaveBeenCalledWith('next', { chosen: '生成隔离验收脚本' })
    await act(async () => { chips[0]!.click() })
    expect(onFillDraft).toHaveBeenLastCalledWith('next', { chosen: '展开配置项' })
    await act(async () => root.unmount())
  })
})

describe('issue 80 batch two: timeline, tree, kanban and diff', () => {
  it('draws a timeline, a nested tree and a read-only board', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'timeline' as const, items: [{ label: '提交', time: '09:30', detail: '合并到主干', tone: 'success' as const }, { label: '发布' }] },
      { type: 'tree' as const, items: [{ label: '根', children: [{ label: '子', detail: '说明' }] }] },
      { type: 'kanban' as const, columns: [{ label: '待办', cards: [{ label: '写文档' }] }, { label: '完成' }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    expect(document.querySelectorAll('.dvui-timeline-item')).toHaveLength(2)
    expect(document.querySelector('.dvui-timeline-time')!.textContent).toBe('09:30')
    // A nested node is drawn inside its parent branch, not flattened beside it.
    expect(document.querySelector('.dvui-tree-children .dvui-tree-label')!.textContent).toBe('子')
    expect(document.querySelectorAll('.dvui-kanban-column')).toHaveLength(2)
    expect(document.querySelector('.dvui-kanban-card-label')!.textContent).toBe('写文档')
    // An empty column says so rather than leaving a blank gap.
    expect(document.querySelectorAll('.dvui-kanban-empty')).toHaveLength(1)
    await act(async () => root.unmount())
  })
  it('draws an entity card and falls back to its placeholder without a picture', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'entity' as const, label: 'DeepSeek-V3', subtitle: '模型', summary: '稀疏混合专家模型',
        image: { src: 'https://example.com/a.png', alt: '标志' }, rating: { value: 4, max: 5 },
        tags: ['开源'], sources: [{ label: '官网', url: 'https://example.com' }] },
      { type: 'entity' as const, label: '无图' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    expect(document.querySelector('.dvui-entity-img')!.getAttribute('src')).toBe('https://example.com/a.png')
    expect(document.querySelector('.dvui-entity-label')!.textContent).toBe('DeepSeek-V3')
    expect(document.querySelector('.dvui-entity-score')!.textContent).toBe('4 / 5')
    expect(document.querySelectorAll('.dvui-entity-star[data-on]').length).toBe(4)
    expect(document.querySelector('.dvui-entity-tags .dvui-badge')!.textContent).toBe('开源')
    expect(document.querySelector('.dvui-entity .dvui-source')!.getAttribute('href')).toBe('https://example.com')
    // A card without a picture shows its placeholder rather than a broken image.
    expect(document.querySelectorAll('.dvui-entity-placeholder').length).toBe(1)
    expect(document.querySelector('.dvui-entity-placeholder')!.textContent).toBe('无图')
    await act(async () => root.unmount())
  })
  it('marks the added and removed lines of a diff and leaves the rest alone', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'diff' as const, original: 'keep\nold\nend', modified: 'keep\nnew\nend', language: 'ts' }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    const rows = [...document.querySelectorAll<HTMLElement>('.dvui-diff-row')]
    expect(rows.map(row => row.dataset.kind)).toEqual(['same', 'del', 'add', 'same'])
    expect(rows.map(row => row.querySelector('.dvui-diff-text')!.textContent)).toEqual(['keep', 'old', 'new', 'end'])
    expect(document.querySelector('.dvui-diff-stat[data-kind=add]')!.textContent).toBe('+1')
    expect(document.querySelector('.dvui-diff-stat[data-kind=del]')!.textContent).toBe('−1')
    expect(document.querySelector('.dvui-diff-lang')!.textContent).toBe('ts')
    await act(async () => root.unmount())
  })
})

describe('visual overhaul CSS contracts', () => {
  it('keeps untitled self-framed cards unboxed after the new card chrome', () => {
    const bare = viewStyles.lastIndexOf('.dvui-root .dvui-view.dvui-bare-inline')
    const chrome = viewStyles.lastIndexOf('.dvui-root .dvui-view { position:relative')
    expect(bare).toBeGreaterThan(chrome)
    expect(viewStyles).toContain('.dvui-root .dvui-view > .dvui-head { z-index:2; }')
  })
  it('uses host fills first and gates tone gradients behind light-dark support', () => {
    expect(viewStyles).toContain('.dvui-root .dvui-progress[data-tone=good] .dvui-progress-fill { background: var(--dsw-alias-state-success-primary); }')
    expect(viewStyles).toContain('.dvui-root .dvui-step[data-status=done] .dvui-step-dot { background: var(--dsw-alias-state-success-primary); }')
    expect(viewStyles).toContain('@supports (color: light-dark(black, white))')
    expect(viewStyles).toMatch(/@supports \(color: light-dark\(black, white\)\)[\s\S]*dvui-progress\[data-tone=good\] \.dvui-progress-fill \{ background:linear-gradient/)
    expect(viewStyles).toMatch(/@supports \(color: light-dark\(black, white\)\)[\s\S]*dvui-step\[data-status=active\] \.dvui-step-line \{ background:linear-gradient/)
  })
  it('leaves the segmented indicator as the only selected background', () => {
    expect(viewStyles).toMatch(/\.dvui-seg button\[aria-pressed=true\] \{ background: transparent;/)
    expect(viewStyles).toMatch(/\.dvui-seg button\[aria-pressed=true\] \{ background:transparent;/)
  })
  it('scrolls flowing edge dashes at a specificity that beats animation:none', () => {
    expect(richStyles).toContain('@keyframes dvui-flow-dash')
    expect(richStyles).toContain('.react-flow__edge-path.dvui-flow-dash { animation:dvui-flow-dash')
    const noneAt = richStyles.indexOf('.react-flow__edge[data-id] .react-flow__edge-path { animation:none; }')
    const dashAt = richStyles.indexOf('.react-flow__edge[data-id] .react-flow__edge-path.dvui-flow-dash { animation:dvui-flow-dash')
    expect(noneAt).toBeGreaterThan(-1)
    expect(dashAt).toBeGreaterThan(noneAt)
  })
  it('defines opaque light hex and a dark scheme that is not near-white', () => {
    expect(themeStyles).toContain('color-scheme: light')
    expect(themeStyles).toContain('[data-dvui-scheme=dark]')
    expect(themeStyles).toContain('--dvui-info-bg:#f0f9ff')
    expect(themeStyles).toContain('--dvui-info-bg:rgba(12,74,110,.6)')
    expect(themeStyles).not.toMatch(/light-dark\(/)
  })
})

describe('element follow-ups', () => {
  const tt = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
  const tableView = { type: 'table' as const, columns: [
    { key: 'team', label: 'Team' }, { key: 'count', label: 'Count' }, { key: 'growth', label: 'Growth' },
  ], rows: [['Core', 68, '+23.6%'], ['Edge', 47, '+20.5%']] }

  it('asks about a table row with the card title and the row values, and stays out without a handler', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onAsk = vi.fn()
    await act(async () => root.render(<WidgetCard title="Sales" view={tableView} t={tt} labels={labels} onAsk={onAsk} />))
    const asks = [...document.querySelectorAll<HTMLButtonElement>('.dvui-ask')]
    expect(asks.map(button => button.getAttribute('aria-label'))).toEqual(['Ask about Core', 'Ask about Edge'])
    expect(asks.map(button => button.textContent)).toEqual(['Ask this', 'Ask this'])
    await act(async () => asks[1]!.click())
    expect(onAsk).toHaveBeenCalledWith('About Edge in Sales (Count 47 · Growth +20.5%):')
    await act(async () => root.render(<WidgetCard title="Sales" view={tableView} t={tt} labels={labels} />))
    expect(document.querySelectorAll('.dvui-ask')).toHaveLength(0)
    await act(async () => root.unmount())
  })

  it('asks about the active chart point, slice and table row', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onAsk = vi.fn()
    const view = { type: 'chart' as const, kind: 'bar' as const, categories: ['Q1', 'Q2'], series: [{ name: 'Revenue', values: [120, 150] }], unit: '万元' }
    await act(async () => root.render(<WidgetCard title="Sales" view={view} t={tt} labels={labels} onAsk={onAsk} />))
    expect(document.querySelector('.dvui-chart-ask')).toBeNull()
    await act(async () => { (document.querySelector('.dvui-chart-svg') as SVGSVGElement).dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    const ask = document.querySelector('.dvui-chart-ask') as HTMLButtonElement
    expect(ask.getAttribute('aria-label')).toBe('Ask about Q1')
    // The live tip stays a status region; the button sits beside it, not inside it.
    expect(document.querySelector('.dvui-chart-tip')!.getAttribute('role')).toBe('status')
    expect(document.querySelector('.dvui-chart-tip .dvui-ask')).toBeNull()
    await act(async () => ask.click())
    expect(onAsk).toHaveBeenLastCalledWith('About Q1 in Sales (Revenue 120 万元):')
    await act(async () => (document.querySelector('.dvui-more') as HTMLButtonElement).click())
    await act(async () => [...document.querySelectorAll('[role=menuitem]')].find(button => button.textContent === 'View as table')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    const rows = [...document.querySelectorAll<HTMLButtonElement>('.dvui-table tbody .dvui-ask')]
    expect(rows.map(button => button.getAttribute('aria-label'))).toEqual(['Ask about Q1', 'Ask about Q2'])
    await act(async () => rows[1]!.click())
    expect(onAsk).toHaveBeenLastCalledWith('About Q2 in Sales (Revenue 150 万元):')
    await act(async () => root.unmount())

    const donutRoot = createRoot(document.getElementById('root')!)
    await act(async () => donutRoot.render(<WidgetCard title="Share" view={{ type: 'chart', kind: 'donut', categories: ['A', 'B'], series: [{ values: [1, 3] }] }} t={tt} labels={labels} onAsk={onAsk} />))
    await act(async () => { (document.querySelector('.dvui-chart-svg') as SVGSVGElement).dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    await act(async () => (document.querySelector('.dvui-chart-ask') as HTMLButtonElement).click())
    expect(onAsk).toHaveBeenLastCalledWith('About A in Share (1 · 25%):')
    await act(async () => donutRoot.unmount())
  })

  it('fills the composer from a card element and asks before touching an existing draft', async () => {
    const Card = createCards(vi.fn(), undefined).Card
    const presentation = { owner: 'dsh-deep-view', title: 'Sales', view: tableView, interactive: false, awaitReply: false }
    const composer = (): ComposerActions => ({
      captureInsertion: vi.fn(() => ({ start: 0, end: 0 })),
      insertText: vi.fn(() => true),
      setDraft: vi.fn(),
      persistDraft: vi.fn(),
    })
    const useInput = (snapshot: InputSnapshot) => <T,>(selector: (value: InputSnapshot) => T): T => selector(snapshot)

    const root = createRoot(document.getElementById('root')!)
    const empty = composer()
    await act(async () => root.render(<Card sessionId="s" callId="c" presentation={presentation} inputActions={empty} useInput={useInput({ draft: '', phase: 'plain' })} />))
    await act(async () => (document.querySelector('.dvui-ask') as HTMLButtonElement).click())
    expect(empty.setDraft).toHaveBeenCalledWith('About Core in Sales (Count 68 · Growth +23.6%): ')
    expect(empty.persistDraft).toHaveBeenCalledOnce()
    expect(empty.insertText).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Added to the composer')
    await act(async () => root.unmount())

    const second = createRoot(document.getElementById('root')!)
    const busy = composer()
    await act(async () => second.render(<Card sessionId="s" callId="c" presentation={presentation} inputActions={busy} useInput={useInput({ draft: 'keep me', phase: 'plain' })} />))
    await act(async () => (document.querySelector('.dvui-ask') as HTMLButtonElement).click())
    expect(busy.setDraft).not.toHaveBeenCalled()
    expect(busy.insertText).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('already has a draft')
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Keep and append')!.click())
    expect(busy.insertText).toHaveBeenCalledWith(expect.stringContaining('About Core in Sales'), expect.anything())
    await act(async () => second.unmount())

    // A plugin-drawn chat that only supplies the fill adapter keeps the entry.
    const third = createRoot(document.getElementById('root')!)
    const fillDraft = vi.fn(async () => 'filled' as const)
    await act(async () => third.render(<Card sessionId="s" callId="c" presentation={presentation} fillDraft={fillDraft} />))
    await act(async () => (document.querySelector('.dvui-ask') as HTMLButtonElement).click())
    expect(fillDraft).toHaveBeenCalledWith({ sessionId: 's', text: 'About Core in Sales (Count 68 · Growth +23.6%): ', viewId: 'c' })
    await act(async () => third.unmount())
  })

  it('guards OptionsInput keys, RankInput new items, invalid Calendar dates, and noMotion export metrics', async () => {
    const onSubmit = vi.fn()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard
      title="Review guards"
      view={{
        type: 'stack',
        children: [
          { type: 'metric', label: 'Score', value: 98.5 },
          { type: 'options', id: 'pick', options: [{ label: 'Alpha' }, { label: 'Beta' }, { label: 'Gamma' }, { label: 'Delta' }, { label: 'Epsilon' }] },
          { type: 'calendar', id: 'cal', start: 'not-a-date', events: [{ id: 'e1', label: 'Bad', date: '2026-99-99' }] },
        ],
      }}
      onSubmit={onSubmit}
      noMotion
      labels={labels}
    />))
    expect(document.querySelector('.dvui-metric-value')?.textContent).toBe('98.5')
    const group = document.querySelector('.dvui-options')!
    await act(async () => {
      group.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      group.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      group.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onSubmit).not.toHaveBeenCalled()

    // RankInput preserves stored order and appends newly added items.
    await act(async () => root.render(<WidgetCard
      view={{ type: 'rank', id: 'r', label: 'Priority', items: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }] }}
      values={{ r: ['b', 'b', 'a'] }}
      labels={labels}
    />))
    expect([...document.querySelectorAll('.dvui-rank-item .dvui-option-label')].map(el => el.textContent)).toEqual(['B', 'A', 'C'])
    await act(async () => root.unmount())
  })
})
