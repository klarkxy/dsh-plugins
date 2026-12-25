import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/client-logger'
import { Component, memo, useCallback, useMemo, type ComponentType, type ErrorInfo, type ReactNode } from 'react'
import {
  MIRROR_IMAGES_SLOT, MIRROR_TOOLVIEW_SLOT, NATIVE_IMAGES_SLOT, NATIVE_TOOLVIEW_SLOT,
  TOOL_CALL_KEY, TOOL_CALL_PRIORITY, TOOL_CALL_SLOT,
} from './contracts.ts'
import type { ToolBlock } from './project.ts'
import type { RootSnapNode } from './run.ts'

export type SlotRenderFn = (key: string, owner: object, opts?: Record<string, unknown>) => ReactNode
export type BridgeLogger = Pick<PluginLogger, 'debug' | 'info' | 'warn' | 'error'>

export interface StoredSlotEntry {
  readonly component: unknown
  readonly options?: {
    readonly key?: string
    readonly id?: string
    readonly order?: number
    readonly priority?: number
  }
  readonly select?: unknown
  readonly inject?: unknown
  readonly children?: Readonly<Record<string, unknown>>
  readonly store?: unknown
  readonly locale?: string
}

export interface BridgeSlotRegistry {
  inject(name: string, callback: () => unknown): () => void
  register(spec: Record<string, unknown>, render: unknown): () => void
  entries?(name: string): readonly StoredSlotEntry[]
  entriesOfSlot?(name: string): readonly StoredSlotEntry[]
  subscribe?(name: string, listener: () => void): () => void
  onEntryError?(listener: (key: string, entry: StoredSlotEntry, error: unknown) => void): () => void
}

function asDisposer(value: unknown): () => void {
  return typeof value === 'function' ? (value as () => void) : () => {}
}

function isReactComponent(value: unknown): value is ComponentType<Record<string, unknown>> {
  return typeof value === 'function' || (typeof value === 'object' && value !== null && '$$typeof' in value)
}

function entryMetadata(entry: StoredSlotEntry): Record<string, unknown> {
  return {
    ...(entry.locale !== undefined ? { locale: entry.locale } : {}),
    ...(entry.inject !== undefined ? { inject: entry.inject } : {}),
    ...(entry.store !== undefined ? { store: entry.store } : {}),
  }
}

function findNativeToolCallEntry(
  slots: BridgeSlotRegistry,
  ownComponent: unknown,
): StoredSlotEntry | undefined {
  const entries = slots.entries?.(TOOL_CALL_SLOT) ?? []
  const candidates = entries.filter(entry =>
    entry.options?.key === TOOL_CALL_KEY
    && entry.component !== ownComponent
    && isReactComponent(entry.component)
    && entry.select === undefined)
  if (candidates.length === 0) return undefined
  candidates.sort((left, right) => (left.options?.priority ?? 0) - (right.options?.priority ?? 0))
  return candidates[0]
}

function wrapImageToolview(NativeView: ComponentType<Record<string, unknown>>): ComponentType<Record<string, unknown>> {
  function MirroredImageToolview(props: Record<string, unknown>) {
    const renderSlot = props.renderSlot as SlotRenderFn | undefined
    const mappedRenderSlot = useCallback<SlotRenderFn>(
      (key, owner, opts) => renderSlot?.(key === NATIVE_IMAGES_SLOT ? MIRROR_IMAGES_SLOT : key, owner, opts) ?? null,
      [renderSlot],
    )
    return <NativeView {...props} renderSlot={mappedRenderSlot} />
  }
  MirroredImageToolview.displayName = 'MirroredImageToolview'
  return MirroredImageToolview
}

