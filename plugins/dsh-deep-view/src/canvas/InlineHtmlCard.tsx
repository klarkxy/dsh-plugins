// Inline sandboxed HTML card for a `deepui-html` fence body or a `show_widget`
// result. One opaque `sandbox="allow-scripts"` frame is mounted once and
// patched in place while the body streams, so the card grows without a white
// flash and scripts run only once, after the stream ends. The frame gets a
// strict self-contained CSP (no network), reads no workspace file and never
// gets `allow-same-origin`, so it does not depend on the host's
// "Show coding view" switch.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { INLINE_HTML_MAX_CHARS } from '../contracts.ts'
import type { ComposerActions, InputSnapshot } from '../draft.ts'
import { CanvasErrorBar, useCanvasThemeBridge } from './CanvasBody.tsx'
import {
  CANVAS_HTML_EVENT,
  canvasErrorReportOf,
  canvasHtmlReadyReportOf,
  canvasResizeReportOf,
  recordCanvasError,
  type CanvasError,
} from './capture.ts'
import { createStreamingHtmlDocument } from './stream-bootstrap.ts'
import { serializeHostThemeDeclarations } from './theme-bridge.ts'

const DEFAULT_INLINE_HEIGHT = 220

function makeNonce(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export type InlineHtmlCardProps = {
  /** Author HTML: the prefix that has arrived so far, or the complete body. */
  readonly html: string
  /** True while the body still streams; every `<script>` stays inert until it ends. */
  readonly streaming: boolean
  readonly t: (key: string, params?: Record<string, unknown>) => string
  readonly inputActions?: ComposerActions
  readonly useInput?: <T>(selector: (snapshot: InputSnapshot) => T, equal?: (left: T, right: T) => boolean) => T
  readonly preferredWidth?: number
}

/** Chat-stream inline HTML card (`data-card-sizing="content"`) fed by messages, not by a file. */
export function InlineHtmlCard(props: InlineHtmlCardProps): ReactNode {
  const { html, streaming, t } = props
  const [frame, setFrame] = useState<{ url: string; nonce: string }>()
  const [ready, setReady] = useState(false)
  const [inlineHeight, setInlineHeight] = useState<number>(DEFAULT_INLINE_HEIGHT)
  const [inlineOverflow, setInlineOverflow] = useState(false)
  const [errors, setErrors] = useState<readonly CanvasError[]>([])
  const errorsRef = useRef<readonly CanvasError[]>([])
  const rootRef = useRef<HTMLDivElement>(null)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const input = props.useInput?.(value => value) ?? { draft: '', phase: 'plain' as const }
  const oversized = html.length > INLINE_HTML_MAX_CHARS

  // One opaque browsing context and one nonce for the whole card: the frame is
  // never remounted while the body streams.
  useEffect(() => {
    const nonce = makeNonce()
    const themeDeclarations = typeof document === 'undefined'
      ? ''
      : serializeHostThemeDeclarations(document, rootRef.current)
    const url = URL.createObjectURL(new Blob([createStreamingHtmlDocument({ nonce, themeDeclarations })], { type: 'text/html' }))
    setFrame({ url, nonce })
    return () => { URL.revokeObjectURL(url) }
  }, [])

  useEffect(() => {
    if (frame === undefined) return
    const nonce = frame.nonce
    const listener = (event: MessageEvent) => {
      const sourceWindow = iframeRef.current?.contentWindow
      if (!sourceWindow || event.source !== sourceWindow) return
      if (canvasHtmlReadyReportOf(event.data, nonce)) {
        setReady(true)
        return
      }
      const report = canvasErrorReportOf(event.data, nonce)
      if (report !== undefined) {
        const next = recordCanvasError(errorsRef.current, report)
        errorsRef.current = next
        setErrors(next)
        return
      }
      const resized = canvasResizeReportOf(event.data, nonce)
      if (resized !== undefined) {
        setInlineHeight(resized.height)
        setInlineOverflow(resized.overflow === true)
      }
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [frame])

  // Feed the prefix that has arrived; the sandbox coalesces patches per frame
  // and runs scripts only for the final body.
  useEffect(() => {
    if (frame === undefined || !ready) return
    const target = iframeRef.current?.contentWindow
    if (!target) return
    try {
      target.postMessage({
        type: CANVAS_HTML_EVENT,
        nonce: frame.nonce,
        html: oversized ? html.slice(0, INLINE_HTML_MAX_CHARS) : html,
        final: !streaming && !oversized,
      }, '*')
    } catch {
      // Ignore transient detached frame states.
    }
  }, [frame, ready, html, streaming, oversized])

  useEffect(() => {
    if (!oversized) return
    const message = t('canvasHtmlTooLarge', { limit: INLINE_HTML_MAX_CHARS })
    if (errorsRef.current.some(error => error.message === message)) return
    const next = recordCanvasError(errorsRef.current, { kind: 'error', message })
    errorsRef.current = next
    setErrors(next)
  }, [oversized, t])

  const pushTheme = useCanvasThemeBridge(iframeRef, rootRef, frame?.nonce, frame !== undefined)
  useEffect(() => {
    if (ready) pushTheme()
  }, [ready, pushTheme])

  const shellStyle: CSSProperties | undefined = props.preferredWidth !== undefined
    ? { maxWidth: `${props.preferredWidth}px` }
    : undefined
  const frameStyle: CSSProperties = {
    height: `${inlineHeight}px`,
    ...(inlineOverflow ? { overflowY: 'auto' } : {}),
  }
  return <div className="dvui-canvas-inline-shell" {...(shellStyle !== undefined ? { style: shellStyle } : {})} data-deep-view-inline-html>
    <div ref={rootRef} className="dvui-root dvui-canvas dvui-canvas-inline">
      {frame === undefined
        ? <p className="dvui-canvas-status" role="status">{t('canvasLoading')}</p>
        : <iframe
            key={frame.url}
            ref={iframeRef}
            className="dvui-canvas-frame dvui-canvas-frame-inline"
            style={frameStyle}
            src={frame.url}
            sandbox="allow-scripts"
            title={t('canvasFrame')}
            data-deep-view-inline-html-frame
            data-card-sizing="content"
          />}
      <CanvasErrorBar errors={errors} path="" reportKey="canvasInlineReport" t={t} input={input}
        {...(props.inputActions !== undefined ? { inputActions: props.inputActions } : {})} />
    </div>
  </div>
}
