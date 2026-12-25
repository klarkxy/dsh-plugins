import { act } from 'react'
import type { ReactNode } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ViewNode } from './contracts.ts'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

type AnyProps = Record<string, unknown> & { children?: ReactNode }
const rfMock = vi.hoisted(() => ({
  props: undefined as AnyProps | undefined,
  viewport: { x: 0, y: 0, zoom: 1 },
  setViewport: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  fitView: vi.fn(),
}))

vi.mock('@xyflow/react', async importOriginal => {
  const React = await vi.importActual<typeof import('react')>('react')
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  const ReactFlow = (props: AnyProps) => {
    rfMock.props = props
    React.useEffect(() => {
      const onInit = props.onInit as ((inst: unknown) => void) | undefined
      onInit?.({
        getViewport: () => rfMock.viewport,
        setViewport: (next: { x: number; y: number; zoom: number }) => {
          rfMock.viewport = next
          rfMock.setViewport(next)
          return Promise.resolve(true)
        },
        zoomIn: () => { rfMock.zoomIn(); return Promise.resolve(true) },
        zoomOut: () => { rfMock.zoomOut(); return Promise.resolve(true) },
        fitView: (opts?: unknown) => { rfMock.fitView(opts); return Promise.resolve(true) },
      })
    }, [])
    return <div data-testid="rf" aria-label={props['aria-label'] as string} aria-describedby={props['aria-describedby'] as string}>{props.children}</div>
  }
  return {
    ...actual,
    default: ReactFlow,
    ReactFlow,
    Background: () => <div data-testid="background" />,
    Controls: (props: AnyProps) => <div data-testid="controls" data-show-zoom={String(props.showZoom)} />,
    MiniMap: () => <div data-testid="minimap" />,
    Handle: () => <div data-testid="handle" />,
  }
})

const mafsMock = vi.hoisted(() => ({
  viewBox: undefined as { x?: [number, number]; y?: [number, number]; padding?: number } | undefined,
  curveDomains: [] as ([number, number] | undefined)[],
  intervalPoints: [] as [number, number][][],
}))
vi.mock('mafs', async () => {
  const React = await vi.importActual<typeof import('react')>('react')
  return {
    Mafs: (props: { children?: React.ReactNode; viewBox?: { x?: [number, number]; y?: [number, number]; padding?: number } }) => {
      mafsMock.viewBox = props.viewBox
      const x = props.viewBox?.x ?? [-10, 10]
      const y = props.viewBox?.y ?? [-10, 10]
      const width = 400
      const height = 320
      const scaleX = width / (x[1] - x[0])
      const scaleY = -height / (y[1] - y[0])
      const vbX = x[0] * scaleX
      const vbY = y[1] * scaleY
      return <div data-testid="mafs"><svg width={width} height={height} viewBox={`${vbX} ${vbY} ${width} ${height}`} style={{ '--mafs-view-transform': `matrix(${scaleX}, 0, 0, ${scaleY}, 0, 0)` } as React.CSSProperties}>{props.children}</svg></div>
    },
    Coordinates: { Cartesian: () => <g data-testid="cartesian" /> },
    Plot: {
      OfX: (props: { domain?: [number, number] }) => {
        mafsMock.curveDomains.push(props.domain)
        return <path data-testid="curve" />
      },
      Parametric: () => <path data-testid="parametric" />,
    },
    Point: () => <circle data-testid="static-point" />,
    Polygon: (props: { points: [number, number][] }) => {
      mafsMock.intervalPoints.push(props.points)
      return <polygon data-testid="interval" />
    },
    Vector: () => <line data-testid="vector" />,
    Text: (props: { children?: React.ReactNode }) => <text>{props.children}</text>,
    useMovablePoint: (initial: [number, number]) => {
      const [point, setPoint] = React.useState(initial)
      return {
        x: point[0],
        y: point[1],
        point,
        setPoint,
        element: <g className="mafs-movable-point" tabIndex={0}><circle data-testid="movable" /></g>,
      }
    },
  }
})

let createRoot: typeof import('react-dom/client').createRoot
let WidgetChart: typeof import('./chart.tsx').WidgetChart
let WidgetCard: typeof import('./widget.tsx').WidgetCard
let metricTrendSummary: typeof import('./widget.tsx').metricTrendSummary
let FlowView: typeof import('./flow.tsx').FlowView
let flowSummaryText: typeof import('./flow.tsx').flowSummaryText
let MathView: typeof import('./math.tsx').MathView
let mathSummaryText: typeof import('./math.tsx').mathSummaryText
let useThrottledValue: typeof import('./viz-a11y.tsx').useThrottledValue
let viewStyles: typeof import('./styles.ts').viewStyles
let createViewT: typeof import('./view-keys.ts').createViewT
let uiZh: typeof import('./copy.ts').uiZh

beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ WidgetChart } = await import('./chart.tsx'))
  ;({ WidgetCard, metricTrendSummary } = await import('./widget.tsx'))
  ;({ FlowView, flowSummaryText } = await import('./flow.tsx'))
  ;({ MathView, mathSummaryText } = await import('./math.tsx'))
  ;({ useThrottledValue } = await import('./viz-a11y.tsx'))
  ;({ viewStyles } = await import('./styles.ts'))
  ;({ createViewT } = await import('./view-keys.ts'))
  ;({ uiZh } = await import('./copy.ts'))
})

beforeEach(() => {
  rfMock.props = undefined
  rfMock.viewport = { x: 0, y: 0, zoom: 1 }
  rfMock.setViewport.mockReset()
  rfMock.zoomIn.mockReset()
  rfMock.zoomOut.mockReset()
  rfMock.fitView.mockReset()
  mafsMock.viewBox = undefined
  mafsMock.curveDomains.length = 0
  mafsMock.intervalPoints.length = 0
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = '<div id="root"></div>'
})

