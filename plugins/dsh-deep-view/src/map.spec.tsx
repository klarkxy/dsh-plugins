import { act, useState } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_MAP_STYLE, MAP_ATTRIBUTION, MAP_ATTRIBUTION_URL, MAP_ROUTE_LAYER, MAP_ROUTE_SOURCE, MAP_STYLE_DARK, MAP_STYLE_LIGHT, MapView, mapData, mapStyleFor, routesToGeoJSON } from './map.tsx'
import { loadMapLibre } from './map-loader.ts'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

// A fake maplibre-gl: the map records its constructor options, listeners and
// style mutations; a marker keeps its element as a plain DOM node so marker
// clicks exercise the real <button> handler.
const fake = vi.hoisted(() => {
  const state = {
    maps: [] as any[],
    markers: [] as any[],
  }
  class FakeMarker {
    element: HTMLElement
    lngLat: unknown
    removed = false
    constructor(options: { element: HTMLElement }) {
      this.element = options.element
      state.markers.push(this)
    }
    setLngLat(lnglat: unknown) { this.lngLat = lnglat; return this }
    addTo() {
      // The real MapLibre Marker adds its element to the map container.
      // Mount it here too so the test clicks a reachable button, not a detached node.
      document.querySelector('.dvui-map-host')?.appendChild(this.element)
      this.element.classList.add('maplibregl-marker')
      return this
    }
    remove() { this.removed = true; this.element.remove(); return this }
  }
  class FakeNavigationControl {
    options: unknown
    constructor(options?: unknown) { this.options = options }
  }
  class FakeMap {
    options: Record<string, unknown>
    listeners = new Map<string, ((event: unknown) => void)[]>()
    sources = new Map<string, { spec: unknown; data: unknown[] }>()
    layers: unknown[] = []
    controls: unknown[] = []
    removed = false
    constructor(options: Record<string, unknown>) {
      this.options = options
      state.maps.push(this)
    }
    on(type: string, listener: (event: unknown) => void) {
      const list = this.listeners.get(type) ?? []
      list.push(listener)
      this.listeners.set(type, list)
      const sub = { unsubscribe: () => { this.listeners.set(type, (this.listeners.get(type) ?? []).filter(item => item !== listener)) } }
      return sub
    }
    off(type: string, listener: (event: unknown) => void) {
      this.listeners.set(type, (this.listeners.get(type) ?? []).filter(item => item !== listener))
      return this
    }
    fire(type: string, event: unknown = {}) { for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event) }
    addControl(control: unknown) { this.controls.push(control); return this }
    addSource(id: string, spec: unknown) { this.sources.set(id, { spec, data: [] }); return this }
    getSource(id: string) {
      const entry = this.sources.get(id)
      return entry === undefined ? undefined : { setData: (data: unknown) => { entry.data.push(data) } }
    }
    addLayer(layer: { id?: string }) { this.layers.push(layer); return this }
    getLayer(id: string) { return this.layers.find((layer: { id?: string }) => layer.id === id) }
    remove() { this.removed = true }
  }
  return { state, FakeMap, FakeMarker, FakeNavigationControl, release: vi.fn() }
})
vi.mock('./map-loader.ts', () => ({
  loadMapLibre: vi.fn(async () => ({
    acquireMap: () => fake.release,
    mapLibrary: () => ({ Map: fake.FakeMap, Marker: fake.FakeMarker, NavigationControl: fake.FakeNavigationControl }),
  })),
}))

let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => { createRoot = (await import('react-dom/client')).createRoot })
afterEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  fake.release.mockClear()
  fake.state.maps.length = 0
  fake.state.markers.length = 0
})

const t = (key: string) => key
const locations = [
  { id: 'a', label: 'Alpha', detail: 'first', coordinates: [116.39, 39.9] as [number, number] },
  { id: 'b', label: 'Beta', coordinates: [121.47, 31.23] as [number, number] },
]
const routes = [{ label: 'leg', coordinates: [[116.39, 39.9], [121.47, 31.23]] as [number, number][] }]
const mapNode = (extra: Record<string, unknown> = {}) => ({ type: 'map' as const, id: 'place', locations, routes, ...extra })
const tParams = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
type RenderOptions = { ask?: (element: { label: string; detail?: string; value?: string }) => void; t?: (key: string, params?: Record<string, unknown>) => string }
const render = async (props: Record<string, unknown>, options: RenderOptions = {}) => {
  const root = createRoot(document.getElementById('root')!)
  const setInput = vi.fn()
  const values: Record<string, unknown> = {}
  // setInput must re-render with the new scope value, like WidgetView's
  // useState does; a bare object read would leave aria-pressed stale.
  const Harness = () => {
    const [scope, setScope] = useState<Record<string, unknown>>({})
    return <MapView
      node={props.node as never}
      editable={props.editable !== false}
      lookup={(name: string) => scope[name]}
      setInput={(id, value) => { values[id] = value; setInput(id, value); setScope(before => ({ ...before, [id]: value })) }}
      t={options.t ?? t}
      ask={options.ask}
    />
  }
  await act(async () => root.render(<Harness />))
  // MapLibre arrives through a dynamic import; give it a macrotask to land.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  return { root, setInput, values }
}
const latestMap = () => fake.state.maps.at(-1)!

