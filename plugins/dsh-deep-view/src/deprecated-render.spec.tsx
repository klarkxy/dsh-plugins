import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEEP_VIEW_FENCE_LANGUAGES, compileDeepUi, parseDeepUi } from './parser.ts'
import { checkShownView, resolve, validateView, viewScope } from './core/index.js'
import { readLegacyFence, readLegacyView } from './legacy.ts'
import { LegacyViewCard, WidgetCard } from './widget.tsx'

const t = (key: string) => key
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }

const JSON_WITH_TITLE = '{"title":"历史卡片","view":{"type":"metric","label":"合计","value":42,"unit":"元"}}'
const BARE_VIEW_NODE = '{"type":"stack","children":[{"type":"text","text":"旧写法"},{"type":"number","id":"price","label":"单价","value":4},{"type":"slider","id":"count","label":"数量","min":0,"max":10,"value":2},{"type":"metric","label":"合计","value":{"=":"price * count"}}]}'
const RETIRED_FORM = '{"type":"form","id":"confirm_spec","submitLabel":"提交配置","cancelLabel":"取消","fields":[{"id":"note","label":"补充约束","placeholder":"可选填写窗口期","value":"","multiline":true}]}'
const RETIRED_CONFIRM = '{"type":"stack","children":[{"type":"text","text":"是否按这组参数继续生成迁移计划？"},{"type":"confirm","id":"plan","confirmLabel":"继续生成","cancelLabel":"暂不继续"}]}'
const RETIRED_EXPLORE = '{"type":"explore","id":"plot","data":[{"day":1,"cost":12,"team":"A"}],"xKey":"day","yKey":"cost","colorKey":"team"}'
const RETIRED_DIFF_JSON = '{"type":"diff","original":"old line","modified":"new line","language":"txt","caption":"旧差异"}'
const RETIRED_DIFF_DSL = 'root = Diff("old line", "new line", "txt", "旧差异")'

function compile(body: string) {
  const compiled = compileDeepUi(body, true)
  if (compiled.state !== 'complete') throw new Error(`historical JSON body no longer compiles: ${body}`)
  return compiled.shown
}