const t = (key: string, params?: Record<string, unknown>) =>
  key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }

describe('shared hover/focus tooltip & chart accessibility', () => {
  it('keeps chart tooltips hoverable (no pointer-events: none) and dismissible with Escape without moving focus', async () => {
    expect(viewStyles).not.toMatch(/\.dvui-chart-tip\s*\{[^}]*pointer-events:\s*none/)
    expect(viewStyles).not.toMatch(/\.dvui-chart-tip-box\s*\{[^}]*pointer-events:\s*none/)

    const root = createRoot(document.getElementById('root')!)
    const node: ViewNode = {
      type: 'chart',
      kind: 'bar',
      categories: ['Q1', 'Q2'],
      series: [{ name: 'Revenue', values: [120, 150] }],
    }
    await act(async () => { root.render(<WidgetChart node={node} lookup={() => undefined} t={t} />) })
    const live = document.querySelector('.dvui-chart-live')
    expect(live).not.toBeNull()
    expect(live?.getAttribute('role')).toBe('status')
    expect(live?.getAttribute('aria-live')).toBe('polite')
    expect(live?.textContent).toBe('')

    const svg = document.querySelector('.dvui-chart-svg') as SVGSVGElement
    svg.focus()
    await act(async () => {
      svg.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    const tip = document.querySelector('.dvui-chart-tip')
    expect(tip).not.toBeNull()
    expect(tip?.getAttribute('role')).toBe('tooltip')
    expect(svg.getAttribute('aria-describedby')).toBe(tip?.id)
    expect(live?.textContent).toContain('Q1')
    expect(live?.textContent).toContain('120')

    // Escape dismisses tooltip while focus stays on the chart trigger.
    await act(async () => {
      document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.querySelector('.dvui-chart-tip')).toBeNull()
    expect(live?.textContent).toBe('')
    expect(document.activeElement).toBe(svg)
    await act(async () => root.unmount())
  })

  it('keeps focused chart/donut slice active on pointer leave, clears leave timer on arrow keys, and does not dim inactive donut legends', async () => {
    vi.useFakeTimers()
    expect(viewStyles).toContain('.dvui-chart-legend:not(.dvui-chart-legend-list) .dvui-chart-key[aria-pressed=false]')

    const root = createRoot(document.getElementById('root')!)
    const node: ViewNode = {
      type: 'chart',
      kind: 'donut',
      categories: ['Alpha', 'Beta'],
      series: [{ values: [30, 70] }],
    }
    await act(async () => { root.render(<WidgetChart node={node} lookup={() => undefined} t={t} />) })
    const donut = document.querySelector('.dvui-chart-donut')!
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.dvui-chart-legend-list button.dvui-chart-key')]
    expect(buttons).toHaveLength(2)
    expect(buttons[0]!.type).toBe('button')

    // Focusing a legend button activates the slice and updates persistent role="status".
    await act(async () => { buttons[0]!.focus() })
    const live = document.querySelector('.dvui-chart-live')!
    expect(live.getAttribute('role')).toBe('status')
    expect(live.textContent).toContain('Alpha')
    expect(live.textContent).toContain('30%')
    expect(buttons[0]!.getAttribute('aria-pressed')).toBe('true')

    // Pointer leaving the chart while focus remains on the legend button must NOT clear active state.
    await act(async () => {
      donut.dispatchEvent(new dom.window.Event('pointerout', { bubbles: true }))
      vi.advanceTimersByTime(200)
    })
    expect(document.querySelector('.dvui-chart-tip')).not.toBeNull()
    expect(buttons[0]!.getAttribute('aria-pressed')).toBe('true')

    // Clicking the second button switches the active slice.
    await act(async () => { buttons[1]!.click() })
    let tip = document.querySelector('.dvui-chart-tip')
    expect(tip?.textContent).toContain('Beta')
    expect(tip?.textContent).toContain('70%')
    expect(buttons[1]!.getAttribute('aria-pressed')).toBe('true')

    // Pressing Escape dismisses the tooltip without moving focus off the button.
    await act(async () => { buttons[1]!.focus() })
    await act(async () => {
      document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.querySelector('.dvui-chart-tip')).toBeNull()
    expect(document.activeElement).toBe(buttons[1])

    // Arrow key navigation clears any pending pointer-leave timer.
    const svg = document.querySelector('.dvui-chart-svg') as SVGSVGElement
    await act(async () => {
      donut.dispatchEvent(new dom.window.Event('pointerout', { bubbles: true }))
      svg.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      vi.advanceTimersByTime(200)
    })
    expect(document.querySelector('.dvui-chart-tip')).not.toBeNull()
    await act(async () => root.unmount())
  })

  it('keeps numbered source links clean, bridges the tooltip gap, and supports hover + Escape dismissal', async () => {
    vi.useFakeTimers()
    expect(viewStyles).toContain('.dvui-source-preview::before')

    const root = createRoot(document.getElementById('root')!)
    await act(async () => {
      root.render(
        <WidgetCard
          view={{
            type: 'sources',
            id: 'refs',
            numbered: true,
            items: [{ label: 'WCAG 2.2', url: 'https://www.w3.org/TR/WCAG22/' }],
          } as unknown as ViewNode}
          t={t}
          labels={labels}
          localOnly
        />,
      )
    })
    const link = document.querySelector<HTMLAnchorElement>('.dvui-source')!
    // Accessible name comes only from number, label, and host — no raw URL nested inside <a>.
    expect(link.textContent).toBe('1WCAG 2.2w3.org')
    expect(link.textContent).not.toContain('https://')

    const tipId = link.getAttribute('aria-describedby')!
    const tooltip = document.getElementById(tipId)!
    expect(tooltip.getAttribute('role')).toBe('tooltip')
    expect(tooltip.hidden).toBe(true)
    expect(tooltip.textContent).toContain('https://www.w3.org/TR/WCAG22/')

    // Hovering trigger opens tooltip; moving pointer onto tooltip keeps it open.
    await act(async () => { link.dispatchEvent(new dom.window.Event('pointerover', { bubbles: true })) })
    expect(tooltip.hidden).toBe(false)
    await act(async () => {
      link.dispatchEvent(new dom.window.Event('pointerout', { bubbles: true }))
      tooltip.dispatchEvent(new dom.window.Event('pointerover', { bubbles: true }))
      vi.advanceTimersByTime(200)
    })
    expect(tooltip.hidden).toBe(false)

    // Focusing link opens tooltip; Escape dismisses without moving focus.
    await act(async () => { link.focus() })
    expect(tooltip.hidden).toBe(false)
    await act(async () => {
      document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(tooltip.hidden).toBe(true)
    expect(document.activeElement).toBe(link)
    await act(async () => root.unmount())
  })
})

describe('WidgetMetric sparkline text alternative', () => {
  it('summarizes start, end, min, max, and direction for rising, falling, and flat trends', () => {
    expect(metricTrendSummary([10, 30, 5, 40], '', t)).toBe('Trend: rising, from 10 to 40, range 5 to 40')
    expect(metricTrendSummary([50, 60, 20], 'ms', t)).toBe('Trend: falling, from 50 ms to 20 ms, range 20 ms to 60 ms')
    expect(metricTrendSummary([15, 25, 15], '', t)).toBe('Trend: flat, from 15 to 15, range 15 to 25')
    // When start and end format to the same rounded display value, direction is flat rather than contradictory.
    expect(metricTrendSummary([1000.1, 1000.2], '', t)).toBe('Trend: flat, from 1,000 to 1,000, range 1,000 to 1,000')
  })
})

describe('FlowView accessibility controls and summaries', () => {
  const flowNode: ViewNode = {
    type: 'flow',
    id: 'pick',
    nodes: [
      { id: 'a', label: 'Alpha', detail: 'entry step', x: 0, y: 0, tone: 'accent' },
      { id: 'b', label: 'Beta', x: 200, y: 0 },
    ],
    edges: [{ id: 'e1', source: 'a', target: 'b', label: 'next' }],
  }

  it('includes .react-flow__node:focus-visible in the shared focus ring stylesheet', () => {
    expect(viewStyles).toContain('.dvui-root .react-flow__node:focus-visible')
  })

  it('exposes structured topology summary, viewport toolbar, connected edges, and editable node nudge buttons', async () => {
    const root = createRoot(document.getElementById('root')!)
    await act(async () => {
      root.render(<FlowView node={flowNode} lookup={() => 'a'} setInput={vi.fn()} t={t} />)
    })

    // Structured summary linked via aria-describedby only on ReactFlow (not duplicated on .dvui-flow-canvas)
    const canvas = document.querySelector('.dvui-flow-canvas')!
    expect(canvas.getAttribute('aria-describedby')).toBeNull()
    const rf = document.querySelector('[data-testid="rf"]')!
    const summaryId = rf.getAttribute('aria-describedby')!
    const summary = document.getElementById(summaryId)!
    expect(summary.classList.contains('dvui-sr-only')).toBe(true)
    expect(summary.textContent).toContain('2 nodes')
    expect(summary.textContent).toContain('Alpha')
    expect(summary.textContent).toContain('Beta')
    expect(summary.textContent).toContain('Alpha to Beta (next)')

    // Always-on zoom controls and ViewportControls toolbar
    expect(document.querySelector('[data-testid="controls"]')?.getAttribute('data-show-zoom')).toBe('true')
    const toolbar = document.querySelector('[role="toolbar"]')!
    expect(toolbar).not.toBeNull()
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Pan right"]')!.click() })
    expect(rfMock.setViewport).toHaveBeenCalledWith({ x: -80, y: 0, zoom: 1 })
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click() })
    expect(rfMock.zoomIn).toHaveBeenCalledTimes(1)
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!.click() })
    expect(rfMock.zoomOut).toHaveBeenCalledTimes(1)
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Reset view"]')!.click() })
    expect(rfMock.fitView).toHaveBeenCalledTimes(1)

    // Connected edges announced in selection region
    const selection = document.querySelector('.dvui-flow-selection')!
    expect(selection.textContent).toContain('Connected edges')
    expect(selection.textContent).toContain('Alpha → Beta (next)')

    // Editable node nudge buttons move selected node without dragging
    const moveRight = selection.querySelector<HTMLButtonElement>('[aria-label="Move Alpha right"]')!
    await act(async () => { moveRight.click() })
    const movedNodes = rfMock.props!.nodes as { id: string; position: { x: number; y: number } }[]
    expect(movedNodes.find(item => item.id === 'a')?.position.x).toBe(24)

    await act(async () => root.unmount())
  })

  it('localizes flowSummaryText in Chinese and shows overflow indicator when > 8 connected edges are selected', async () => {
    const zhT = createViewT((key, params) => {
      const raw = uiZh[key as keyof typeof uiZh] ?? key
      return raw.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    })
    const denseNode: ViewNode = {
      type: 'flow',
      id: 'dense',
      nodes: [
        { id: 'hub', label: '中心', x: 0, y: 0 },
        ...Array.from({ length: 10 }, (_, i) => ({ id: `n${i}`, label: `节点${i}`, x: 200, y: i * 40 })),
      ],
      edges: Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, source: 'hub', target: `n${i}` })),
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => {
      root.render(<FlowView node={denseNode} lookup={() => 'hub'} setInput={vi.fn()} t={zhT} />)
    })
    const rf = document.querySelector('[data-testid="rf"]')!
    const summary = document.getElementById(rf.getAttribute('aria-describedby')!)!
    expect(summary.textContent).toContain('节点关系图')
    expect(summary.textContent).toContain('11 个节点')
    expect(summary.textContent).toContain('其余 3 项')
    expect(summary.textContent).toContain('10 条连线')
    expect(summary.textContent).not.toMatch(/\b(nodes|groups|connections|more|to)\b/)

    const selection = document.querySelector('.dvui-flow-selection')!
    expect(selection.textContent).toContain('其余 2 项')
    await act(async () => root.unmount())
  })
})

