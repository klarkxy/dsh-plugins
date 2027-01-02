import type { MergedModelCatalogItem, NormalizedGroupPricing } from './protocol.js'

export function formatCompactUsd(value: number): string {
  if (value === 0) return '$0'
  if (value >= 1) return `$${value.toFixed(2).replace(/\.00$/, '.0')}`
  if (value >= 0.01) return `$${value.toFixed(2).replace(/0$/, '')}`
  // roundUsd keeps six decimals; keep enough digits that a positive amount never formats as $0.
  let digits = 4
  let body = value.toFixed(digits)
  while (Number(body) === 0 && digits < 12) {
    digits += 1
    body = value.toFixed(digits)
  }
  return `$${body.replace(/0+$/, '').replace(/\.$/, '')}`
}

export function isFreeGroupPricing(pricing: NormalizedGroupPricing): boolean {
  if (pricing.groupRatio === 0) return true
  if (pricing.expressionState === 'dynamic' || pricing.expressionState === 'unavailable') return false
  if (pricing.quotaType === 1) return pricing.perCallUsd === 0
  return pricing.inputUsdPer1M === 0 && pricing.outputUsdPer1M === 0 && !((pricing.cacheReadUsdPer1M ?? 0) > 0)
}

/** Compact billed-price suffix written into the pi-ai catalog name. */
export function pickerPriceBadge(pricing: NormalizedGroupPricing): string {
  if (pricing.groupRatio === 0) {
    return pricing.quotaType === 1 ? '$0/call' : '$0'
  }
  if (pricing.expressionState === 'dynamic') return 'Dynamic pricing'
  if (pricing.expressionState === 'unavailable') return 'No fixed price'
  if (pricing.quotaType === 1) {
    if (pricing.perCallUsd === undefined) return 'No fixed price'
    return `${formatCompactUsd(pricing.perCallUsd)}/call`
  }
  const input = pricing.inputUsdPer1M
  const output = pricing.outputUsdPer1M
  if (input === undefined && output === undefined) return 'No fixed price'
  if (input !== undefined && output !== undefined) {
    if (input === 0 && output === 0 && !((pricing.cacheReadUsdPer1M ?? 0) > 0)) return '$0'
    return `${formatCompactUsd(input)}/${formatCompactUsd(output)}`
  }
  if (input !== undefined) return `${formatCompactUsd(input)}/—`
  return `—/${formatCompactUsd(output!)}`
}

export function catalogModelDisplayName(model: Pick<MergedModelCatalogItem, 'bareModel' | 'displayName'>): string {
  const display = model.displayName.trim()
  return display || model.bareModel
}

export function modelsForGroup(models: readonly MergedModelCatalogItem[], groupName: string): MergedModelCatalogItem[] {
  return models.filter(model => model.groups.some(row => row.group === groupName))
}

export function groupPricingOf(model: MergedModelCatalogItem, groupName: string): NormalizedGroupPricing | undefined {
  return model.groups.find(row => row.group === groupName)
}

/** Multiline hover copy for one model's stable group price. */
export function formatModelPriceTooltip(zh: boolean, model: MergedModelCatalogItem, pricing: NormalizedGroupPricing): string {
  const title = catalogModelDisplayName(model) === model.bareModel
    ? model.bareModel
    : `${catalogModelDisplayName(model)} (${model.bareModel})`
  const lines = [title]
  if (pricing.groupRatio === 0) {
    lines.push(pricing.quotaType === 1
      ? (zh ? '免费 · $0 / 次' : 'Free · $0 / call')
      : (zh ? '免费 · $0 / 1M' : 'Free · $0 / 1M'))
    if (pricing.expressionState === 'dynamic') {
      lines.push(zh ? '原计费方式：表达式动态计价（分组倍率 ×0）' : 'Base billing: expression-priced (group ratio ×0)')
    } else if (pricing.expressionState === 'unavailable') {
      lines.push(zh ? '原计费方式：未公开表达式（分组倍率 ×0）' : 'Base billing: undisclosed expression (group ratio ×0)')
    } else if (pricing.billingMode === 'tiered_expr') {
      lines.push(zh ? '表达式计价 · 已含分组倍率 ×0' : 'Expression-priced · group ratio ×0 included')
    }
    return lines.join('\n')
  }
  if (pricing.expressionState === 'dynamic') {
    lines.push(zh
      ? '按表达式动态计价：价格随上下文长度、时段或请求参数变化，无固定单价'
      : 'Expression-priced: rate varies by context length, time window or request parameters; no fixed list price')
    lines.push(zh ? `分组倍率 ×${Number(pricing.groupRatio.toFixed(3))}` : `Group ratio ×${Number(pricing.groupRatio.toFixed(3))}`)
    return lines.join('\n')
  }
  if (pricing.expressionState === 'unavailable') {
    lines.push(zh ? '站点未公开计费表达式，无法给出稳定标价' : 'Site did not disclose the billing expression; no stable list price')
    lines.push(zh ? `分组倍率 ×${Number(pricing.groupRatio.toFixed(3))}` : `Group ratio ×${Number(pricing.groupRatio.toFixed(3))}`)
    return lines.join('\n')
  }
  if (pricing.quotaType === 1) {
    if (pricing.perCallUsd === 0) {
      lines.push(zh ? '免费 · $0 / 次' : 'Free · $0 / call')
    } else if (pricing.perCallUsd === undefined) {
      lines.push(zh ? '暂无稳定按次标价' : 'No stable per-call list price')
    } else {
      lines.push(zh ? `每次 ${formatCompactUsd(pricing.perCallUsd)}` : `${formatCompactUsd(pricing.perCallUsd)} / call`)
    }
    return lines.join('\n')
  }

  const input = pricing.inputUsdPer1M
  const output = pricing.outputUsdPer1M
  if (input === 0 && output === 0 && !((pricing.cacheReadUsdPer1M ?? 0) > 0)) {
    lines.push(zh ? '免费 · $0 / 1M' : 'Free · $0 / 1M')
  } else if (input === undefined && output === undefined) {
    lines.push(zh ? '暂无稳定标价' : 'No stable list price')
    return lines.join('\n')
  }
  if (input !== undefined) lines.push(zh ? `输入 ${formatCompactUsd(input)} / 1M` : `Input ${formatCompactUsd(input)} / 1M`)
  else lines.push(zh ? '输入价格未披露固定值' : 'Input price is not a disclosed fixed rate')
  if (output !== undefined) lines.push(zh ? `输出 ${formatCompactUsd(output)} / 1M` : `Output ${formatCompactUsd(output)} / 1M`)
  else lines.push(zh ? '输出价格未披露固定值' : 'Output price is not a disclosed fixed rate')
  if (pricing.cacheReadUsdPer1M !== undefined) {
    lines.push(zh ? `缓存读取 ${formatCompactUsd(pricing.cacheReadUsdPer1M)} / 1M` : `Cache read ${formatCompactUsd(pricing.cacheReadUsdPer1M)} / 1M`)
  }
  if (pricing.billingMode === 'tiered_expr') {
    lines.push(zh ? `表达式计价 · 已含分组倍率 ×${Number(pricing.groupRatio.toFixed(3))}` : `Expression-priced · group ratio ×${Number(pricing.groupRatio.toFixed(3))} included`)
  }
  return lines.join('\n')
}