function mirrorToolviews(slots: BridgeSlotRegistry, logger?: BridgeLogger): () => void {
  if (typeof slots.entriesOfSlot !== 'function' || typeof slots.subscribe !== 'function') return () => {}
  const mirrored = new Map<string, { source: StoredSlotEntry; dispose: () => void }>()
  const skipped = new Map<string, StoredSlotEntry>()
  let active = true

  const sync = () => {
    if (!active) return
    const winners = slots.entriesOfSlot?.(NATIVE_TOOLVIEW_SLOT) ?? []
    const nextByKey = new Map<string, StoredSlotEntry>()
    for (const entry of winners) {
      const key = entry.options?.key
      if (typeof key !== 'string' || !isReactComponent(entry.component) || entry.select !== undefined) continue
      nextByKey.set(key, entry)
    }

    for (const [key, entry] of skipped) {
      if (nextByKey.get(key) !== entry) skipped.delete(key)
    }

    let removed = 0
    for (const [key, current] of mirrored) {
      if (nextByKey.get(key) === current.source) continue
      mirrored.delete(key)
      removed += 1
      try { current.dispose() } catch {}
    }

    let added = 0
    for (const [key, entry] of nextByKey) {
      if (mirrored.has(key)) continue
      const childKeys = entry.children ? Object.keys(entry.children) : []
      let component: unknown = entry.component
      let children: Record<string, unknown> | undefined
      if (childKeys.length === 1 && childKeys[0] === NATIVE_IMAGES_SLOT) {
        component = wrapImageToolview(entry.component as ComponentType<Record<string, unknown>>)
        children = { [MIRROR_IMAGES_SLOT]: { kind: 'single', scope: 'session' } }
      } else if (childKeys.length > 0) {
        // Unknown child-slot ownership cannot be redeclared safely; let ToolCallTree fall back to GenericToolCard.
        if (skipped.get(key) !== entry) {
          skipped.set(key, entry)
          logger?.info('bridge.toolview.skipped', 'Skipped native toolview with unsupported child slots.', {
            key,
            childSlotCount: childKeys.length,
          })
        }
        continue
      }
      try {
        const dispose = asDisposer(slots.register({
          name: MIRROR_TOOLVIEW_SLOT,
          key,
          ...entryMetadata(entry),
          ...(children ? { children } : {}),
        }, component))
        mirrored.set(key, { source: entry, dispose })
        added += 1
      } catch (error) {
        // Skip incompatible toolviews without blocking the remaining native views.
        logger?.warn('bridge.toolview.register_failed', 'Failed to mirror native toolview.', error, { key })
      }
    }

    if (added > 0 || removed > 0) {
      logger?.info('bridge.toolview.synced', 'Synced mirrored native toolviews.', {
        mirroredCount: mirrored.size,
        added,
        removed,
      })
    }
  }

  const stopSub = slots.subscribe(NATIVE_TOOLVIEW_SLOT, sync)
  sync()
  return () => {
    active = false
    stopSub()
    for (const current of mirrored.values()) {
      try { current.dispose() } catch {}
    }
    mirrored.clear()
    skipped.clear()
  }
}

function mirrorImages(slots: BridgeSlotRegistry, logger?: BridgeLogger): () => void {
  if (typeof slots.entriesOfSlot !== 'function' || typeof slots.subscribe !== 'function') return () => {}
  return asDisposer(slots.inject(MIRROR_IMAGES_SLOT, () => {
    let currentSource: StoredSlotEntry | undefined
    let stopMirror = () => {}
    let active = true

    const sync = () => {
      if (!active) return
      const winner = slots.entriesOfSlot?.(NATIVE_IMAGES_SLOT)?.[0]
      const usable = winner
        && isReactComponent(winner.component)
        && winner.children === undefined
        && winner.select === undefined
        ? winner
        : undefined
      if (usable === currentSource) return
      stopMirror()
      stopMirror = () => {}
      currentSource = undefined
      if (!usable) {
        logger?.info('bridge.images.synced', 'Cleared mirrored tool images slot.', { active: false })
        return
      }
      try {
        stopMirror = asDisposer(slots.register({
          name: MIRROR_IMAGES_SLOT,
          ...entryMetadata(usable),
        }, usable.component))
        currentSource = usable
        logger?.info('bridge.images.synced', 'Mirrored native tool images slot.', { active: true })
      } catch (error) {
        currentSource = undefined
        logger?.warn('bridge.images.register_failed', 'Failed to mirror native tool images slot.', error, {
          slot: MIRROR_IMAGES_SLOT,
        })
      }
    }

    const stopSub = slots.subscribe!(NATIVE_IMAGES_SLOT, sync)
    sync()
    return () => {
      active = false
      stopSub()
      stopMirror()
      stopMirror = () => {}
      currentSource = undefined
    }
  }))
}

