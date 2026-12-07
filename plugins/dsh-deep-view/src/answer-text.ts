import { choiceValue, inputsSummary, validateViewAnswer, viewInputs } from './core/index.js'
import { isRecord, type ViewAnswer, type ViewNode } from './contracts.ts'

type Card = { id: string; title: string; view: ViewNode }
function controls(view: ViewNode): ViewNode[] {
  if (['options', 'confirm', 'form', 'submit', 'actions', 'suggestions', 'quiz', 'flashcard', 'stepper'].includes(view.type)) return [view]
  // A wizard answers on its own last page, and a page may hold an answer control
  // of its own, so it stays a candidate and is still walked.
  const own = view.type === 'wizard' ? [view] : []
  return [...own, ...(view.children ?? []).flatMap(controls)]
}

export function answerText(card: Pick<Card, 'title' | 'view'>, action: string, values: Record<string, unknown>): string {
  const node = controls(card.view).find(node => node.id === action)
  // A follow-up chip writes its own text into the composer and nothing else, so
  // the card title and any inputs on the card stay out of the draft.
  if (node?.type === 'suggestions') return String(values.chosen ?? '')
  // Every other answer control reports the card's local inputs alongside its
  // own sentence, so the model reads the values the user actually set.
  const withInputs = (lines: string[]) => {
    const inputs = inputsSummary(card.view, values.inputs)
    return inputs ? [...lines, inputs].join('\n') : lines.join('\n')
  }
  if (node?.type === 'quiz' && isRecord(values.answers)) {
    const lines = [card.title || 'Deep View']
    // `questions` is shared with likert, so a quiz reads its own shape here.
    const questions = (Array.isArray(node.questions) ? node.questions : []) as { id: string; label: string; options?: { label?: string; value?: string | number | boolean }[] }[]
    for (const question of questions) {
      const picked = values.answers[question.id]
      if (picked === undefined) continue
      const option = (Array.isArray(question.options) ? question.options : []).find(item => choiceValue(item) === picked)
      lines.push(`${question.label}: ${option?.label ?? String(picked)}`)
    }
    return withInputs(lines)
  }
  if (node?.type === 'flashcard' && typeof values.seen === 'number') return withInputs([card.title || 'Deep View', `Reviewed ${values.seen} of ${(Array.isArray(node.cards) ? node.cards : []).length} cards`])
  if (node?.type === 'stepper' && typeof values.reached === 'number') return withInputs([card.title || 'Deep View', `Reached step ${values.reached} of ${(Array.isArray(node.items) ? node.items : []).length}`])
  const lines = [card.title || 'Deep View']
  if (Array.isArray(values.selected)) lines.push(values.selected.map(String).join(', '))
  if (typeof values.confirmed === 'boolean') lines.push(values.confirmed
    ? node?.confirmLabel ?? 'Confirm' : node?.cancelLabel ?? 'Cancel')
  if (values.canceled === true) lines.push(node?.cancelLabel ?? 'Cancel')
  if (values.chosen !== undefined) {
    const actions = Array.isArray(node?.actions) ? node.actions : []
    lines.push(actions.find(item => choiceValue(item) === values.chosen)?.label ?? String(values.chosen))
  }
  if (isRecord(values.fields)) {
    for (const field of node?.fields ?? []) lines.push(`${field.label}: ${String(values.fields[field.id] ?? '')}`)
  }
  const inputs = inputsSummary(card.view, values.inputs)
  if (inputs) lines.push(inputs)
  if (node?.type === 'submit' || node?.type === 'wizard') lines.push(node.label ?? 'Submit')
  return lines.join('\n')
}

/** Legacy messages have no metadata. Restore only unambiguous, fully validated
 * answers that reproduce the exact text written by this plugin. Never guess
 * from ordinary prose, and never modify the stored message. */
