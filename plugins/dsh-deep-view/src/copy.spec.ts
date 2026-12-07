import { describe, expect, it } from 'vitest'
import { uiEn, uiZh } from './copy.ts'
import { BATCH_TWO_VIEW_KEYS } from './view-keys.ts'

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
  it('maps every batch-two widget string onto a key both tables define', () => {
    for (const [english, key] of Object.entries(BATCH_TWO_VIEW_KEYS)) {
      expect(Object.hasOwn(uiZh, key), `${english} -> zh.${key}`).toBe(true)
      expect(Object.hasOwn(uiEn, key), `${english} -> en.${key}`).toBe(true)
    }
  })
  it('translates every widget string the shared key table maps', () => {
    // Every widget string the table maps, as the widget layer writes it: the
    // second component batch first, then the native component set (#80).
    const shown = [
      'Actions', 'Move {label} up', 'Move {label} down', '{label} minimum', '{label} maximum', '{point} of {max}',
      '{label} start', '{label} end', 'Question', 'Gauge', 'Recommended', 'Best for', 'Image unavailable',
      'Comparison', 'Before', 'After', 'Option', 'Score', '{label} weight', 'Best',
      'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun',
      'Page {n} of {total}', 'Page {n}', 'Previous', 'Next', 'Carousel',
      'min', 'q1', 'median', 'q3', 'max',
      'Diagram', 'Drawing the diagram…', 'The diagram could not be drawn: {reason}',
      'source', 'target', 'value', 'label', 'start', 'end', 'detail',
    ]
    expect(Object.keys(BATCH_TWO_VIEW_KEYS).sort()).toEqual([...shown].sort())
    for (const english of shown) {
      const key = BATCH_TWO_VIEW_KEYS[english]!
      // Chinese text must not fall back to the English string.
      expect(uiZh[key], `zh.${key}`).not.toBe(uiEn[key])
    }
  })
  it('translates the strings the component review added', () => {
    for (const key of ['details', 'trend', 'segmentedBar', 'attainment'] as const) {
      expect(Object.hasOwn(uiZh, key), `zh.${key}`).toBe(true)
      expect(Object.hasOwn(uiEn, key), `en.${key}`).toBe(true)
      // Chinese text must not fall back to the English string.
      expect(uiZh[key], `zh.${key}`).not.toBe(uiEn[key])
    }
  })
})
