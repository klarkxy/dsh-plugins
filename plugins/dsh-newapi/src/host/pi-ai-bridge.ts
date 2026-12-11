import type { Context } from '@deepseek-ai/cordis'
import { apply as applyPiAi, type Config as PiAiConfig, type PiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import { canonicalJson, type PiAiProviderProfileValue } from './pi-ai-profiles.js'

export interface AdapterHandleLike {
  (): void
  replace(providers: string[]): void
}

export interface LlmRegistryLike {
  registerAdapter(providers: string[], adapter: unknown): AdapterHandleLike
  listProviders?(): ReadonlyArray<{ id: string; name: string }>
}

/**
 * Fiber-scoped bridge onto `@deepseek-ai/dsh-llm-pi-ai` that registers active
 * New API group routes directly on `ctx.llm` without persisting them into
 * `cordis.patch.yml` or colliding with the host's built-in `llm-pi-ai` catalog
 * and OAuth registrations.
 */
export class PiAiAdapterBridge {
  private currentProfiles: Record<string, PiAiProviderProfile> = {}
  private attachedLlm: LlmRegistryLike | undefined
  private activeHandle: AdapterHandleLike | undefined
  private triggerUpdate: (() => void) | undefined
  private readonly registeredRouteIds = new Set<string>()

  get available(): boolean {
    return this.attachedLlm !== undefined
  }

  registeredProfiles(): Readonly<Record<string, PiAiProviderProfile>> {
    return this.currentProfiles
  }

  foreignProviderIds(): Set<string> {
    const rows = this.attachedLlm?.listProviders?.() ?? []
    return new Set(rows.map(row => row.id).filter(id => !this.registeredRouteIds.has(id)))
  }

  attach(scopeCtx: Context, llm: LlmRegistryLike | undefined): () => void {
    this.detach()
    if (!llm || typeof llm.registerAdapter !== 'function') return () => {}
    this.attachedLlm = llm
    const volatileListeners: Array<() => void> = []
    const noopDirectory = Object.assign(() => {}, { replace() {} })
    const adapterLlm = {
      registerConfigurableProviders: () => noopDirectory,
      registerModelDiscovery: () => () => {},
      registerAdapter: (routes: string[], adapter: unknown): AdapterHandleLike => {
        const raw = llm.registerAdapter(routes, adapter)
        this.registeredRouteIds.clear()
        for (const id of routes) this.registeredRouteIds.add(id)
        const wrapped = (() => {
          this.registeredRouteIds.clear()
          if (this.activeHandle === wrapped) this.activeHandle = undefined
          raw()
        }) as AdapterHandleLike
        wrapped.replace = (next: string[]) => {
          raw.replace(next)
          this.registeredRouteIds.clear()
          for (const id of next) this.registeredRouteIds.add(id)
        }
        this.activeHandle = wrapped
        return wrapped
      },
    }
    const rawLogger = (scopeCtx as unknown as { logger?: Record<string, ((...args: unknown[]) => void) | undefined> }).logger
    const logger = {
      info: (...args: unknown[]) => rawLogger?.info?.(...args),
      warn: (...args: unknown[]) => rawLogger?.warn?.(...args),
      error: (...args: unknown[]) => rawLogger?.error?.(...args),
      debug: (...args: unknown[]) => rawLogger?.debug?.(...args),
    }
    const bridgeCtx = {
      fiber: { entry: { options: { id: 'dsh-newapi' } } },
      llm: adapterLlm,
      logger,
      inject: () => () => {},
      on: (event: string, listener: () => void) => {
        if (event === 'loader/volatile-update') volatileListeners.push(listener)
        return () => {}
      },
      get: (key: string) => {
        if (key === 'settings' || key === 'authorization') return undefined
        if (key === 'llm') return adapterLlm
        if (key === 'credentials') {
          return scopeCtx.get?.('credentials' as never) ?? (scopeCtx as unknown as { credentials?: unknown }).credentials
        }
        return scopeCtx.get?.(key as never)
      },
      waterfall: (name: string, request: unknown, headers: Headers, next: () => Headers) => {
        const wf = (scopeCtx as unknown as { waterfall?: (...args: unknown[]) => Headers }).waterfall
        return typeof wf === 'function' ? wf.call(scopeCtx, name, request, headers, next) : next()
      },
    }
    applyPiAi(bridgeCtx as unknown as Context, {
      providers: { get: () => this.currentProfiles },
    } as unknown as PiAiConfig)
    this.triggerUpdate = () => {
      for (const listener of volatileListeners) listener()
    }
    this.triggerUpdate()
    return () => {
      if (this.attachedLlm === llm) this.detach()
    }
  }

  apply(params: {
    desired: ReadonlyMap<string, PiAiProviderProfileValue | undefined>
    ownedProviderIds: readonly string[]
  }): { available: boolean; changed: boolean; ops: number } {
    const next: Record<string, PiAiProviderProfile> = { ...this.currentProfiles }
    let ops = 0
    for (const providerId of new Set(params.ownedProviderIds)) {
      const target = params.desired.get(providerId) as PiAiProviderProfile | undefined
      const current = next[providerId]
      if (target) {
        if (canonicalJson(current) !== canonicalJson(target)) {
          next[providerId] = target
          ops += 1
        }
      } else if (Object.hasOwn(next, providerId)) {
        delete next[providerId]
        ops += 1
      }
    }
    if (ops > 0) {
      this.currentProfiles = next
      this.triggerUpdate?.()
    }
    return { available: this.available, changed: ops > 0, ops }
  }

  detach(): void {
    const handle = this.activeHandle
    this.activeHandle = undefined
    this.triggerUpdate = undefined
    this.attachedLlm = undefined
    this.registeredRouteIds.clear()
    try { handle?.() } catch {}
  }

  dispose(): void {
    this.currentProfiles = {}
    this.detach()
  }
}
