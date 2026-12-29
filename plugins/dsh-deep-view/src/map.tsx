// Map node for deep-view: one MapLibre canvas plus an always-rendered,
// accessible location list. The style URL is a fixed trusted default — the
// model never supplies URLs, tile servers or arbitrary network data, only
// id/label/coordinate pairs. Locations are real <button> markers so selection
// works without WebGL or a pointer; routes are a controlled GeoJSON source
// + line layer managed by this component. maplibre-gl is imported lazily in
// an effect so module load, WebGL or style failures degrade to an honest
// notice instead of a blank card. The stylesheet for .dvui-map* classes is
// injected by the view's owner styles; no CSS is imported here.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { MapLocation, MapRoute } from './contracts.ts'
import type { RichNodeProps } from './rich-types.ts'
import { resolveCssColors } from './css-color.ts'
import { AskButton } from './ask.tsx'
import { english, useDvuiColorScheme } from './ui.tsx'

// The only basemaps this component will ever request: the public OpenFreeMap
// styles, one per theme. They are constants so the model cannot smuggle a
// style URL, api key or third-party endpoint through a node property;
// `MapView` does not read `node.style` at all.
export const MAP_STYLE_LIGHT = 'https://tiles.openfreemap.org/styles/liberty'
export const MAP_STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark'
/** The light basemap, kept as the default for existing callers. */
export const DEFAULT_MAP_STYLE = MAP_STYLE_LIGHT
/** OpenFreeMap serves OpenStreetMap data (ODbL), so the attribution is always shown. */
export const MAP_ATTRIBUTION = '© OpenStreetMap contributors'
export const MAP_ATTRIBUTION_URL = 'https://www.openstreetmap.org/copyright'

export function mapStyleFor(scheme: 'light' | 'dark'): string {
  return scheme === 'dark' ? MAP_STYLE_DARK : MAP_STYLE_LIGHT
}

/** The card's own colour scheme, so the basemap follows the host theme. */
export function mapColorScheme(element?: HTMLElement | null): 'light' | 'dark' {
  const cardScheme = element?.closest?.('.dvui-root')?.getAttribute('data-dvui-scheme')
  if (cardScheme === 'dark' || cardScheme === 'light') return cardScheme
  if (typeof window === 'undefined') return 'light'
  try {
    const probe = element ?? (typeof document === 'undefined' ? null : document.documentElement)
    const declared = probe === null ? '' : String(getComputedStyle(probe).colorScheme ?? '')
    if (/\bdark\b/.test(declared)) return 'dark'
    if (/\blight\b/.test(declared)) return 'light'
  } catch { /* fall through */ }
  if (typeof document !== 'undefined') {
    const root = document.documentElement
    const hint = `${root.getAttribute('data-theme') ?? ''} ${root.getAttribute('data-color-scheme') ?? ''} ${root.className ?? ''}`.toLowerCase()
    if (/\bdark\b/.test(hint)) return 'dark'
    if (/\blight\b/.test(hint)) return 'light'
  }
  try { return window.matchMedia?.('(prefers-color-scheme: dark)').matches === true ? 'dark' : 'light' } catch { return 'light' }
}

export const MAP_ROUTE_SOURCE = 'dvui-map-routes'
export const MAP_ROUTE_LAYER = 'dvui-map-routes-line'

export type LngLat = [number, number]
export type MapData = {
  locations: MapLocation[]
  routes: MapRoute[]
  center: LngLat | undefined
  zoom: number
}
export type RouteGeoJSON = {
  type: 'FeatureCollection'
  features: { type: 'Feature'; geometry: { type: 'LineString'; coordinates: number[][] }; properties: { label: string } }[]
}
export type MapLike = {
  on(type: string, listener: (event: never) => void): { unsubscribe(): void }
  off(type: string, listener: (event: never) => void): unknown
  addControl(control: unknown, position?: string): unknown
  addSource(id: string, source: unknown): unknown
  addLayer(layer: unknown, beforeId?: string): unknown
  getSource(id: string): unknown
  resize?(): unknown
  getLayer?(id: string): unknown
  remove(): void
}
export type MarkerLike = { setLngLat(lnglat: LngLat): MarkerLike; addTo(map: MapLike): MarkerLike; remove(): void }
type MapLibreLike = {
  Map: new (options: Record<string, unknown>) => MapLike
  Marker: new (options: { element: HTMLElement }) => MarkerLike
  NavigationControl: new (options?: Record<string, unknown>) => unknown
}