describe('map helpers', () => {
  it('routesToGeoJSON builds a controlled FeatureCollection', () => {
    const geo = routesToGeoJSON(routes)
    expect(geo.type).toBe('FeatureCollection')
    expect(geo.features).toHaveLength(1)
    expect(geo.features[0].geometry).toEqual({ type: 'LineString', coordinates: [[116.39, 39.9], [121.47, 31.23]] })
    expect(geo.features[0].properties.label).toBe('leg')
  })
  it('picks the OpenFreeMap style for the theme', () => {
    expect(mapStyleFor('light')).toBe(MAP_STYLE_LIGHT)
    expect(mapStyleFor('dark')).toBe(MAP_STYLE_DARK)
    expect(MAP_STYLE_LIGHT).toContain('tiles.openfreemap.org')
    expect(MAP_STYLE_DARK).toContain('tiles.openfreemap.org')
    expect(DEFAULT_MAP_STYLE).toBe(MAP_STYLE_LIGHT)
  })
  it('mapData filters malformed entries and derives a sane default camera', () => {
    const data = mapData({ locations: [...locations, { id: 'x', label: 'bad', coordinates: ['x', 1] }, { id: '', label: 'empty' }], routes })
    expect(data.locations).toHaveLength(2)
    expect(data.center).toEqual(locations[0].coordinates)
    const bare = mapData({})
    expect(bare.locations).toEqual([])
    expect(bare.center).toBeUndefined()
    const clamped = mapData({ zoom: 99 })
    expect(clamped.zoom).toBe(22)
  })
})

