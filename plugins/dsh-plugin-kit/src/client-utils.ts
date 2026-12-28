import type { Context } from '@deepseek-ai/cordis'
import { createElement, useCallback, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import type { PluginLogger } from './log-shared.ts'

/** Fixed pause for failing background reads; manual work is never replayed. */
export function createPluginReadGate(now: () => number = Date.now, logger?: PluginLogger) {
  let pausedUntil = 0
  let epoch = 0
  return {
    canRead: () => now() >= pausedUntil,
    reset: () => { epoch++; pausedUntil = 0 },
    async run<T>(read: () => Promise<T>): Promise<T> {
      const current = epoch
      try {
        const value = await read()
        if (current === epoch) {
          if (pausedUntil > 0) logger?.debug('read-gate.resumed', 'Background read gate recovered.')
          pausedUntil = 0
        }
        return value
      } catch (error) {
        // The native Connection error is an Error with this exact HTTP text.
        // Authentication, application failures, and cancellation stay distinct.
        const message = error instanceof Error ? error.message : ''
        if (current === epoch && (/(?:^|\s)transport failure for .+: HTTP (?:404|405|503)\b/.test(message)
          || (error instanceof TypeError && /^(?:Failed to fetch|fetch failed|NetworkError when attempting to fetch resource\.?)$/i.test(message)))) {
          pausedUntil = now() + 30_000
          logger?.warn('read-gate.paused', 'Background reads paused for 30s after transport failure.', error)
        }
        throw error
      }
    },
  }
}

export interface NativeSurfaceClient {
  sessions: {
    binding?(sessionId: string): { eventSource: { subscribe(listener: () => void): () => void } } | undefined
  }
  uiWorkspace: { current?: { getSnapshot(): { sessionId: string } | undefined; subscribe(listener: () => void): () => void } }
  uiSession: { adapter: { current: { getSnapshot(): { key?: string }; subscribe(listener: () => void): () => void } } }
  locale: { getSnapshot(): { active: string }; subscribe(listener: () => void): () => void }
  connection?: { generation?: { subscribe(listener: () => void): () => void } }
}

/** The Editor retains its manuscript session separately; native DSH exposes the main-view binding. */
export function selectedSessionId(client: Pick<NativeSurfaceClient, 'uiWorkspace' | 'uiSession'>): string {
  const workspace = client.uiWorkspace?.current
  return workspace
    ? workspace.getSnapshot()?.sessionId ?? ''
    : client.uiSession.adapter.current.getSnapshot().key ?? ''
}

/**
 * Owner props are data the host composed, never a Cordis context: reading an
 * undeclared property off one throws instead of returning undefined, which
 * would crash the slot entry and abdicate its cell for good. Tolerate a
 * throwing read so a mistaken prop degrades to "not supplied".
 */
function read(source: unknown, key: string): unknown {
  if (source === null || typeof source !== 'object') return undefined
  try {
    return (source as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

function readString(source: unknown, key: string): string | undefined {
  const value = read(source, key)
  return typeof value === 'string' ? value : undefined
}

/** Owner props win; native settings only supplies close, so resolve its selected session. */
export function useNativeSeat(client: NativeSurfaceClient, props?: unknown) {
  const current = useSyncExternalStore(
    useCallback((fn: () => void) => (client.uiWorkspace?.current ?? client.uiSession.adapter.current).subscribe(fn), [client]),
    useCallback(() => selectedSessionId(client), [client]),
    () => '',
  )
  const language = useSyncExternalStore(
    useCallback((fn: () => void) => client.locale.subscribe(fn), [client]),
    useCallback(() => client.locale.getSnapshot().active, [client]),
    () => 'en',
  )
  const sessionId = readString(props, 'sessionId') ?? readString(read(props, 'owner'), 'sessionId') ?? current
  const requestedLocale = read(props, 'locale') ?? read(read(props, 'owner'), 'locale') ?? language
  return { sessionId, locale: (String(requestedLocale).startsWith('zh') ? 'zh' : 'en') as 'zh' | 'en',
    hidden: read(props, 'hidden') === true || read(read(props, 'owner'), 'hidden') === true }
}

/** Refresh on native log boundaries/reconnect/focus. Read-only settling is bounded to an observed job. */
export function useFeatureRefresh(
  client: NativeSurfaceClient, sessionId: string, refresh: () => void,
  working = false, enabled = true,
): void {
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const queue = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      clearTimeout(timer)
      timer = setTimeout(() => refreshRef.current(), 150)
    }
    const source = sessionId ? client.sessions.binding?.(sessionId)?.eventSource : undefined
    const stopEvents = source?.subscribe(queue)
    const stopConnection = client.connection?.generation?.subscribe(queue)
    const visibility = () => { if (document.visibilityState === 'visible') queue() }
    window.addEventListener('focus', queue)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      clearTimeout(timer)
      stopEvents?.(); stopConnection?.()
      window.removeEventListener('focus', queue)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [client, sessionId, enabled])
  useEffect(() => {
    if (!enabled || !working) return
    let delay = 250
    const until = Date.now() + 300_000
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      if (Date.now() >= until) return
      if (document.visibilityState !== 'hidden') refreshRef.current()
      delay = Math.min(delay * 2, 2000)
      timer = setTimeout(tick, delay)
    }
    timer = setTimeout(tick, delay)
    return () => clearTimeout(timer)
  }, [client, sessionId, working, enabled])
}

/* Plugin-page settings. A plugin's settings live on its own Plugins page (the
 * bundle detail page's Settings tab), never in the host's Settings list. The
 * host renders the `plugins.bundle.settings` list on every bundle page and
 * hands each entry the open page's `subject`; an entry that does not check it
 * would paint its settings — and fire its reads — on every other plugin's
 * page. Routing that check through one helper is what keeps a plugin from
 * having to remember it. */

/** The Plugins page seat: a root-scoped list rendered inside a bundle page's Settings tab. */
export const PLUGIN_PAGE_SETTINGS_SLOT = 'plugins.bundle.settings'

/** The open page's subject, as far as a settings entry needs to read it. */
export interface PluginPageSubject {
  /** `bundle` on a bundle page; `row` and `item` pages carry no plugin settings. */
  readonly kind?: unknown
  readonly pkg?: { readonly name?: unknown } | undefined
}

/** Owner props the Plugins page composes for a settings entry, beside the framework's own shares. */
export interface PluginPageSettingsProps {
  readonly subject?: PluginPageSubject | undefined
}

/** Which Plugins page shows the settings, and where the entry sits on it. */
export interface PluginPageSettingsSpec {
  /** npm package name of the bundle whose page shows these settings. */
  readonly bundle: string
  /** Stable entry id; defaults to the bundle name. */
  readonly id?: string
  /** Position among the page's settings entries. */
  readonly order?: number
  /** Host locale namespace whose bound `t` the entry receives. */
  readonly locale?: string
  /** The entry's own business face (state hooks, actions) the host composes into its props. */
  readonly inject?: () => Record<string, unknown>
}

interface PluginPageSlots {
  inject(key: string, callback: () => Iterable<(() => void) | void> | (() => void) | void): () => void
  register(spec: Record<string, unknown>, render: unknown): () => void
}

/**
 * Contribute one entry to a bundle page's Settings tab.
 *
 * `ctx` is the plugin's own context, so the seat wait and the entry unload
 * with the plugin. The component renders only on the page of `spec.bundle`:
 * every other subject, a bundle that is switched off, and a props object that
 * cannot be read, all render nothing. The host's composed props (its `subject`
 * and framework shares) reach the component unchanged. Returns the disposer.
 */
export function registerPluginPageSettings<P extends object>(
  ctx: Context,
  spec: PluginPageSettingsSpec,
  /**
   * The plugin's settings component. It receives every prop the host composes
   * for the entry: `subject`, the bound `t` of `spec.locale`, and the face of
   * `spec.inject`. Declare the props it reads (`PluginPageSettingsProps` and
   * the injected members) so those reads are type-checked.
   */
  component: (props: P) => ReactNode,
): () => void {
  const slots = (ctx as unknown as { slots: PluginPageSlots }).slots
  const options = {
    name: PLUGIN_PAGE_SETTINGS_SLOT,
    id: spec.id ?? spec.bundle,
    ...(spec.order === undefined ? {} : { order: spec.order }),
    ...(spec.locale === undefined ? {} : { locale: spec.locale }),
    ...(spec.inject === undefined ? {} : { inject: spec.inject }),
  }
  return slots.inject(PLUGIN_PAGE_SETTINGS_SLOT, () => slots.register(options, function PluginPageSettingsEntry(props: P): ReactNode {
    const subject = read(props, 'subject')
    const pkg = read(subject, 'pkg')
    // A switched-off bundle has no running server half to answer the entry's reads.
    if (read(subject, 'kind') !== 'bundle' || readString(pkg, 'name') !== spec.bundle || read(pkg, 'enabled') === false) return null
    return createElement(component, props)
  }))
}
