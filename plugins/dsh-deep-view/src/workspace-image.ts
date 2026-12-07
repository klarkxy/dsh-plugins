// A workspace image is read through the same Host workspace reader the canvas
// uses, then handed to the card as an object URL: the bytes never leave the
// page, no iframe is involved and no dependency is added.

const WORKSPACE_IMAGE_PATH = /^(?![/\\])(?!.*(?:^|\/)\.\.(?:\/|$))[\p{L}\p{N}._-][\p{L}\p{N}._\/-]*\.(?:png|jpe?g|gif|webp|avif)$/iu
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
export type ReadWorkspaceImageBytes = (sessionId: string, path: string, options: { baseFile?: string } | Record<string, never>, signal: AbortSignal) => Promise<WorkspaceImageBytes>
const MAX_CACHED_IMAGES = 64
export type WorkspaceImageResolver = ((src: string) => Promise<string | undefined>) & {
  /** Revoke every object URL this resolver handed out and drop its cache. */
  dispose(): void
}

/**
 * The Host workspace reader, once an injection provides it. Every surface reads
 * it at call time, so a card that mounted before the injection still resolves.
 */
let currentRead: ReadWorkspaceImageBytes | undefined
const listeners = new Set<() => void>()
const live = new Set<WorkspaceImageResolver>()
/** Revoke every object URL a resolver that was never unmounted still holds; the plugin calls it as it tears down. */
export function disposeWorkspaceImageResolvers(): void {
  for (const resolver of [...live]) resolver.dispose()
}
export function setWorkspaceImageReader(read: ReadWorkspaceImageBytes | undefined): void {
  currentRead = read
  for (const listener of [...listeners]) listener()
}
export function getWorkspaceImageReader(): ReadWorkspaceImageBytes | undefined { return currentRead }
/** Tell a mounted card the reader changed, so it can resolve a path again. */
export function subscribeWorkspaceImageReader(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * Resolve workspace image paths to object URLs for one session.
 * `getRead` is read at call time, so a reader injected after the card mounted
 * still works, and one read per path is cached for the card's lifetime. An
 * unreadable path answers `undefined`, which the card shows as its alt fallback.
 */
export function createWorkspaceImageResolver(getRead: () => ReadWorkspaceImageBytes | undefined, sessionId: string): WorkspaceImageResolver {
  const cache = new Map<string, Promise<string | undefined>>()
  const urlsByPath = new Map<string, string>()
  const controller = new AbortController()
  let disposed = false
  const revoke = (url: string) => { if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url) }
  const resolve = async (src: string) => {
    if (disposed || !isWorkspaceImagePath(src)) return undefined
    const hit = cache.get(src)
    if (hit !== undefined) return hit
    const pending = (async () => {
      const read = getRead()
      if (read === undefined || typeof URL.createObjectURL !== 'function' || typeof Blob !== 'function') return undefined
      try {
        // `remote.workspaceFiles.readBytes` requires an options object (`{}`), never `undefined`.
        const result = await read(sessionId, src, {}, controller.signal)
        if (!result?.ok) return undefined
        const extension = src.slice(src.lastIndexOf('.') + 1).toLowerCase()
        const url = URL.createObjectURL(new Blob([result.value.data], { type: IMAGE_TYPES[extension] ?? 'application/octet-stream' }))
        // A read that lands after the card went away must not leave an object URL behind.
        if (disposed) { revoke(url); return undefined }
        urlsByPath.set(src, url)
        while (urlsByPath.size > MAX_CACHED_IMAGES) {
          const oldest = urlsByPath.keys().next().value
          if (oldest === undefined) break
          const oldUrl = urlsByPath.get(oldest)
          urlsByPath.delete(oldest)
          cache.delete(oldest)
          if (oldUrl !== undefined) revoke(oldUrl)
        }
        return url
      } catch { return undefined }
    })()
    cache.set(src, pending)
    const url = await pending
    // A path that could not be read now may read later, so only a success is kept.
    if (url === undefined) cache.delete(src)
    return url
  }
  const dispose = () => {
    disposed = true
    controller.abort()
    cache.clear()
    for (const url of urlsByPath.values()) revoke(url)
    urlsByPath.clear()
    live.delete(resolver)
  }
  const resolver: WorkspaceImageResolver = Object.assign(resolve, { dispose })
  live.add(resolver)
  return resolver
}