/** Read one `Label=value` pair of a legacy reply back into an input's value. */
function parseLegacyInput(input: ViewNode, raw: string): { ok: true; value: unknown } | { ok: false } {
  const unit = input.unit ? ` ${input.unit}` : ''
  if (unit && !raw.endsWith(unit)) return { ok: false }
  const value = unit ? raw.slice(0, -unit.length) : raw
  switch (input.type) {
    case 'input': return { ok: true, value }
    case 'rank': {
      const items = (Array.isArray(input.items) ? input.items : []) as { id: string; label: string }[]
      const ids: string[] = []
      for (const label of value.split(' > ')) {
        const matches = items.filter(item => item.label === label)
        if (matches.length !== 1) return { ok: false }
        ids.push(matches[0]!.id)
      }
      return { ok: true, value: ids }
    }
    case 'range': {
      const parts = value.split('–')
      return parts.length === 2 ? { ok: true, value: [Number(parts[0]), Number(parts[1])] } : { ok: false }
    }
    case 'rating': {
      const parts = value.split(' / ')
      return parts.length === 2 && Number(parts[1]) === (input.max ?? 5) ? { ok: true, value: Number(parts[0]) } : { ok: false }
    }
    case 'date': {
      if (!Array.isArray(input.value)) return { ok: true, value }
      const parts = value.split('–')
      return parts.length === 2 ? { ok: true, value: parts } : { ok: false }
    }
    case 'calendar': {
      if (value === 'No selection') return { ok: true, value: '' }
      const events = (Array.isArray(input.events) ? input.events : []) as { id: string; label: string }[]
      const matches = events.filter(event => event.label === value)
      return matches.length === 1 ? { ok: true, value: matches[0]!.id } : { ok: false }
    }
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
    case 'explore': {
      if (input.select === 'interval') {
        if (value === '' || value === 'No selection') return { ok: true, value: {} }
        const intervals: Record<string, [number, number]> = {}
        for (const entry of value.split(', ')) {
          const at = entry.indexOf('=')
          if (at <= 0) return { ok: false }
          const key = entry.slice(0, at)
          const bounds = entry.slice(at + 1).split('–')
          if (bounds.length !== 2) return { ok: false }
          const low = Number(bounds[0]), high = Number(bounds[1])
          if (!Number.isFinite(low) || !Number.isFinite(high)) return { ok: false }
          intervals[key] = [low, high]
        }
        return { ok: true, value: intervals }
      }
      // Point-mode summary only carries a count (`N selected`), which is only unambiguous for 0 selected.
      return value === '0 selected' ? { ok: true, value: [] } : { ok: false }
    }
    case 'likert': {
      const questions = (Array.isArray(input.questions) ? input.questions : []) as { id: string; label: string }[]
      const answers: Record<string, number> = {}
      for (const entry of value === '' ? [] : value.split(', ')) {
        const at = entry.lastIndexOf('=')
        const matches = at > 0 ? questions.filter(question => question.label === entry.slice(0, at)) : []
        if (matches.length !== 1) return { ok: false }
        answers[matches[0]!.id] = Number(entry.slice(at + 1))
      }
      return { ok: true, value: answers }
    }
    default: return { ok: true, value: Number(value) }
  }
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
  const candidates: ViewAnswer[] = []
  for (const node of controls(card.view)) {
    const rest = [...lines]
    const values: Record<string, unknown> = {}
    if (node.type === 'options') {
      const line = rest.shift()
      if (line === undefined) continue
      const labels = node.options?.map(option => option.label) ?? []
      if (node.multi && labels.some(label => label.includes(', '))) continue
      values.selected = node.multi ? line.split(', ') : [line]
    } else if (node.type === 'confirm') {
      const line = rest.shift(), yes = node.confirmLabel ?? 'Confirm', no = node.cancelLabel ?? 'Cancel'
      if (yes === no || line !== yes && line !== no) continue
      values.confirmed = line === yes
    } else if (node.type === 'form') {
      if (rest[0] !== undefined && rest[0] === (node.cancelLabel ?? 'Cancel')) {
        rest.shift()
        values.canceled = true
      } else {
        const fields: Record<string, string> = {}
        let valid = true
        const declared = node.fields ?? []
        const inputs = viewInputs(card.view) as ViewNode[]
        const inputPrefix = inputs[0] ? `${inputs[0].label || inputs[0].id}=` : undefined
        const boundary = (line: string | undefined) => line !== undefined && (declared.some(field => line.startsWith(`${field.label}: `)) || (inputPrefix !== undefined && line.startsWith(inputPrefix)))
        for (let index = 0; index < declared.length; index++) {
          const field = declared[index], prefix = `${field.label}: `
          if (rest[0] === undefined || !rest[0].startsWith(prefix)) { valid = false; break }
          const value = [rest.shift()!.slice(prefix.length)]
          // Only a field declared as multiline may consume continuation lines.
          // Otherwise a malformed ordinary message must not be guessed as an answer.
          if (field.multiline === true) while (rest[0] !== undefined && !boundary(rest[0])) value.push(rest.shift()!)
          fields[field.id] = value.join('\n')
        }
        if (!valid) continue
        values.fields = fields
      }
    } else if (node.type === 'actions') {
      const line = rest.shift()
      const declared = node.actions ?? []
      const matches = declared.filter(action => action.label === line)
      if (line === undefined || matches.length !== 1) continue
      values.chosen = choiceValue(matches[0])
    } else if (node.type === 'quiz') {
      const questions = (Array.isArray(node.questions) ? node.questions : []) as { id: string; label: string; options?: { label: string; value?: string | number | boolean }[] }[]
      const answers: Record<string, unknown> = {}
      let valid = true
      for (const question of questions) {
        const prefix = `${question.label}: `
        if (rest[0] === undefined || !rest[0].startsWith(prefix)) { valid = false; break }
        const pickedLabel = rest.shift()!.slice(prefix.length)
        const matches = (question.options ?? []).filter(option => option.label === pickedLabel)
        if (matches.length !== 1) { valid = false; break }
        answers[question.id] = choiceValue(matches[0])
      }
      if (!valid) continue
      values.answers = answers
    } else if (node.type === 'flashcard') {
      const line = rest.shift()
      const total = Array.isArray(node.cards) ? node.cards.length : 0
      const match = line !== undefined ? /^Reviewed (\d+) of (\d+) cards$/u.exec(line) : null
      if (!match || Number(match[2]) !== total) continue
      values.seen = Number(match[1])
    } else if (node.type === 'stepper') {
      const line = rest.shift()
      const total = Array.isArray(node.items) ? node.items.length : 0
      const match = line !== undefined ? /^Reached step (\d+) of (\d+)$/u.exec(line) : null
      if (!match || Number(match[2]) !== total) continue
      values.reached = Number(match[1])
    }
    const inputs = viewInputs(card.view) as ViewNode[]
    if (inputs.length) {
      const pairs = rest.shift()?.split('; ')
      if (!pairs || pairs.length !== inputs.length) continue
      const sent: Record<string, unknown> = {}
      let valid = true
      for (let i = 0; i < inputs.length; i++) {
        const input = inputs[i], prefix = `${input.label || input.id}=`
        if (!pairs[i].startsWith(prefix)) { valid = false; break }
        const value = pairs[i].slice(prefix.length)
        if (input.type === 'toggle') sent[input.id!] = value === 'on' ? true : value === 'off' ? false : undefined
        else if (input.type === 'choice') {
          const declared = input.options ?? []
          if (input.multi === true) {
            if (value === 'None') {
              sent[input.id!] = []
            } else if (declared.some(option => option.label.includes(', '))) {
              valid = false; break
            } else {
              const parts = value.split(', ')
              const mapped: unknown[] = []
              for (const part of parts) {
                const matches = declared.filter(option => option.label === part)
                if (matches.length === 1) mapped.push(choiceValue(matches[0]))
                else if (matches.length === 0 && input.allowCustom === true) mapped.push(part)
                else { valid = false; break }
              }
              if (!valid) break
              sent[input.id!] = mapped
            }
          } else {
            const choices = declared.filter(option => option.label === value)
            sent[input.id!] = choices.length === 1 ? choiceValue(choices[0]) : input.allowCustom === true ? value : undefined
          }
        } else {
          const parsed = parseLegacyInput(input, value)
          if (!parsed.ok) { valid = false; break }
          sent[input.id!] = parsed.value
        }
      }
      if (!valid) continue
      values.inputs = sent
    }
    if ((node.type === 'submit' || node.type === 'wizard') && rest.shift() !== (node.label ?? 'Submit')) continue
    if (rest.length || !node.id) continue
    const checked = validateViewAnswer(card.view, node.id, values)
    if (checked.error === undefined && answerText(card, node.id, checked) === text) {
      candidates.push({ id: card.id, action: node.id, values: checked })
    }
  }
  return candidates.length === 1 ? candidates[0] : null
}
