import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEEP_VIEW_FENCE_LANGUAGES, compileDeepUi, parseDeepUi } from './parser.ts'
import { checkShownView, resolve, validateView, validateViewAnswer, viewBindings, viewScope } from './core/index.js'
import { checkedAnswer } from './answers.ts'
import { answerText, legacyAnswer } from './answer-text.ts'
import { WidgetCard } from './widget.tsx'
import type { ViewNode } from './contracts.ts'

// Deprecated components and the deprecated JSON form stay fully supported: a
// historical session must normalise, validate, render, answer and restore
// exactly as before. Only the recommendation was removed from prompt.ts,
// skill.ts and both READMEs.

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const embedMock = vi.hoisted(() => vi.fn())
vi.mock('vega-embed', () => ({ default: embedMock }))

let createRoot: typeof import('react-dom/client').createRoot
let explore: typeof import('./explore.tsx')
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
  explore = await import('./explore.tsx')
})
afterEach(() => { embedMock.mockReset(); document.body.innerHTML = '<div id="root"></div>' })

const t = (key: string) => key
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }

// Fixed historical JSON samples: one per deprecated component or old form.
const JSON_WITH_TITLE = '{"title":"历史卡片","view":{"type":"metric","label":"合计","value":42,"unit":"元"}}'
const BARE_VIEW_NODE = '{"type":"stack","children":[{"type":"text","text":"旧写法"},{"type":"number","id":"price","label":"单价","value":4},{"type":"slider","id":"count","label":"数量","min":0,"max":10,"value":2},{"type":"metric","label":"合计","value":{"=":"price * count"}}]}'
const FORM = '{"type":"form","id":"confirm_spec","submitLabel":"提交配置","cancelLabel":"取消","fields":[{"id":"note","label":"补充约束","placeholder":"可选填写窗口期","value":"","multiline":true}]}'
const CONFIRM = '{"type":"stack","children":[{"type":"text","text":"是否按这组参数继续生成迁移计划？"},{"type":"confirm","id":"plan","confirmLabel":"继续生成","cancelLabel":"暂不继续"}]}'
const OPTIONS_MULTI = '{"type":"options","id":"next","multi":true,"allowCustom":true,"customPlaceholder":"或者输入其他关注点","options":[{"label":"生成隔离验收脚本","description":"输出可直接运行的 Playwright 测试用例"},{"label":"查看完整配置项","description":"展开高级参数与默认值表"}]}'
const EXPLORE = '{"type":"explore","id":"plot","data":[{"day":1,"cost":12,"team":"A"},{"day":2,"cost":18,"team":"B"}],"xKey":"day","yKey":"cost","colorKey":"team"}'
const EXPLORE_CARD = '{"type":"stack","children":[{"type":"explore","id":"plot","data":[{"day":1,"cost":12,"team":"A"},{"day":2,"cost":18,"team":"B"}],"xKey":"day","yKey":"cost","colorKey":"team"},{"type":"submit","id":"send","label":"提交选择"}]}'
const EXPLORE_INTERVAL = '{"type":"stack","children":[{"type":"explore","id":"plot","select":"interval","data":[{"day":1,"cost":12,"team":"A"},{"day":2,"cost":18,"team":"B"}],"xKey":"day","yKey":"cost"},{"type":"submit","id":"send","label":"提交选择"}]}'

const SAMPLES = [
  ['JSON fence body with title and view', JSON_WITH_TITLE],
  ['bare ViewNode JSON body', BARE_VIEW_NODE],
  ['form', FORM],
  ['confirm', CONFIRM],
  ['options with multi and allowCustom', OPTIONS_MULTI],
  ['explore', EXPLORE],
  ['explore card with submit', EXPLORE_CARD],
  ['explore card with an interval selection', EXPLORE_INTERVAL],
] as const

function compile(body: string) {
  const compiled = compileDeepUi(body, true)
  if (compiled.state !== 'complete') throw new Error(`historical body no longer compiles: ${body}`)
  return compiled.shown
}

