import { act } from 'react'
import { JSDOM } from 'jsdom'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  ACTION_TYPES,
  ANSWER_TYPES,
  CHART_KINDS,
  COMPONENT_REGISTRY,
  COMPONENTS,
  DSL_COMPONENTS,
  INPUT_SET,
  PROPS,
  REMOVED_CHART_KINDS,
  REMOVED_CHART_KIND_SET,
  REMOVED_COMPONENT_SET,
  REMOVED_COMPONENT_TYPES,
  REQUIRED_PROPS,
  SKELETON_SHAPES,
  TABULAR_TYPES,
  checkShownView,
} from './core/index.js'
import { compileDeepUiLang } from './lang/index.ts'
import { readDocumentColorScheme, subscribeDocumentColorScheme } from './canvas/theme-bridge.ts'
import { createViewStateStore } from './client-state.ts'
import { ToolCallStatus } from './client.tsx'
import { DeepViewFence } from './fence.tsx'
import { DvuiRoot } from './ui.tsx'

const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
})

const t = (key: string) => key

describe('single-source component registry', () => {
  it('maintains 28 active components, 9 chart kinds, 28 retired components, and 6 retired charts without overlap', () => {
    expect(COMPONENTS).toHaveLength(28)
    expect(CHART_KINDS).toHaveLength(9)
    expect(REMOVED_COMPONENT_TYPES).toHaveLength(28)
    expect(REMOVED_CHART_KINDS).toHaveLength(6)

    for (const type of COMPONENTS) {
      expect(REMOVED_COMPONENT_SET.has(type.toLowerCase())).toBe(false)
    }
    for (const kind of CHART_KINDS) {
      expect(REMOVED_CHART_KIND_SET.has(kind)).toBe(false)
    }

    const entries = Object.entries(COMPONENT_REGISTRY)
    expect(Object.keys(PROPS)).toEqual(COMPONENTS)
    for (const [type, desc] of entries) {
      expect(PROPS[type]).toEqual(desc.props)
      expect(DSL_COMPONENTS[desc.dslName]).toEqual({ type, params: desc.dslParams })
      if (desc.requiredProps.length > 0) expect(REQUIRED_PROPS[type]).toEqual(desc.requiredProps)
      else expect(REQUIRED_PROPS[type]).toBeUndefined()
      if (desc.skeleton !== undefined) expect(SKELETON_SHAPES[type]).toBe(desc.skeleton)
      else expect(SKELETON_SHAPES[type]).toBeUndefined()
      expect(INPUT_SET.has(type)).toBe(desc.category === 'input')
      expect(ACTION_TYPES.has(type)).toBe(desc.category === 'action')
      expect(ANSWER_TYPES.has(type)).toBe(desc.category === 'answer')
      expect(TABULAR_TYPES.has(type)).toBe(desc.tabular === true)
    }
  })

  it('compiles and validates all 28 active components and all 9 SVG chart kinds', () => {
    const langSource = [
      'title = "All Active Components"',
      'state = State({ preset: 1 })',
      'root = Stack([top, tabsPanel, disclosureNode, submitRowNode, stepsNode, refsNode, controls, actBtn, submitBtn])',
      'top = Row([intro, calloutNode, badgeNode, kpi, prog, tbl, shot])',
      'disclosureNode = Disclosure("More", [codeNode, diffNode, extraText])',
      'submitRowNode = SubmitRow([rowSave, rowCancel])',
      'rowSave = Submit("Save", { tone: "primary" })',
      'rowCancel = Submit("Cancel", { tone: "neutral" })',
      'codeNode = Code("const x = 1", { language: "ts", title: "示例" })',
      'diffNode = Diff([{ header: "@@ -1 +1 @@", lines: [{ type: "add", text: "const x = 2" }] }])',
      'extraText = Text("Inside")',
      'intro = Text("Overview")',
      'calloutNode = Callout("Healthy", "good", "polite")',
      'badgeNode = Badge("v1", "accent")',
      'kpi = Metric("Total", s + n, "ms", "accent")',
      'prog = Progress("Load", 65, "good")',
      'tbl = Table([Col("k", "Key"), Col("v", "Val", "number")], [["a", 1]])',
      'shot = Image("https://example.com/a.png", "Diagram")',
      'tabsPanel = Tabs("Views", [p1, p2])',
      'p1 = Stack([cBar, cHbar, cLine, cArea, cDonut, cSpark, cHist, cWater, cScatter], { label: "Charts" })',
      'p2 = Stack([flowNode, mathNode, mapNode], { label: "Rich" })',
      'cBar = Chart("bar", ["A", "B"], [Series("S", [1, 2])])',
      'cHbar = Chart("hbar", ["A", "B"], [Series("S", [1, 2])])',
      'cLine = Chart("line", ["A", "B"], [Series("S", [1, 2])])',
      'cArea = Chart("area", ["A", "B"], [Series("S", [1, 2])])',
      'cDonut = Chart("donut", ["A", "B"], [Series("S", [1, 2])])',
      'cSpark = Chart("sparkline", ["A", "B"], [Series("S", [1, 2])])',
      'cHist = Chart("histogram", ["0-5", "5-10"], [Series("Freq", [3, 7])])',
      'cWater = Chart("waterfall", ["Start", "Delta"], [Series("Cash", [100, -25])])',
      'cScatter = Chart("scatter", { data: [{ x: 1, y: 2, team: "A" }, { x: 3, y: 4, team: "B" }], xKey: "x", yKey: "y", colorKey: "team" })',
      'flowNode = Flow([fA, fB], [Edge(fA, fB, "go")])',
      'fA = Node("Start")',
      'fB = Node("End")',
      'mathNode = Math({ mathPoints: [{ id: "p", x: 1, y: 2 }], curves: [{ label: "y=x", expression: "x" }] })',
      'mapNode = Map({ locations: [{ id: "hz", label: "Hangzhou", lat: 30.27, lng: 120.15 }] })',
      'stepsNode = Steps([Step("Build", "done"), Step("Verify", "active")])',
      'refsNode = Sources([Source("Docs", "https://example.com/docs")])',
      'controls = Row([s, n, ch, tg, inp, opts])',
      's = Slider("Scale", 1, 10, 2, 1)',
      'n = Number("Count", 3, 0, 10)',
      'ch = Choice("Mode", [Option("Fast", "fast"), Option("Safe", "safe")], "fast")',
      'tg = Toggle("Verbose", true)',
      'inp = Input("Note", "Optional", "ok")',
      'opts = Options([Option("Approve", "approve")])',
      'actBtn = Action("Preset", { set: { s: 5, preset: 2 }, tone: "accent" })',
      'submitBtn = Submit("Apply")',
    ].join('\n')

    const compiled = compileDeepUiLang(langSource, true)
    if (compiled.state !== 'complete') throw new Error(compiled.state === 'invalid' ? compiled.error : compiled.state)

    const seenTypes = new Set<string>()
    const seenCharts = new Set<string>()
    const visit = (node: Record<string, unknown>) => {
      if (typeof node.type === 'string') seenTypes.add(node.type)
      if (node.type === 'chart' && typeof node.kind === 'string') seenCharts.add(node.kind)
      if (Array.isArray(node.children)) node.children.forEach(child => visit(child as Record<string, unknown>))
    }
    visit(compiled.shown.view as unknown as Record<string, unknown>)

    expect([...seenTypes].sort()).toEqual([...COMPONENTS].sort())
    expect([...seenCharts].sort()).toEqual([...CHART_KINDS].sort())
    expect(checkShownView(compiled.shown.title, compiled.shown.view)).not.toHaveProperty('error')
  })

  it('degrades retired components and chart kinds calmly via LegacyViewCard in fence and tool-call views', async () => {
    const retiredSamples: Array<[string, Record<string, unknown>]> = [
      ['quiz', { type: 'quiz', id: 'q1', questions: [{ id: 'a', label: 'Pick', options: [{ label: 'One' }, { label: 'Two' }], answer: 'One' }] }],
      ['mermaid', { type: 'mermaid', code: 'graph TD; A-->B' }],
      ['gauge', { type: 'gauge', label: 'Rate', value: 75 }],
      ['kanban', { type: 'kanban', columns: [{ label: 'Todo', cards: [{ label: 'Ship' }] }] }],
      ['funnel', { type: 'chart', kind: 'funnel', categories: ['Visits', 'Signups'], series: [{ values: [100, 40] }] }],
      ['sankey', { type: 'chart', kind: 'sankey', links: [{ source: 'A', target: 'B', value: 5 }, { source: 'B', target: 'C', value: 2 }] }],
      ['gantt', { type: 'chart', kind: 'gantt', tasks: [{ label: 'Spec', start: '2026-01-01', end: '2026-01-05' }] }],
    ]

    for (const [label, node] of retiredSamples) {
      expect(checkShownView(label, node)).toHaveProperty('error')
    }
    expect(compileDeepUiLang('root = Gauge("Rate", 75, 100)', true).state).toBe('invalid')

    const container = document.getElementById('root')!
    const root = createRoot(container)
    await act(async () => {
      root.render(
        <DeepViewFence
          code={JSON.stringify({ title: 'Retired Fence', view: retiredSamples[0]![1] })}
          streaming={false}
          t={t}
        />,
      )
    })
    expect(container.querySelector('.dvui-view.dvui-legacy')).toBeTruthy()
    expect(container.querySelector('.dvui-fence-failed')).toBeNull()

    const store = createViewStateStore(undefined)
    await act(async () => {
      root.render(
        <ToolCallStatus
          sessionId="s1"
          callId="c1"
          phase="result"
          block={{ callId: 'c1', kind: 'tool-result', isError: false, meta: { owner: 'dsh-deep-view', title: 'Retired Tool', view: retiredSamples[4]![1] } }}
          t={t}
          store={store}
          call={async () => ({})}
        />,
      )
    })
    expect(container.querySelector('.dvui-view.dvui-legacy')).toBeTruthy()
    expect(container.textContent).toContain('funnel')
    await act(async () => root.unmount())
  })
})

