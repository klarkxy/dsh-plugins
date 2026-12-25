// Adapted from @deepseek-ai/dsh-client-ui-sidebar-documentpreview 0.2.2-rc.5
// (MIT License). Copyright (c) 2026 DeepSeek.
// Finite HTML-declared classic scripts, stylesheets, and local static images;
// no module, CSS url()/import, or runtime fetch traversal.
import type { HtmlAsset, HtmlBundle } from './bootstrap.ts'
import { decodeText } from './bytes.ts'
import { DEFAULT_ASSET_CONCURRENCY, mapWithConcurrency } from './concurrency.ts'
import { scanCanvasSource } from './html-source.ts'

/** Complete bytes for one document dependency read under the source file's authority. */
export interface CanvasFileBytes {
  readonly data: Uint8Array<ArrayBuffer>
  /** Absolute target path, reported back so the preview can watch the dependency. */
  readonly absolutePath?: string
}

/**
 * A read bound to the original document's session and directory, using ordinary file operations.
 * @param reference - HTML-decoded relative URL, including any query or fragment; the reader resolves its file path.
 * @param signal - cancellation of this packing operation.
 * @returns complete file bytes; permission and read failures reject.
 */
export type ReadCanvasRelative = (reference: string, signal: AbortSignal) => Promise<CanvasFileBytes>

const MAX_ASSET_BYTES = 4 * 1024 * 1024
const MAX_TOTAL_BYTES = 32 * 1024 * 1024
const MAX_ASSETS = 64
const SIBLING_ERROR_GRACE_MS = 50

function waitForEarlierInFlight(tasks: readonly Promise<void>[], signal: AbortSignal, graceMs: number): Promise<void> {
  if (tasks.length === 0 || signal.aborted) return Promise.resolve()
  return new Promise<void>(resolve => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, graceMs)
    signal.addEventListener('abort', finish, { once: true })
    void Promise.all(tasks).then(finish)
  })
}

/**
 * Collect static dependencies without executing or mounting document elements in the parent page.
 * A base element leaves URL resolution to the browser. Direct .js classic scripts, .css links,
 * and local static `<img src>` assets are packed; CSS url/import, ES modules, and dynamic URLs are unsupported.
 * @param data - complete UTF-8 HTML bytes.
 * @param readRelative - original-document-scoped read, never exposed to the iframe.
 * @param signal - stops reads and prevents publication after cancellation.
 * @returns complete HTML and its finite static asset set; decoding, limits and read failures reject.
 */
export async function packCanvasHtml(
  data: Uint8Array<ArrayBuffer>,
  readRelative: ReadCanvasRelative,
  signal: AbortSignal,
): Promise<HtmlBundle> {
  signal.throwIfAborted()
  let total = data.byteLength
  if (total > MAX_TOTAL_BYTES) throw new Error('HTML package exceeds its total byte limit')
  const source = scanCanvasSource(decodeText(data))
  if (source.hasBaseHref || source.assets.length === 0) return { data, assets: [] }
  if (source.assets.length > MAX_ASSETS) throw new Error('HTML package exceeds its asset count limit')

  const childController = new AbortController()
  const siblingAbortReason = new Error('Canvas asset packing aborted by sibling failure')
  const onParentAbort = () => { childController.abort(signal.reason) }
  signal.addEventListener('abort', onParentAbort, { once: true })

  let firstError: unknown
  let firstErrorIndex = Number.POSITIVE_INFINITY
  const inFlightTasks = new Map<number, Promise<void>>()

  const isSiblingAbortError = (error: unknown): boolean =>
    error === siblingAbortReason
    || (childController.signal.aborted && !signal.aborted && error instanceof Error && error.name === 'AbortError')

  try {
    const assets = await mapWithConcurrency(
      source.assets,
      async (candidate, index): Promise<HtmlAsset> => {
        childController.signal.throwIfAborted()
        let resolveTask!: () => void
        const taskDone = new Promise<void>(resolve => { resolveTask = resolve })
        inFlightTasks.set(index, taskDone)
        try {
          const asset = await readRelative(candidate.reference, childController.signal)
          signal.throwIfAborted()
          const size = asset.data.byteLength
          if (size > MAX_ASSET_BYTES) throw new Error('HTML asset exceeds its byte limit')
          if (!childController.signal.aborted) {
            total += size
            if (total > MAX_TOTAL_BYTES) throw new Error('HTML package exceeds its total byte limit')
          }
          if (candidate.kind !== 'image') decodeText(asset.data)
          childController.signal.throwIfAborted()
          return { kind: candidate.kind, reference: candidate.reference, ranges: candidate.ranges, data: asset.data }
        } catch (error) {
          if (!signal.aborted && !isSiblingAbortError(error) && index < firstErrorIndex) {
            firstErrorIndex = index
            firstError = error
          }
          if (!childController.signal.aborted) {
            childController.abort(siblingAbortReason)
          }
          throw error
        } finally {
          inFlightTasks.delete(index)
          resolveTask()
        }
      },
      { concurrency: DEFAULT_ASSET_CONCURRENCY, signal: childController.signal },
    )
    signal.throwIfAborted()
    return { data, assets }
  } catch (error) {
    if (signal.aborted) signal.throwIfAborted()
    if (firstErrorIndex > 0) {
      const earlierTasks: Promise<void>[] = []
      for (const [idx, task] of inFlightTasks) {
        if (idx < firstErrorIndex) earlierTasks.push(task)
      }
      if (earlierTasks.length > 0) {
        await waitForEarlierInFlight(earlierTasks, signal, SIBLING_ERROR_GRACE_MS)
      }
    }
    if (signal.aborted) signal.throwIfAborted()
    if (firstErrorIndex !== Number.POSITIVE_INFINITY) throw firstError
    throw error
  } finally {
    signal.removeEventListener('abort', onParentAbort)
  }
}
