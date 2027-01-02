type MapRuntime = typeof import('./map-runtime.ts')
declare const __DEEP_VIEW_CHUNKS__: boolean
// The browser factory receives the package-local require from DSH.
// The standalone widget export runs under an ordinary ESM loader instead.
declare const dshRequire: { async(path: './client.map.js'): Promise<MapRuntime> }

export async function loadMapLibre(): Promise<MapRuntime> {
  if (typeof __DEEP_VIEW_CHUNKS__ !== 'undefined' && __DEEP_VIEW_CHUNKS__) {
    return dshRequire.async('./client.map.js')
  }
  return import('./map-runtime.ts')
}
