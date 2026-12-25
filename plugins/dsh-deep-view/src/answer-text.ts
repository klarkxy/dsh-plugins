import { ANSWER_TYPES, choiceValue, inputsSummary, validateViewAnswer, viewInputs } from './core/index.js'
import { isRecord, type ViewAnswer, type ViewNode } from './contracts.ts'

type Card = { id: string; title: string; view: ViewNode }
function controls(view: ViewNode): ViewNode[] {
  if (view.when === false) return []
  if (ANSWER_TYPES.has(view.type)) return [view]
  return (view.children ?? []).flatMap(controls)
}

export function answerText(card: Pick<Card, 'title' | 'view'>, action: string, values: Record<string, unknown>): string {
  const node = controls(card.view).find(item => item.id === action)
  const lines = [card.title || 'Deep View']
  if (Array.isArray(values.selected)) lines.push(values.selected.map(String).join(', '))
  const inputs = inputsSummary(card.view, values.inputs)
  if (inputs) lines.push(inputs)
  if (node?.type === 'submit') lines.push(node.label ?? 'Submit')
  return lines.join('\n')
}

/** Legacy messages have no metadata. Restore only unambiguous, fully validated
 * answers that reproduce the exact text written by this plugin. Never guess
 * from ordinary prose, and never modify the stored message. */
function parseLegacyInput(input: ViewNode, raw: string): { ok: true; value: unknown } | { ok: false } {
  const unit = input.unit ? ` ${input.unit}` : ''
  if (unit && !raw.endsWith(unit)) return { ok: false }
  const value = unit ? raw.slice(0, -unit.length) : raw
  switch (input.type) {
    case 'input': return { ok: true, value }
    case 'flow': {
      if (value === 'No selection') return { ok: true, value: '' }
      const nodes = (Array.isArray(input.nodes) ? input.nodes : []) as { id: string; label: string }[]
      const matches = nodes.filter(item => item.label === value)
      return matches.length === 1 ? { ok: true, value: matches[0]!.id } : { ok: false }
    }
    case 'map': {
      if (value === 'No selection') return { ok: true, value: '' }
      const locations = (Array.isArray(input.locations) ? input.locations : []) as { id: string; label: string }[]
      const matches = locations.filter(item => item.label === value)
      return matches.length === 1 ? { ok: true, value: matches[0]!.id } : { ok: false }
    }
    case 'math': {
      const points = (Array.isArray(input.mathPoints) ? input.mathPoints : []) as { id: string; label?: string }[]
      const result: Record<string, [number, number]> = {}
      const parts = value.split('), ')
      if (parts.length !== points.length) return { ok: false }
      for (let idx = 0; idx < points.length; idx += 1) {
        const point = points[idx]!
        const label = point.label || point.id
        const entry = idx < parts.length - 1 ? `${parts[idx]!})` : parts[idx]!
        const prefix = `${label}=(`
        if (!entry.startsWith(prefix) || !entry.endsWith(')')) return { ok: false }
        const coords = entry.slice(prefix.length, -1).split(', ')
        if (coords.length !== 2) return { ok: false }
        const x = Number(coords[0]), y = Number(coords[1])
        if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false }
        result[point.id] = [x, y]
      }
      return { ok: true, value: result }
    }
    case 'chart': {
      if (input.kind !== 'scatter') return { ok: true, value: Number(value) }
      // Point-mode summary only carries a count (`N selected`), unambiguous only for 0 selected.
      return value === '0 selected' ? { ok: true, value: [] } : { ok: false }
    }
    default: return { ok: true, value: Number(value) }
  }
}

function parseLegacyPairValue(input: ViewNode, value: string): { ok: true; value: unknown } | { ok: false } {
  if (input.type === 'toggle') {
    return value === 'on' ? { ok: true, value: true } : value === 'off' ? { ok: true, value: false } : { ok: false }
  }
  if (input.type === 'choice') {
    const declared = input.options ?? []
    if (input.multi === true) {
      if (value === 'None') return { ok: true, value: [] }
      if (declared.some(option => option.label.includes(', '))) return { ok: false }
      const mapped: unknown[] = []
      for (const part of value.split(', ')) {
        const matches = declared.filter(option => option.label === part)
        if (matches.length === 1) mapped.push(choiceValue(matches[0]))
        else if (matches.length === 0 && input.allowCustom === true) mapped.push(part)
        else return { ok: false }
      }
      return { ok: true, value: mapped }
    }
    const choices = declared.filter(option => option.label === value)
    if (choices.length === 1) return { ok: true, value: choiceValue(choices[0]) }
    return input.allowCustom === true ? { ok: true, value } : { ok: false }
  }
  return parseLegacyInput(input, value)
}

export function legacyAnswer(card: Card, text: string): ViewAnswer | null {
  if (text.startsWith('{')) {
    try {
      const data: unknown = JSON.parse(text)
      if (!isRecord(data) || data.kind !== 'answer_to_pending_view' || (data.tool !== 'show_view' && data.tool !== 'ask_view') || !Array.isArray(data.answers)) return null
      const answer = data.answers.find(value => isRecord(value) && value.id === card.id)
      if (!isRecord(answer) || typeof answer.action !== 'string') return null
      const values = validateViewAnswer(card.view, answer.action, answer.values)
      return values.error === undefined ? { id: card.id, action: answer.action, values } : null
    } catch { return null }
  }
  const lines = text.split('\n')
  if (lines.shift() !== (card.title || 'Deep View')) return null
  const allInputs = viewInputs(card.view) as ViewNode[]
  const candidates: ViewAnswer[] = []
  for (const node of controls(card.view)) {
    const rest = [...lines]
    const baseValues: Record<string, unknown> = {}
    if (node.type === 'options') {
      const line = rest.shift()
      if (line === undefined) continue
      const labels = node.options?.map(option => option.label) ?? []
      if (node.multi && labels.some(label => label.includes(', '))) continue
      baseValues.selected = node.multi ? line.split(', ') : [line]
    }
    const tryMatch = (withInputLine: boolean) => {
      const tail = [...rest]
      const values: Record<string, unknown> = { ...baseValues }
      if (withInputLine) {
        const line = tail.shift()
        if (line === undefined) return
        const pairs = line.split('; ')
        const sent: Record<string, unknown> = {}
        let cursor = 0
        for (const pair of pairs) {
          let matched = false
          while (cursor < allInputs.length) {
            const input = allInputs[cursor++]!
            const prefix = `${input.label || input.id}=`
            if (!pair.startsWith(prefix)) continue
            const parsed = parseLegacyPairValue(input, pair.slice(prefix.length))
            if (!parsed.ok) return
            sent[input.id!] = parsed.value
            matched = true
            break
          }
          if (!matched) return
        }
        values.inputs = sent
      }
      if (node.type === 'submit' && tail.shift() !== (node.label ?? 'Submit')) return
      if (tail.length || !node.id) return
      const checked = validateViewAnswer(card.view, node.id, values)
      if (checked.error === undefined && answerText(card, node.id, checked) === text) {
        candidates.push({ id: card.id, action: node.id, values: checked })
      }
    }
    if (allInputs.length > 0) {
      tryMatch(true)
      tryMatch(false)
    } else {
      tryMatch(false)
    }
  }
  return candidates.length === 1 ? candidates[0] : null
}
