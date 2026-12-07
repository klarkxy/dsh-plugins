// Canvas and SVG renderers (MapLibre, Vega) cannot resolve CSS custom
// properties or light-dark(): hand them a colour the browser has already
// computed. The probe inherits the card's scoped palette because it is
// appended inside `element`, and it is removed before any paint.
export function resolveCssColor(element: Element | null | undefined, token: string, fallback: string): string {
  try {
    if (element == null || typeof document === 'undefined' || typeof getComputedStyle !== 'function' || !/^--[a-zA-Z0-9_-]+$/.test(token)) return fallback
    const probe = document.createElement('span')
    probe.style.visibility = 'hidden'
    probe.style.color = `var(${token})`
    element.appendChild(probe)
    try {
      const color = getComputedStyle(probe).color.trim()
      return /^(rgb|rgba|#)/.test(color) ? color : fallback
    } finally {
      probe.remove()
    }
  } catch {
    return fallback
  }
}