const isLngLat = (value: unknown): value is LngLat =>
  Array.isArray(value) && value.length === 2 && value.every(part => typeof part === 'number' && Number.isFinite(part))
const isLocation = (value: unknown): value is MapLocation =>
  value !== null && typeof value === 'object'
  && typeof (value as MapLocation).id === 'string' && (value as MapLocation).id !== ''
  && typeof (value as MapLocation).label === 'string'
  && isLngLat((value as MapLocation).coordinates)

/** Everything the component needs from the node, defensively filtered.
 * A malformed coordinate or entry is dropped, never trusted or thrown on. */
export function mapData(node: { center?: unknown; zoom?: unknown; locations?: unknown; routes?: unknown }): MapData {
  const locations = (Array.isArray(node.locations) ? node.locations : []).filter(isLocation)
  const routes = (Array.isArray(node.routes) ? node.routes : []).filter((route): route is MapRoute =>
    route !== null && typeof route === 'object'
    && Array.isArray((route as MapRoute).coordinates) && (route as MapRoute).coordinates.length >= 2
    && (route as MapRoute).coordinates.every(isLngLat))
  const center = isLngLat(node.center) ? [node.center[0], node.center[1]] as LngLat
    : locations.length > 0 ? [locations[0].coordinates[0], locations[0].coordinates[1]] as LngLat
    : undefined
  const zoom = typeof node.zoom === 'number' && Number.isFinite(node.zoom)
    ? Math.max(0, Math.min(22, node.zoom))
    : locations.length <= 1 ? 4 : 3
  return { locations, routes, center, zoom }
}

/** Routes rendered as one FeatureCollection of LineStrings. `setData` is the
 * controlled update path: the component owns source and layer ids entirely. */
export function routesToGeoJSON(routes: MapRoute[]): RouteGeoJSON {
  return {
    type: 'FeatureCollection',
    features: routes.map(route => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: route.coordinates.map(pair => [pair[0], pair[1]]) },
      properties: { label: typeof route.label === 'string' ? route.label : '' },
    })),
  }
}

// Canvas paint cannot read CSS custom properties, so the route colour is
// resolved once from the card element where the scoped palette is defined.
const ROUTE_LINE_COLOR: readonly (readonly [string, string])[] = [['--dvui-accent-fg', '#2563eb']]
function lineColor(element?: HTMLElement | null): string {
  return resolveCssColors(element, ROUTE_LINE_COLOR)[0]!
}

import { loadMapLibre } from './map-loader.ts'

function webglAvailable(): boolean {
  if (typeof document === 'undefined' || typeof WebGLRenderingContext === 'undefined' && typeof WebGL2RenderingContext === 'undefined') return true
  try {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
    if (gl === null) return false
    ;(gl as WebGLRenderingContext).getExtension?.('WEBGL_lose_context')?.loseContext()
    return true
  } catch { return false }
}

