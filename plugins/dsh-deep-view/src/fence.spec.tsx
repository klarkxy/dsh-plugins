import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ComposerActions, InputSnapshot } from './draft.ts'
import { DEEP_VIEW_FENCE_LANGUAGES } from './parser.ts'
import { SKELETON_MIN_HEIGHT } from './lang/skeleton.ts'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let createRoot: typeof import('react-dom/client').createRoot
let DeepViewFence: typeof import('./fence.tsx').DeepViewFence
let streamTitle: typeof import('./fence.tsx').streamTitle
let fenceViewT: typeof import('./fence.tsx').fenceViewT
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  // The official-ui test double imports react-dom. Load it after installing
  // the DOM so React does not latch canUseDOM=false and drop range events.
  ;({ DeepViewFence, streamTitle, fenceViewT } = await import('./fence.tsx'))
})
// The registration layer passes the locale t; specs use the identity function
// for keys they assert, and keep the plugin's real copy for a few.
const t = (key: string) => key
const useInput = (snapshot: InputSnapshot) => <T,>(selector: (value: InputSnapshot) => T): T => selector(snapshot)
const actions = (overrides: Partial<ComposerActions> = {}): ComposerActions => ({
  captureInsertion: () => ({ start: 0, end: 0 }),
  insertText: vi.fn(() => true),
  setDraft: vi.fn(),
  persistDraft: vi.fn(),
  ...overrides,
})
const card = JSON.stringify({ title: 'Report', view: { type: 'metric', label: 'Revenue', value: 42 } })
const ask = JSON.stringify({ title: 'Pick', view: { type: 'options' as const, id: 'pick', options: [{ label: 'One' }] } })
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