describe('deprecated components and the old JSON form', () => {
  it.each(SAMPLES)('still normalises and validates the %s', (_name, body) => {
    const shown = compile(body)
    expect(validateView(shown.view)).toMatchObject({ ok: true })
    // The fence compiler and the direct normaliser agree on the same card.
    const sent = JSON.parse(body) as Record<string, unknown>
    expect(checkShownView(sent.title, Object.hasOwn(sent, 'view') ? sent.view : sent)).toEqual(shown)
  })

  it.each(SAMPLES)('still renders the %s', (_name, body) => {
    const shown = compile(body)
    const markup = renderToStaticMarkup(<WidgetCard title={shown.title} view={shown.view} t={t} labels={labels} localOnly />)
    expect(markup).toContain('dvui-')
  })

  it('keeps the JSON title and the formula of a bare ViewNode body', () => {
    expect(compile(JSON_WITH_TITLE).title).toBe('历史卡片')
    const view = compile(BARE_VIEW_NODE).view
    const metric = view.children?.find(node => node.type === 'metric')
    expect(metric).toBeDefined()
    expect(resolve(metric!.value, viewScope(view))).toBe(8)
    expect(resolve(metric!.value, viewScope(view, { price: 6 }))).toBe(12)
  })

  it('answers and restores a form card exactly as before', () => {
    const view = compile(FORM).view
    const values = validateViewAnswer(view, 'confirm_spec', { fields: { note: '窗口期' } })
    expect(values.error).toBeUndefined()
    expect(values.fields).toEqual({ note: '窗口期' })
    expect(validateViewAnswer(view, 'confirm_spec', { canceled: true })).toEqual({ canceled: true })
    const card = { id: 'v1', title: '技术方案确认', view }
    expect(answerText(card, 'confirm_spec', values)).toBe('技术方案确认\n补充约束: 窗口期')
    expect(checkedAnswer({ id: 'v1', action: 'confirm_spec', values }, 'v1', view, 1)).toEqual({ id: 'v1', action: 'confirm_spec', values })
    expect(legacyAnswer(card, '技术方案确认\n补充约束: 窗口期')).toMatchObject({ id: 'v1', action: 'confirm_spec' })
  })

  it('answers and restores a confirm card exactly as before', () => {
    const view = compile(CONFIRM).view
    const values = validateViewAnswer(view, 'plan', { confirmed: true })
    expect(values).toEqual({ confirmed: true })
    const card = { id: 'v2', title: '迁移计划', view }
    expect(answerText(card, 'plan', values)).toBe('迁移计划\n继续生成')
    expect(checkedAnswer({ id: 'v2', action: 'plan', values }, 'v2', view)).toEqual({ id: 'v2', action: 'plan', values })
    expect(legacyAnswer(card, '迁移计划\n暂不继续')).toMatchObject({ action: 'plan', values: { confirmed: false } })
  })

  it('answers options with multi and allowCustom exactly as before', () => {
    const view = compile(OPTIONS_MULTI).view
    const values = validateViewAnswer(view, 'next', { selected: ['生成隔离验收脚本', '其他关注点'] })
    expect(values).toEqual({ selected: ['生成隔离验收脚本', '其他关注点'] })
    const card = { id: 'v3', title: '下一步', view }
    expect(answerText(card, 'next', values)).toBe('下一步\n生成隔离验收脚本, 其他关注点')
    expect(checkedAnswer({ id: 'v3', action: 'next', values }, 'v3', view)).toEqual({ id: 'v3', action: 'next', values })
    // Two custom entries stay rejected, and a single-select card keeps one pick.
    expect(validateViewAnswer(view, 'next', { selected: ['a', 'b'] }).error).toBeDefined()
    const single = compile('{"type":"options","id":"next","options":[{"label":"One"},{"label":"Two"}]}').view
    expect(validateViewAnswer(single, 'next', { selected: ['One', 'Two'] })).toEqual({ selected: ['One'] })
  })

  it('keeps the explore bindings, answer values and render', async () => {
    const view = compile(EXPLORE_CARD).view
    expect(viewBindings(view)).toEqual([expect.objectContaining({ id: 'plot', kind: 'explore' })])
    expect(validateViewAnswer(view, 'send', { inputs: { plot: ['A'] } })).toEqual({ inputs: { plot: ['A'] } })
    expect(validateViewAnswer(view, 'send', { inputs: { plot: ['Z'] } }).error).toBeDefined()
    const interval = compile(EXPLORE_INTERVAL).view
    expect(validateViewAnswer(interval, 'send', { inputs: { plot: { day: [1, 2], cost: [10, 20] } } })).toEqual({ inputs: { plot: { day: [1, 2], cost: [10, 20] } } })
    expect(validateViewAnswer(interval, 'send', { inputs: { plot: ['A'] } }).error).toBeDefined()

    const node = view.children?.find(child => child.type === 'explore') as ViewNode
    const spec = explore.exploreSpec(node)!
    expect(spec).not.toBeNull()
    expect(JSON.stringify(spec)).toContain('\"team\"')

    embedMock.mockImplementation(async () => ({
      view: { addSignalListener: () => {}, signal: () => ({}), finalize: () => {} },
      finalize: () => {},
    }))
    const root = createRoot(document.getElementById('root')!)
    await act(async () => { root.render(<WidgetCard view={view} t={t} labels={labels} localOnly />) })
    await act(async () => { await Promise.resolve() })
    expect(document.querySelector('.dvui-explore')).not.toBeNull()
    expect(document.body.textContent).toContain('提交选择')
    await act(async () => root.unmount())
  })

  it('still routes the five non-standard fence aliases to a rendered card', () => {
    for (const alias of ['deep-ui', 'deep_ui', 'deepview', 'deep-view', 'deep_view']) {
      const parts = parseDeepUi(`说明\n\n\`\`\`${alias}\n${JSON_WITH_TITLE}\n\`\`\`\n\nSource and caveat`)
      expect(parts.map(part => part.kind), alias).toEqual(['markdown', 'view', 'markdown'])
    }
    expect([...DEEP_VIEW_FENCE_LANGUAGES]).toEqual(expect.arrayContaining(['deepui', 'deep-ui', 'deep_ui', 'deepview', 'deep-view', 'deep_view', 'deepui-lang']))
  })

  it('keeps the inline show_canvas surface in the tool contract', () => {
    // Rendering stays; only prompt.ts, skill.ts and the READMEs stopped recommending it.
    const source = readFileSync(fileURLToPath(new URL('./index.ts', import.meta.url)), 'utf8')
    expect(source).toContain("enum: ['inline', 'sidebar']")
    expect(source).toContain("input.surface === 'inline'")
  })
})