describe('legacy JSON forms, fence aliases, and retired components', () => {
  it.each([
    ['JSON fence body with title and view', JSON_WITH_TITLE],
    ['bare ViewNode JSON body', BARE_VIEW_NODE],
  ])('still normalises, validates, and renders the %s', (_name, body) => {
    const shown = compile(body)
    expect(validateView(shown.view)).toMatchObject({ ok: true })
    const sent = JSON.parse(body) as Record<string, unknown>
    expect(checkShownView(sent.title, Object.hasOwn(sent, 'view') ? sent.view : sent)).toEqual(shown)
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

  it.each([
    ['retired form JSON', RETIRED_FORM, ['form']],
    ['retired confirm JSON', RETIRED_CONFIRM, ['confirm']],
    ['retired explore JSON', RETIRED_EXPLORE, ['explore']],
  ])('renders %s as a calm read-only LegacyViewCard instead of throwing', (_name, body, expectedTypes) => {
    expect(compileDeepUi(body, true).state).toBe('invalid')
    const legacy = readLegacyFence(body)
    expect(legacy).not.toBeNull()
    expect(legacy!.types).toEqual(expectedTypes)
    const markup = renderToStaticMarkup(<LegacyViewCard legacy={legacy!} t={t} />)
    expect(markup).toContain('dvui-legacy')
    expect(markup).toContain('This card uses a retired component and is shown as a read-only summary.')
    expect(readLegacyView('Historical', JSON.parse(body))).not.toBeNull()
  })

  it('falls back to LegacyViewCard for historical original/modified diff cards', () => {
    expect(compileDeepUi(RETIRED_DIFF_JSON, true).state).toBe('invalid')
    const jsonLegacy = readLegacyFence(RETIRED_DIFF_JSON)
    expect(jsonLegacy).not.toBeNull()
    expect(jsonLegacy!.types).toEqual(['diff'])
    expect(jsonLegacy!.summaryLines).toContain('旧差异')
    const jsonMarkup = renderToStaticMarkup(<LegacyViewCard legacy={jsonLegacy!} t={t} />)
    expect(jsonMarkup).toContain('dvui-legacy')
    expect(jsonMarkup).toContain('This card uses a retired component and is shown as a read-only summary.')
    expect(readLegacyView('Historical', JSON.parse(RETIRED_DIFF_JSON))).not.toBeNull()

    expect(compileDeepUi(RETIRED_DIFF_DSL, true).state).toBe('invalid')
    const dslLegacy = readLegacyFence(RETIRED_DIFF_DSL)
    expect(dslLegacy).not.toBeNull()
    expect(dslLegacy!.types).toEqual(['Diff'])
    expect(dslLegacy!.summaryLines).toContain('旧差异')
    const dslMarkup = renderToStaticMarkup(<LegacyViewCard legacy={dslLegacy!} t={t} />)
    expect(dslMarkup).toContain('dvui-legacy')

    expect(readLegacyView('', { type: 'diff', hunks: [{ lines: [] }] })).toBeNull()
    expect(readLegacyFence('root = Diff([{ lines: [{ type: "add", text: "x" }] }], { stat: { added: 1, removed: 0 } })')).toBeNull()
  })

  it('treats only two-string Diff calls as historical, not current ref props or hunks', () => {
    for (const code of ['root = Diff("a", "b")', 'root = Diff("a", "b", "ts", "cap")']) {
      const legacy = readLegacyFence(code)
      expect(legacy, code).not.toBeNull()
      expect(legacy!.types).toEqual(['Diff'])
    }
    const refProps = ['opts = { stat: { added: 1, removed: 0, total: 1 } }', 'root = Diff([{ lines: [{ type: "add", text: "x" }] }], opts)'].join('\n')
    expect(readLegacyFence(refProps)).toBeNull()
    const compiled = compileDeepUi(refProps, true)
    expect(compiled.state).toBe('invalid')
    if (compiled.state === 'invalid') {
      expect(compiled.error).toContain('stat.total')
      expect(compiled.error).toContain('unknown property')
    }
    for (const current of [
      'root = Diff([{ lines: [{ type: "add", text: "x" }] }])',
      'root = Diff([{ lines: [{ type: "add", text: "x" }] }], { stat: { added: 1, removed: 0 } })',
    ]) {
      expect(readLegacyFence(current), current).toBeNull()
    }
  })

  it('recognises retired chart kinds in both positional and object-form deepui-lang calls', () => {
    const positional = readLegacyFence('root = Chart("sankey", { links: [] })')
    expect(positional?.types).toEqual(['chart:sankey'])
    const objectForm = readLegacyFence('links = []\nroot = Chart({ kind: "sankey", links: links })')
    expect(objectForm?.types).toEqual(['chart:sankey'])
  })

  it('still routes the five non-standard fence aliases to a rendered card', () => {
    for (const alias of ['deep-ui', 'deep_ui', 'deepview', 'deep-view', 'deep_view']) {
      const parts = parseDeepUi(`说明\n\n\`\`\`${alias}\n${JSON_WITH_TITLE}\n\`\`\`\n\nSource and caveat`)
      expect(parts.map(part => part.kind), alias).toEqual(['markdown', 'view', 'markdown'])
    }
    expect([...DEEP_VIEW_FENCE_LANGUAGES]).toEqual(expect.arrayContaining(['deepui', 'deep-ui', 'deep_ui', 'deepview', 'deep-view', 'deep_view', 'deepui-lang']))
  })

  it('keeps the inline show_canvas surface in the tool contract', () => {
    const source = readFileSync(fileURLToPath(new URL('./index.ts', import.meta.url)), 'utf8')
    expect(source).toContain("enum: ['inline', 'sidebar']")
    expect(source).toContain("input.surface === 'inline'")
  })
})
