import { describe, expect, it } from 'vitest'
import { isFixedBillingExpr, normalizeBillingExpr, parseBillingExpr } from './billing-expr.js'

describe('billing_expr parser', () => {
  it('extracts fixed token rates from unconditional linear tier expressions', () => {
    expect(parseBillingExpr('tier("base", p * 2 + c * 10 + cr * 0.2 + cc * 2.5 + cc1h * 4)')).toEqual({
      kind: 'token', inputUsdPer1M: 2, outputUsdPer1M: 10, cacheReadUsdPer1M: 0.2,
    })
    expect(parseBillingExpr('tier("base", p * 1.75 + cr * 0.175 + c * 14)')).toEqual({
      kind: 'token', inputUsdPer1M: 1.75, outputUsdPer1M: 14, cacheReadUsdPer1M: 0.175,
    })
    expect(parseBillingExpr('v1:tier("standard", p * 0.75 + c * 3.75 + cr * 0.075)')).toEqual({
      kind: 'token', inputUsdPer1M: 0.75, outputUsdPer1M: 3.75, cacheReadUsdPer1M: 0.075,
    })
    expect(parseBillingExpr('p * 2 + c * 8')).toEqual({ kind: 'token', inputUsdPer1M: 2, outputUsdPer1M: 8 })
    expect(parseBillingExpr('tier("base", c * 5 + p * 1)')).toEqual({ kind: 'token', inputUsdPer1M: 1, outputUsdPer1M: 5 })
  })

  it('recognizes fixed per-request prices and constant v1 expressions', () => {
    expect(parseBillingExpr('tier("standard", fixed(0.02))')).toEqual({ kind: 'per_call', perCallUsd: 0.02 })
    expect(parseBillingExpr('tier("base", fixed(0.02))')).toEqual({ kind: 'per_call', perCallUsd: 0.02 })
    // v1 constant expressions are USD * 1M, so 60000 is $0.06 per request.
    expect(parseBillingExpr('tier("per_call", 60000)')).toEqual({ kind: 'per_call', perCallUsd: 0.06 })
    expect(isFixedBillingExpr('tier("base", fixed(0.02))')).toBe(true)
  })

  it('reports context tiers, time windows and request-param conditions as dynamic', () => {
    expect(parseBillingExpr('len <= 200000 ? tier("short", p * 2 + c * 12) : tier("long", p * 4 + c * 18)').kind).toBe('dynamic')
    expect(parseBillingExpr('weekday("Asia/Shanghai") >= 1 && hour("Asia/Shanghai") >= 9 ? tier("peak", p * 0.3 + c * 1.2) : tier("off_peak", p * 0.15 + c * 0.6)').kind).toBe('dynamic')
    expect(parseBillingExpr('service_tier == "priority" ? tier("fast", p * 2 + c * 10) : tier("short", p * 1 + c * 5)').kind).toBe('dynamic')
    expect(parseBillingExpr('param("quality") == "4k" ? tier("4k", 90000) : tier("1k", 40000)').kind).toBe('dynamic')
    // Tier names containing probe-like words or '?' must not trip the dynamic scan.
    expect(parseBillingExpr('tier("peak_hour_day_len_param?", p * 1 + c * 5)')).toEqual({
      kind: 'token', inputUsdPer1M: 1, outputUsdPer1M: 5,
    })
    // Escaped quotes inside tier names must not break unwrapping.
    expect(parseBillingExpr('tier("base\\"vip", p * 2 + c * 10)')).toEqual({
      kind: 'token', inputUsdPer1M: 2, outputUsdPer1M: 10,
    })
    // Scientific notation with '+' exponent and unary '+' must parse cleanly.
    expect(parseBillingExpr('tier("base", p * 2e+0 + c * 1e+1)')).toEqual({
      kind: 'token', inputUsdPer1M: 2, outputUsdPer1M: 10,
    })
  })

  it('reports missing, empty, negative, or cache/extra-only charges safely', () => {
    expect(parseBillingExpr(undefined)).toEqual({ kind: 'unavailable' })
    expect(parseBillingExpr('')).toEqual({ kind: 'unavailable' })
    expect(parseBillingExpr('   ')).toEqual({ kind: 'unavailable' })
    expect(parseBillingExpr('tier("base", p * 2 * image_count)').kind).toBe('dynamic')
    expect(parseBillingExpr('tier("base", p * 2 + c * 10 + image_count * 5)').kind).toBe('dynamic')
    expect(parseBillingExpr('tier("base", p * -1 + c * 5)').kind).toBe('dynamic')
    expect(parseBillingExpr('tier("base", p * 0 + c * 0 + cr * 0.2)').kind).toBe('dynamic')
    expect(parseBillingExpr('tier("base", p * 0 + c * 0 + cc * 2.5)').kind).toBe('dynamic')
    expect(parseBillingExpr('len * 2').kind).toBe('dynamic')
    expect(isFixedBillingExpr(undefined)).toBe(false)
  })

  it('normalizes whitespace and version prefixes for stable change detection', () => {
    expect(normalizeBillingExpr('v1:tier("base",   p * 2 +  c * 10)')).toBe('tier("base",p*2+c*10)')
    expect(normalizeBillingExpr('tier("base", p * 2 + c * 10)')).toBe(normalizeBillingExpr('v1:tier("base",p*2+c*10)'))
    expect(normalizeBillingExpr('tier("base", p * 2)')).not.toBe(normalizeBillingExpr('tier("base", p * 3)'))
    // Spaces and escaped quotes inside string literals are preserved.
    expect(normalizeBillingExpr('tier("off peak", p * 1)')).toContain('off peak')
    expect(normalizeBillingExpr('param("quality") == "a\\"b  c" ? 60000 : 30000')).not.toBe(
      normalizeBillingExpr('param("quality") == "a\\"b c" ? 60000 : 30000'),
    )
  })
})