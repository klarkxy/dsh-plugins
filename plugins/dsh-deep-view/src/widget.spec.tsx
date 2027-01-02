import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ComposerActions, InputSnapshot } from './draft.ts'
import { WidgetCard, WidgetView } from './widget.tsx'
import { viewStyles } from './styles.ts'
import { themeStyles } from './theme-styles.ts'
import { richStyles } from './rich-styles.ts'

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
    await act(async () => root.render(<WidgetCard view={{ type: 'submit', id: 'answer', label: 'Send' }} localOnly t={t} labels={labels} />))
    expect(document.body.textContent).toContain('Local preview only; this card does not send an answer.')
    expect([...document.querySelectorAll('button')].every(button => (button as HTMLButtonElement).disabled)).toBe(true)
    await act(async () => root.unmount())
  })
  it('shows only the real fill action in fill-only mode', async () => {
    const root = createRoot(document.getElementById('root')!)
    const fillDraft = vi.fn()
    const onSubmit = vi.fn()
    const view = { type: 'stack' as const, children: [
      { type: 'input' as const, id: 'name', label: 'Name' },
      { type: 'options' as const, id: 'pick', options: [{ label: 'One' }] },
      { type: 'submit' as const, id: 'go' },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} onFillDraft={fillDraft} onSubmit={undefined} />))
    const labels_ = [...document.querySelectorAll('button')].map(button => button.textContent)
    expect(labels_).toContain('Fill composer')
    expect(labels_).not.toContain('Submit')
    expect(labels_).not.toContain('Confirm')
    expect(labels_).not.toContain('Cancel')
    // Picking an option enables its fill path without a fake Submit button.
    await act(async () => (document.querySelector('.dvui-option') as HTMLButtonElement).click())
    const fills = [...document.querySelectorAll('.dvui-actions button')].filter(button => button.textContent === 'Fill composer')
    await act(async () => (fills[0] as HTMLButtonElement).click())
    expect(fillDraft).toHaveBeenCalledWith('pick', { selected: ['One'], inputs: { name: '' } })
    expect(onSubmit).not.toHaveBeenCalled()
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
    await act(async () => root.render(<WidgetCard view={{ type: 'submit', id: 'go', label: 'Confirm' }} t={t} labels={labels} onSubmit={onSubmit} />))
    const confirm = [...document.querySelectorAll('button')].find(button => button.textContent === 'Confirm')! as HTMLButtonElement
    await act(async () => confirm.click())
    expect(onSubmit).toHaveBeenCalledWith('go', {})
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
  it('renders a closed options view read-only with no action row and one local note', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    await act(async () => root.render(<WidgetCard view={{ type: 'options', id: 'go', options: [{ label: 'Confirm' }, { label: 'Cancel' }] }} t={t} labels={labels} onSubmit={onSubmit} closed localNote="This card expired." />))
    expect(document.querySelectorAll('.dvui-actions button').length).toBe(0)
    expect(document.querySelector('.dvui-view.dvui-closed')).toBeTruthy()
    expect(document.body.textContent!.split('This card expired.').length - 1).toBe(1)
    expect(onSubmit).not.toHaveBeenCalled()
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
    await act(async () => root.render(<WidgetCard view={{ type: 'submit', id: 'go', label: 'Send' }} t={t} labels={labels} embedded />))
    expect(document.querySelector('.dvui-view.dvui-embedded')).toBeTruthy()
    expect(viewStyles).toContain('.dvui-view.dvui-embedded')
    await act(async () => root.unmount())
  })
  it('enforces closed on a directly rendered WidgetView submit', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onSubmit = vi.fn()
    const onFillDraft = vi.fn()
    await act(async () => root.render(<WidgetView view={{ type: 'submit', id: 'go', label: 'Send' }} t={t} labels={labels} onSubmit={onSubmit} onFillDraft={onFillDraft} closed />))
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
    await act(async () => root.render(<WidgetView view={view} t={t} labels={labels} onSubmit={onSubmit} onFillDraft={onFillDraft} closed />))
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
      { type: 'submit' as const, id: 'go', label: 'Send' },
    ] }
    const answer = { id: 'v', action: 'go', values: { inputs: { price: 3 } } }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} closed answer={answer} />))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('15')
    expect((document.querySelector('input[type=number]') as HTMLInputElement).value).toBe('3')
    expect(document.querySelectorAll('button').length).toBe(0)
    await act(async () => root.unmount())
  })
  it('keeps default inputs on the same view without closed or settled', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'number' as const, id: 'price', label: 'Price', value: 2 },
      { type: 'metric' as const, label: 'Total', value: { '=': 'price * 5' } },
      { type: 'submit' as const, id: 'go', label: 'Send' },
    ] }
    const answer = { id: 'v', action: 'go', values: { inputs: { price: 3 } } }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} answer={answer} />))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('10')
    expect((document.querySelector('input[type=number]') as HTMLInputElement).value).toBe('2')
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
    const body = document.querySelector('.dvui-body')
    await act(async () => bar.click())
    await act(async () => bar.click())
    expect(document.querySelector('.dvui-body')).toBe(body)
    await act(async () => root.unmount())
  })
  it('shows the actual number on first paint and every update', async () => {
    const root = createRoot(document.getElementById('root')!)
    for (const value of [42, 82.5, -17, 0]) {
      await act(async () => root.render(<WidgetCard view={{ type: 'metric', label: 'Total', value }} />))
      expect(document.querySelector('.dvui-metric-value')?.textContent).toBe(String(value))
    }
    await act(async () => root.unmount())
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
})

