import { describe, expect, it } from 'vitest'
import { uiEn, uiZh } from './copy.ts'
import { VIEW_KEYS } from './view-keys.ts'

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]!).sort()

describe('deep-view copy tables', () => {
  it('keeps the Chinese and English tables on the same keys with real text', () => {
    expect(Object.keys(uiEn).sort()).toEqual(Object.keys(uiZh).sort())
    for (const [key, text] of Object.entries(uiZh)) expect(text.trim(), `zh.${key}`).not.toBe('')
    for (const [key, text] of Object.entries(uiEn)) expect(text.trim(), `en.${key}`).not.toBe('')
  })
  it('keeps the same placeholders in both languages', () => {
    for (const key of Object.keys(uiZh)) {
      expect(placeholders(uiZh[key as keyof typeof uiZh]), `zh.${key}`).toEqual(placeholders(uiEn[key as keyof typeof uiZh]))
    }
  })
  it('maps every shared view key onto a copy entry defined in both languages', () => {
    for (const [english, key] of Object.entries(VIEW_KEYS)) {
      expect(Object.hasOwn(uiZh, key), `${english} -> zh.${key}`).toBe(true)
      expect(Object.hasOwn(uiEn, key), `${english} -> en.${key}`).toBe(true)
      expect(uiZh[key], `zh.${key}`).not.toBe(uiEn[key])
    }
  })
  it('translates core UI strings in both tables', () => {
    for (const key of ['details', 'trend', 'segmentedBar', 'attainment', 'scatterPointHint', 'legacyCard', 'legacyNotice'] as const) {
      expect(Object.hasOwn(uiZh, key), `zh.${key}`).toBe(true)
      expect(Object.hasOwn(uiEn, key), `en.${key}`).toBe(true)
      expect(uiZh[key], `zh.${key}`).not.toBe(uiEn[key])
    }
  })
})
