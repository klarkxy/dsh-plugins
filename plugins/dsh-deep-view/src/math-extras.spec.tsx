import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkShownView } from './core/index.js'
import type { ViewNode } from './contracts.ts'

const mock = vi.hoisted(() => ({
  movables: 0,
  parametrics: [] as { t?: [number, number]; at(t: number): [number, number] }[],
  mafs: undefined as { pan?: boolean; zoom?: boolean } | undefined,
  intervals: [] as string[],
  vectors: [] as { tail: string; tip: string }[],
}))
vi.mock('mafs', async () => {
  const React = await vi.importActual<typeof import('react')>('react')
  return {
    Mafs: (props: { children?: React.ReactNode; pan?: boolean; zoom?: boolean }) => {
      mock.mafs = { pan: props.pan, zoom: props.zoom }
      return <div data-testid="mafs">{props.children}</div>
    },
    Coordinates: { Cartesian: () => <g data-testid="cartesian" /> },
    Plot: {
      OfX: () => <path data-testid="curve" />,
      Parametric: (props: { xy(t: number): [number, number]; t?: [number, number] }) => {
        mock.parametrics.push({ t: props.t, at: t => props.xy(t) })
        return <path data-testid="parametric" />
      },
    },
    Point: () => <circle data-testid="static-point" />,
    Polygon: (props: { points: [number, number][] }) => {
      mock.intervals.push(JSON.stringify(props.points))
      return <polygon data-testid="interval" />
    },
    Vector: (props: { tail: [number, number]; tip: [number, number] }) => {
      mock.vectors.push({ tail: JSON.stringify(props.tail), tip: JSON.stringify(props.tip) })
      return <line data-testid="vector" />
    },
    Text: (props: { children?: React.ReactNode }) => <text>{props.children}</text>,
    useMovablePoint: (initial: [number, number]) => {
      const [point, setPoint] = React.useState(initial)
      React.useMemo(() => { mock.movables += 1 }, [])
      return { x: point[0], y: point[1], point, setPoint, element: <circle data-testid="movable" /> }
    },
  }
})

let createRoot: typeof import('react-dom/client').createRoot
let MathView: typeof import('./math.tsx').MathView
let compileCurves: typeof import('./math.tsx').compileCurves
let sampleParametric: typeof import('./math.tsx').sampleParametric
let DEFAULT_PARAMETER: typeof import('./math.tsx').DEFAULT_PARAMETER
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  ;({ MathView, compileCurves, sampleParametric, DEFAULT_PARAMETER } = await import('./math.tsx'))
})
beforeEach(() => { mock.movables = 0; mock.parametrics.length = 0; mock.intervals.length = 0; mock.vectors.length = 0; mock.mafs = undefined })
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const t = (key: string) => key
const lookup = () => undefined
const accepted = (view: unknown) => !('error' in checkShownView(undefined, view))
const points = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `p${index}`, x: index, y: index }))

async function render(node: Record<string, unknown>) {
  const root = createRoot(document.getElementById('root')!)
  await act(async () => { root.render(<MathView node={node as unknown as ViewNode} lookup={lookup} setInput={() => {}} t={t} />) })
  return root
}

