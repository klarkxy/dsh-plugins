import { createHash } from 'node:crypto'
import type { MergedModelCatalogItem, NewapiSite, NormalizedGroupPricing, StoredGroupProvider } from '../protocol.js'
import { slugifySiteId } from '../protocol.js'
import { catalogModelDisplayName, pickerPriceBadge } from '../pricing-format.js'

export { pickerPriceBadge } from '../pricing-format.js'

export interface PiAiModelProfileValue {
  id: string
  name: string
  contextWindow: number
  maxTokens?: number
  input: Array<'text' | 'image'>
  reasoningEfforts: false | Record<string, string>
}

export interface PiAiProviderProfileValue {
  displayName: string
  api: 'openai-completions'
  baseURL: string
  apiKeyEnv: string
  models: PiAiModelProfileValue[]
}

function shortHash(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 8)
}

function credentialSegment(raw: string, fallback: string): string {
  const value = raw.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/_{2,}/g, '_')
  return value || fallback
}

/** Build the stable route key and credential reference for one site × group, resolving slug collisions deterministically. */
export function createGroupProviderRecord(siteId: string, group: string, existing: readonly StoredGroupProvider[], now = Date.now(), reservedProviderIds: ReadonlySet<string> = new Set()): StoredGroupProvider {
  const groupSlug = slugifySiteId(group).replace(/^site$/, 'group')
  const baseProviderId = `newapi-${slugifySiteId(siteId)}-${groupSlug}`
  const baseRef = `NEWAPI_${credentialSegment(siteId, 'SITE')}_${credentialSegment(group, 'GROUP')}`
  let providerId = baseProviderId
  let credentialRef = baseRef
  const collision = existing.some(row => row.providerId === providerId) || reservedProviderIds.has(providerId)
  const refCollision = existing.some(row => row.credentialRef === credentialRef)
  if (collision || refCollision) {
    const suffix = shortHash(`${siteId}\0${group}`)
    providerId = `${baseProviderId}-${suffix}`
    credentialRef = `${baseRef}_${suffix.toUpperCase()}`
  }
  for (let index = 2; existing.some(row => row.providerId === providerId || row.credentialRef === credentialRef) || reservedProviderIds.has(providerId); index += 1) {
    providerId = `${baseProviderId}-${shortHash(`${siteId}\0${group}`)}-${index}`
    credentialRef = `${baseRef}_${shortHash(`${siteId}\0${group}`).toUpperCase()}_${index}`
  }
  return {
    group,
    providerId,
    credentialRef,
    enabled: true,
    tokenStatus: 'unknown',
    createdAt: now,
    updatedAt: now,
  }
}

export function ensureGroupProviderRecord(site: NewapiSite, group: string, allSites: readonly NewapiSite[], reservedProviderIds: ReadonlySet<string> = new Set(), now = Date.now()): StoredGroupProvider {
  const existing = site.groupProviders[group]
  if (existing) return existing
  const others = allSites.flatMap(row => Object.entries(row.groupProviders)
    .filter(([name]) => row !== site || name !== group)
    .map(([, record]) => record))
  const record = createGroupProviderRecord(site.id, group, others, now, reservedProviderIds)
  site.groupProviders[group] = record
  return record
}

function reasoningEfforts(model: MergedModelCatalogItem): false | Record<string, string> {
  if (!model.reasoning) return false
  // models.dev/New API sometimes marks a model as reasoning-capable without enumerating efforts;
  // pi-ai requires at least one non-off level, so use the conservative common ladder.
  const efforts = model.reasoningEfforts.length > 0 ? model.reasoningEfforts : ['low', 'medium', 'high']
  return Object.fromEntries(efforts.map(level => [level, level]))
}

/**
 * Catalog name is the friendly display name plus the *actual* group-adjusted
 * fixed price. The host profile schema has no cost/badge field, so this suffix
 * is the only channel the picker can read. Id stays the bare gateway model.
 */
export function buildPiAiModelProfile(model: MergedModelCatalogItem, pricing: NormalizedGroupPricing, disambiguate = false): PiAiModelProfileValue {
  const display = catalogModelDisplayName(model)
  const title = disambiguate && display !== model.bareModel ? `${display} (${model.bareModel})` : display
  return {
    id: model.bareModel,
    name: `${title} · ${pickerPriceBadge(pricing)}`,
    contextWindow: model.contextWindow,
    ...(model.maxOutputTokens !== undefined ? { maxTokens: model.maxOutputTokens } : {}),
    input: [...new Set(model.inputModalities)],
    reasoningEfforts: reasoningEfforts(model),
  }
}

/**
 * Build one native pi-ai custom-provider profile for a site × group.
 *
 * No `compat` block is written deliberately: phase 0 verified that pi-ai's
 * OpenAI-compatible auto-detection streams New API's `reasoning_content` and
 * renders reasoning without vendor-specific switches, and a hard-coded
 * `thinkingFormat` would misdescribe upstreams behind the gateway that are
 * not DeepSeek-compatible.
 */
export function buildPiAiProviderProfile(params: {
  site: NewapiSite
  group: StoredGroupProvider
  models: MergedModelCatalogItem[]
}): PiAiProviderProfileValue | undefined {
  const { site, group, models } = params
  const rows = models.flatMap(model => {
    const pricing = model.groups.find(row => row.group === group.group)
    return pricing ? [{ model, pricing }] : []
  })
  if (rows.length === 0) return undefined
  const displayCounts = new Map<string, number>()
  for (const { model } of rows) {
    const display = catalogModelDisplayName(model)
    displayCounts.set(display, (displayCounts.get(display) ?? 0) + 1)
  }
  const base = site.relayBaseUrl || site.baseUrl
  return {
    displayName: `${site.alias || new URL(site.baseUrl).hostname} · ${group.group}`,
    api: 'openai-completions',
    baseURL: `${base.replace(/\/+$/, '')}/v1`,
    apiKeyEnv: group.credentialRef,
    models: rows.map(({ model, pricing }) => {
      const colliding = (displayCounts.get(catalogModelDisplayName(model)) ?? 0) > 1
      return buildPiAiModelProfile(model, pricing, colliding)
    }),
  }
}

/** Stable JSON comparison for generated profiles regardless of object key order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort().map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}
