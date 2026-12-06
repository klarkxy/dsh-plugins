// A workspace image is read through the same Host workspace reader the canvas
// uses, then handed to the card as an object URL: the bytes never leave the
// page, no iframe is involved and no dependency is added.

const WORKSPACE_IMAGE_PATH = /^(?![/\\])(?!.*(?:^|\/)\.\.(?:\/|$))[\w.-][\w.\-/]*\.(?:png|jpe?g|gif|webp|avif)$/i
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
}

/**
 * A relative path inside the session workspace that names an image file.
 * Absolute paths, parent segments, backslashes and non-image extensions are
 * refused here; the Host still resolves the path within the session workspace.
 */
export function isWorkspaceImagePath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && !value.includes('\\') && !value.includes('\0') && WORKSPACE_IMAGE_PATH.test(value)
}

export type WorkspaceImageBytes = { ok: true; value: { data: Uint8Array<ArrayBuffer> } } | { ok: false; error?: unknown }
export type ReadWorkspaceImageBytes = (sessionId: string, path: string, options: undefined, signal: AbortSignal) => Promise<WorkspaceImageBytes>
export type WorkspaceImageResolver = (src: string) => Promise<string | undefined>

/**
 * The Host workspace reader, once an injection provides it. Every surface reads
 * it at call time, so a card that mounted before the injection still resolves.
 */
let currentRead: ReadWorkspaceImageBytes | undefined
export function setWorkspaceImageReader(read: ReadWorkspaceImageBytes | undefined): void { currentRead = read }
export function getWorkspaceImageReader(): ReadWorkspaceImageBytes | undefined { return currentRead }

/**
 * Resolve workspace image paths to object URLs for one session.
 * `getRead` is read at call time, so a reader injected after the card mounted
 * still works, and one read per path is cached for the card's lifetime. An
 * unreadable path answers `undefined`, which the card shows as its alt fallback.
 */
export function createWorkspaceImageResolver(getRead: () => ReadWorkspaceImageBytes | undefined, sessionId: string): WorkspaceImageResolver {
  const cache = new Map<string, Promise<string | undefined>>()
  return src => {
    if (!isWorkspaceImagePath(src)) return Promise.resolve(undefined)
    const hit = cache.get(src)
    if (hit !== undefined) return hit
    const pending = (async () => {
      const read = getRead()
      if (read === undefined || typeof URL.createObjectURL !== 'function' || typeof Blob !== 'function') return undefined
      try {
        const result = await read(sessionId, src, undefined, new AbortController().signal)
        if (!result?.ok) return undefined
        const extension = src.slice(src.lastIndexOf('.') + 1).toLowerCase()
        return URL.createObjectURL(new Blob([result.value.data], { type: IMAGE_TYPES[extension] ?? 'application/octet-stream' }))
      } catch { return undefined }
    })()
    cache.set(src, pending)
    return pending
  }
}
