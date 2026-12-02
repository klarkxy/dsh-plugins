/**
 * Pure menu helpers over parsed catalog choices: provider grouping, display
 * names and search filtering. Pure and browser-safe like the rest of the core
 * entry — no React, no host imports. The popover component lives in `./ui.tsx`.
 */
import type { ModelMenuChoice } from './catalog.ts'
import { splitCatalogModelLabel } from './label.ts'

/** Localize standard effort ids only when the provider has not supplied a display name. */
export function modelMenuEffortLabel(effort: { id: string; name: string }, locale?: string): string {
  if (effort.name !== effort.id) return effort.name
  const labels: Record<string, readonly [string, string]> = {
    off: ['关闭', 'Off'], none: ['无', 'None'], minimal: ['最低', 'Minimal'], low: ['低', 'Low'],
    medium: ['中', 'Medium'], high: ['高', 'High'], xhigh: ['极高', 'Extra high'],
    max: ['最高', 'Maximum'], ultra: ['超高', 'Ultra'],
  }
  return labels[effort.id]?.[locale?.toLowerCase().startsWith('zh') ? 0 : 1] ?? effort.name
}

/** One provider group in the menu, in catalog order, after applying the search query. */
export interface ModelMenuGroup {
  readonly provider: string
  /** Provider display name, from the catalog group or split from the "Provider / Model" label. */
  readonly name: string
  readonly items: readonly ModelMenuChoice[]
}

/** The short model label shown inside a provider group. */
export function modelMenuShortName(choice: ModelMenuChoice): string {
  const sep = choice.label.indexOf(' / ')
  return sep > 0 ? choice.label.slice(sep + 3) : choice.model
}

function friendlyDisplayName(choice: ModelMenuChoice): string {
  return splitCatalogModelLabel(modelMenuShortName(choice)).displayName
}

function withRouteId(name: string, model: string): string {
  if (name === model || name.endsWith(` (${model})`)) return name
  return `${name} (${model})`
}

function displayNameCollides(choice: ModelMenuChoice, peers: readonly ModelMenuChoice[]): boolean {
  const name = friendlyDisplayName(choice)
  return peers.some(other =>
    other.provider === choice.provider
    && other.model !== choice.model
    && friendlyDisplayName(other) === name)
}

/** Friendly title with any encoded price suffix removed. Same-provider collisions append the route id. */
export function modelMenuDisplayName(choice: ModelMenuChoice, peers: readonly ModelMenuChoice[] = []): string {
  const name = friendlyDisplayName(choice)
  return displayNameCollides(choice, peers) ? withRouteId(name, choice.model) : name
}

/** Hover copy that always includes the gateway/route id. */
export function modelMenuRowTitle(choice: ModelMenuChoice, peers: readonly ModelMenuChoice[] = []): string {
  const visible = modelMenuDisplayName(choice, peers)
  const price = modelMenuPriceLabel(choice)
  const head = choice.providerLabel ?? choice.provider
  const main = price ? `${head} / ${visible} · ${price}` : `${head} / ${visible}`
  if (visible === choice.model || visible.endsWith(` (${choice.model})`)) return main
  return `${main} · ${choice.model}`
}

/** Actual billed price for the row, including a parsed name suffix. */
export function modelMenuPriceLabel(choice: ModelMenuChoice): string | undefined {
  return choice.priceLabel ?? splitCatalogModelLabel(modelMenuShortName(choice)).priceLabel
}

/** Struck official/list price, only when an actual price is also known or a comparison was encoded. */
export function modelMenuOfficialPriceLabel(choice: ModelMenuChoice): string | undefined {
  return choice.officialPriceLabel ?? splitCatalogModelLabel(modelMenuShortName(choice)).officialPriceLabel
}

/** Group catalog choices by provider and filter them by a case-insensitive query. */
export function groupModelMenuChoices(choices: readonly ModelMenuChoice[], query: string): ModelMenuGroup[] {
  const needle = query.trim().toLowerCase()
  const matched = needle
    ? choices.filter(choice => choice.label.toLowerCase().includes(needle)
      || choice.model.toLowerCase().includes(needle)
      || choice.provider.toLowerCase().includes(needle)
      // The provider display name is a separate search channel: a catalog may
      // name a provider differently from its id, and callers search by name.
      || (choice.providerLabel?.toLowerCase().includes(needle) ?? false))
    : choices
  const groups: Array<{ provider: string; name: string; items: ModelMenuChoice[] }> = []
  for (const choice of matched) {
    const sep = choice.label.indexOf(' / ')
    const name = choice.providerLabel ?? (sep > 0 ? choice.label.slice(0, sep) : choice.provider)
    const last = groups.at(-1)
    if (last && last.provider === choice.provider) last.items.push(choice)
    else groups.push({ provider: choice.provider, name, items: [choice] })
  }
  return groups
}