describe('singleton document color-scheme subscription', () => {
  it('tracks documentElement theme attributes without observing document.body childList', async () => {
    const observedTargets: Node[] = []
    const NativeObserver = dom.window.MutationObserver
    class SpyObserver extends NativeObserver {
      override observe(target: Node, options?: MutationObserverInit) {
        observedTargets.push(target)
        super.observe(target, options)
      }
    }
    vi.stubGlobal('MutationObserver', SpyObserver)

    try {
      document.documentElement.removeAttribute('data-theme')
      document.documentElement.className = ''
      expect(readDocumentColorScheme(document)).toBe('light')

      const onScheme = vi.fn()
      const unsubscribe = subscribeDocumentColorScheme(document, onScheme)
      const root = createRoot(document.getElementById('root')!)
      await act(async () => {
        root.render(<DvuiRoot data-testid="dvui-root"><span>Themed</span></DvuiRoot>)
      })

      const el = document.querySelector('[data-testid="dvui-root"]') as HTMLElement
      expect(el.dataset.dvuiScheme).toBe('light')
      expect(observedTargets.length).toBeGreaterThan(0)
      expect(observedTargets.every(target => target === document.documentElement)).toBe(true)
      expect(observedTargets).not.toContain(document.body)

      await act(async () => {
        document.documentElement.setAttribute('data-theme', 'dark')
        await new Promise(resolve => setTimeout(resolve, 0))
      })
      expect(el.dataset.dvuiScheme).toBe('dark')
      expect(onScheme).toHaveBeenCalled()

      await act(async () => {
        document.documentElement.setAttribute('data-theme', 'light')
        await new Promise(resolve => setTimeout(resolve, 0))
      })
      expect(el.dataset.dvuiScheme).toBe('light')

      unsubscribe()
      await act(async () => root.unmount())
    } finally {
      vi.stubGlobal('MutationObserver', NativeObserver)
      document.documentElement.removeAttribute('data-theme')
    }
  })
})