describe('MapView', () => {
  it('creates the map with the fixed default style and never a model-supplied URL', async () => {
    const { root } = await render({ node: mapNode({ style: 'https://evil.example/style.json', center: [1, 2], zoom: 9 }) })
    const map = latestMap()
    expect(map.options.style).toBe(DEFAULT_MAP_STYLE)
    expect(map.options.center).toEqual([1, 2])
    expect(map.options.zoom).toBe(9)
    await act(async () => root.unmount())
  })

  it('follows a dark host theme and always shows the OpenStreetMap attribution', async () => {
    const original = dom.window.matchMedia
    ;(dom.window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({
      matches: query.includes('dark'), addEventListener: () => {}, removeEventListener: () => {},
    })
    try {
      const { root } = await render({ node: mapNode() })
      const map = latestMap()
      expect(map.options.style).toBe(MAP_STYLE_DARK)
      expect(map.options.attributionControl).toMatchObject({ customAttribution: MAP_ATTRIBUTION })
      const attribution = document.querySelector('.dvui-map-attribution')
      expect(attribution?.textContent).toContain('OpenStreetMap')
      expect(attribution?.querySelector('a')?.getAttribute('href')).toBe(MAP_ATTRIBUTION_URL)
      await act(async () => root.unmount())
    } finally {
      ;(dom.window as unknown as { matchMedia: unknown }).matchMedia = original
    }
  })

  it('keeps the light basemap and the attribution when the map cannot load', async () => {
    const { root } = await render({ node: mapNode() })
    const map = latestMap()
    expect(map.options.style).toBe(DEFAULT_MAP_STYLE)
    await act(async () => map.fire('error', { error: new Error('style failed') }))
    expect(document.querySelector('.dvui-map-notice')).toBeTruthy()
    expect(document.querySelector('.dvui-map-locations')).toBeTruthy()
    expect(document.querySelector('.dvui-map-attribution')?.textContent).toContain('OpenStreetMap')
    await act(async () => root.unmount())
  })

  it('selects a location from the marker button and toggles it off', async () => {
    const { root, setInput, values } = await render({ node: mapNode() })
    const pins = await vi.waitFor(() => {
      const found = [...document.querySelectorAll<HTMLButtonElement>('.dvui-map-pin')]
      if (found.length !== 2) throw new Error('Markers are not mounted yet')
      return found
    }, { timeout: 1000, interval: 10 })
    expect(pins).toHaveLength(2)
    expect(pins[0].getAttribute('aria-pressed')).toBe('false')
    await act(async () => pins[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect(setInput).toHaveBeenCalledWith('place', 'a')
    expect(values.place).toBe('a')
    expect(pins[0].getAttribute('aria-pressed')).toBe('true')
    expect(document.body.textContent).toContain('first')
    await act(async () => pins[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect(setInput).toHaveBeenLastCalledWith('place', '')
    await act(async () => root.unmount())
  })

  it('selects from the accessible location list with no map interaction', async () => {
    const { root, setInput } = await render({ node: mapNode() })
    const list = document.querySelector('.dvui-map-locations')!
    const beta = [...list.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Beta')!
    await act(async () => beta.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect(setInput).toHaveBeenCalledWith('place', 'b')
    expect(beta.getAttribute('aria-pressed')).toBe('true')
    await act(async () => root.unmount())
  })

  it('adds a controlled geojson source and line layer after load', async () => {
    const { root } = await render({ node: mapNode() })
    const map = latestMap()
    expect(map.sources.has(MAP_ROUTE_SOURCE)).toBe(false)
    await act(async () => map.fire('load'))
    expect(map.sources.has(MAP_ROUTE_SOURCE)).toBe(true)
    const spec = map.sources.get(MAP_ROUTE_SOURCE)!.spec as { type: string; data: ReturnType<typeof routesToGeoJSON> }
    expect(spec.type).toBe('geojson')
    expect(spec.data.features[0].geometry.type).toBe('LineString')
    const layer = map.layers[0] as { id: string; type: string; source: string; paint: { 'line-color': string } }
    expect(layer).toMatchObject({ id: MAP_ROUTE_LAYER, type: 'line', source: MAP_ROUTE_SOURCE })
    expect(map.controls).toHaveLength(1)
    // MapLibre rejects an unresolved CSS colour (a raw light-dark()/currentColor
    // string) and the layer never appears; the paint must be a resolved colour.
    expect(layer.paint['line-color']).toMatch(/^(#|rgb)/)
    expect(layer.paint['line-color']).not.toContain('light-dark')
    expect(layer.paint['line-color']).not.toBe('currentColor')
    await act(async () => root.unmount())
  })

  it('re-adds the route layer when the source exists but the layer is missing', async () => {
    const { root } = await render({ node: mapNode() })
    const map = latestMap()
    await act(async () => map.fire('load'))
    expect(map.getLayer(MAP_ROUTE_LAYER)).toBeTruthy()
    // The layer is gone (a rejected first add never retries on its own in
    // MapLibre) while the source stays; the next sync must restore the layer.
    map.layers.length = 0
    await act(async () => map.fire('load'))
    expect(map.getLayer(MAP_ROUTE_LAYER)).toBeTruthy()
    expect(map.layers.filter((layer: { id?: string }) => layer.id === MAP_ROUTE_LAYER)).toHaveLength(1)
    await act(async () => root.unmount())
  })

  it('shows an honest notice when the style fails, without blanking the card', async () => {
    const { root } = await render({ node: mapNode() })
    const map = latestMap()
    await act(async () => map.fire('error', { error: new Error('style failed') }))
    expect(document.body.textContent).toContain('Map failed to load.')
    expect(document.querySelector('.dvui-map-notice')).toBeTruthy()
    expect(document.querySelector('.dvui-map-locations')).toBeTruthy()
    expect(map.sources.has(MAP_ROUTE_SOURCE)).toBe(false)
    await act(async () => root.unmount())
  })

  it('keeps read-only local inspection and follow-ups when the map module is unavailable', async () => {
    vi.mocked(loadMapLibre).mockRejectedValueOnce(new Error('unavailable'))
    const ask = vi.fn()
    const { root, setInput } = await render({ node: mapNode(), editable: false }, { ask, t: tParams })
    expect(document.querySelector('.dvui-map-notice')).not.toBeNull()
    expect(fake.state.maps).toHaveLength(0)
    await act(async () => document.querySelector<HTMLButtonElement>('.dvui-map-location')!.click())
    await act(async () => document.querySelector<HTMLButtonElement>('.dvui-map-detail .dvui-ask')!.click())
    expect(ask).toHaveBeenCalledWith({ label: 'Alpha', detail: 'first' })
    expect(setInput).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })
  it('shows an honest notice when maplibre throws during construction', async () => {
    const boom = vi.spyOn(fake, 'FakeMap').mockImplementationOnce(() => { throw new Error('no webgl') })
    const { root } = await render({ node: mapNode() })
    await vi.waitFor(() => {
      if (!document.body.textContent?.includes('Map is unavailable in this environment.')) throw new Error('Waiting for the map failure notice')
    }, { timeout: 1000, interval: 10 })
    boom.mockRestore()
    expect(fake.release).toHaveBeenCalledTimes(1)
    await act(async () => root.unmount())
    expect(fake.release).toHaveBeenCalledTimes(1)
  })

  it('recovers when the map loads after an early error', async () => {
    const { root } = await render({ node: mapNode() })
    const map = latestMap()
    await act(async () => map.fire('error'))
    expect(document.querySelector('.dvui-map-notice')).not.toBeNull()
    await act(async () => map.fire('load'))
    expect(document.querySelector('.dvui-map-notice')).toBeNull()
    expect(map.getLayer(MAP_ROUTE_LAYER)).toBeTruthy()
    await act(async () => root.unmount())
  })

  it('removes markers, listeners and the map on unmount', async () => {
    const { root } = await render({ node: mapNode() })
    const map = latestMap()
    await act(async () => map.fire('load'))
    expect(map.listeners.get('error')!.length).toBeGreaterThan(0)
    const markers = fake.state.markers.slice()
    expect(markers).toHaveLength(2)
    await act(async () => root.unmount())
    expect(markers.every(marker => marker.removed)).toBe(true)
    expect(map.removed).toBe(true)
    expect(map.listeners.get('error')).toEqual([])
    expect(map.listeners.get('load')).toEqual([])
    expect(document.querySelector('.maplibregl-marker')).toBeNull()
  })

  it('rebuilds the basemap when the host theme changes without touching the system preference', async () => {
    vi.stubGlobal('MutationObserver', dom.window.MutationObserver)
    const { root } = await render({ node: mapNode() })
    expect(fake.state.maps).toHaveLength(1)
    await act(async () => {
      document.documentElement.setAttribute('data-theme', 'dark')
      await new Promise(resolve => setTimeout(resolve, 20))
    })
    expect(fake.state.maps.length).toBeGreaterThan(1)
    document.documentElement.removeAttribute('data-theme')
    await act(async () => root.unmount())
  })

  it('keeps the map while the host rewrites the same card scheme, and rebuilds on a real change', async () => {
    vi.stubGlobal('MutationObserver', dom.window.MutationObserver)
    // The host tags the card root with `data-dvui-scheme`, so the mount
    // container plays the card here and the map watches it.
    const card = document.getElementById('root')!
    card.classList.add('dvui-root')
    card.setAttribute('data-dvui-scheme', 'light')
    const { root } = await render({ node: mapNode() })
    expect(fake.state.maps).toHaveLength(1)
    // The host rewrites the attribute on every card render; a write that
    // leaves the value alone must not tear the map down again.
    for (let write = 0; write < 5; write += 1) {
      await act(async () => {
        card.setAttribute('data-dvui-scheme', 'light')
        await new Promise(resolve => setTimeout(resolve, 20))
      })
    }
    expect(fake.state.maps).toHaveLength(1)
    await act(async () => {
      card.setAttribute('data-dvui-scheme', 'dark')
      await new Promise(resolve => setTimeout(resolve, 20))
    })
    expect(fake.state.maps.length).toBeGreaterThan(1)
    await act(async () => root.unmount())
  })

  it('ignores unrelated class or style mutations on documentElement without rebuilding the map', async () => {
    vi.stubGlobal('MutationObserver', dom.window.MutationObserver)
    const { root } = await render({ node: mapNode() })
    expect(fake.state.maps).toHaveLength(1)
    await act(async () => {
      document.documentElement.classList.add('modal-open')
      document.documentElement.style.setProperty('--unrelated', '1')
      await new Promise(resolve => setTimeout(resolve, 20))
    })
    expect(fake.state.maps).toHaveLength(1)
    document.documentElement.classList.remove('modal-open')
    document.documentElement.style.removeProperty('--unrelated')
    await act(async () => root.unmount())
  })
})

describe('map element follow-ups', () => {
  it('offers one follow-up in the selected detail only', async () => {
    const ask = vi.fn()
    const { root, setInput } = await render({ node: mapNode() }, { ask, t: tParams })
    expect(document.querySelector('.dvui-map-locations .dvui-ask')).toBeNull()
    expect(setInput).not.toHaveBeenCalled()
    const alpha = [...document.querySelectorAll<HTMLButtonElement>('.dvui-map-location')].find(button => button.textContent === 'Alpha')!
    await act(async () => alpha.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
    expect(setInput).toHaveBeenCalledWith('place', 'a')
    const panel = document.querySelector('.dvui-map-detail .dvui-ask') as HTMLButtonElement
    expect(panel.getAttribute('aria-label')).toBe('Ask about Alpha')
    // The live detail stays a status region; the button sits beside it.
    expect(document.querySelector('.dvui-map-detail [role=status] .dvui-ask')).toBeNull()
    await act(async () => panel.click())
    expect(ask).toHaveBeenLastCalledWith({ label: 'Alpha', detail: 'first' })
    await act(async () => root.unmount())
  })

  it('renders no ask entry when the surface has no handler', async () => {
    const { root } = await render({ node: mapNode() })
    expect(document.querySelectorAll('.dvui-ask')).toHaveLength(0)
    await act(async () => root.unmount())
  })
})
