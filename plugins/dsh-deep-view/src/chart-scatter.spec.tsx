import { describe, expect, it } from 'vitest'
import { compileDeepUi } from './parser.ts'
import { checkShownView, inputDefault, validateView, validateViewAnswer, viewBindings } from './core/index.js'
import type { ShownView, ViewNode } from './contracts.ts'

// `chart` with kind "scatter" absorbs the deprecated `explore` component: it
// normalises to the same card, so bindings, answers and rendering are shared.

const DATA = '[{"day": 1, "cost": 12, "team": "A"}, {"day": 2, "cost": 18, "team": "B"}]'
const card = (type: string, extra = '') =>
  `{"type":"stack","children":[{"type":"${type}","id":"plot","data":${DATA},"xKey":"day","yKey":"cost"${extra}},{"type":"submit","id":"send","label":"提交选择"}]}`
const SCATTER = card('chart', ',"kind":"scatter","colorKey":"team"')
const EXPLORE = card('explore', ',"colorKey":"team"')
const SCATTER_INTERVAL = card('chart', ',"kind":"scatter","select":"interval"')
const EXPLORE_INTERVAL = card('explore', ',"select":"interval"')

function shown(body: string): ShownView {
  const result = checkShownView(undefined, JSON.parse(body))
  if ('error' in result) throw new Error(`rejected: ${result.error}`)
  return result
}
const plotOf = (view: ShownView): ViewNode => view.view.children![0] as ViewNode

describe('chart scatter', () => {
  it('normalises a scatter chart to the same card as the deprecated explore card', () => {
    expect(shown(SCATTER)).toEqual(shown(EXPLORE))
    expect(plotOf(shown(SCATTER)).type).toBe('explore')
    expect(validateView(shown(SCATTER).view)).toMatchObject({ ok: true })
  })

  it('produces the same binding value structure for point and interval selections', () => {
    for (const [chart, explore, point] of [[SCATTER, EXPLORE, ['A']], [SCATTER_INTERVAL, EXPLORE_INTERVAL, { day: [1, 2], cost: [10, 20] }]] as const) {
      const fromChart = shown(chart)
      const fromExplore = shown(explore)
      expect(viewBindings(fromChart.view).map(binding => [binding.id, binding.kind]))
        .toEqual(viewBindings(fromExplore.view).map(binding => [binding.id, binding.kind]))
      expect(inputDefault(plotOf(fromChart))).toEqual(inputDefault(plotOf(fromExplore)))
      const values = { inputs: { plot: point } }
      expect(validateViewAnswer(fromChart.view, 'send', values)).toEqual(validateViewAnswer(fromExplore.view, 'send', values))
      expect(validateViewAnswer(fromChart.view, 'send', values).error).toBeUndefined()
    }
    // A point value on an interval card stays rejected, exactly as before.
    expect(validateViewAnswer(shown(SCATTER_INTERVAL).view, 'send', { inputs: { plot: ['A'] } }).error).toBeDefined()
  })

  it('rejects a scatter chart with unusable data and keeps other chart kinds strict', () => {
    const badKeys = '{"type":"chart","kind":"scatter","id":"plot","data":' + DATA + ',"xKey":"day","yKey":"missing"}'
    expect('error' in checkShownView(undefined, JSON.parse(badKeys))).toBe(true)
    const noData = '{"type":"chart","kind":"scatter","id":"plot","xKey":"day","yKey":"cost"}'
    expect('error' in checkShownView(undefined, JSON.parse(noData))).toBe(true)
    const notScatter = '{"type":"chart","kind":"bar","id":"plot","data":' + DATA + ',"xKey":"day","yKey":"cost"}'
    expect('error' in checkShownView(undefined, JSON.parse(notScatter))).toBe(true)
  })

  it('compiles the deepui-lang scatter form', () => {
    const body = [
      'root = Stack([plot, send])',
      'plot = Chart("scatter", {id: "plot", data: [{day: 1, cost: 12, team: "A"}, {day: 2, cost: 18, team: "B"}], xKey: "day", yKey: "cost", colorKey: "team"})',
      'send = Submit("提交选择")',
    ].join('\n')
    const compiled = compileDeepUi(body, true)
    expect(compiled.state, body).toBe('complete')
    if (compiled.state !== 'complete') return
    expect(compiled.shown).toEqual(shown(SCATTER))
  })
})
