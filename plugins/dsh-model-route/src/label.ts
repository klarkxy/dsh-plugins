/**
 * Parse friendly titles and encoded prices out of catalog model names.
 * Pure and browser-safe; no React, no host imports.
 */

const COMBINING_STRIKE = '\u0336'
const PRICE_TOKEN = /^(?:\$[0-9]+(?:\.[0-9]+)?(?:\/(?:\$[0-9]+(?:\.[0-9]+)?|—))?(?:\/(?:call|1M|次))?|—\/\$[0-9]+(?:\.[0-9]+)?|免费(?:\/次)?|Free(?:\/call)?|价格非固定|No fixed price)$/
const UNKNOWN_PRICE_ZH = '无固定标价'
const UNKNOWN_PRICE_EN = 'No fixed price'

function isPriceToken(raw: string): boolean {
  return PRICE_TOKEN.test(raw.trim())
}

function stripCombiningStrike(raw: string): { live: string; struck: string } {
  let live = ''
  let struck = ''
  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index]!
    if (ch === COMBINING_STRIKE) continue
    if (raw[index + 1] === COMBINING_STRIKE) struck += ch
    else live += ch
  }
  return {
    live: live.replace(/\s+/g, ' ').trim(),
    struck: struck.replace(/\s+/g, ' ').trim(),
  }
}

function firstPriceToken(raw: string): string | undefined {
  const parts = raw.split(/\s+/).filter(Boolean)
  return parts.find(isPriceToken)
}

export interface CatalogModelLabelParts {
  readonly displayName: string
  readonly priceLabel?: string
  readonly officialPriceLabel?: string
}

/**
 * Split a catalog model name into a friendly title and any encoded prices.
 *
 * New API writes `Display Name · $1.50/$3.0` (actual group-adjusted fixed
 * rate). Magpie writes `Display Name · KLARKXY`, which is not a price and
 * stays in the title. Combining-strikethrough official rates are kept as a
 * comparison only when an unstruck actual price is also present; otherwise
 * a dedicated "no fixed price" label is supplied so a struck official rate
 * never stands alone.
 */
export function splitCatalogModelLabel(name: string): CatalogModelLabelParts {
  const trimmed = name.trim()
  if (!trimmed) return { displayName: name }
  const sep = trimmed.lastIndexOf(' · ')
  if (sep <= 0) {
    const { live, struck } = stripCombiningStrike(trimmed)
    if (!struck) return { displayName: trimmed }
    return finishLabel(live || trimmed.replaceAll(COMBINING_STRIKE, ''), firstPriceToken(live), firstPriceToken(struck))
  }
  const head = trimmed.slice(0, sep).trim()
  const tail = trimmed.slice(sep + 3).trim()
  const { live, struck } = stripCombiningStrike(tail)
  const livePrice = firstPriceToken(live)
  const struckPrice = firstPriceToken(struck)
  if (!livePrice && !struckPrice && !isPriceToken(tail.replaceAll(COMBINING_STRIKE, ''))) {
    return { displayName: trimmed }
  }
  return finishLabel(head, livePrice ?? (isPriceToken(live) ? live : undefined), struckPrice)
}

function finishLabel(displayName: string, actual: string | undefined, official: string | undefined): CatalogModelLabelParts {
  if (actual && official && actual !== official) {
    return { displayName, priceLabel: actual, officialPriceLabel: official }
  }
  if (actual) return { displayName, priceLabel: actual }
  if (official) return { displayName, priceLabel: UNKNOWN_PRICE_EN, officialPriceLabel: official }
  return { displayName }
}

export const MODEL_MENU_UNKNOWN_PRICE = { zh: UNKNOWN_PRICE_ZH, en: UNKNOWN_PRICE_EN } as const
