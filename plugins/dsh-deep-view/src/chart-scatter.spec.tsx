import { describe, expect, it } from 'vitest'
import { compileDeepUi } from './parser.ts'
import { checkShownView, inputDefault, validateView, validateViewAnswer, viewBindings } from './core/index.js'
import type { ShownView, ViewNode } from './contracts.ts'

const DATA = '[{"day": 1, "cost": 12, "team": "A"}, {"day": 2, "cost": 18, "team": "B"}]'
const card = (extra = '') =>
  `{"type":"stack","children":[{"type":"chart","kind":"scatter","id":"plot","data":${DATA},"xKey":"day","yKey":"cost"${extra}},{"type":"submit","id":"send","label":"提交选择"}]}`
const SCATTER = card(',"colorKey":"team"')

function shown(body: string): ShownView {
  const result = checkShownView(undefined, JSON.parse(body))
  if ('error' in result) throw new Error(`rejected: ${result.error}`)
  return result
}
const plotOf = (view: ShownView): ViewNode => view.view.children![0] as ViewNode

describe('chart scatter', () => {
  it('normalises and validates a native SVG scatter chart directly', () => {
    const view = shown(SCATTER)
    expect(plotOf(view).type).toBe('chart')
    expect(plotOf(view).kind).toBe('scatter')
    expect(validateView(view.view)).toMatchObject({ ok: true })
    expect(viewBindings(view.view).map(binding => [binding.id, binding.kind])).toEqual([['plot', 'scatter']])
    expect(inputDefault(plotOf(view))).toEqual([])
    const accepted = validateViewAnswer(view.view, 'send', { inputs: { plot: ['A'] } })
    expect(accepted.error).toBeUndefined()
    expect(accepted).toEqual({ inputs: { plot: ['A'] } })
  })

  it('rejects interval selection, unusable data, and keeps other chart kinds strict', () => {
    const interval = card(',"select":"interval"')
    expect('error' in checkShownView(undefined, JSON.parse(interval))).toBe(true)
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