describe('math upgrades', () => {
  it('accepts eight points and refuses nine', () => {
    expect(accepted({ type: 'math', id: 'plot', mathPoints: points(8) })).toBe(true)
    expect(accepted({ type: 'math', id: 'plot', mathPoints: points(9) })).toBe(false)
  })

  it('draws a parametric curve through its own parameter', async () => {
    const root = await render({ type: 'math', id: 'plot', mathPoints: points(1),
      curves: [{ label: 'Circle', parametric: { x: 'cos(t)', y: 'sin(t)', t: [0, 6.283185307179586] } }] })
    expect(mock.parametrics).toHaveLength(1)
    expect(mock.parametrics[0]!.t).toEqual([0, 6.283185307179586])
    const start = mock.parametrics[0]!.at(0)
    expect(start[0]).toBeCloseTo(1, 6)
    expect(start[1]).toBeCloseTo(0, 6)
    await act(async () => root.unmount())
  })

  it('compiles a parametric curve with the default interval', () => {
    const [curve] = compileCurves([{ parametric: { x: 'cos(t)', y: 'sin(t)' } }])
    expect(curve!.parametric?.t).toEqual(DEFAULT_PARAMETER)
    expect(sampleParametric(curve!, lookup, 8).length).toBe(8)
  })

  it('turns pan and zoom on only when the card asks for it', async () => {
    const plain = await render({ type: 'math', id: 'plot', mathPoints: points(1) })
    expect(mock.mafs).toEqual({ pan: false, zoom: false })
    await act(async () => plain.unmount())
    const movable = await render({ type: 'math', id: 'plot', mathPoints: points(1), panZoom: true })
    expect(mock.mafs).toEqual({ pan: true, zoom: true })
    await act(async () => movable.unmount())
  })

  it('draws the declared vectors and shaded intervals', async () => {
    const root = await render({ type: 'math', id: 'plot', mathPoints: points(1), domain: [-5, 5], range: [-4, 4],
      vectors: [{ from: [0, 0], to: [2, 1] }], intervals: [{ from: -1, to: 1 }] })
    expect(mock.vectors).toEqual([{ tail: '[0,0]', tip: '[2,1]' }])
    expect(mock.intervals).toEqual([JSON.stringify([[-1, -4], [1, -4], [1, 4], [-1, 4]])] )
    await act(async () => root.unmount())
  })

  it('labels a vector and an interval when they declare one', async () => {
    const root = await render({ type: 'math', id: 'plot', mathPoints: points(1), domain: [-5, 5], range: [-4, 4],
      vectors: [{ from: [0, 0], to: [2, 1], label: 'v' }], intervals: [{ from: -1, to: 1, label: '解集' }] })
    const labels = [...document.querySelectorAll('text')].map(item => item.textContent)
    expect(labels).toContain('v')
    expect(labels).toContain('解集')
    await act(async () => root.unmount())
  })

  it('leaves an unlabelled vector and interval without text', async () => {
    const root = await render({ type: 'math', id: 'plot', mathPoints: points(1), domain: [-5, 5], range: [-4, 4],
      vectors: [{ from: [0, 0], to: [2, 1] }], intervals: [{ from: -1, to: 1 }] })
    expect(document.querySelectorAll('text')).toHaveLength(0)
    await act(async () => root.unmount())
  })

  it('rejects the mistakes a model makes', () => {
    for (const view of [
      { type: 'math', id: 'plot', mathPoints: points(1), curves: [{ expression: 'x', parametric: { x: 't', y: 't' } }] },
      { type: 'math', id: 'plot', mathPoints: points(1), curves: [{}] },
      { type: 'math', id: 'plot', mathPoints: points(1), curves: [{ parametric: { x: 't' } }] },
      { type: 'math', id: 'plot', mathPoints: points(1), curves: [{ parametric: { x: 't', y: 't', t: [1, 1] } }] },
      { type: 'math', id: 'plot', mathPoints: points(1), curves: [{ parametric: { x: 't', y: 'u' } }] },
      { type: 'math', id: 'plot', mathPoints: points(1), vectors: [{ from: [0, 0], to: 'x' }] },
      { type: 'math', id: 'plot', mathPoints: points(1), intervals: [{ from: 1, to: 1 }] },
      { type: 'math', id: 'plot', mathPoints: points(1), vectors: Array.from({ length: 9 }, () => ({ from: [0, 0], to: [1, 1] })) },
      { type: 'math', id: 'plot', mathPoints: points(1), panZoom: 'yes' },
    ]) expect(accepted(view), JSON.stringify(view).slice(0, 70)).toBe(false)
  })
})
