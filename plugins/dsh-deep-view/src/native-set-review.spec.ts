// The behaviour the review of the native component set (#80) asked for, on the
// parts that need no DOM: normalisation, validator limits, deepui-lang lowering,
// streaming placeholders, the answer text and the protocol text.
import { describe, expect, it } from 'vitest'
import { answerText } from './answer-text.ts'
import type { ViewNode } from './contracts.ts'
import { checkShownView, validateViewAnswer } from './core/index.js'
import { compileDeepUiLang } from './lang/index.ts'
import { DEEP_VIEW_PROMPT } from './prompt.ts'

const lines = (...rows: string[]) => rows.join('\n')

describe('native component set: normalisation and validator limits', () => {
  it('keeps a quiz answer a provider or a model wrote as digits', () => {
    const shown = checkShownView('', { type: 'quiz', id: 'quiz', questions: [
      { id: 'q1', label: '404 是什么', options: [{ label: '成功', value: '200' }, { label: '未找到', value: '404' }], answer: '404' },
    ] })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    const question = (shown.view.questions as { answer: unknown; options: { value?: unknown }[] }[])[0]!
    // The option values were already coerced to numbers, so the stored answer
    // has to follow them or both the strict check and the card's own marking fail.
    expect(question.options.map(option => option.value)).toEqual([200, 404])
    expect(question.answer).toBe(404)
    expect(validateViewAnswer(shown.view, 'quiz', { answers: { q1: 404 } })).toEqual({ answers: { q1: 404 } })
  })

  it('wraps a one-item tree child, kanban card and entity source like a top-level list', () => {
    const tree = checkShownView('', { type: 'tree', items: { label: '根', children: { label: '子' } } })
    expect(tree).not.toHaveProperty('error')
    expect('error' in tree ? undefined : (tree.view.items as { children: unknown }[])[0]!.children).toEqual([{ label: '子' }])

    const kanban = checkShownView('', { type: 'kanban', columns: { label: '待办', cards: { label: '写文档' } } })
    expect(kanban).not.toHaveProperty('error')
    expect('error' in kanban ? undefined : (kanban.view.columns as { cards: unknown }[])[0]!.cards).toEqual([{ label: '写文档' }])

    const entity = checkShownView('', { type: 'entity', label: 'A', sources: { label: '论文', url: 'https://example.com/a' } })
    expect(entity).not.toHaveProperty('error')
    expect('error' in entity ? undefined : entity.view.sources).toEqual([{ label: '论文', url: 'https://example.com/a' }])
  })

  it('refuses an entity rating whose max is below 1', () => {
    expect(checkShownView('', { type: 'entity', label: 'A', rating: { value: 0.2, max: 0.5 } }).error).toContain('expected a number from 1 to 10')
    expect(checkShownView('', { type: 'entity', label: 'A', rating: { value: 1, max: 1 } })).not.toHaveProperty('error')
  })

  it('refuses a quiz question id that would write through an answer object', () => {
    expect(checkShownView('', { type: 'quiz', id: 'quiz', questions: [
      { id: '__proto__', label: 'Q', options: [{ label: 'A' }, { label: 'B' }], answer: 'A' },
    ] }).error).toContain('expected a unique safe question id')
  })
})

describe('native component set: deepui-lang lowering', () => {
  it('accepts an entity source written as a Source() call and as a plain object', () => {
    for (const sources of ['[Source("说明", "https://example.com/docs")]', '[{ label: "说明", url: "https://example.com/docs" }]']) {
      const compiled = compileDeepUiLang(lines(`root = Entity({ label: "深度视图", sources: ${sources} })`), true)
      expect(compiled.state, sources).toBe('complete')
      if (compiled.state !== 'complete') throw new Error(`expected a complete card for ${sources}`)
      expect(compiled.shown.view.sources).toEqual([{ label: '说明', url: 'https://example.com/docs' }])
    }
  })
})

