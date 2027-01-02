import * as maplibre from 'maplibre-gl'
import { mapWorkerSource } from './map-worker.generated.ts'
import { vendorCss } from './vendor-css.generated.ts'

let workerUrl: string | undefined
let users = 0
let sheet: HTMLStyleElement | undefined

// Share the scoped stylesheet and worker across open maps, including during
// theme changes. Dispose them when the last map unmounts or the plugin reloads.
export function acquireMap() {
  if (!sheet) {
    sheet = document.createElement('style')
    sheet.dataset.plugin = '@klarkxy/dsh-deep-view'
    sheet.textContent = vendorCss
    document.head.prepend(sheet)
  }
  users++
  return () => {
    if (--users) return
    sheet?.remove()
    sheet = undefined
    if (workerUrl) URL.revokeObjectURL(workerUrl)
    workerUrl = undefined
  }
}

export function mapLibrary() {
  if (!workerUrl) {
    workerUrl = URL.createObjectURL(new Blob([mapWorkerSource], { type: 'text/javascript' }))
    maplibre.setWorkerUrl(workerUrl)
  }
  return maplibre
}