describe('deepui fence layer', () => {
  it('resolves a workspace image only in a fence that carries a session', async () => {
    const { setWorkspaceImageReader } = await import('./workspace-image.ts')
    const original = URL.createObjectURL
    const created: string[] = []
    // @ts-expect-error a test double for the object-URL factory
    URL.createObjectURL = (blob: Blob) => { created.push(blob.type); return `blob:fence-${created.length}` }
    setWorkspaceImageReader(async () => ({ ok: true as const, value: { data: new Uint8Array([1]) } }))
    const code = JSON.stringify({ title: 'Shot', view: { type: 'image', src: 'docs/shot.png', alt: 'Shot' } })
    try {
      const root = createRoot(document.getElementById('root')!)
      await act(async () => root.render(<DeepViewFence code={code} streaming={false} t={t} sessionId="s1" />))
      await act(async () => { await new Promise(done => setTimeout(done, 0)) })
      expect((document.querySelector('img.dvui-image-img') as HTMLImageElement).getAttribute('src')).toBe('blob:fence-1')
      expect(created).toEqual(['image/png'])
      // Without a session the same fence keeps the documented alt fallback.
      await act(async () => root.render(<DeepViewFence code={code} streaming={false} t={t} />))
      expect(document.querySelector('img.dvui-image-img')).toBeNull()
      expect(document.querySelector('.dvui-image-fallback')!.textContent).toBe('Shot')
      await act(async () => root.unmount())
    } finally {
      setWorkspaceImageReader(undefined)
      URL.createObjectURL = original
    }
  })
  it('translates kept widget strings through the plugin copy tables', async () => {
    const { uiZh } = await import('./copy.ts')
    const table = uiZh as Record<string, string>
    const zh = (key: string, params?: Record<string, unknown>) => (table[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    const view = fenceViewT(zh)
    expect(view('Tabs')).toBe('标签页')
    expect(view('Image unavailable')).toBe('图片无法显示')
    expect(view('Details')).toBe('详情')
    // An unmapped string still falls back to the widget-layer English.
    expect(view('Not a key')).toBe('Not a key')
  })
  it('mounts DeepViewFence across all registered fence language aliases', async () => {
    for (const language of DEEP_VIEW_FENCE_LANGUAGES) {
      const root = createRoot(document.getElementById('root')!)
      await act(async () => root.render(<DeepViewFence code={card} language={language} streaming={false} t={t} />))
      expect(document.querySelector('.dvui-view')).toBeTruthy()
      expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('42')
      await act(async () => root.unmount())
      document.body.innerHTML = '<div id="root"></div>'
    }
  })
  it('keeps a quiet placeholder while partial JSON streams', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewFence code='{"title":"Rep' streaming t={t} children={<pre data-raw />}/>))
    expect(document.querySelector('.dvui-fence-pending')).toBeTruthy()
    expect(document.querySelector('[data-raw]')).toBeNull()
    expect(document.body.textContent).not.toContain('Rep')
    await act(async () => root.render(<DeepViewFence code='{"title":"Report","view":{"type":"metric","label":"R","value":42}' streaming t={t} children={<pre data-raw />}/>))
    expect(document.querySelector('.dvui-fence-pending')).toBeTruthy()
    expect(document.body.textContent).toContain('Report')
    await act(async () => root.unmount())
  })
  it('mounts the live card as soon as the JSON is complete, even while streaming', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewFence code='{"title":"Rep' streaming t={t} />))
    expect(document.querySelector('.dvui-view')).toBeNull()
    await act(async () => root.render(<DeepViewFence code={card} streaming t={t} />))
    expect(document.querySelector('.dvui-view')).toBeTruthy()
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('42')
    await act(async () => root.unmount())
  })
  it('repairs a malformed body only once streaming ends', async () => {
    const root = createRoot(document.getElementById('root')!)
    const broken = '{"title":"T","type":"flow","id":"g","nodes":[{"id":"a","label":"A","x":0,y":10},{"id":"b","label":"B"}],"edges":[{"id":"e1","source":"a","target":"b"}]}'
    await act(async () => root.render(<DeepViewFence code={broken} streaming t={t} children={<pre data-raw />}/>))
    expect(document.querySelector('.dvui-fence-pending')).toBeTruthy()
    expect(document.querySelector('.dvui-view')).toBeNull()
    await act(async () => root.render(<DeepViewFence code={broken} streaming={false} t={t} children={<pre data-raw />}/>))
    expect(document.querySelector('.dvui-view')).toBeTruthy()
    await act(async () => root.unmount())
  })
  it('falls back to the raw code block on final invalid input', async () => {
    const root = createRoot(document.getElementById('root')!)
    const raw = <pre data-raw>broken</pre>
    await act(async () => root.render(<DeepViewFence code='{broken' streaming={false} t={t} children={raw}/>))
    expect(document.querySelector('.dvui-view')).toBeNull()
    expect(document.body.textContent).toContain('invalid')
    // A repaired-but-rejected body still names a concrete reason after the dash.
    expect(document.querySelector('[role=status]')!.textContent).toContain(' — ')
    const details = document.querySelector('details')!
    expect(details.open).toBe(false)
    expect(document.querySelector('[data-raw]')).toBeTruthy()
    // A parsed-but-rejected view also falls back rather than white-screening.
    await act(async () => root.render(<DeepViewFence code='{"view":{"type":"unknown"}}' streaming={false} t={t} children={raw}/>))
    expect(document.querySelector('[data-raw]')).toBeTruthy()
    await act(async () => root.unmount())
  })
  it('fills the composer instead of submitting', async () => {
    const root = createRoot(document.getElementById('root')!)
    const composer = actions()
    await act(async () => root.render(<DeepViewFence code={ask} streaming={false} t={t} inputActions={composer} useInput={useInput({ draft: '', phase: 'plain' })}/>))
    expect(document.body.textContent).not.toContain('Submit')
    await act(async () => (document.querySelector('.dvui-option') as HTMLButtonElement).click())
    await act(async () => ([...document.querySelectorAll('button')].find(button => button.textContent === 'Fill composer') as HTMLButtonElement).click())
    expect(composer.setDraft).toHaveBeenCalledOnce()
    expect(composer.persistDraft).toHaveBeenCalledOnce()
    expect(String(vi.mocked(composer.setDraft).mock.calls[0]![0])).toContain('One')
    expect(document.body.textContent).toContain('filled')
    await act(async () => root.unmount())
  })
  it('asks before overwriting a non-empty draft, and can append', async () => {
    const root = createRoot(document.getElementById('root')!)
    const composer = actions()
    await act(async () => root.render(<DeepViewFence code={ask} streaming={false} t={t} inputActions={composer} useInput={useInput({ draft: 'keep me', phase: 'plain' })}/>))
    await act(async () => (document.querySelector('.dvui-option') as HTMLButtonElement).click())
    await act(async () => ([...document.querySelectorAll('button')].find(button => button.textContent === 'Fill composer') as HTMLButtonElement).click())
    expect(composer.setDraft).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('draftConflict')
    await act(async () => ([...document.querySelectorAll('button')].find(button => button.textContent === 'appendDraft') as HTMLButtonElement).click())
    expect(composer.setDraft).not.toHaveBeenCalled()
    expect(composer.insertText).toHaveBeenCalledWith(expect.stringContaining('\n\n'), expect.anything())
    expect(document.body.textContent).toContain('filled')
    await act(async () => root.unmount())
  })
  it('replaces the draft only when the user chooses replace', async () => {
    const root = createRoot(document.getElementById('root')!)
    const composer = actions()
    await act(async () => root.render(<DeepViewFence code={ask} streaming={false} t={t} inputActions={composer} useInput={useInput({ draft: 'old', phase: 'plain' })}/>))
    await act(async () => (document.querySelector('.dvui-option') as HTMLButtonElement).click())
    await act(async () => ([...document.querySelectorAll('button')].find(button => button.textContent === 'Fill composer') as HTMLButtonElement).click())
    await act(async () => ([...document.querySelectorAll('button')].find(button => button.textContent === 'replaceDraft') as HTMLButtonElement).click())
    expect(composer.setDraft).toHaveBeenCalledOnce()
    await act(async () => root.unmount())
  })
  it('reports fillFailed when the composer refuses the write', async () => {
    const root = createRoot(document.getElementById('root')!)
    const composer = actions({ setDraft: vi.fn() })
    await act(async () => root.render(<DeepViewFence code={ask} streaming={false} t={t} inputActions={composer} useInput={useInput({ draft: '', phase: 'sending' })}/>))
    await act(async () => (document.querySelector('.dvui-option') as HTMLButtonElement).click())
    await act(async () => ([...document.querySelectorAll('button')].find(button => button.textContent === 'Fill composer') as HTMLButtonElement).click())
    expect(composer.setDraft).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('fillFailed')
    await act(async () => root.unmount())
  })
  it('keeps local inputs live inside an inline card', async () => {
    const root = createRoot(document.getElementById('root')!)
    const code = JSON.stringify({ title: 'T', view: { type: 'stack' as const, children: [
      { type: 'slider' as const, id: 'count', label: 'Count', min: 0, max: 10, value: 2 },
      { type: 'metric' as const, label: 'Total', value: { '=': 'count * 3' } },
    ] } })
    await act(async () => root.render(<DeepViewFence code={code} streaming={false} t={t} inputActions={actions()} useInput={useInput({ draft: '', phase: 'plain' })}/>))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('6')
    const range = document.querySelector('input[type=range]')! as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(range, '5'); range.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('15')
    await act(async () => root.unmount())
  })
  it('shows a local-only note when no composer actions are wired', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewFence code={ask} streaming={false} t={t} />))
    expect(document.body.textContent).toContain('Local preview only; this card does not send an answer.')
    expect(document.querySelector('button.dvui-option')).toBeNull()
    await act(async () => root.unmount())
  })
  it('auto-collapses into an expandable summary bar once filled into the composer', async () => {
    const root = createRoot(document.getElementById('root')!)
    const composer = actions()
    await act(async () => root.render(<DeepViewFence code={ask} streaming={false} t={t} inputActions={composer} useInput={useInput({ draft: '', phase: 'plain' })}/>))
    await act(async () => (document.querySelector('.dvui-option') as HTMLButtonElement).click())
    await act(async () => ([...document.querySelectorAll('button')].find(button => button.textContent === 'Fill composer') as HTMLButtonElement).click())
    const bar = document.querySelector('button.dvui-settled-bar') as HTMLButtonElement
    expect(bar).toBeTruthy()
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.dvui-fence-collapsed')).toBeTruthy()
    const previous = document.querySelector('.dvui-body')
    await act(async () => bar.click())
    expect(document.querySelector('.dvui-body')).toBe(previous)
    expect(bar.getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('.dvui-fence-collapsed')).toBeNull()
    await act(async () => root.unmount())
  })
  it('renders the part of a deepui-lang fence that already resolves while streaming', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewFence code={'root = Stack([a, b])\na = Text("A")\n'} streaming t={t} />))
    expect(document.querySelector('.dvui-view')).toBeTruthy()
    expect(document.querySelector('.dvui-fence-pending')).toBeNull()
    expect(document.body.textContent).toContain('A')
    await act(async () => root.render(<DeepViewFence code={'root = Stack([a, b])\na = Text("A")\nb = Text("B")\n'} streaming t={t} />))
    expect(document.body.textContent).toContain('B')
    await act(async () => root.unmount())
  })
  it('keeps the last good card when a streaming re-compile fails', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewFence code={'root = Stack([a, m])\na = Text("A")\n'} streaming t={t} />))
    expect(document.body.textContent).toContain('A')
    // The next line cannot compile yet, so the tree stops validating: the card must stay.
    await act(async () => root.render(<DeepViewFence code={'root = Stack([a, m])\na = Text("A")\nm = Metric("M", nope(1))\n'} streaming t={t} />))
    expect(document.querySelector('.dvui-view')).toBeTruthy()
    expect(document.querySelector('.dvui-fence-pending')).toBeNull()
    expect(document.body.textContent).toContain('A')
    await act(async () => root.unmount())
  })
  it('follows a rewritten input default until the user moves the control', async () => {
    const root = createRoot(document.getElementById('root')!)
    const body = (value: number) => `root = Stack([q, m])\nq = Slider("N", 0, 10, ${value})\nm = Metric("N", q * 2)\n`
    await act(async () => root.render(<DeepViewFence code={body(1)} streaming t={t} />))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('2')
    // The same fence rewrites the declared default: an untouched id follows it.
    await act(async () => root.render(<DeepViewFence code={body(9)} streaming t={t} />))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('18')
    const range = document.querySelector('input[type=range]')! as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => { setter.call(range, '4'); range.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('8')
    // A later rewrite must not discard what the user dragged.
    await act(async () => root.render(<DeepViewFence code={body(7)} streaming t={t} />))
    expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('8')
    await act(async () => root.unmount())
  })
  it('drops the kept card when the streaming body is replaced', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewFence code={'root = Text("A")\n'} streaming t={t} />))
    expect(document.body.textContent).toContain('A')
    // A body that is not an extension of the one that produced the card cannot
    // keep showing it.
    await act(async () => root.render(<DeepViewFence code={'root = Text("B'} streaming t={t} />))
    expect(document.querySelector('.dvui-view')).toBeNull()
    expect(document.querySelector('.dvui-fence-pending')).toBeTruthy()
    expect(document.body.textContent).not.toContain('A')
    await act(async () => root.unmount())
  })
  it('shows the compiled title on the placeholder, not a title key inside the body', async () => {
    const root = createRoot(document.getElementById('root')!)
    const code = 'title = "资源估算"\nnote = Text(\'{"title": "内部"}\')\nroot = Stack('
    await act(async () => root.render(<DeepViewFence code={code} streaming t={t} />))
    expect(document.querySelector('.dvui-fence-pending')).toBeTruthy()
    expect(document.querySelector('.dvui-fence-title')!.textContent).toBe('资源估算')
    await act(async () => root.unmount())
  })
  it('keeps a streaming card local-only and restores interactivity once final', async () => {
    const root = createRoot(document.getElementById('root')!)
    const composer = actions()
    const input = useInput({ draft: '', phase: 'plain' })
    await act(async () => root.render(<DeepViewFence code={ask} streaming t={t} inputActions={composer} useInput={input}/>))
    expect(document.body.textContent).toContain('Local preview only; this card does not send an answer.')
    expect(document.querySelector('button.dvui-option')).toBeNull()
    await act(async () => root.render(<DeepViewFence code={ask} streaming={false} t={t} inputActions={composer} useInput={input}/>))
    expect(document.body.textContent).not.toContain('Local preview only; this card does not send an answer.')
    expect(document.querySelector('button.dvui-option')).toBeTruthy()
    await act(async () => root.unmount())
  })
})
describe('streaming skeletons', () => {
  const slots = () => [...document.querySelector('.dvui-stack')!.children] as HTMLElement[]
  it('draws a skeleton for an undefined reference and replaces it in place', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewFence code={'root = Stack([a, b])\na = Text("A")\n'} streaming t={t} />))
    // The card is mounted and the undefined reference holds the second slot.
    expect(document.querySelector('.dvui-view')).toBeTruthy()
    expect(slots().map(slot => slot.getAttribute('data-dvui-skeleton'))).toEqual([null, 'block'])
    expect(slots()[0]!.textContent).toBe('A')
    // Size contract: the skeleton promises the height of the block it stands for.
    expect(slots()[1]!.style.minHeight).toBe(`${SKELETON_MIN_HEIGHT.block}px`)
    expect(slots()[1]!.getAttribute('aria-hidden')).toBe('true')
    expect(slots()[1]!.querySelectorAll('.dvui-skeleton-bar').length).toBeGreaterThan(0)

    await act(async () => root.render(<DeepViewFence code={'root = Stack([a, b])\na = Text("A")\nb = Text("B")\n'} streaming t={t} />))
    // Same slot count, same order: the definition took the skeleton's place.
    expect(document.querySelector('[data-dvui-skeleton]')).toBeNull()
    expect(slots().map(slot => slot.textContent)).toEqual(['A', 'B'])
    await act(async () => root.unmount())
  })
  it('keeps a slot for a submit button that has not been written yet', async () => {
    const root = createRoot(document.getElementById('root')!)
    const partial = 'root = SubmitRow([save, remove])\nsave = Submit("Save")\n'
    await act(async () => root.render(<DeepViewFence code={partial} streaming t={t} />))
    const row = () => document.querySelector('.dvui-actions')!
    // The row already holds its unwritten slot, so it does not widen later.
    expect(row().children).toHaveLength(2)
    expect([...row().children].map(slot => slot.getAttribute('data-dvui-skeleton'))).toEqual([null, 'block'])
    const placeholder = row().children[1] as HTMLElement
    expect(placeholder.className).toBe('dvui-skeleton dvui-skeleton-slot')
    expect(placeholder.style.minHeight).toBe('')
    expect(placeholder.getAttribute('aria-hidden')).toBe('true')
    expect(placeholder.querySelector('button')).toBeNull()
    expect(row().querySelector('button')!.textContent).toBe('Save')

    await act(async () => root.render(<DeepViewFence code={`${partial}remove = Submit("Remove")\n`} streaming={false} t={t} />))
    expect(document.querySelector('[data-dvui-skeleton]')).toBeNull()
    expect(row().children).toHaveLength(2)
    expect([...row().querySelectorAll('button')].map(button => button.textContent)).toEqual(['Save', 'Remove'])
    await act(async () => root.unmount())
  })
  it('gives each skeleton the shape of the component it stands for', async () => {
    const root = createRoot(document.getElementById('root')!)
    const code = [
      'root = Stack([m, t, c, plain])',
      'plain = Text("P")',
      'm = Metric("M", total)',
      't = Table(cols, rows)',
      'c = Chart("bar", cats, series)',
      'cols = ["A"]',
      'cats = ["Jan"]',
    ].join('\n')
    await act(async () => root.render(<DeepViewFence code={code} streaming t={t} />))
    expect(slots().map(slot => slot.getAttribute('data-dvui-skeleton'))).toEqual(['metric', 'rows', 'chart', null])
    expect(slots().slice(0, 3).map(slot => slot.style.minHeight)).toEqual([
      `${SKELETON_MIN_HEIGHT.metric}px`, `${SKELETON_MIN_HEIGHT.rows}px`, `${SKELETON_MIN_HEIGHT.chart}px`,
    ])
    expect(slots()[3]!.textContent).toBe('P')
    await act(async () => root.unmount())
  })
  it('keeps the card growing while a required list still misses a name', async () => {
    const root = createRoot(document.getElementById('root')!)
    const code = 'root = Stack([intro, chart])\nintro = Text("概览")\nchart = Chart("bar", ["Q1"], [revenue])\n'
    await act(async () => root.render(<DeepViewFence code={code} streaming t={t} />))
    // The chart cannot be drawn yet, but its sibling must not fall back to the
    // waiting placeholder or to an earlier card.
    expect(document.querySelector('.dvui-fence-pending')).toBeNull()
    expect(document.body.textContent).toContain('概览')
    expect(document.querySelector('[data-dvui-skeleton=chart]')).toBeTruthy()
    await act(async () => root.unmount())
  })
  it('only marks streaming content for entrance motion while it is growing', async () => {
    const root = createRoot(document.getElementById('root')!)
    const code = 'root = Stack([a, b, c])\na = Text("A")\nb = Text("B")\nc = Text("C")\n'
    await act(async () => root.render(<DeepViewFence code={code} streaming t={t} />))
    expect(document.querySelector('.dvui-view')!.hasAttribute('data-dvui-streaming')).toBe(true)
    await act(async () => root.render(<DeepViewFence code={code} streaming={false} t={t} />))
    const finished = document.querySelector('.dvui-view')!
    expect(finished.hasAttribute('data-dvui-streaming')).toBe(false)
    expect(finished.textContent).toContain('C')
    await act(async () => root.unmount())
  })
  it('keeps a final body and a final invalid body free of skeletons', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewFence code={'root = Stack([a, b])\na = Text("A")\nb = Text("B")\n'} streaming={false} t={t} />))
    expect(document.querySelector('.dvui-view')).toBeTruthy()
    expect(document.querySelector('[data-dvui-skeleton]')).toBeNull()
    // A final body that still misses a name is the invalid fallback, never a skeleton.
    await act(async () => root.render(<DeepViewFence code={'root = Stack([a, b])\na = Text("A")\n'} streaming={false} t={t} children={<pre data-raw />} />))
    expect(document.querySelector('[data-dvui-skeleton]')).toBeNull()
    expect(document.querySelector('.dvui-fence-failed')).toBeTruthy()
    await act(async () => root.unmount())
  })
  it('shows metrics immediately with or without reduced motion', async () => {
    const frames: FrameRequestCallback[] = []
    let reduce = false
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.stubGlobal('matchMedia', () => ({ matches: reduce, addEventListener() {}, removeEventListener() {} }))
    const restore = () => {
      vi.unstubAllGlobals()
      vi.stubGlobal('window', dom.window)
      vi.stubGlobal('document', dom.window.document)
      vi.stubGlobal('navigator', dom.window.navigator)
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    }
    try {
      const root = createRoot(document.getElementById('root')!)
      const metric = (value: number) => <DeepViewFence code={JSON.stringify({ view: { type: 'metric', label: 'Total', value } })} streaming t={t} />
      await act(async () => root.render(metric(42)))
      expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('42')
      expect(frames).toHaveLength(0)
      reduce = true
      await act(async () => root.render(metric(7)))
      // Reduced motion: the value is already on screen, with no frame queued.
      expect(document.querySelector('.dvui-metric-value')!.textContent).toBe('7')
      expect(frames).toHaveLength(0)
      await act(async () => root.unmount())
    } finally {
      restore()
    }
  })
})
describe('streamTitle', () => {
  it('reads a complete title and stays silent otherwise', () => {
    expect(streamTitle('{"title":"Rep')).toBeUndefined()
    expect(streamTitle('{"title":"Report","view":{}')).toBe('Report')
    expect(streamTitle('{"view":{}')).toBeUndefined()
    expect(streamTitle('{"title":"A \\"quote\\"","view":{}')).toBe('A "quote"')
  })
  it('reads a deepui-lang title as well', () => {
    expect(streamTitle('title = "资源估算"\nroot = Stack(')).toBe('资源估算')
    expect(streamTitle('title = "资源')).toBeUndefined()
    expect(streamTitle("title = '单引号'\nroot = Text(\"x\")")).toBe('单引号')
    expect(streamTitle('root = Stack([a])')).toBeUndefined()
  })
  it('prefers a line-leading title statement over a title key inside the body', () => {
    expect(streamTitle('title = "资源估算"\nnote = Text(\'{"title": "内部"}\')')).toBe('资源估算')
    expect(streamTitle('note = Text(\'{"title": "内部"}\')')).toBe('内部')
  })
  it('maps rich view copy onto the fence locale', () => {
    const zh: Record<string, string> = {
      scatterPointHint: '点击数据点按类别筛选；双击清除', nodeGraph: '节点关系图', selectNode: '点击节点查看详情',
      map: '地图', zoomIn: '放大', selectedValues: '已选择 {n} 项：{values}',
      mapFailed: '地图加载失败。', toneNeutral: '中性', toneAccent: '强调', toneSuccess: '成功', toneWarn: '警告', toneBad: '风险',
    }
    const viewT = fenceViewT((key, params) => (zh[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`)))
    expect(viewT('Click points to select; double-click to clear')).toBe('点击数据点按类别筛选；双击清除')
    expect(viewT('Node graph')).toBe('节点关系图')
    expect(viewT('Select a node')).toBe('点击节点查看详情')
    expect(viewT('Map')).toBe('地图')
    expect(viewT('Zoom in')).toBe('放大')
    expect(viewT('Map failed to load.')).toBe('地图加载失败。')
    expect(viewT('{n} selected: {values}', { n: 2, values: 'A, B' })).toBe('已选择 2 项：A, B')
    expect(viewT('tone.accent')).toBe('强调')
    expect(viewT('tone.neutral')).toBe('中性')
    expect(viewT('tone.success')).toBe('成功')
    expect(viewT('tone.warn')).toBe('警告')
    expect(viewT('tone.bad')).toBe('风险')
  })
})

describe('fence element follow-ups', () => {
  const table = JSON.stringify({ title: 'Sales', view: { type: 'table', columns: [{ key: 'team', label: 'Team' }, { key: 'count', label: 'Count' }], rows: [['Core', 68]] } })

  it('fills the composer from a fence card element and confirms a conflict', async () => {
    const root = createRoot(document.getElementById('root')!)
    const empty = actions()
    await act(async () => root.render(<DeepViewFence code={table} streaming={false} t={t} inputActions={empty} useInput={useInput({ draft: '', phase: 'plain' })} />))
    await act(async () => document.querySelector<HTMLElement>('.dvui-table tbody tr')!.click())
    await act(async () => (document.querySelector('.dvui-ask') as HTMLButtonElement).click())
    expect(empty.setDraft).toHaveBeenCalledWith('About Core in Sales (Count 68):')
    expect(empty.persistDraft).toHaveBeenCalledOnce()
    expect(empty.insertText).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('filled')
    await act(async () => root.unmount())

    const second = createRoot(document.getElementById('root')!)
    const busy = actions()
    await act(async () => second.render(<DeepViewFence code={table} streaming={false} t={t} inputActions={busy} useInput={useInput({ draft: 'keep me', phase: 'plain' })} />))
    await act(async () => document.querySelector<HTMLElement>('.dvui-table tbody tr')!.click())
    await act(async () => (document.querySelector('.dvui-ask') as HTMLButtonElement).click())
    expect(busy.setDraft).not.toHaveBeenCalled()
    expect(busy.insertText).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('draftConflict')
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'replaceDraft')!.click())
    expect(busy.setDraft).toHaveBeenCalledWith('About Core in Sales (Count 68):')
    await act(async () => second.unmount())
  })

  it('renders no ask entry in a fence card that cannot reach the composer', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => root.render(<DeepViewFence code={table} streaming={false} t={t} />))
    expect(document.querySelectorAll('.dvui-ask')).toHaveLength(0)
    await act(async () => root.unmount())
  })
})
