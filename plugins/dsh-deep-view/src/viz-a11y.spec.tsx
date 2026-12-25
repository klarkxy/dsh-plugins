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
}))
vi.mock('mafs', async () => {
  const React = await vi.importActual<typeof import('react')>('react')
  return {
    Mafs: (props: { children?: React.ReactNode; viewBox?: { x?: [number, number]; y?: [number, number]; padding?: number } }) => {
      mafsMock.viewBox = props.viewBox
      return <div data-testid="mafs"><svg>{props.children}</svg></div>
    },
    Coordinates: { Cartesian: () => <g data-testid="cartesian" /> },
    Plot: {
      OfX: () => <path data-testid="curve" />,
      Parametric: () => <path data-testid="parametric" />,
    },
    Point: () => <circle data-testid="static-point" />,
    Polygon: () => <polygon data-testid="interval" />,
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
let MathView: typeof import('./math.tsx').MathView
let viewStyles: typeof import('./styles.ts').viewStyles

beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ WidgetChart } = await import('./chart.tsx'))
  ;({ WidgetCard, metricTrendSummary } = await import('./widget.tsx'))
  ;({ FlowView } = await import('./flow.tsx'))
  ;({ MathView } = await import('./math.tsx'))
  ;({ viewStyles } = await import('./styles.ts'))
})

beforeEach(() => {
  rfMock.props = undefined
  rfMock.viewport = { x: 0, y: 0, zoom: 1 }
  rfMock.setViewport.mockReset()
  rfMock.zoomIn.mockReset()
  rfMock.zoomOut.mockReset()
  rfMock.fitView.mockReset()
  mafsMock.viewBox = undefined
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
    const svg = document.querySelector('.dvui-chart-svg') as SVGSVGElement
    svg.focus()
    await act(async () => {
      svg.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    const tip = document.querySelector('.dvui-chart-tip')
    expect(tip).not.toBeNull()
    expect(tip?.getAttribute('role')).toBe('status')
    expect(tip?.getAttribute('aria-live')).toBe('polite')
    expect(svg.getAttribute('aria-describedby')).toBe(tip?.id)

    // Escape dismisses tooltip while focus stays on the chart trigger.
    await act(async () => {
      document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.querySelector('.dvui-chart-tip')).toBeNull()
    expect(document.activeElement).toBe(svg)
    await act(async () => root.unmount())
  })

  it('renders donut legend items as native buttons updating a role=status live region and supports Escape dismissal', async () => {
    const root = createRoot(document.getElementById('root')!)
    const node: ViewNode = {
      type: 'chart',
      kind: 'donut',
      categories: ['Alpha', 'Beta'],
      series: [{ values: [30, 70] }],
    }
    await act(async () => { root.render(<WidgetChart node={node} lookup={() => undefined} t={t} />) })
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.dvui-chart-legend-list button.dvui-chart-key')]
    expect(buttons).toHaveLength(2)
    expect(buttons[0]!.type).toBe('button')

    // Focusing a legend button activates the slice and updates role="status".
    await act(async () => { buttons[0]!.focus() })
    let tip = document.querySelector('.dvui-chart-tip')
    expect(tip).not.toBeNull()
    expect(tip?.getAttribute('role')).toBe('status')
    expect(tip?.textContent).toContain('Alpha')
    expect(tip?.textContent).toContain('30%')
    expect(buttons[0]!.getAttribute('aria-pressed')).toBe('true')

    // Clicking the second button switches the active slice.
    await act(async () => { buttons[1]!.click() })
    tip = document.querySelector('.dvui-chart-tip')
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

    // Structured summary linked via aria-describedby
    const canvas = document.querySelector('.dvui-flow-canvas')!
    const summaryId = canvas.getAttribute('aria-describedby')!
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

    // Movable handles receive accessible names from point.label
    const handles = [...document.querySelectorAll('.mafs-movable-point')]
    expect(handles).toHaveLength(2)
    expect(handles[0]!.getAttribute('aria-label')).toContain('Vertex')
    expect(handles[1]!.getAttribute('aria-label')).toContain('Slider')

    // Readout is a polite status region
    const readout = document.querySelector('.dvui-math-readout')!
    expect(readout.getAttribute('role')).toBe('status')
    expect(readout.getAttribute('aria-live')).toBe('polite')

    // Single-pointer ViewportControls pan, zoom, and reset viewBox
    const toolbar = document.querySelector('[role="toolbar"]')!
    expect(toolbar).not.toBeNull()
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Pan right"]')!.click() })
    expect(mafsMock.viewBox?.x).toEqual([-6, 14])
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click() })
    expect(mafsMock.viewBox?.x?.[1]! - mafsMock.viewBox?.x?.[0]!).toBeCloseTo(16, 4)
    await act(async () => { toolbar.querySelector<HTMLButtonElement>('[aria-label="Reset view"]')!.click() })
    expect(mafsMock.viewBox?.x).toEqual([-10, 10])

    // Single-pointer coordinate steppers respect constrain and call setInput
    setInput.mockClear()
    await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Move Vertex right"]')!.click() })
    expect(setInput).toHaveBeenCalledWith('pX', 2)
    await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Move Vertex up"]')!.click() })
    expect(setInput).toHaveBeenCalledWith('pY', 3)
    expect(document.querySelector('[aria-label="Move Slider up"]')).toBeNull()
    expect(document.querySelector('[aria-label="Move Slider right"]')).not.toBeNull()

    await act(async () => root.unmount())
  })
})
