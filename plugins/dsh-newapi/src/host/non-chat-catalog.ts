import { MEDIA_SERVICE_KINDS, classifyNonChatCapabilities, type MediaServiceKind, type NonChatModelItem } from '../media-protocol.js'
import type { ManualModelMeta } from '../protocol.js'
import type { NewApiGroupDescriptor, NewApiPricingResponse } from './pat-client.js'
import { computeGroupPricing } from './sync-engine.js'

export interface NonChatCatalogInput {
  siteId: string
  userDefaultGroup?: string
  userGroups: Record<string, NewApiGroupDescriptor> | null
  pricing: NewApiPricingResponse
  modelMeta?: Record<string, ManualModelMeta>
  displayNameOf?: (bareModel: string) => string | undefined
}

/** Build the non-chat catalog (image / tts / stt / video) without disturbing chat-only pi-ai profiles. */
export function buildNonChatCatalog(input: NonChatCatalogInput): NonChatModelItem[] {
  const { siteId, userDefaultGroup = 'default', userGroups, pricing, modelMeta = {}, displayNameOf } = input
  const groupRatioMap = pricing.group_ratio ?? {}
  const pricingUsableGroup = pricing.usable_group ?? {}
  const usableGroupMap = new Map<string, { description: string; ratio: number }>()
  if (userGroups && Object.keys(userGroups).length > 0) {
    for (const [name, descObj] of Object.entries(userGroups)) {
      if (!name) continue
      const ratio = typeof groupRatioMap[name] === 'number' ? groupRatioMap[name] : typeof descObj?.ratio === 'number' ? descObj.ratio : 1
      usableGroupMap.set(name, { description: descObj?.desc || pricingUsableGroup[name] || name, ratio })
    }
  } else if (Object.keys(pricingUsableGroup).length > 0) {
    for (const [name, desc] of Object.entries(pricingUsableGroup)) {
      if (!name) continue
      usableGroupMap.set(name, { description: desc || name, ratio: typeof groupRatioMap[name] === 'number' ? groupRatioMap[name] : 1 })
    }
  } else {
    usableGroupMap.set(userDefaultGroup, { description: userDefaultGroup, ratio: typeof groupRatioMap[userDefaultGroup] === 'number' ? groupRatioMap[userDefaultGroup] : 1 })
  }

  const rows: NonChatModelItem[] = []
  const seen = new Set<string>()
  for (const item of pricing.data ?? []) {
    const bareModel = item?.model_name?.trim()
    if (!bareModel || seen.has(bareModel)) continue
    const rawEnableGroups = Array.isArray(item.enable_groups) && item.enable_groups.length > 0 ? item.enable_groups : [userDefaultGroup]
    const allowedGroups = rawEnableGroups.filter(group => usableGroupMap.has(group))
    if (allowedGroups.length === 0) continue
    const override = modelMeta[bareModel]?.nonChatCapabilities
    const capabilities: MediaServiceKind[] = Array.isArray(override)
      ? MEDIA_SERVICE_KINDS.filter(kind => override.includes(kind))
      : classifyNonChatCapabilities(item)
    if (capabilities.length === 0) continue
    seen.add(bareModel)
    rows.push({
      siteId,
      bareModel,
      displayName: displayNameOf?.(bareModel)?.trim() || bareModel,
      capabilities,
      supportedEndpointTypes: item.supported_endpoint_types ?? [],
      groups: allowedGroups.map(group => {
        const meta = usableGroupMap.get(group)!
        return computeGroupPricing({ group, description: meta.description, groupRatio: meta.ratio, item, topLevelCacheRatios: pricing.cache_ratio })
      }),
    })
  }
  return rows.sort((a, b) => a.bareModel.localeCompare(b.bareModel))
}
