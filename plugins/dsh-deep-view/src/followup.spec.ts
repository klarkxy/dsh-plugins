import { describe, expect, it } from 'vitest'
import { uiEn, uiZh } from './copy.ts'
import { ASK_NAME_MAX, FOLLOWUP_MAX_CHARS, SELECTION_MAX_CHARS, askName, clip, followupText, selectionFollowup } from './followup.ts'

// The element builders speak the widget layer's English template keys; client.tsx
// maps them onto the plugin locale (see the viewT contract there). The selection
// builder speaks the plugin locale's copy keys, because its surface receives the
// framework `t` seat bound to the `deep-view` namespace.
const t = (key: string, params?: Record<string, unknown>) =>
  key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? '{' + name + '}'))
const copyT = (table: Record<string, string>) => (key: string, params?: Record<string, unknown>) =>
  (table[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? '{' + name + '}'))
const en = copyT(uiEn as Record<string, string>)
const zh = copyT(uiZh as Record<string, string>)

describe('element follow-up text', () => {
  it('names the card, the element and its detail or value', () => {
    expect(followupText('Request call chain', { label: 'API gateway', detail: 'auth and rate limiting' }, t))
      .toBe('About API gateway in Request call chain (auth and rate limiting):')
    expect(followupText('Sales', { label: 'Q3', detail: 'Revenue', value: '120' }, t)).toBe('About Q3 in Sales (Revenue · 120):')
  })
  it('drops the parts a card does not have and refuses an element without a label', () => {
    expect(followupText('Sales', { label: 'Q3' }, t)).toBe('About Q3 in Sales:')
    expect(followupText('', { label: 'Q3', detail: 'Revenue' }, t)).toBe('About Q3 (Revenue):')
    expect(followupText('', { label: 'Q3' }, t)).toBe('About Q3:')
    expect(followupText('Sales', { label: '   ' }, t)).toBeUndefined()
  })
  it('collapses whitespace and keeps every variant inside the length limit', () => {
    const long = 'x'.repeat(2000)
    const text = followupText(long, { label: '  ' + long + '\n' + long + '  ', detail: long, value: long }, t)!
    expect(text.length).toBeLessThanOrEqual(FOLLOWUP_MAX_CHARS)
    expect(text).toContain('…')
    expect(text).not.toMatch(/\s{2}|\n/)
    expect(clip('a  b\nc', 40)).toBe('a b c')
  })
})

describe('selection instructions', () => {
  it('quotes the selected passage for each action in both languages', () => {
    expect(selectionFollowup('explain', '  the failing step  ', en)).toBe('Explain this passage: "the failing step"')
    expect(selectionFollowup('draw', 'the call chain', en)).toBe('Draw a diagram for this passage: "the call chain"')
    expect(selectionFollowup('example', 'the call chain', en)).toBe('Give an example of this passage: "the call chain"')
    expect(selectionFollowup('explain', '  the failing step  ', zh)).toBe('请解释这段内容：「the failing step」')
    expect(selectionFollowup('draw', 'the call chain', zh)).toBe('请为这段内容画图说明：「the call chain」')
    expect(selectionFollowup('example', 'the call chain', zh)).toBe('请举例说明这段内容：「the call chain」')
  })
  it('keeps line breaks, clips a long passage and refuses a blank selection', () => {
    const passage = 'line one\nline two' + 'x'.repeat(SELECTION_MAX_CHARS)
    const text = selectionFollowup('explain', passage, en)!
    expect(text).toContain('line one\nline two')
    expect(text.endsWith('…"')).toBe(true)
    expect(text.length).toBeLessThanOrEqual(SELECTION_MAX_CHARS + 40)
    expect(selectionFollowup('explain', passage, zh)!.endsWith('…」')).toBe(true)
    expect(selectionFollowup('explain', '   ', en)).toBeUndefined()
    expect(selectionFollowup('explain', '   ', zh)).toBeUndefined()
  })
})

describe('ask button name', () => {
  it('names the element and clips a long label', () => {
    expect(askName({ label: 'API gateway' }, t)).toBe('Ask about API gateway')
    expect(askName({ label: 'x'.repeat(200) }, t).length).toBeLessThanOrEqual('Ask about '.length + ASK_NAME_MAX)
  })
})