describe('MathView accessibility controls, named handles, and live readout', () => {
  it('exposes text summary, ViewportControls when panZoom=true, labeled handles, coordinate steppers, and role=status readout', async () => {
    const setInput = vi.fn()
    const node: ViewNode = {
      type: 'math',
      id: 'plane',
      panZoom: true,
      domain: [-10, 10],
      range: [-10, 10],
      curves: [{ label: 'Parabola', expression: 'x * x' }],
      intervals: [{ from: -2, to: 2, label: 'Window' }],
      vectors: [{ from: [0, 0], to: [3, 4], label: 'v' }],
      mathPoints: [
        { id: 'p', label: 'Vertex', x: 1, y: 2 },
        { id: 'h', label: 'Slider', x: 0, y: 0, constrain: 'horizontal' },
      ],
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => {
      root.render(<MathView node={node} lookup={() => undefined} setInput={setInput} t={t} />)
    })

    // Structured summary linked via aria-describedby
    const plot = document.querySelector('.dvui-math-plot')!
    const summaryId = plot.getAttribute('aria-describedby')!
    const summary = document.getElementById(summaryId)!
    expect(summary.classList.contains('dvui-sr-only')).toBe(true)
    expect(summary.textContent).toContain('x from -10 to 10')
    expect(summary.textContent).toContain('Parabola')
    expect(summary.textContent).toContain('Window [-2, 2]')
    expect(summary.textContent).toContain('v (0, 0) to (3, 4)')
    expect(summary.textContent).toContain('Vertex at (1, 2)')

    // Movable handles receive accessible names from point.label without overriding role with "group"
    const handles = [...document.querySelectorAll('.mafs-movable-point')]
    expect(handles).toHaveLength(2)
    expect(handles[0]!.getAttribute('aria-label')).toContain('Vertex')
    expect(handles[1]!.getAttribute('aria-label')).toContain('Slider')
    expect(handles[0]!.getAttribute('role')).toBeNull()
    expect(handles[0]!.getAttribute('aria-roledescription')).toBe('movable point')

    // Readout is a polite status region
    const readout = document.querySelector('.dvui-math-readout')!
    expect(readout.getAttribute('role')).toBe('status')
    expect(readout.getAttribute('aria-live')).toBe('polite')

    // Single-pointer ViewportControls pan, zoom, and reset viewBox + Plot.OfX domain + interval Polygon
    const toolbar = document.querySelector('[role="toolbar"]')!
    expect(toolbar).not.toBeNull()
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Pan right"]')!.click() })
    expect(mafsMock.viewBox?.x).toEqual([-6, 14])
    expect(mafsMock.curveDomains.at(-1)).toEqual([-6, 14])
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Pan up"]')!.click() })
    expect(mafsMock.intervalPoints.at(-1)?.[0]?.[1]).toBe(-6)
    expect(mafsMock.intervalPoints.at(-1)?.[2]?.[1]).toBe(14)
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click() })
    expect(mafsMock.viewBox?.x?.[1]! - mafsMock.viewBox?.x?.[0]!).toBeCloseTo(16, 4)
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Reset view"]')!.click() })
    expect(mafsMock.viewBox?.x).toEqual([-10, 10])

    // Mafs gesture pan/zoom updates summary and serves as base for subsequent toolbar clicks
    const mafsSvg = document.querySelector<SVGSVGElement>('[data-testid="mafs"] > svg')!
    await act(async () => {
      // Simulate user dragging view to x ∈ [20, 40], y ∈ [-10, 10] (scaleX = 20, vbX = 400)
      mafsSvg.setAttribute('viewBox', '400 -160 400 320')
      await Promise.resolve()
    })
    expect(summary.textContent).toContain('x from 20 to 40')
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click() })
    expect(mafsMock.viewBox?.x).toEqual([22, 38])

    // Single-pointer coordinate steppers respect constrain and call setInput
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Reset view"]')!.click() })
    setInput.mockClear()
    await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Move Vertex right"]')!.click() })
    expect(setInput).toHaveBeenCalledWith('pX', 2)
    await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Move Vertex up"]')!.click() })
    expect(setInput).toHaveBeenCalledWith('pY', 3)
    expect(document.querySelector('[aria-label="Move Slider up"]')).toBeNull()
    expect(document.querySelector('[aria-label="Move Slider right"]')).not.toBeNull()

    await act(async () => root.unmount())
  })

  it('localizes mathSummaryText and movable point roledescription in Chinese', async () => {
    const zhT = createViewT((key, params) => {
      const raw = uiZh[key as keyof typeof uiZh] ?? key
      return raw.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
    })
    const node: ViewNode = {
      type: 'math',
      id: 'plane-zh',
      domain: [-5, 5],
      range: [-5, 5],
      curves: [{ expression: 'x' }],
      mathPoints: [{ id: 'p', label: '顶点', x: 1, y: 2 }],
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => {
      root.render(<MathView node={node} lookup={() => undefined} setInput={vi.fn()} t={zhT} />)
    })
    const plot = document.querySelector('.dvui-math-plot')!
    const summary = document.getElementById(plot.getAttribute('aria-describedby')!)!
    expect(summary.textContent).toContain('交互坐标平面')
    expect(summary.textContent).toContain('x 范围 -5 到 5')
    expect(summary.textContent).toContain('1 条曲线')
    expect(summary.textContent).toContain('顶点 位于 (1, 2)')
    expect(summary.textContent).not.toMatch(/\b(from|to|curves|points|at)\b/)

    const handle = document.querySelector('.mafs-movable-point')!
    expect(handle.getAttribute('aria-roledescription')).toBe('可移动点')
    await act(async () => root.unmount())
  })
})