describe('batch-two display components', () => {
  it('renders badges and a badge inside a table cell', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'badge' as const, text: 'Live', tone: 'good' as const },
      { type: 'table' as const, columns: [{ key: 'k', label: 'K' }], rows: [[{ type: 'badge', text: 'OK', tone: 'good' }]] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    const badges = [...document.querySelectorAll('.dvui-badge')].map(node => node.textContent)
    expect(badges).toEqual(['Live', 'OK'])
    expect(document.querySelector('.dvui-badge[data-tone=good]')).toBeTruthy()
    expect(document.querySelector('.dvui-table td .dvui-badge')!.textContent).toBe('OK')
    await act(async () => root.unmount())
  })
  it('draws the waterfall and histogram kinds', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'stack' as const, children: [
      { type: 'chart' as const, kind: 'waterfall' as const, categories: ['Start', 'Up', 'Down'], series: [{ values: [100, 20, -35] }] },
      { type: 'chart' as const, kind: 'histogram' as const, categories: ['0-10', '10-20'], series: [{ values: [3, 7] }] },
    ] }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    for (const kind of ['waterfall', 'histogram']) expect(document.querySelector(`.dvui-chart[data-kind=${kind}]`)).toBeTruthy()
    expect(document.querySelectorAll('.dvui-chart[data-kind=waterfall] .dvui-chart-mark')).toHaveLength(3)
    expect(document.querySelectorAll('.dvui-chart[data-kind=histogram] .dvui-chart-mark')).toHaveLength(2)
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
      await act(async () => { setWorkspaceImageReader(async () => ({ ok: true as const, value: { data: new Uint8Array([1]) } })) })
      await act(async () => { await new Promise(done => setTimeout(done, 0)) })
      expect((document.querySelector('img.dvui-image-img') as HTMLImageElement).getAttribute('src')).toBe('blob:late')
      await act(async () => root.unmount())
    } finally {
      setWorkspaceImageReader(undefined)
      URL.createObjectURL = original
    }
  })
  it('falls back to alt text when a picture fails', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = { type: 'image' as const, src: 'https://example.com/a.png', alt: 'Architecture diagram' }
    await act(async () => root.render(<WidgetCard view={view} t={t} labels={labels} />))
    const image = document.querySelector('img.dvui-image-img') as HTMLImageElement
    expect(image.getAttribute('src')).toBe('https://example.com/a.png')
    await act(async () => image.dispatchEvent(new dom.window.Event('error')))
    const fallback = document.querySelector('.dvui-image-fallback')!
    expect(fallback.textContent).toBe('Architecture diagram')
    expect(fallback.getAttribute('aria-label')).toBe('Architecture diagram')
    await act(async () => root.unmount())
  })
})

