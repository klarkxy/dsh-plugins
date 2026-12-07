import { useEffect, useId, useRef, useState } from 'react'
import type { ViewNode } from './contracts.ts'
import { english, type ViewT } from './ui.tsx'

/** The part of the Mermaid API this node uses. */
type MermaidApi = {
  initialize(config: Record<string, unknown>): void
  render(id: string, text: string): Promise<{ svg: string }>
}

/**
 * Draw a Mermaid diagram from the card's own `code`.
 *
 * Mermaid is a large runtime, so it is imported dynamically and only evaluated
 * when a card actually draws a diagram. The host requires one client module per
 * package, so the code ships inside that module rather than as a separate
 * request; what the dynamic import buys is that it is not evaluated until a
 * diagram is on screen. A source Mermaid cannot parse, or a runtime that fails
 * to load, stays inside this node and never takes the rest of the card down.
 */
/**
 * Mermaid draws into a temporary element it appends to the body, and leaves it
 * there when a render throws. Remove whatever an attempt may have left.
 */
function removeMermaidTemp(renderId: string): void {
  if (typeof document === 'undefined') return
  for (const candidate of [renderId, `d${renderId}`, `i${renderId}`]) {
    document.getElementById(candidate)?.remove()
  }
}

// Mermaid keeps global configuration state across initialize/render calls, so
// concurrent diagrams serialize through one module-level queue.
let mermaidQueue: Promise<void> = Promise.resolve()

function mermaidScheme(element: HTMLElement | null): 'light' | 'dark' {
  const tagged = element?.closest('.dvui-root')?.getAttribute('data-dvui-scheme')
  if (tagged === 'dark' || tagged === 'light') return tagged
  try {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches === true ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function MermaidView({ node, t = english }: { node: ViewNode; t?: ViewT }) {
  const code = typeof node.code === 'string' ? node.code : ''
  const box = useRef<HTMLDivElement>(null)
  const id = useId().replace(/:/g, '')
  const [state, setState] = useState<{ svg?: string; error?: string }>({})
  const attempt = useRef(0)
  // The host rewrites `data-dvui-scheme` on the card root when the theme
  // changes, and switching the theme inside the app never moves the system
  // preference, so both are watched: a diagram drawn once keeps the palette it
  // was first given and would otherwise stay dark on a light card.
  const [themeTick, setThemeTick] = useState(0)
  useEffect(() => {
    const card = box.current?.closest('.dvui-root') ?? null
    // Only redraw when the effective light/dark scheme actually changes.
    let shown = mermaidScheme(box.current)
    const onScheme = () => {
      const next = mermaidScheme(box.current)
      if (next === shown) return
      shown = next
      setThemeTick(tick => tick + 1)
    }
    const query = typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-color-scheme: dark)')
    query?.addEventListener?.('change', onScheme)
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(onScheme) : undefined
    if (card !== null) observer?.observe(card, { attributes: true, attributeFilter: ['data-dvui-scheme'] })
    return () => {
      query?.removeEventListener?.('change', onScheme)
      observer?.disconnect()
    }
  }, [])
  useEffect(() => {
    let cancelled = false
    setState({})
    // Every attempt draws under its own id: Mermaid removes the element a
    // render with the same id is still drawing into, so two renders in flight
    // would break each other and leave their debris in the body.
    attempt.current += 1
    const renderId = `dvui-mermaid-${id}-${attempt.current}`
    const run = async () => {
      try {
        const module = await import('mermaid')
        // A card that went away while the runtime loaded must not initialize or
        // draw into a node that is no longer on screen.
        if (cancelled) return
        const api = (module.default ?? module) as unknown as MermaidApi
        // Follow the host scheme the card root already carries, so a diagram
        // does not paint a light palette onto a dark card.
        const scheme = mermaidScheme(box.current)
        api.initialize({
          startOnLoad: false,
          // `strict` keeps Mermaid's own sanitising on, so model-written labels
          // cannot smuggle markup into the rendered SVG.
          securityLevel: 'strict',
          // A source Mermaid cannot parse must not paint its own error diagram
          // into the page; this node reports the reason inside the card.
          suppressErrorRendering: true,
          // Mermaid lays flowcharts out with ELK by default, and elkjs is a
          // licence this package does not ship; dagre draws every diagram that
          // does not ask for ELK itself.
          layout: 'dagre',
          theme: scheme === 'dark' ? 'dark' : 'default',
        })
        const { svg } = await api.render(renderId, code)
        if (!cancelled) setState({ svg })
      } catch (error) {
        if (!cancelled) setState({ error: error instanceof Error ? error.message : String(error) })
      } finally {
        removeMermaidTemp(renderId)
      }
    }
    mermaidQueue = mermaidQueue.then(run, run)
    return () => { cancelled = true }
  }, [code, id, themeTick])
  return <div className="dvui-mermaid" ref={box}>
    {state.error !== undefined
      ? <p className="dvui-mermaid-error" role="alert">{t('The diagram could not be drawn: {reason}', { reason: state.error })}</p>
      : state.svg === undefined
        ? <div className="dvui-mermaid-loading" role="status">{t('Drawing the diagram…')}</div>
        : <div className="dvui-mermaid-svg" role="img" aria-label={typeof node.caption === 'string' && node.caption !== '' ? node.caption : t('Diagram')} dangerouslySetInnerHTML={{ __html: state.svg }} />}
  </div>
}