describe('useThrottledValue leading window', () => {
  it('emits the first value change immediately after mount without waiting for intervalMs', async () => {
    vi.useFakeTimers()
    function Probe({ value }: { value: string }) {
      const throttled = useThrottledValue(value, 250)
      return <span data-testid="probe">{throttled}</span>
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => { root.render(<Probe value="0,0" />) })
    expect(document.querySelector('[data-testid="probe"]')?.textContent).toBe('0,0')

    // First change 20ms after mount must emit immediately (leading edge not consumed by mount).
    vi.advanceTimersByTime(20)
    await act(async () => { root.render(<Probe value="1,0" />) })
    expect(document.querySelector('[data-testid="probe"]')?.textContent).toBe('1,0')

    // Second change 20ms later is throttled until trailing edge.
    vi.advanceTimersByTime(20)
    await act(async () => { root.render(<Probe value="2,0" />) })
    expect(document.querySelector('[data-testid="probe"]')?.textContent).toBe('1,0')
    await act(async () => { vi.advanceTimersByTime(250) })
    expect(document.querySelector('[data-testid="probe"]')?.textContent).toBe('2,0')
    await act(async () => root.unmount())
  })
})

describe('PR #136 follow-up edge cases', () => {
  it('accumulates consecutive FlowView nudge clicks within the same render batch', async () => {
    const node: ViewNode = {
      type: 'flow',
      id: 'batch-nudge',
      nodes: [
        { id: 'a', label: 'Alpha', x: 0, y: 0 },
        { id: 'b', label: 'Beta', x: 200, y: 0 },
      ],
      edges: [{ from: 'a', to: 'b' }],
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => {
      root.render(<FlowView node={node} lookup={() => 'a'} setInput={vi.fn()} />)
    })
    const startX = (rfMock.props?.nodes as { id: string; position: { x: number; y: number } }[]).find(n => n.id === 'a')!.position.x
    const moveRight = document.querySelector<HTMLButtonElement>('[aria-label="Move Alpha right"]')!
    await act(async () => {
      moveRight.click()
      moveRight.click()
    })
    const endX = (rfMock.props?.nodes as { id: string; position: { x: number; y: number } }[]).find(n => n.id === 'a')!.position.x
    expect(endX).toBe(startX + 48)
    await act(async () => root.unmount())
  })

  it('keeps MathView zoom monotonic outside clamp bounds, preserves stepPoint precision, and announces viewport updates', async () => {
    const setInput = vi.fn()
    const wideNode: ViewNode = {
      type: 'math',
      id: 'wide',
      panZoom: true,
      domain: [-2000000, 2000000],
      range: [-0.005, 0.005],
      mathPoints: [{ id: 'p', label: 'P', x: 0, y: 0 }],
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => {
      root.render(<MathView node={wideNode} lookup={() => undefined} setInput={setInput} />)
    })
    const liveStatus = document.querySelector('.dvui-math-viewport-status')!
    expect(liveStatus).not.toBeNull()
    expect(liveStatus.getAttribute('role')).toBe('status')
    expect(liveStatus.getAttribute('aria-live')).toBe('polite')
    expect(liveStatus.textContent).toBe('')

    const toolbar = document.querySelector('[role="toolbar"]')!
    // Zooming out when x span (4e6) > MATH_MAX_SPAN (1e6) must not jump inward to 1e6
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!.click() })
    expect(mafsMock.viewBox?.x).toEqual([-2000000, 2000000])
    expect(liveStatus.textContent).toContain('x from -2000000 to 2000000')
    // Zooming in when y span (0.0125) < MATH_MIN_SPAN (0.05) must not jump outward to 0.05
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click() })
    expect(mafsMock.viewBox?.y?.[1]! - mafsMock.viewBox?.y?.[0]!).toBeLessThanOrEqual(0.0125 + 1e-9)
    await act(async () => root.unmount())

    // stepPoint at large coordinate with small step must advance rather than rounding back
    const preciseNode: ViewNode = {
      type: 'math',
      id: 'precise',
      domain: [100000, 100001],
      range: [-1, 1],
      mathPoints: [{ id: 'p', label: 'P', x: 100000, y: 0 }],
    }
    const root2 = createRoot(document.getElementById('root')!)
    await act(async () => {
      root2.render(<MathView node={preciseNode} lookup={() => undefined} setInput={setInput} />)
    })
    setInput.mockClear()
    await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Move P right"]')!.click() })
    expect(setInput).toHaveBeenCalledWith('pX', 100000.05)
    await act(async () => root2.unmount())
  })

  it('dismisses only the top-most tooltip on Escape, ignores composing/defaultPrevented, and re-opens on rapid re-hover', async () => {
    vi.useFakeTimers()
    const root = createRoot(document.getElementById('root')!)
    const view: ViewNode = {
      type: 'sources',
      id: 'refs',
      numbered: true,
      items: [
        { label: 'First', url: 'https://first.example.com/a' },
        { label: 'Second', url: 'https://second.example.com/b' },
      ],
    }
    await act(async () => {
      root.render(<WidgetCard view={view} t={key => key} labels={labels} localOnly />)
    })
    const links = [...document.querySelectorAll<HTMLAnchorElement>('.dvui-source')]
    const tip1 = document.getElementById(links[0]!.getAttribute('aria-describedby')!)!
    const tip2 = document.getElementById(links[1]!.getAttribute('aria-describedby')!)!

    // Duplicated title and domain inside tooltip are aria-hidden; URL remains exposed
    expect(tip1.querySelector('b')?.getAttribute('aria-hidden')).toBe('true')
    const tipSpans = [...tip1.querySelectorAll('span')]
    expect(tipSpans[0]?.getAttribute('aria-hidden')).toBe('true')
    expect(tipSpans[1]?.getAttribute('aria-hidden')).toBeNull()
    expect(tipSpans[1]?.textContent).toBe('https://first.example.com/a')

    // Open both tooltips (e.g. focus first, hover second)
    await act(async () => { links[0]!.focus() })
    await act(async () => { links[1]!.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true })) })
    expect(tip1.hidden).toBe(false)
    expect(tip2.hidden).toBe(false)

    // Composing or already-prevented Escape must not dismiss tooltips
    const prevented = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    prevented.preventDefault()
    await act(async () => { document.dispatchEvent(prevented) })
    expect(tip2.hidden).toBe(false)

    const composing = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true })
    await act(async () => { document.dispatchEvent(composing) })
    expect(tip2.hidden).toBe(false)

    // Single Escape dismisses only the top-most (second) tooltip and calls preventDefault()
    const esc1 = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => { document.dispatchEvent(esc1) })
    expect(esc1.defaultPrevented).toBe(true)
    expect(tip2.hidden).toBe(true)
    expect(tip1.hidden).toBe(false)

    // Rapid pointer leave + re-enter within 120ms after Escape re-opens the unfocused tooltip
    await act(async () => { links[1]!.dispatchEvent(new dom.window.MouseEvent('pointerout', { bubbles: true })) })
    vi.advanceTimersByTime(20)
    await act(async () => { links[1]!.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true })) })
    expect(tip2.hidden).toBe(false)

    await act(async () => root.unmount())
  })

  it('normalizes -0 in metricTrendSummary for tiny negative values', () => {
    const summary = metricTrendSummary([-0.001, 0.001], '')
    expect(summary).toBe('Trend: flat, from 0 to 0, range 0 to 0')
    expect(summary).not.toContain('-0')
  })

  it('accumulates batched MathView pan/zoom toolbar clicks and coordinate stepper clicks in the same render batch', async () => {
    const store = new Map<string, number>([['pX', 0], ['pY', 0]])
    const setInput = vi.fn((name: string, value: unknown) => {
      if (typeof value !== 'number') return
      if (Object.is(store.get(name), value)) return
      store.set(name, value)
    })
    const node: ViewNode = {
      type: 'math',
      id: 'batch-math',
      panZoom: true,
      domain: [-10, 10],
      range: [-10, 10],
      mathPoints: [{ id: 'p', label: 'P', x: 0, y: 0 }],
    }
    const root = createRoot(document.getElementById('root')!)
    await act(async () => {
      root.render(<MathView node={node} lookup={name => store.get(name)} setInput={setInput} />)
    })
    const toolbar = document.querySelector('[role="toolbar"]')!
    const panRight = toolbar.querySelector<HTMLButtonElement>('[aria-label="Pan right"]')!
    // Two consecutive Pan right clicks in the same batch: [-10, 10] -> [-6, 14] -> [-2, 18]
    await act(async () => {
      panRight.click()
      panRight.click()
    })
    expect(mafsMock.viewBox?.x).toEqual([-2, 18])
    expect(document.querySelector('.dvui-math-viewport-status')?.textContent).toBe('x from -2 to 18, y from -10 to 10')

    // Two consecutive stepper clicks in the same batch must advance twice (0 -> 1 -> 2, since span=20 -> step=1)
    setInput.mockClear()
    const moveRight = document.querySelector<HTMLButtonElement>('[aria-label="Move P right"]')!
    await act(async () => {
      moveRight.click()
      moveRight.click()
    })
    expect(setInput).toHaveBeenNthCalledWith(1, 'pX', 1)
    expect(setInput).toHaveBeenNthCalledWith(2, 'pX', 2)
    expect(store.get('pX')).toBe(2)
    await act(async () => root.unmount())
  })

  it('consumes Escape once across focused chart SVG, source tooltips, scatter selection, and ViewMenu', async () => {
    const root = createRoot(document.getElementById('root')!)
    const view: ViewNode = {
      type: 'stack',
      children: [
        {
          type: 'chart',
          id: 'bar1',
          kind: 'bar',
          caption: 'Revenue',
          categories: ['Q1', 'Q2'],
          series: [{ name: 'Sales', values: [10, 20] }],
        },
        {
          type: 'sources',
          id: 'refs1',
          numbered: true,
          items: [
            { label: 'Source A', url: 'https://a.example.com/doc' },
          ],
        },
      ],
    }
    await act(async () => {
      root.render(<WidgetCard view={view} t={key => key} labels={labels} localOnly />)
    })
    const svg = document.querySelector<SVGSVGElement>('.dvui-chart-svg')!
    const link = document.querySelector<HTMLAnchorElement>('.dvui-source')!
    const sourceTip = document.getElementById(link.getAttribute('aria-describedby')!)!

    // Focus chart SVG and press ArrowRight to open chart tooltip, then hover source link
    await act(async () => {
      svg.focus()
      svg.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('.dvui-chart-tip')).not.toBeNull()
    await act(async () => {
      link.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }))
    })
    expect(sourceTip.hidden).toBe(false)

    // Dispatch bubbling Escape directly on focused <svg>: must close ONLY top-most source tooltip
    const escFromSvg1 = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => { svg.dispatchEvent(escFromSvg1) })
    expect(escFromSvg1.defaultPrevented).toBe(true)
    expect(sourceTip.hidden).toBe(true)
    expect(document.querySelector('.dvui-chart-tip')).not.toBeNull()

    // Second Escape on <svg> closes the chart tooltip
    const escFromSvg2 = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => { svg.dispatchEvent(escFromSvg2) })
    expect(escFromSvg2.defaultPrevented).toBe(true)
    expect(document.querySelector('.dvui-chart-tip')).toBeNull()

    // Open ViewMenu, then hover source link: first Escape closes only source tooltip, second closes ViewMenu
    const moreBtn = document.querySelector<HTMLButtonElement>('.dvui-more')!
    await act(async () => { moreBtn.click() })
    expect(document.querySelector('.dvui-menu')).not.toBeNull()
    await act(async () => {
      link.dispatchEvent(new dom.window.MouseEvent('pointerout', { bubbles: true }))
      link.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }))
    })
    expect(sourceTip.hidden).toBe(false)

    await act(async () => {
      document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(sourceTip.hidden).toBe(true)
    expect(document.querySelector('.dvui-menu')).not.toBeNull()

    await act(async () => {
      document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(document.querySelector('.dvui-menu')).toBeNull()
    await act(async () => root.unmount())

    // Scatter chart with active selection (no chart tooltip) + hovered source tooltip
    const onValuesChange = vi.fn()
    const scatterView: ViewNode = {
      type: 'stack',
      children: [
        {
          type: 'chart',
          id: 'sc1',
          kind: 'scatter',
          caption: 'Points',
          xKey: 'x',
          yKey: 'y',
          colorKey: 'group',
          data: [
            { x: 1, y: 2, group: 'A' },
            { x: 3, y: 4, group: 'B' },
          ],
        },
        {
          type: 'sources',
          id: 'refs2',
          numbered: true,
          items: [{ label: 'Source B', url: 'https://b.example.com/doc' }],
        },
      ],
    }
    const root2 = createRoot(document.getElementById('root')!)
    await act(async () => {
      root2.render(<WidgetCard view={scatterView} values={{ sc1: ['A'] }} onValuesChange={onValuesChange} t={key => key} labels={labels} localOnly />)
    })
    const scatterSvg = document.querySelector<SVGSVGElement>('.dvui-chart-svg')!
    const scatterLink = document.querySelector<HTMLAnchorElement>('.dvui-source')!
    const scatterSourceTip = document.getElementById(scatterLink.getAttribute('aria-describedby')!)!
    await act(async () => {
      scatterSvg.focus()
      scatterLink.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }))
    })
    expect(scatterSourceTip.hidden).toBe(false)
    onValuesChange.mockClear()

    // First Escape on scatter <svg> closes only the hovered source tooltip without clearing selection
    const escScatter1 = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => { scatterSvg.dispatchEvent(escScatter1) })
    expect(escScatter1.defaultPrevented).toBe(true)
    expect(scatterSourceTip.hidden).toBe(true)
    expect(onValuesChange).not.toHaveBeenCalled()

    // Second Escape on scatter <svg> clears selection and calls preventDefault()
    const escScatter2 = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    await act(async () => { scatterSvg.dispatchEvent(escScatter2) })
    expect(escScatter2.defaultPrevented).toBe(true)
    expect(onValuesChange).toHaveBeenCalledWith(expect.objectContaining({ sc1: [] }))
    await act(async () => root2.unmount())
  })

  it('dismisses hovered tooltips from host inputs without swallowing Escape, respects dialogs, and arbitrates sibling document listeners', async () => {
    const hostOnKeyDown = vi.fn()
    const siblingDocEscape = vi.fn()
    const root = createRoot(document.getElementById('root')!)
    const view: ViewNode = {
      type: 'stack',
      children: [
        {
          type: 'chart',
          id: 'bar-sib',
          kind: 'bar',
          caption: 'Metric',
          categories: ['A', 'B'],
          series: [{ name: 'Val', values: [10, 20] }],
        },
        {
          type: 'sources',
          id: 'refs-host',
          numbered: true,
          items: [{ label: 'Ref 1', url: 'https://ref.example.com/1' }],
        },
      ],
    }
    let preventHostEscape = false
    await act(async () => {
      root.render(
        <div>
          <textarea
            data-testid="host-input"
            onKeyDown={event => {
              if (event.key === 'Escape') {
                hostOnKeyDown(event.defaultPrevented)
                if (preventHostEscape) event.preventDefault()
              }
            }}
          />
          <WidgetCard view={view} t={key => key} labels={labels} localOnly />
        </div>,
      )
    })
    document.addEventListener('keydown', siblingDocEscape)
    try {
      const textarea = document.querySelector<HTMLTextAreaElement>('[data-testid="host-input"]')!
      const link = document.querySelector<HTMLAnchorElement>('.dvui-source')!
      const tip = document.getElementById(link.getAttribute('aria-describedby')!)!
      const svg = document.querySelector<SVGSVGElement>('.dvui-chart-svg')!

      // Hover source link while focus stays in host textarea
      await act(async () => {
        textarea.focus()
        link.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }))
      })
      expect(tip.hidden).toBe(false)

      // Register sibling document and window listeners *after* the tooltip opens (and
      // useEscapeDismiss attaches handleUnscopedEscape) so any accidental
      // stopImmediatePropagation() or stopPropagation() in handleUnscopedEscape is caught.
      const laterSiblingDocEscape = vi.fn()
      const windowEscape = vi.fn()
      document.addEventListener('keydown', laterSiblingDocEscape)
      dom.window.addEventListener('keydown', windowEscape)
      try {
        // 1) Idle host textarea (does not preventDefault): Escape reaches textarea onKeyDown,
        // earlier/later sibling document listeners, and window untouched, AND dismisses the
        // hovered tooltip without moving focus (SC 1.4.13)
        const escInTextarea = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        await act(async () => { textarea.dispatchEvent(escInTextarea) })
        expect(hostOnKeyDown).toHaveBeenCalledWith(false)
        expect(siblingDocEscape).toHaveBeenCalledTimes(1)
        expect(laterSiblingDocEscape).toHaveBeenCalledTimes(1)
        expect(windowEscape).toHaveBeenCalledTimes(1)
        expect(escInTextarea.defaultPrevented).toBe(false)
        expect(tip.hidden).toBe(true)
        expect(document.activeElement).toBe(textarea)
      } finally {
        document.removeEventListener('keydown', laterSiblingDocEscape)
        dom.window.removeEventListener('keydown', windowEscape)
      }

      // Re-open hovered tooltip via pointer leave + re-enter
      await act(async () => {
        link.dispatchEvent(new dom.window.MouseEvent('pointerout', { bubbles: true }))
        link.dispatchEvent(new dom.window.MouseEvent('pointerover', { bubbles: true }))
      })
      expect(tip.hidden).toBe(false)

      // 2) Host textarea that handles Escape with preventDefault(): tooltip does not interfere
      preventHostEscape = true
      hostOnKeyDown.mockClear()
      const escHandledByHost = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      await act(async () => { textarea.dispatchEvent(escHandledByHost) })
      expect(hostOnKeyDown).toHaveBeenCalledWith(false)
      expect(escHandledByHost.defaultPrevented).toBe(true)
      expect(tip.hidden).toBe(false)
      preventHostEscape = false

      // 3) When a native <dialog open> is active and focus is on document.body, Escape is not swallowed
      const dialog = document.createElement('dialog')
      dialog.setAttribute('open', '')
      document.body.appendChild(dialog)
      textarea.blur()
      siblingDocEscape.mockClear()
      const escWithDialog = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      await act(async () => { document.body.dispatchEvent(escWithDialog) })
      expect(escWithDialog.defaultPrevented).toBe(false)
      expect(siblingDocEscape).toHaveBeenCalledTimes(1)
      expect(tip.hidden).toBe(false)
      dialog.remove()

      // 4) With nothing focused and no dialog/fullscreen, Escape dismisses the hovered tooltip (SC 1.4.13)
      // without preventing earlier/later sibling document or window listeners from running
      siblingDocEscape.mockClear()
      laterSiblingDocEscape.mockClear()
      windowEscape.mockClear()
      document.addEventListener('keydown', laterSiblingDocEscape)
      dom.window.addEventListener('keydown', windowEscape)
      try {
        const escUnfocused = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        await act(async () => { document.body.dispatchEvent(escUnfocused) })
        expect(tip.hidden).toBe(true)
        expect(escUnfocused.defaultPrevented).toBe(false)
        expect(siblingDocEscape).toHaveBeenCalledTimes(1)
        expect(laterSiblingDocEscape).toHaveBeenCalledTimes(1)
        expect(windowEscape).toHaveBeenCalledTimes(1)
      } finally {
        document.removeEventListener('keydown', laterSiblingDocEscape)
        dom.window.removeEventListener('keydown', windowEscape)
      }

      // 5) Earlier-registered sibling document bubble listener (like model-picker/model-route calling preventDefault)
      // and a listener ignoring defaultPrevented (like git-commit/quick-review) must neither preempt nor double-close
      // when Escape originates inside a focused Deep View card
      const earlierSiblingDismissed = vi.fn()
      const unguardedSiblingDismissed = vi.fn()
      const earlierSiblingPrevent = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          earlierSiblingDismissed()
        }
      }
      const unguardedSibling = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          unguardedSiblingDismissed()
        }
      }
      document.addEventListener('keydown', earlierSiblingPrevent)
      document.addEventListener('keydown', unguardedSibling)
      try {
        await act(async () => {
          svg.focus()
          svg.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
        })
        expect(document.querySelector('.dvui-chart-tip')).not.toBeNull()

        const escInDeepView = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        await act(async () => { svg.dispatchEvent(escInDeepView) })
        expect(escInDeepView.defaultPrevented).toBe(true)
        expect(document.querySelector('.dvui-chart-tip')).toBeNull()
        expect(earlierSiblingDismissed).not.toHaveBeenCalled()
        expect(unguardedSiblingDismissed).not.toHaveBeenCalled()
      } finally {
        document.removeEventListener('keydown', earlierSiblingPrevent)
        document.removeEventListener('keydown', unguardedSibling)
      }
    } finally {
      document.removeEventListener('keydown', siblingDocEscape)
      await act(async () => root.unmount())
    }
  })
})