describe('tabs container', () => {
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
    // Unopened panels should not create a map, chart or inputs.
    const panels = [...document.querySelectorAll<HTMLElement>('[role=tabpanel]')]
    expect(panels.map(panel => panel.hidden)).toEqual([false, true])
    expect(panels[0]!.textContent).toContain('概览内容')
    expect(panels[1]!.textContent).toBe('')
    await act(async () => { tabs[1]!.click() })
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true')
    expect(panels.map(panel => panel.hidden)).toEqual([true, false])
    expect(panels[1]!.textContent).toContain('细节内容')
    expect(panels[0]!.textContent).toContain('概览内容')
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
  it('uses host fills and keeps static cards free of glow and idle animations', () => {
    expect(viewStyles).toContain('.dvui-root .dvui-progress[data-tone=good] .dvui-progress-fill { background: var(--dsw-alias-state-success-primary); }')
    expect(viewStyles).toContain('.dvui-root .dvui-step[data-status=done] .dvui-step-dot { background: var(--dsw-alias-state-success-primary); }')
    expect(viewStyles + themeStyles + richStyles).not.toMatch(/-glow|dvui-breathe|dvui-pulse-ring|animation-delay:/)
    expect(richStyles).not.toContain('dvui-flow-legend')
  })
  it('styles selection directly and draws static lines without an animation', () => {
    expect(viewStyles).toContain('.dvui-seg button[aria-pressed=true] { background: var(--dsw-alias-bg-base)')
    expect(viewStyles).not.toMatch(/dvui-seg-indicator|dvui-chart-draw/)
  })
  it('caps the composer dock and scrolls only the card body inside it', () => {
    expect(viewStyles).toMatch(/\.dvui-root\.dvui-dock \{[^}]*max-height: clamp\(200px, 34vh, 300px\)[^}]*overflow: hidden/)
    expect(viewStyles).toMatch(/\.dvui-root\.dvui-dock \.dvui-view > \.dvui-body \{[^}]*overflow-y: auto/)
    expect(viewStyles).not.toMatch(/\.dvui-root\.dvui-dock \{[^}]*max-height: none/)
  })
  it('keeps the dock on the transcript column width axis', () => {
    expect(viewStyles).toMatch(/\.dvui-root\.dvui-dock \{[^}]*max-width: var\(--dsh-chat-content-width\)[^}]*margin-inline: auto/)
    expect(viewStyles).not.toMatch(/\.dvui-root\.dvui-dock \{[^}]*max-width: none/)
  })
  it('keeps the dock answer button visible while the card body scrolls', () => {
    expect(viewStyles).toMatch(/\.dvui-root\.dvui-dock \.dvui-body > \.dvui-stack > \.dvui-actions:last-child \{[^}]*position: sticky[^}]*bottom: 0/)
    expect(viewStyles).toMatch(/\.dvui-root\.dvui-dock \.dvui-body > \.dvui-actions:last-child \{[^}]*position: sticky[^}]*bottom: 0/)
    expect(viewStyles).toMatch(/\.dvui-root\.dvui-dock \.dvui-view > \.dvui-body \{[^}]*scroll-padding-bottom: var\(--_dvui-dock-scroll-pad-bottom, 56px\)/)
  })
  it('syncs --_dvui-dock-scroll-pad-bottom from sticky .dvui-actions height and clears it without sticky actions', async () => {
    const callbacks: Array<() => void> = []
    const observed = new Set<Element>()
    const prevResizeObserver = globalThis.ResizeObserver
    class MockResizeObserver {
      private cb: () => void
      constructor(cb: ResizeObserverCallback) {
        this.cb = () => cb([], this as unknown as ResizeObserver)
        callbacks.push(this.cb)
      }
      observe(el: Element) { observed.add(el) }
      unobserve(el: Element) { observed.delete(el) }
      disconnect() { observed.clear() }
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver)
    const root = createRoot(document.getElementById('root')!)
    try {
      const readOnlyView = { type: 'text' as const, text: 'Progress details' }
      await act(async () => root.render(<WidgetCard title="Progress" view={readOnlyView} labels={labels} scrollableBody />))
      expect((document.querySelector('.dvui-body') as HTMLElement).style.getPropertyValue('--_dvui-dock-scroll-pad-bottom')).toBe('0px')

      const formView = {
        type: 'stack' as const,
        children: [
          { type: 'toggle' as const, id: 'flag', label: 'Flag', value: false },
          { type: 'submit' as const, id: 'go', label: 'Use these assumptions and continue generating the implementation plan' },
        ],
      }
      await act(async () => root.render(<WidgetCard title="Plan" view={formView} labels={labels} onSubmit={vi.fn()} onFillDraft={vi.fn()} scrollableBody />))
      const body = document.querySelector('.dvui-body') as HTMLElement
      const actions = document.querySelector('.dvui-actions') as HTMLElement
      expect(observed.has(actions)).toBe(true)

      let actionsHeight = 46
      vi.spyOn(actions, 'getBoundingClientRect').mockImplementation(() => ({
        x: 0, y: 0, top: 0, left: 0, right: 360, bottom: actionsHeight, width: 360, height: actionsHeight, toJSON: () => ({}),
      }))
      await act(async () => { callbacks.forEach(cb => cb()) })
      expect(body.style.getPropertyValue('--_dvui-dock-scroll-pad-bottom')).toBe('56px')

      // Simulate buttons wrapping onto two rows in a narrow 390px dock.
      actionsHeight = 86
      await act(async () => { callbacks.forEach(cb => cb()) })
      expect(body.style.getPropertyValue('--_dvui-dock-scroll-pad-bottom')).toBe('96px')

      // Inline cards (scrollableBody=false) do not write the dock CSS variable.
      await act(async () => root.render(<WidgetCard title="Inline" view={formView} labels={labels} onSubmit={vi.fn()} onFillDraft={vi.fn()} />))
      expect((document.querySelector('.dvui-body') as HTMLElement).style.getPropertyValue('--_dvui-dock-scroll-pad-bottom')).toBe('')
    } finally {
      await act(async () => root.unmount())
      vi.stubGlobal('ResizeObserver', prevResizeObserver)
    }
  })
  it('styles focusable card bodies with the official focus ring and inset offset in the dock', () => {
    expect(viewStyles).toMatch(/\.dvui-root button:focus-visible[^}]*\.dvui-root \.dvui-body:focus-visible \{[^}]*outline:/)
    expect(viewStyles).toMatch(/\.dvui-root\.dvui-dock \.dvui-view > \.dvui-body:focus-visible \{[^}]*outline-offset: -2px/)
  })
  it('makes .dvui-body a focusable named region only when scrollableBody is true', async () => {
    const root = createRoot(document.getElementById('root')!)
    const simpleView = { type: 'text' as const, text: 'Progress details' }

    await act(async () => root.render(<WidgetCard title="Inline Card" view={simpleView} labels={labels} />))
    const inlineBody = document.querySelector('.dvui-body')!
    expect(inlineBody.getAttribute('tabindex')).toBeNull()
    expect(inlineBody.getAttribute('role')).toBeNull()
    expect(inlineBody.getAttribute('aria-labelledby')).toBeNull()
    expect(inlineBody.getAttribute('aria-label')).toBeNull()

    await act(async () => root.render(<WidgetCard title="Dock Card" view={simpleView} labels={labels} scrollableBody />))
    const titledBody = document.querySelector('.dvui-body')!
    const titleId = document.querySelector('.dvui-title')?.id
    expect(titleId).toBeTruthy()
    expect(titledBody.getAttribute('tabindex')).toBe('0')
    expect(titledBody.getAttribute('role')).toBe('region')
    expect(titledBody.getAttribute('aria-labelledby')).toBe(titleId)
    expect(titledBody.getAttribute('aria-label')).toBeNull()

    await act(async () => root.render(<WidgetCard view={simpleView} labels={labels} scrollableBody />))
    const untitledBody = document.querySelector('.dvui-body')!
    expect(untitledBody.getAttribute('tabindex')).toBe('0')
    expect(untitledBody.getAttribute('role')).toBe('region')
    expect(untitledBody.getAttribute('aria-labelledby')).toBeNull()
    expect(untitledBody.getAttribute('aria-label')).toBe('View')

    await act(async () => root.unmount())
  })
  it('animates only explicitly moving SVG paths when motion is allowed', () => {
    expect(richStyles).toMatch(/@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.dvui-root \.dvui-flow-link\[data-motion\]/)
    expect(richStyles).toContain('[data-motion=reverse] { animation-direction: reverse; }')
  })
  it('defines opaque light hex and a dark scheme that is not near-white', () => {
    expect(themeStyles).toContain('color-scheme: light')
    expect(themeStyles).toContain('[data-dvui-scheme=dark]')
    expect(themeStyles).toContain('--dvui-info-bg:#f0f9ff')
    expect(themeStyles).toContain('--dvui-info-bg:rgba(12,74,110,.6)')
    expect(themeStyles).not.toMatch(/light-dark\(/)

    const lightBlock = themeStyles.match(/\.dvui-root\s*\{([^}]+)\}/)?.[1] ?? ''
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map(i => {
        const s = parseInt(hex.slice(i, i + 2), 16) / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const contrast = (fg: string, bg: string) => {
      const [l1, l2] = [luminance(fg), luminance(bg)].sort((a, b) => b - a)
      return (l1! + 0.05) / (l2! + 0.05)
    }
    for (const tone of ['accent', 'good', 'warn', 'bad', 'info', 'neutral'] as const) {
      const fg = lightBlock.match(new RegExp(`--dvui-${tone}-fg:(#[0-9a-fA-F]{6})\\b`))?.[1]
      const bg = lightBlock.match(new RegExp(`--dvui-${tone}-bg:(#[0-9a-fA-F]{6})\\b`))?.[1]
      expect(fg, `${tone} fg`).toBeDefined()
      expect(bg, `${tone} bg`).toBeDefined()
      expect(contrast(fg!, bg!), `${tone} contrast (${fg} on ${bg})`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('element follow-ups', () => {
  const tt = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
  const tableView = { type: 'table' as const, columns: [
    { key: 'team', label: 'Team' }, { key: 'count', label: 'Count' }, { key: 'growth', label: 'Growth' },
  ], rows: [['Core', 68, '+23.6%'], ['Edge', 47, '+20.5%']] }

  it('does not transfer an expanded follow-up to a replacement row at the same index', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onAsk = vi.fn()
    const renderTable = (view: typeof tableView) => root.render(<WidgetCard view={view} t={tt} labels={labels} onAsk={onAsk} />)
    await act(async () => renderTable(tableView))
    await act(async () => document.querySelector<HTMLElement>('tbody tr')!.click())
    expect(document.querySelector('.dvui-ask')).not.toBeNull()
    await act(async () => renderTable({ ...tableView, rows: [...tableView.rows].reverse() }))
    expect(document.querySelector('.dvui-ask')).toBeNull()
    await act(async () => root.unmount())
  })

  it('asks about a table row with a disclosure button, supports Escape focus return, and stays out without a handler or label', async () => {
    const root = createRoot(document.getElementById('root')!)
    const onAsk = vi.fn()
    const viewWithBlankAndLink = {
      ...tableView,
      rows: [
        ['[Core](https://example.com)', 68, '+23.6%'],
        ['Edge', 47, '+20.5%'],
        ['   ', 12, '+1.0%'],
      ],
    }
    await act(async () => root.render(<WidgetCard title="Sales" view={viewWithBlankAndLink} t={tt} labels={labels} onAsk={onAsk} />))
    const rows = document.querySelectorAll('tbody tr')
    expect(rows[0]!.children).toHaveLength(3)
    expect(document.querySelector('.dvui-ask')).toBeNull()
    for (const row of rows) {
      expect(row.hasAttribute('aria-expanded')).toBe(false)
      expect(row.hasAttribute('tabindex')).toBe(false)
    }
    expect(rows[0]!.hasAttribute('data-followup')).toBe(true)
    expect(rows[1]!.hasAttribute('data-followup')).toBe(true)
    expect(rows[2]!.hasAttribute('data-followup')).toBe(false)
    expect(rows[2]!.querySelector('.dvui-row-toggle')).toBeNull()

    // Markdown links in the first cell stay siblings of the disclosure button, never nested inside it.
    const firstToggle = rows[0]!.querySelector<HTMLButtonElement>('.dvui-row-toggle')!
    const firstLink = rows[0]!.querySelector<HTMLAnchorElement>('a')!
    expect(firstToggle.contains(firstLink)).toBe(false)

    // Activating the disclosure button expands the row without double-toggling via tr onClick.
    const edgeToggle = rows[1]!.querySelector<HTMLButtonElement>('.dvui-row-toggle')!
    expect(edgeToggle.getAttribute('aria-expanded')).toBe('false')
    expect(edgeToggle.getAttribute('aria-label')).toBe('Ask about Edge')
    expect(edgeToggle.hasAttribute('aria-controls')).toBe(false)
    await act(async () => edgeToggle.click())
    expect(edgeToggle.getAttribute('aria-expanded')).toBe('true')
    const controlsId = edgeToggle.getAttribute('aria-controls')
    expect(controlsId).toBeTruthy()
    const actionRow = document.querySelector<HTMLTableRowElement>('.dvui-row-action')!
    expect(actionRow.id).toBe(controlsId)
    const askBtn = actionRow.querySelector<HTMLButtonElement>('.dvui-ask')!
    expect(document.querySelectorAll('.dvui-ask')).toHaveLength(1)
    expect(askBtn.getAttribute('aria-label')).toBe('Ask about Edge')
    await act(async () => askBtn.click())
    expect(onAsk).toHaveBeenCalledWith('About Edge in Sales (Count 47 · Growth +20.5%):')

    // Pressing Escape from AskButton collapses the action row and restores focus to the toggle button.
    askBtn.focus()
    expect(document.activeElement).toBe(askBtn)
    await act(async () => { askBtn.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(document.querySelector('.dvui-row-action')).toBeNull()
    expect(edgeToggle.getAttribute('aria-expanded')).toBe('false')
    expect(edgeToggle.hasAttribute('aria-controls')).toBe(false)
    expect(document.activeElement).toBe(edgeToggle)

    // Pointer row click still expands, and Escape on the toggle button collapses too.
    await act(async () => (rows[1]!.children[1] as HTMLElement).click())
    expect(edgeToggle.getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('.dvui-row-action')).not.toBeNull()
    edgeToggle.focus()
    await act(async () => { edgeToggle.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(document.querySelector('.dvui-row-action')).toBeNull()
    expect(edgeToggle.getAttribute('aria-expanded')).toBe('false')
    expect(edgeToggle.hasAttribute('aria-controls')).toBe(false)
    expect(document.activeElement).toBe(edgeToggle)

    // Without an ask handler, neither disclosure buttons nor data-followup are rendered.
    await act(async () => root.render(<WidgetCard title="Sales" view={tableView} t={tt} labels={labels} />))
    expect(document.querySelectorAll('.dvui-ask')).toHaveLength(0)
    expect(document.querySelectorAll('.dvui-row-toggle')).toHaveLength(0)
    expect(document.querySelectorAll('tbody tr[data-followup]')).toHaveLength(0)
    await act(async () => root.unmount())
  })

  it('asks about the active chart point, slice and table row in both standard and scatter chart tables', async () => {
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
    expect(document.querySelector('.dvui-table tbody .dvui-ask')).toBeNull()
    const standardRows = document.querySelectorAll<HTMLTableRowElement>('.dvui-table tbody tr')
    for (const tr of standardRows) {
      expect(tr.hasAttribute('aria-expanded')).toBe(false)
      expect(tr.hasAttribute('tabindex')).toBe(false)
    }
    const q2Toggle = standardRows[1]!.querySelector<HTMLButtonElement>('th[scope="row"] .dvui-row-toggle')!
    expect(q2Toggle.getAttribute('aria-expanded')).toBe('false')
    expect(q2Toggle.hasAttribute('aria-controls')).toBe(false)
    await act(async () => standardRows[1]!.click())
    expect(q2Toggle.getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('.dvui-row-action')?.id).toBe(q2Toggle.getAttribute('aria-controls'))
    const row = document.querySelector<HTMLButtonElement>('.dvui-table tbody .dvui-ask')!
    expect(row.getAttribute('aria-label')).toBe('Ask about Q2')
    await act(async () => row.click())
    expect(onAsk).toHaveBeenLastCalledWith('About Q2 in Sales (Revenue 150 万元):')
    row.focus()
    await act(async () => { row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(document.querySelector('.dvui-row-action')).toBeNull()
    expect(document.activeElement).toBe(q2Toggle)
    await act(async () => root.unmount())

    const scatterRoot = createRoot(document.getElementById('root')!)
    const scatterView = {
      type: 'chart' as const,
      kind: 'scatter' as const,
      xKey: 'day',
      yKey: 'cost',
      colorKey: 'team',
      data: [{ day: 1, cost: 12, team: 'Alpha' }, { day: 2, cost: 18, team: 'Beta' }],
    }
    await act(async () => scatterRoot.render(<WidgetCard title="Scatter" view={scatterView} t={tt} labels={labels} onAsk={onAsk} />))
    await act(async () => (document.querySelector('.dvui-more') as HTMLButtonElement).click())
    await act(async () => [...document.querySelectorAll('[role=menuitem]')].find(button => button.textContent === 'View as table')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    const scatterRows = document.querySelectorAll<HTMLTableRowElement>('.dvui-table tbody tr')
    expect(scatterRows).toHaveLength(2)
    for (const tr of scatterRows) {
      expect(tr.hasAttribute('aria-expanded')).toBe(false)
      expect(tr.hasAttribute('tabindex')).toBe(false)
    }
    const betaToggle = scatterRows[1]!.querySelector<HTMLButtonElement>('td .dvui-row-toggle')!
    expect(betaToggle.getAttribute('aria-expanded')).toBe('false')
    expect(betaToggle.hasAttribute('aria-controls')).toBe(false)
    expect(betaToggle.getAttribute('aria-label')).toBe('Ask about Beta')
    await act(async () => betaToggle.click())
    expect(betaToggle.getAttribute('aria-expanded')).toBe('true')
    const scatterAction = document.querySelector<HTMLTableRowElement>('.dvui-row-action')!
    expect(scatterAction.id).toBe(betaToggle.getAttribute('aria-controls'))
    const scatterAsk = scatterAction.querySelector<HTMLButtonElement>('.dvui-ask')!
    await act(async () => scatterAsk.click())
    expect(onAsk).toHaveBeenLastCalledWith('About Beta in Scatter (day 2 · cost 18 · team Beta):')
    scatterAsk.focus()
    await act(async () => { scatterAsk.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(document.querySelector('.dvui-row-action')).toBeNull()
    expect(document.activeElement).toBe(betaToggle)
    await act(async () => scatterRoot.unmount())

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
    await act(async () => document.querySelector<HTMLElement>('.dvui-table tbody tr')!.click())
    await act(async () => (document.querySelector('.dvui-ask') as HTMLButtonElement).click())
    expect(empty.setDraft).toHaveBeenCalledWith('About Core in Sales (Count 68 · Growth +23.6%): ')
    expect(empty.persistDraft).toHaveBeenCalledOnce()
    expect(empty.insertText).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Added to the composer')
    await act(async () => root.unmount())

    const second = createRoot(document.getElementById('root')!)
    const busy = composer()
    await act(async () => second.render(<Card sessionId="s" callId="c" presentation={presentation} inputActions={busy} useInput={useInput({ draft: 'keep me', phase: 'plain' })} />))
    await act(async () => document.querySelector<HTMLElement>('.dvui-table tbody tr')!.click())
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
    await act(async () => document.querySelector<HTMLElement>('.dvui-table tbody tr')!.click())
    await act(async () => (document.querySelector('.dvui-ask') as HTMLButtonElement).click())
    expect(fillDraft).toHaveBeenCalledWith({ sessionId: 's', text: 'About Core in Sales (Count 68 · Growth +23.6%): ', viewId: 'c' })
    await act(async () => third.unmount())
  })

  it('guards OptionsInput keys and noMotion metrics', async () => {
    const onSubmit = vi.fn()
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard
      title="Review guards"
      view={{
        type: 'stack',
        children: [
          { type: 'metric', label: 'Score', value: 98.5 },
          { type: 'options', id: 'pick', options: [{ label: 'Alpha' }, { label: 'Beta' }, { label: 'Gamma' }, { label: 'Delta' }, { label: 'Epsilon' }] },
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
    await act(async () => root.unmount())
  })

  it('keeps controls local to each chart in a multi-chart card', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={{ type: 'stack', children: [
      { ...chartNode, caption: 'First' }, { ...chartNode, caption: 'Second' },
    ] }} />))
    const charts = document.querySelectorAll('.dvui-chart')
    expect(charts).toHaveLength(2)
    expect(charts[0]!.querySelector('.dvui-more')?.getAttribute('aria-label')).toContain('First')
    expect(charts[1]!.querySelector('.dvui-more')?.getAttribute('aria-label')).toContain('Second')
    await act(async () => charts[1]!.querySelector<HTMLButtonElement>('.dvui-more')!.click())
    await act(async () => document.querySelector<HTMLElement>('[role=menuitem]')!.click())
    expect(charts[0]!.querySelector('.dvui-chart-svg')).not.toBeNull()
    expect(charts[1]!.querySelector('.dvui-table')).not.toBeNull()
    await act(async () => root.unmount())
  })
  it('uses host Menu for ViewMenu with arrow-key navigation and Escape focus restoration', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<WidgetCard view={chartNode} t={t} labels={labels} />))
    const trigger = document.querySelector<HTMLButtonElement>('.dvui-more')!
    expect(trigger).not.toBeNull()
    trigger.focus()
    await act(async () => { trigger.click() })

    const menu = document.querySelector<HTMLElement>('[role="menu"]')!
    expect(menu).not.toBeNull()
    expect(menu.className).toContain('dvui-root')
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    expect(items.length).toBeGreaterThanOrEqual(2)
    expect(document.activeElement).toBe(items[0])

    await act(async () => {
      menu.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(items[1])

    await act(async () => {
      menu.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).toBe(items[0])

    await act(async () => {
      menu.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // In dark host mode, the portaled menu list carries `.dark` so dark `--dvui-*` tokens apply.
    document.documentElement.classList.add('dark')
    try {
      await act(async () => { trigger.click() })
      const darkMenu = document.querySelector<HTMLElement>('[role="menu"]')!
      expect(darkMenu.className.split(/\s+/)).toEqual(expect.arrayContaining(['dvui-root', 'dark']))
    } finally {
      document.documentElement.classList.remove('dark')
    }
    await act(async () => root.unmount())
  })

  it('renders non-interactive placeholders for streaming skeleton tabs with no nameless role="tab" buttons', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = {
      type: 'tabs' as const,
      label: 'Plan',
      children: [
        { type: 'stack' as const, label: 'Overview', children: [{ type: 'text' as const, text: 'Overview body' }] },
      ],
    }
    await act(async () => root.render(
      <WidgetCard view={view} skeletons={[{ path: [], index: 1, shape: 'metric' }]} t={t} labels={labels} />,
    ))
    const skeletonTabs = [...document.querySelectorAll('.dvui-tab-skeleton')]
    expect(skeletonTabs).toHaveLength(1)
    expect(skeletonTabs[0]!.tagName).toBe('SPAN')
    expect(skeletonTabs[0]!.getAttribute('aria-hidden')).toBe('true')
    expect(skeletonTabs[0]!.getAttribute('role')).toBeNull()

    const realTabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(realTabs).toHaveLength(1)
    expect(realTabs[0]!.textContent?.trim()).toBe('Overview')
    expect(realTabs.every(tab => (tab.textContent ?? '').trim().length > 0)).toBe(true)
    await act(async () => root.unmount())
  })

  it('does not emit aria-pressed on generic div elements in SettledOptions while keeping data-selected', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view = {
      type: 'options' as const,
      id: 'pick',
      options: [{ label: 'Alpha' }, { label: 'Beta' }],
    }
    const answer = { id: 'v1', action: 'pick', values: { selected: ['Alpha'] } }
    await act(async () => root.render(
      <WidgetCard title="Decision" view={view} t={t} labels={labels} settled answer={answer} />,
    ))
    // Expand settled card to inspect SettledOptions DOM.
    const bar = document.querySelector<HTMLButtonElement>('button.dvui-settled-bar')!
    await act(async () => { bar.click() })

    expect(document.querySelectorAll('div[aria-pressed]')).toHaveLength(0)
    const options = [...document.querySelectorAll<HTMLElement>('.dvui-option')]
    expect(options).toHaveLength(2)
    expect(options[0]!.hasAttribute('data-selected')).toBe(true)
    expect(options[1]!.hasAttribute('data-selected')).toBe(false)
    await act(async () => root.unmount())
  })
})
