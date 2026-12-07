// Non-DOM validation, streaming placeholder, and protocol tests for kept components.
import { describe, expect, it } from 'vitest'
import { answerText } from './answer-text.ts'
import type { ViewNode } from './contracts.ts'
import { checkShownView, validateViewAnswer } from './core/index.js'
import { compileDeepUiLang } from './lang/index.ts'
import { DEEP_VIEW_SKILL } from './skill.ts'

const lines = (...rows: string[]) => rows.join('\n')

describe('kept component set: normalisation and validator limits', () => {
  it('coerces scatter coordinates without mutating category values', () => {
    const shown = checkShownView('', {
      type: 'chart',
      kind: 'scatter',
      id: 'plot',
      data: [{ day: '1', cost: '12', group: '200' }],
      xKey: 'day',
      yKey: 'cost',
      colorKey: 'group',
    })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.view.data?.[0]).toEqual({ day: 1, cost: 12, group: '200' })
  })

  it('refuses a scatter selection with duplicate values', () => {
    const view: ViewNode = {
      type: 'stack',
      children: [
        { type: 'chart', kind: 'scatter', id: 'plot', data: [{ x: 1, y: 2, k: 'A' }], xKey: 'x', yKey: 'y', colorKey: 'k' },
        { type: 'submit', id: 'send', label: 'Send' },
      ],
    }
    expect(validateViewAnswer(view, 'send', { inputs: { plot: ['A', 'A'] } }).error).toContain('duplicate')
  })
})

describe('kept component set: streaming placeholders', () => {
  const streaming = (source: string) => {
    const compiled = compileDeepUiLang(source, false)
    if (compiled.state !== 'partial' || compiled.shown === undefined) throw new Error(`expected a partial card, got ${compiled.state}`)
    return { shown: compiled.shown, skeletons: compiled.skeletons ?? [] }
  }

  it('holds tabs as one skeleton until two panels are written', () => {
    const { shown, skeletons } = streaming(lines(
      'root = Stack([intro, panel, note])',
      'intro = Text("概览")',
      'panel = Tabs("方案", [overview, details])',
      'overview = Stack([Text("一")])',
      'note = Text("注")',
    ))
    expect(shown.view.children?.map(child => child.type)).toEqual(['text', 'text'])
    expect(skeletons).toEqual([{ path: [], index: 1, shape: 'block' }])
  })
})

describe('kept component set: answer text', () => {
  const view: ViewNode = {
    type: 'stack',
    children: [
      { type: 'slider', id: 'people', label: '人数', min: 0, max: 100, value: 2 },
      { type: 'submit', id: 'send', label: '确认方案' },
    ],
  }
  const inputs = { people: 40 }

  it('reports card inputs alongside a submit answer', () => {
    expect(answerText({ title: 'T', view }, 'send', { inputs })).toContain('人数=40')
  })
})

describe('kept component set: protocol text', () => {
  it('states table and map limits in the skill reference', () => {
    expect(DEEP_VIEW_SKILL).toContain('up to 8 `Col` columns and 50 rows')
    expect(DEEP_VIEW_SKILL).toContain('locations`: 1–60')
  })
})