export function MapView({ node, lookup, setInput, t = english, editable = true, ask }: RichNodeProps & { editable?: boolean }) {
  const id = typeof node.id === 'string' ? node.id : ''
  const data = useMemo(() => mapData(node), [node])
  const geo = useMemo(() => routesToGeoJSON(data.routes), [data.routes])
  // The view scope throws for a name the view never declared; a map without a
  // valid input id is read-only instead of crashing the card.
  const selected = (() => {
    try { return id !== '' ? lookup(id) : undefined } catch { return undefined }
  })()
  const [inspected, setInspected] = useState<string | null | undefined>()
  const bound = typeof selected === 'string' && selected !== '' ? selected : null
  useEffect(() => { setInspected(undefined) }, [bound, editable, id, data])
  const selectedId = editable && id ? bound : inspected === undefined ? bound : inspected
  const selectedLocation = data.locations.find(location => location.id === selectedId) ?? null
  const selectedRef = useRef(selectedId)
  selectedRef.current = selectedId

  const hostRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLike | null>(null)
  const markersRef = useRef<{ button: HTMLButtonElement; location: MapLocation; marker: MarkerLike }[]>([])
  const readyRef = useRef(false)
  const geoRef = useRef(geo)
  geoRef.current = geo
  const selectRef = useRef<(location: MapLocation) => void>(() => {})
  const [failure, setFailure] = useState<'init' | 'style' | null>(null)
  const failureRef = useRef<typeof failure>(null)
  failureRef.current = failure

  useEffect(() => { if (failure === null) mapRef.current?.resize?.() }, [failure])

  const choose = (location: MapLocation) => {
    const next = selectedId === location.id ? null : location.id
    if (!editable || !id) setInspected(next)
    else setInput(id, next ?? '')
  }
  selectRef.current = choose

  const syncRoutes = () => {
    const map = mapRef.current
    if (!map || !readyRef.current || failureRef.current !== null) return
    try {
      const source = map.getSource(MAP_ROUTE_SOURCE) as { setData?(data: unknown): void } | undefined
      if (source?.setData !== undefined) source.setData(geoRef.current)
      else map.addSource(MAP_ROUTE_SOURCE, { type: 'geojson', data: geoRef.current })
      // A rejected layer (MapLibre refuses an unresolved colour) never retries
      // on its own: re-add it whenever the source is there but the layer is not.
      if (map.getLayer?.(MAP_ROUTE_LAYER) == null) {
        map.addLayer({
          id: MAP_ROUTE_LAYER, type: 'line', source: MAP_ROUTE_SOURCE,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': lineColor(hostRef.current), 'line-width': 3, 'line-opacity': 0.85 },
        })
      }
    } catch { /* a source race must never break the card; the list below still works */ }
  }

  const docScheme = useDvuiColorScheme()
  const [cardThemeTick, setCardThemeTick] = useState(0)
  useEffect(() => {
    const card = hostRef.current?.closest?.('.dvui-root') ?? null
    if (card === null) return undefined
    let scheme = mapColorScheme(hostRef.current)
    const onChange = () => {
      const next = mapColorScheme(hostRef.current)
      if (next === scheme) return
      scheme = next
      setCardThemeTick(tick => tick + 1)
    }
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(onChange) : undefined
    observer?.observe(card, { attributes: true, attributeFilter: ['data-dvui-scheme', 'style'] })
    return () => { observer?.disconnect() }
  }, [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
    const subscriptions: { unsubscribe(): void }[] = []
    const markers: typeof markersRef.current = []
    let map: MapLike | null = null
    let release: (() => void) | undefined
    const cleanup = () => {
      if (cancelled) return
      cancelled = true
      readyRef.current = false
      for (const { marker } of markers) { try { marker.remove() } catch { /* noop */ } }
      markersRef.current = []
      for (const subscription of subscriptions) { try { subscription.unsubscribe() } catch { /* noop */ } }
      mapRef.current = null
      if (map) { try { map.remove() } catch { /* noop */ } }
      release?.()
    }
    setFailure(null)
    failureRef.current = null
    readyRef.current = false
    void (async () => {
      if (!webglAvailable()) { setFailure('init'); return }
      try {
        const runtime = await loadMapLibre()
        if (cancelled) return
        release = runtime.acquireMap()
        const lib = runtime.mapLibrary() as unknown as MapLibreLike
        map = new lib.Map({
          container: host,
          style: mapStyleFor(mapColorScheme(host)),
          ...(data.center !== undefined ? { center: data.center } : {}),
          zoom: data.zoom,
          attributionControl: { compact: true, customAttribution: MAP_ATTRIBUTION },
          locale: {
            'Map.Title': t('Map'),
            'Marker.Title': t('Map marker'),
            'NavigationControl.ZoomIn': t('Zoom in'),
            'NavigationControl.ZoomOut': t('Zoom out'),
            'NavigationControl.ResetBearing': t('Reset bearing to north'),
          },
        })
        mapRef.current = map
        subscriptions.push(
          // Before 'load' an error means the style (or WebGL) failed: the tiles
          // themselves cannot exist yet. After load, tile-level errors are
          // logged by the browser and must not blank a working map.
          map.on('error', () => { if (!cancelled && !readyRef.current) { failureRef.current = 'style'; setFailure('style') } }),
          map.on('load', () => {
            if (cancelled) return
            readyRef.current = true
            failureRef.current = null
            setFailure(null)
            try { map?.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right') } catch { /* controls are decoration */ }
            syncRoutes()
          }),
        )
        for (const location of data.locations) {
          const button = document.createElement('button')
          button.type = 'button'
          button.className = 'dvui-map-pin'
          button.setAttribute('aria-label', location.label)
          button.setAttribute('aria-pressed', location.id === selectedRef.current ? 'true' : 'false')
          button.setAttribute('title', location.label)
          button.addEventListener('click', event => { event.stopPropagation(); selectRef.current(location) })
          try {
            const marker = new lib.Marker({ element: button }).setLngLat([location.coordinates[0], location.coordinates[1]]).addTo(map)
            markers.push({ button, location, marker })
          } catch { /* a dead marker still leaves the list below */ }
        }
        markersRef.current = markers
      } catch {
        if (cancelled) return
        cleanup()
        setFailure('init')
      }
    })()
    return cleanup
  // Only data and theme changes rebuild the map. Selection stays in the view scope.
  }, [data, docScheme, cardThemeTick])

  // Keep route geometry and marker selection state in sync with the view
  // scope; both are idempotent on an unmounted or unready map.
  useEffect(() => { syncRoutes() }, [geo])
  useEffect(() => {
    for (const { button, location } of markersRef.current) {
      button.setAttribute('aria-pressed', location.id === selectedId ? 'true' : 'false')
    }
  }, [selectedId])

  return <div className="dvui-map">
    {node.label !== undefined ? <div className="dvui-input-label">{node.label}</div> : null}
    <div className="dvui-map-frame" data-unavailable={failure !== null || undefined}>
      <div ref={hostRef} className="dvui-map-host" />
      {failure !== null ? <div className="dvui-map-notice" role="status">
        <span>{t(failure === 'init' ? 'Map is unavailable in this environment.' : 'Map failed to load.')}</span>
        {data.locations.length > 0 ? <small>{t('You can still pick a location below.')}</small> : null}
      </div> : null}
    </div>
    {/* The attribution is a licence requirement, so it is literal text and stays visible even when the map fails. */}
    <div className="dvui-map-attribution"><a href={MAP_ATTRIBUTION_URL} target="_blank" rel="noopener noreferrer">{MAP_ATTRIBUTION}</a></div>
    {selectedLocation !== null ? <div className="dvui-map-detail">
      <span role="status">
        <span>{selectedLocation.label}</span>
        {typeof selectedLocation.detail === 'string' && selectedLocation.detail !== ''
          ? <span>{selectedLocation.detail}</span> : null}
      </span>
      <AskButton ask={ask} element={{ label: selectedLocation.label, detail: selectedLocation.detail }} t={t} />
    </div> : null}
    {data.locations.length > 0 ? <div className="dvui-map-locations" role="group" aria-label={t('Locations')}>
      {data.locations.map(location => (
        <button
          key={location.id} type="button" className="dvui-map-location"
          aria-pressed={location.id === selectedId}
          title={typeof location.detail === 'string' ? location.detail : undefined}
          onClick={() => choose(location)}
        >{location.label}</button>
      ))}
    </div> : null}
  </div>
}