/**
 * Register the trajectory renderer on `conversation.chat.node` (`tool-call`),
 * preserving DSH's native `ToolCallTree`, `tool.call.toolview` views, and
 * `tool.call.images` gallery when the host slot registry exposes them.
 */
export function installToolGraphSlot(
  slots: BridgeSlotRegistry,
  renderNode: (props: Record<string, unknown>, nativeTree?: ComponentType<Record<string, unknown>>) => ReactNode,
  logger?: BridgeLogger,
): () => void {
  const canBridge = typeof slots.entries === 'function'
    && typeof slots.entriesOfSlot === 'function'
    && typeof slots.subscribe === 'function'

  if (!canBridge) {
    logger?.info('bridge.unavailable', 'Slot registry does not expose inspection hooks; using fallback trajectory rows.', {
      slot: TOOL_CALL_SLOT,
      key: TOOL_CALL_KEY,
    })
    return asDisposer(slots.inject(TOOL_CALL_SLOT, () => slots.register({
      name: TOOL_CALL_SLOT,
      key: TOOL_CALL_KEY,
      priority: TOOL_CALL_PRIORITY,
    }, (props: Record<string, unknown>) => renderNode(props, undefined))))
  }

  return asDisposer(slots.inject(TOOL_CALL_SLOT, () => {
    let active = true
    let mounted = false
    let fallbackOnly = false
    let syncing = false
    let pendingSync = false
    let currentNative: StoredSlotEntry | undefined
    let failedNative: StoredSlotEntry | undefined
    let currentComponent: ((props: Record<string, unknown>) => ReactNode) | undefined
    let stopMain = () => {}
    let stopToolviews = () => {}
    let stopImages = () => {}

    const teardown = () => {
      stopImages()
      stopImages = () => {}
      stopToolviews()
      stopToolviews = () => {}
      stopMain()
      stopMain = () => {}
    }

    const syncMain = () => {
      if (!active) return
      if (syncing) {
        pendingSync = true
        return
      }
      syncing = true
      try {
        do {
          pendingSync = false
          const candidateNative = fallbackOnly ? undefined : findNativeToolCallEntry(slots, currentComponent)
          const nextNative = candidateNative && candidateNative !== failedNative ? candidateNative : undefined
          if (mounted && nextNative === currentNative) continue
          teardown()
          currentNative = nextNative
          mounted = true
          let registerFailed = false

          if (nextNative) {
            const NativeTree = nextNative.component as ComponentType<Record<string, unknown>>
            const component = (props: Record<string, unknown>) => renderNode(props, NativeTree)
            currentComponent = component
            try {
              stopMain = asDisposer(slots.register({
                name: TOOL_CALL_SLOT,
                key: TOOL_CALL_KEY,
                priority: TOOL_CALL_PRIORITY,
                ...entryMetadata(nextNative),
                children: {
                  [MIRROR_TOOLVIEW_SLOT]: { kind: 'keyed', scope: 'session' },
                },
              }, component))
              stopToolviews = mirrorToolviews(slots, logger)
              stopImages = mirrorImages(slots, logger)
              failedNative = undefined
              logger?.info('bridge.native.mounted', 'Bridged native ToolCallTree slot.', {
                slot: TOOL_CALL_SLOT,
                key: TOOL_CALL_KEY,
                hasInject: nextNative.inject !== undefined,
                hasLocale: nextNative.locale !== undefined,
              })
              continue
            } catch (error) {
              registerFailed = true
              failedNative = nextNative
              logger?.warn('bridge.native.register_failed', 'Failed to register native ToolCallTree bridge; falling back to built-in rows.', error, {
                slot: TOOL_CALL_SLOT,
                key: TOOL_CALL_KEY,
              })
              teardown()
              currentNative = undefined
            }
          }

          const fallbackComponent = (props: Record<string, unknown>) => renderNode(props, undefined)
          currentComponent = fallbackComponent
          try {
            stopMain = asDisposer(slots.register({
              name: TOOL_CALL_SLOT,
              key: TOOL_CALL_KEY,
              priority: TOOL_CALL_PRIORITY,
            }, fallbackComponent))
            logger?.info('bridge.fallback.mounted', 'Mounted fallback trajectory slot.', {
              slot: TOOL_CALL_SLOT,
              key: TOOL_CALL_KEY,
              reason: fallbackOnly ? 'entry-error' : registerFailed ? 'register-failed' : 'native-absent',
            })
          } catch (error) {
            mounted = false
            currentComponent = undefined
            logger?.error('bridge.fallback.register_failed', 'Failed to register fallback trajectory slot.', error, {
              slot: TOOL_CALL_SLOT,
              key: TOOL_CALL_KEY,
            })
          }
        } while (active && pendingSync)
      } finally {
        syncing = false
      }
    }

    const stopErrors = slots.onEntryError?.((key, entry, error) => {
      if (!active || fallbackOnly) return
      if (key === TOOL_CALL_SLOT && entry.component === currentComponent && currentNative !== undefined) {
        logger?.error('bridge.entry.error', 'Bridged tool-call slot crashed; degrading to fallback mode.', error, {
          slot: TOOL_CALL_SLOT,
          key: TOOL_CALL_KEY,
        })
        fallbackOnly = true
        syncMain()
      }
    }) ?? (() => {})

    const stopNodeSub = slots.subscribe!(TOOL_CALL_SLOT, syncMain)
    syncMain()
    return () => {
      active = false
      stopErrors()
      stopNodeSub()
      teardown()
      currentNative = undefined
      failedNative = undefined
      currentComponent = undefined
      mounted = false
    }
  }))
}

