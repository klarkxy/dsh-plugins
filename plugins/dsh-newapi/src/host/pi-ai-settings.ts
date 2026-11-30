import { canonicalJson, type PiAiProviderProfileValue } from './pi-ai-profiles.js'

export interface SettingsDescriptorLike {
  ns: string
  revision: number
  value?: unknown
  user?: unknown
}

export interface SettingsServiceLike {
  describe(): readonly SettingsDescriptorLike[]
  mutate(ns: string, ops: readonly { op: 'set' | 'unset'; path: readonly string[]; value?: unknown }[], expectedRevision?: number): Promise<unknown>
}

export type ProfileMutationOp =
  | { op: 'set'; path: readonly string[]; value: PiAiProviderProfileValue }
  | { op: 'unset'; path: readonly string[] }

function providersOf(layer: unknown): Record<string, unknown> {
  if (!layer || typeof layer !== 'object' || Array.isArray(layer)) return {}
  const providers = (layer as Record<string, unknown>).providers
  return providers && typeof providers === 'object' && !Array.isArray(providers) ? providers as Record<string, unknown> : {}
}

/** Plan edits exclusively for provider keys present in `ownedProviderIds`. */
export function planProfileMutations(params: {
  userLayer: unknown
  resolvedLayer?: unknown
  desired: ReadonlyMap<string, PiAiProviderProfileValue | undefined>
  ownedProviderIds: readonly string[]
}): ProfileMutationOp[] {
  const userProviders = providersOf(params.userLayer)
  const resolvedProviders = providersOf(params.resolvedLayer)
  const owned = new Set(params.ownedProviderIds)
  const ops: ProfileMutationOp[] = []
  for (const providerId of owned) {
    const desired = params.desired.get(providerId)
    if (desired) {
      if (canonicalJson(userProviders[providerId]) !== canonicalJson(desired)) {
        ops.push({ op: 'set', path: ['providers', providerId], value: desired })
      }
    } else if (Object.hasOwn(userProviders, providerId) || Object.hasOwn(resolvedProviders, providerId)) {
      ops.push({ op: 'unset', path: ['providers', providerId] })
    }
  }
  return ops
}

function isRevisionConflict(error: unknown): boolean {
  const row = error as { code?: unknown; message?: unknown } | undefined
  return row?.code === 'SETTINGS_CONFLICT' || /changed since it was read|revision/i.test(String(row?.message ?? error))
}

/** Revision-fenced writer for the dormant native `llm-pi-ai` namespace. */
export class PiAiSettingsWriter {
  constructor(private readonly settings: SettingsServiceLike | undefined, readonly ns = 'llm-pi-ai') {}

  descriptor(): SettingsDescriptorLike | undefined {
    return this.settings?.describe().find(row => row.ns === this.ns)
  }

  get available(): boolean {
    return this.descriptor() !== undefined
  }

  providerIds(): Set<string> {
    const descriptor = this.descriptor()
    return new Set([...Object.keys(providersOf(descriptor?.user)), ...Object.keys(providersOf(descriptor?.value))])
  }

  async apply(params: {
    desired: ReadonlyMap<string, PiAiProviderProfileValue | undefined>
    ownedProviderIds: readonly string[]
  }): Promise<{ available: boolean; changed: boolean; ops: number }> {
    if (!this.settings) return { available: false, changed: false, ops: 0 }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const descriptor = this.descriptor()
      if (!descriptor) return { available: false, changed: false, ops: 0 }
      const ops = planProfileMutations({
        userLayer: descriptor.user,
        resolvedLayer: descriptor.value,
        desired: params.desired,
        ownedProviderIds: params.ownedProviderIds,
      })
      if (ops.length === 0) return { available: true, changed: false, ops: 0 }
      try {
        await this.settings.mutate(this.ns, ops, descriptor.revision)
        return { available: true, changed: true, ops: ops.length }
      } catch (error) {
        if (attempt === 1 || !isRevisionConflict(error)) throw error
      }
    }
    return { available: true, changed: false, ops: 0 }
  }
}