describe('native component set: streaming placeholders', () => {
  const streaming = (source: string) => {
    const compiled = compileDeepUiLang(source, false)
    if (compiled.state !== 'partial' || compiled.shown === undefined) throw new Error(`expected a partial card, got ${compiled.state}`)
    return { shown: compiled.shown, skeletons: compiled.skeletons ?? [] }
  }

  it('holds tabs and an accordion as one skeleton until two panels are written', () => {
    for (const call of ['Tabs("方案", [overview, details])', 'Accordion("方案", [overview, details])']) {
      const { shown, skeletons } = streaming(lines(
        'root = Stack([intro, panel, note])',
        'intro = Text("概览")',
        `panel = ${call}`,
        'overview = Stack([Text("一")])',
        'note = Text("注")',
      ))
      // One panel cannot pass validation, so the container is one skeleton and
      // the siblings written in the same update still show.
      expect(shown.view.children?.map(child => child.type), call).toEqual(['text', 'text'])
      expect(skeletons, call).toEqual([{ path: [], index: 1, shape: 'block' }])
    }
  })

  it('holds a sankey and a gantt as a chart skeleton until their own list is written', () => {
    const sankey = streaming(lines(
      'root = Stack([intro, flow])',
      'intro = Text("概览")',
      'flow = Chart("sankey", { links: [a, b, c] })',
      'a = { source: "A", target: "B", value: 10 }',
      'b = { source: "B", target: "C", value: 10 }',
    ))
    // Two links would already validate, so a half-written list must not reach
    // the validator and draw a chart that is missing a flow.
    expect(sankey.shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(sankey.skeletons).toEqual([{ path: [], index: 1, shape: 'chart' }])

    const gantt = streaming(lines(
      'root = Stack([intro, plan])',
      'intro = Text("概览")',
      'plan = Chart("gantt", { tasks: [first, second] })',
      'first = { label: "设计", start: "2026-01-01", end: "2026-01-10" }',
    ))
    expect(gantt.shown.view.children?.map(child => child.type)).toEqual(['text'])
    expect(gantt.skeletons).toEqual([{ path: [], index: 1, shape: 'chart' }])

    const complete = compileDeepUiLang(lines(
      'root = Stack([intro, plan])',
      'intro = Text("概览")',
      'plan = Chart("gantt", { tasks: [first, second] })',
      'first = { label: "设计", start: "2026-01-01", end: "2026-01-10" }',
      'second = { label: "实现", start: "2026-01-11", end: "2026-02-01" }',
    ), false)
    expect(complete.state).toBe('complete')
  })
})

describe('native component set: answer text', () => {
  const view: ViewNode = { type: 'stack', children: [
    { type: 'slider', id: 'people', label: '人数', min: 0, max: 100, value: 2 },
    { type: 'quiz', id: 'quiz', questions: [{ id: 'q1', label: 'Q', options: [{ label: 'A' }, { label: 'B' }], answer: 'A' }] },
    { type: 'flashcard', id: 'deck', label: '卡片', cards: [{ front: 'F', back: 'B' }] },
    { type: 'stepper', id: 'walk', label: '步骤', items: [{ label: 'S1' }, { label: 'S2' }] },
    { type: 'suggestions', id: 'next', items: [{ label: 'L', prompt: 'P' }] },
  ] }
  const inputs = { people: 40 }

  it('reports the card inputs alongside a quiz, flashcard or stepper answer', () => {
    expect(answerText({ title: 'T', view }, 'quiz', { answers: { q1: 'A' }, inputs })).toContain('人数=40')
    expect(answerText({ title: 'T', view }, 'deck', { seen: 1, inputs })).toContain('人数=40')
    expect(answerText({ title: 'T', view }, 'walk', { reached: 2, inputs })).toContain('人数=40')
  })

  it('leaves a follow-up chip as the prompt text alone', () => {
    expect(answerText({ title: 'T', view }, 'next', { chosen: 'P', inputs })).toBe('P')
  })
})

describe('native component set: protocol text', () => {
  it('states the diff character limit and the tree root limit the validator enforces', () => {
    expect(DEEP_VIEW_PROMPT).toContain('at most 120 lines and at most 4000 characters each')
    expect(DEEP_VIEW_PROMPT).toContain('at most 8 roots and 8 children per node')
  })
})
