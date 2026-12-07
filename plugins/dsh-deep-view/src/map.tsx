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
import { resolveCssColor } from './css-color.ts'
import { AskButton } from './ask.tsx'
import { english } from './ui.tsx'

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
  if (typeof window === 'undefined') return 'light'
  try {
    const probe = element ?? (typeof document === 'undefined' ? null : document.documentElement)
    const declared = probe === null ? '' : String(getComputedStyle(probe).colorScheme ?? '')
    if (/\bdark\b/.test(declared)) return 'dark'
    if (/\blight\b/.test(declared)) return 'light'
  } catch { /* fall through to the media query */ }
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
function lineColor(element?: HTMLElement | null): string {
  return resolveCssColor(element, '--dvui-accent-fg', '#2563eb')
}

import { loadMapLibre } from './map-loader.ts'

function webglAvailable(): boolean {
  if (typeof document === 'undefined' || typeof WebGLRenderingContext === 'undefined' && typeof WebGL2RenderingContext === 'undefined') return true
  try {
    const canvas = document.createElement('canvas')
    return canvas.getContext('webgl2') !== null || canvas.getContext('webgl') !== null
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
  const selectedId = typeof selected === 'string' && selected !== '' ? selected : null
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

  const choose = (location: MapLocation) => {
    if (id === '' || !editable) return
    setInput(id, selectedId === location.id ? '' : location.id)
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

  // The basemap follows the host theme: rebuild the map when the scheme changes.
  // `.dvui-root` pins the card's colour scheme, so the host signals
  // `watchDvuiColorScheme` reads have to be watched as well as the system
  // preference — switching the theme inside the app never moves that preference.
  const [themeTick, setThemeTick] = useState(0)
  useEffect(() => {
    const root = typeof document === 'undefined' ? null : document.documentElement
    const card = hostRef.current?.closest?.('.dvui-root') ?? null
    // The host rewrites these attributes on every card render, so a write that
    // leaves a value where it was must not rebuild: every rebuild tears the
    // MapLibre map down and starts another one. Each watched value is
    // remembered and only a real move bumps the tick. `style` is watched on
    // both elements, so the key carries the source as well as the attribute.
    const sources = [
      { element: root, attributes: ['class', 'style', 'data-theme', 'data-color-scheme'] },
      { element: card, attributes: ['data-dvui-scheme', 'style'] },
    ]
    const watched: { key: string; element: Element | null; attribute: string }[] = []
    sources.forEach(({ element, attributes }, source) => {
      for (const attribute of attributes) watched.push({ key: `${source}:${attribute}`, element, attribute })
    })
    const read = (element: Element | null, attribute: string) => element?.getAttribute(attribute) ?? null
    const shown = new Map<string, string | null>()
    for (const { key, element, attribute } of watched) shown.set(key, read(element, attribute))
    const onChange = () => {
      let moved = false
      for (const { key, element, attribute } of watched) {
        const next = read(element, attribute)
        if (next === shown.get(key)) continue
        shown.set(key, next)
        moved = true
      }
      if (moved) setThemeTick(tick => tick + 1)
    }
    // The system preference is not an attribute the host rewrites, so a change
    // event there is always a real move.
    const onPreference = () => setThemeTick(tick => tick + 1)
    const query = typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-color-scheme: dark)')
    query?.addEventListener?.('change', onPreference)
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(onChange) : undefined
    if (root !== null) observer?.observe(root, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'] })
    if (card !== null) observer?.observe(card, { attributes: true, attributeFilter: ['data-dvui-scheme', 'style'] })
    return () => {
      query?.removeEventListener?.('change', onPreference)
      observer?.disconnect()
    }
  }, [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
    const subscriptions: { unsubscribe(): void }[] = []
    const markers: typeof markersRef.current = []
    let map: MapLike | null = null
    setFailure(null)
    failureRef.current = null
    readyRef.current = false
    void (async () => {
      let lib: MapLibreLike
      try {
        lib = await loadMapLibre()
      } catch {
        if (!cancelled) setFailure('init')
        return
      }
      if (cancelled) return
      if (!webglAvailable()) { if (!cancelled) setFailure('init'); return }
      try {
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
      } catch {
        if (!cancelled) setFailure('init')
        return
      }
      if (cancelled) { try { map.remove() } catch { /* noop */ } return }
      mapRef.current = map
      subscriptions.push(
        // Before 'load' an error means the style (or WebGL) failed: the tiles
        // themselves cannot exist yet. After load, tile-level errors are
        // logged by the browser and must not blank a working map.
        map.on('error', () => { if (!readyRef.current) { failureRef.current = 'style'; setFailure('style') } }),
        map.on('load', () => {
          readyRef.current = true
          try { map?.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right') } catch { /* controls are decoration */ }
          syncRoutes()
        }),
      )
      for (const location of data.locations) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'dvui-map-pin'
        button.disabled = !editable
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
    })()
    return () => {
      cancelled = true
      readyRef.current = false
      for (const { marker } of markers) { try { marker.remove() } catch { /* noop */ } }
      markersRef.current = []
      for (const subscription of subscriptions) { try { subscription.unsubscribe() } catch { /* noop */ } }
      mapRef.current = null
      if (map) { try { map.remove() } catch { /* noop */ } }
    }
  // Rebuild the map for a new model snapshot or a change in edit permission;
  // selection remains in the view scope and is restored by selectedRef.
  }, [data, editable, themeTick])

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
    <div className="dvui-map-frame">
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
      {data.locations.map(location => <span key={location.id} className="dvui-map-place">
        <button
          type="button" className="dvui-map-location"
          aria-pressed={location.id === selectedId}
          title={typeof location.detail === 'string' ? location.detail : undefined}
          disabled={!editable}
          onClick={() => choose(location)}
        >{location.label}</button>
        <AskButton ask={ask} element={{ label: location.label, detail: location.detail }} t={t} />
      </span>)}
    </div> : null}
  </div>
}
