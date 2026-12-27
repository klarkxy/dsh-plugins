// Canvas renderer registration: the preview definition and the keyed document
// body share one implementation id, gated on the host's developer-tools switch.
import { CANVAS_RENDERER_ID, canvasPreviewDefinition, type CanvasPreviewDefinition } from './definition.ts'
import { InlineHtmlCard, type InlineHtmlCardProps } from './InlineHtmlCard.tsx'
import { sessionFileOf, workspaceLocationOf, type WorkspaceLocation } from '../file-address.ts'
import type { CanvasFileBytes } from './pack.ts'
import type { RemoteResult, ReadCanvasRelated } from './read-relative.ts'
import {
  CanvasBody,
  InlineCanvasPreview,
  notifyInlineCanvasResource,
  notifySessionInlineCanvases,
  readMountedCanvasSettlement,
  type CanvasFirstPaintReport,
  type ReadWorkspaceCanvasBytes,
  type SubscribeCanvasResource,
} from './CanvasBody.tsx'

export {
  CANVAS_RENDERER_ID,
  canvasPreviewDefinition,
  InlineCanvasPreview,
  InlineHtmlCard,
  notifyInlineCanvasResource,
  notifySessionInlineCanvases,
  readMountedCanvasSettlement,
}
export type {
  CanvasFileBytes,
  CanvasFirstPaintReport,
  InlineHtmlCardProps,
  ReadWorkspaceCanvasBytes,
  SubscribeCanvasResource,
  RemoteResult,
  ReadCanvasRelated,
}

/** Wire client for `remote.workspaceFiles.readBytes` in DSH 0.4 (`WorkspaceLocation`). */
export type WorkspaceFilesRemoteClient = {
  readBytes(
    sessionId: string,
    location: WorkspaceLocation,
    options: { readonly baseFile?: string; readonly range?: { readonly offset?: number; readonly length?: number } },
    signal?: AbortSignal,
  ): Promise<RemoteResult<CanvasFileBytes>>
}

type LegacyWorkspaceFilesReadBytes = (
  sessionId: string,
  path: string,
  options: { readonly baseFile?: string },
  signal?: AbortSignal,
) => Promise<RemoteResult<CanvasFileBytes>>

/** Services the canvas preview needs; each member is already guarded by the caller. */
export type CanvasScope = {
  readonly locale: { bind(ns: string): (key: string, params?: Record<string, unknown>) => string }
  readonly documentPreviews: { register(definition: CanvasPreviewDefinition): () => void }
  readonly slots: {
    inject(key: string, callback: () => unknown): () => void
    register(spec: Record<string, unknown>, render: unknown): () => void
  }
  readonly remote: {
    workspaceFiles?: WorkspaceFilesRemoteClient
  }
  readonly reportFirstPaint?: (address: string, report: CanvasFirstPaintReport) => void
  /** Right-sidebar opener, so `dv.openSidebar()` can focus the previewed resource. */
  readonly openResource?: (address: string) => void
  /** Legacy DSH 0.3 string-path wire mode detected from Typert; defaults to DSH 0.4 `WorkspaceLocation`. */
  readonly useLegacyWorkspacePaths?: boolean
  /** Optional relative-baseFile resolver for historic 0.3 persisted addresses replayed on 0.4. */
  readonly resolveBaseFile?: (sessionId: string, baseFile: string, hostId?: string) => { readonly baseFile: string; readonly hostId?: string }
}

/**
 * Register the canvas preview definition and its keyed document body.
 * @param scope - client services shared with the owning plugin.
 * @param locale - the registration's dictionary namespace.
 * @returns disposer removing both registrations.
 */
export function registerCanvasPreview(scope: CanvasScope, locale: string): () => void {
  const t = scope.locale.bind(locale)
  const disposeDefinition = scope.documentPreviews.register(
    canvasPreviewDefinition(() => t('canvasTitle')),
  )
  // Created once per registration: a fresh function on every inject call would
  // churn CanvasBody's pack effect and rebuild the iframe on each render.
  const readRelated: ReadCanvasRelated = (address: string, relativePath: string, signal: AbortSignal) => {
    const file = sessionFileOf(address)
    if (!file || typeof scope.remote.workspaceFiles?.readBytes !== 'function') {
      return Promise.resolve<RemoteResult<CanvasFileBytes>>({ ok: false, error: { message: `dsh-deep-view: cannot read "${relativePath}" for "${address}"` } })
    }
    const resolvedBase = scope.resolveBaseFile?.(file.sessionId, file.path, file.hostId) ?? {
      baseFile: file.path,
      ...(file.hostId === undefined ? {} : { hostId: file.hostId }),
    }
    if (scope.useLegacyWorkspacePaths === true) {
      return (scope.remote.workspaceFiles.readBytes as unknown as LegacyWorkspaceFilesReadBytes)(
        file.sessionId,
        relativePath,
        { baseFile: resolvedBase.baseFile },
        signal,
      )
    }
    return scope.remote.workspaceFiles.readBytes(
      file.sessionId,
      workspaceLocationOf(relativePath, resolvedBase.hostId),
      { baseFile: resolvedBase.baseFile },
      signal,
    )
  }
  const reportFirstPaint = scope.reportFirstPaint
  const disposeBody = scope.slots.inject('sidebar.right.tab.document', () => scope.slots.register(
    {
      name: 'sidebar.right.tab.document', key: CANVAS_RENDERER_ID, locale,
      inject: () => ({
        readRelated,
        ...(reportFirstPaint !== undefined ? { reportFirstPaint } : {}),
        // This slot renders inside the right sidebar, so `dv.openSidebar()` has a
        // target even without the sidebar service: it only focuses the resource.
        openResource: (address: string) => { scope.openResource?.(address) },
      }),
    },
    CanvasBody,
  ))
  return () => {
    disposeBody()
    disposeDefinition()
  }
}