interface NativeRowBoundaryProps {
  readonly resetKey?: string
  readonly fallback: ReactNode
  readonly onError?: (error: Error, info: ErrorInfo) => void
  readonly children: ReactNode
}

interface NativeRowBoundaryState {
  readonly failed: boolean
  readonly failedKey: string | null
}

export class NativeRowBoundary extends Component<NativeRowBoundaryProps, NativeRowBoundaryState> {
  override state: NativeRowBoundaryState = { failed: false, failedKey: null }
  static getDerivedStateFromError(): Partial<NativeRowBoundaryState> {
    return { failed: true }
  }
  static getDerivedStateFromProps(
    props: NativeRowBoundaryProps,
    state: NativeRowBoundaryState,
  ): NativeRowBoundaryState | null {
    const key = props.resetKey ?? ''
    if (state.failed && state.failedKey === null) {
      return { failed: true, failedKey: key }
    }
    if (state.failed && state.failedKey !== key) {
      return { failed: false, failedKey: null }
    }
    return null
  }
  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info)
  }
  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export interface NativeToolRowProps {
  readonly NativeTree: ComponentType<Record<string, unknown>>
  readonly hostProps: Record<string, unknown>
  readonly baseNode: RootSnapNode & { readonly key: string }
  readonly rowKey: string
  readonly block: ToolBlock
  readonly renderToolview: SlotRenderFn
}

const EMPTY_SUBCALLS: readonly ToolBlock[] = Object.freeze([])

/** Render one flattened call through DSH's native `ToolCallTree` without duplicating sub-calls. */
export const NativeToolRow = memo(function NativeToolRow({
  NativeTree, hostProps, baseNode, rowKey, block, renderToolview,
}: NativeToolRowProps) {
  const leafBlock = useMemo<ToolBlock>(
    () => Array.isArray(block.subCalls) && block.subCalls.length === 0
      ? block
      : { ...block, subCalls: EMPTY_SUBCALLS },
    [block],
  )
  const rowNode = useMemo(
    () => ({ ...baseNode, key: rowKey, data: { ...baseNode.data, root: leafBlock } }),
    [baseNode, rowKey, leafBlock],
  )
  return (
    <NativeTree
      {...hostProps}
      node={rowNode}
      renderSlot={renderToolview}
    />
  )
})
