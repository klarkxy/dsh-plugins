import { describe, expect, it } from 'vitest'
import { Session, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { checkedAnswer, replyAnswers } from './answers.ts'
import { createRpc } from './index.ts'
import type { ReplySnapshot } from './runtime.ts'
import type { PendingView, ViewNode } from './contracts.ts'
import { answerText, legacyAnswer } from './answer-text.ts'

const view: ViewNode = { type: 'stack', children: [
  { type: 'number', id: 'price', label: '单价', value: 4 },
  { type: 'slider', id: 'count', label: '数量', min: 0, max: 10, value: 2 },
  { type: 'metric', label: '合计', value: { '=': 'price * count' } },
  { type: 'options', id: 'result', options: [{ label: '确认结果' }, { label: '重新调整' }] },
] }
const savedAnswer = { id: 'v1', action: 'result', values: { selected: ['确认结果'], inputs: { price: 6, count: 2 } } }
function fromSources(sources: unknown[], kind = 'user'): ReplySnapshot {
  return { order: sources.map((_, i) => String(i)), locations: { getTurn: () => [] },
    nodes: { get: key => ({ kind, data: { source: sources[Number(key)] } }) } }
}

describe('durable card answers', () => {
  it('round-trips checked values with the same real Session user message', async () => {
    const id = SessionId('deep-view-durable')
    const session = Session.create(id)
    const events: ReturnType<Session['append']>[] = []
    const agent = { id, session, followup: (message: Parameters<Session['append']>[1]) => {
      events.push(session.append('user/message', message as never, { surfaceOp: 'append' }))
    } }
    const host = { agents: { get: () => agent, roots: () => [agent] },
      sessionController: { resolveAgent: async () => ({ agent }) },
      sessions: { flush: async () => true } }
    const pending = new Map<string, PendingView>([[id, { id: 'v1', sessionId: id, callId: 'c1', title: '订单', view, interactive: true, revision: 1 }]])
    const rpc = createRpc(host as never, pending)
    expect(await rpc('reply', { sessionId: id, viewId: 'v1', action: 'result', values: savedAnswer.values }, new AbortController().signal)).toMatchObject({ ok: true })
    // Restore through the Host's validation, as a cold-opened persisted session.
    const restored = Session.fromRestore(id, JSON.parse(JSON.stringify(events)), session.header, SessionLogOffset(0), 'detached')
    const [message] = restored.deriveMessages()
    expect(message.content).toEqual([{ type: 'text', text: '订单\n确认结果\n单价=6; 数量=2' }])
    expect(message.source).toMatchObject({ kind: 'user', deepView: { owner: 'dsh-deep-view', version: 1, answer: savedAnswer } })
    expect(checkedAnswer(replyAnswers(fromSources([message.source])).get('v1'), 'v1', view)).toEqual({ ...savedAnswer, revision: 1 })
    expect(await rpc('reply', { sessionId: id, viewId: 'v1', action: 'result', values: savedAnswer.values }, new AbortController().signal)).toMatchObject({ ok: false })
    expect(events).toHaveLength(1)
  })
  it('ignores foreign and malformed metadata and preserves the first accepted answer', () => {
    const source = { kind: 'user', deepView: { owner: 'dsh-deep-view', version: 1, answer: savedAnswer } }
    expect(replyAnswers(fromSources([source], 'context')).size).toBe(0)
    expect(replyAnswers(fromSources([{ ...source, kind: 'tool' }])).size).toBe(0)
    expect(replyAnswers(fromSources([{ kind: 'user', deepView: { owner: 'other', answer: savedAnswer } }])).size).toBe(0)
    expect(replyAnswers(fromSources([source, { kind: 'user', deepView: { ...source.deepView, answer: { ...savedAnswer, action: 'changed' } } }])).get('v1')).toBe(savedAnswer)
    expect(checkedAnswer(savedAnswer, 'other-card', view)).toBeNull()
    expect(checkedAnswer({ ...savedAnswer, values: { selected: ['forged'] } }, 'v1', view)).toBeNull()
    expect(checkedAnswer({ ...savedAnswer, values: { ...savedAnswer.values, inputs: { price: 6, count: 999 } } }, 'v1', view)).toBeNull()
  })
  it('matches the answer revision without rejecting legacy revision-one messages', () => {
    expect(checkedAnswer(savedAnswer, 'v1', view, 1)).toEqual(savedAnswer)
    expect(checkedAnswer(savedAnswer, 'v1', view, 2)).toBeNull()
    expect(checkedAnswer({ ...savedAnswer, revision: 2 }, 'v1', view, 2)?.revision).toBe(2)
    expect(checkedAnswer({ ...savedAnswer, revision: 2 }, 'v1', view, 1)).toBeNull()
  })
  it('restores the previous readable reply without rewriting its history', () => {
    const card = { id: 'v1', title: '订单', view }
    const text = '订单\n确认结果\n单价=6; 数量=2'
    expect(legacyAnswer(card, text)).toEqual(savedAnswer)
    expect(legacyAnswer(card, text + '\nExtra prose')).toBeNull()
    expect(legacyAnswer(card, '订单\n确认结果\n单价=6; 数量=200')).toBeNull()
    const nodes = new Map([
      ['card', { kind: 'tool-call', data: { root: { kind: 'tool-result', callId: 'c1', meta: {
        owner: 'dsh-deep-view', viewId: 'v1', ...card, awaitReply: true,
      } } } }],
      ['answer', { kind: 'user', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } }],
    ])
    const snapshot = { order: ['card', 'answer'], locations: { getTurn: () => [] }, nodes: { get: (id: string) => nodes.get(id) } } as ReplySnapshot
    expect(replyAnswers(snapshot).get('v1')).toEqual({ ...savedAnswer, revision: 1 })
    const unrelated = { kind: 'user', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Another question' }] } }
    expect(replyAnswers({ ...snapshot, order: ['card', 'unrelated', 'answer'], nodes: { get: id => id === 'unrelated' ? unrelated : snapshot.nodes.get(id) } }).size).toBe(0)
  })
  it('can read the original structured reply but rejects other cards and ambiguous controls', () => {
    const card = { id: 'v1', title: '订单', view }
    expect(legacyAnswer(card, JSON.stringify({ kind: 'answer_to_pending_view', tool: 'show_view', answers: [savedAnswer] }))).toEqual(savedAnswer)
    expect(legacyAnswer({ ...card, id: 'other' }, JSON.stringify({ kind: 'answer_to_pending_view', tool: 'show_view', answers: [savedAnswer] }))).toBeNull()
    const ambiguous: ViewNode = { type: 'stack', children: [
      { type: 'options', id: 'a', options: [{ label: 'Yes' }] },
      { type: 'options', id: 'b', options: [{ label: 'Yes' }] },
    ] }
    expect(legacyAnswer({ id: 'v', title: 'Choose', view: ambiguous }, 'Choose\nYes')).toBeNull()
  })
  it('answers the latest revision when a composer reply matches several revisions of one view', () => {
    const pick: ViewNode = { type: 'stack', children: [{ type: 'options', id: 'pick', options: [{ label: 'Yes' }, { label: 'No' }] }] }
    const card = (revision: number, callId: string) => ({ callId, kind: 'tool-result' as const, meta: {
      owner: 'dsh-deep-view', viewId: 'q', title: 'Choose', view: pick, awaitReply: true, revision,
    } })
    const message = { kind: 'user', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Choose\nYes' }] } }
    const nodes = new Map([
      ['r1', { kind: 'tool-call', data: { root: card(1, 'one') } }],
      ['r2', { kind: 'tool-call', data: { root: card(2, 'two') } }],
      ['m', message],
    ])
    const snapshot = { order: ['r1', 'r2', 'm'], locations: { getTurn: () => [] }, nodes: { get: (id: string) => nodes.get(id) } } as ReplySnapshot
    // Both revisions produce identical text for 'Yes'; the answer settles the newest revision.
    const answer = replyAnswers(snapshot).get('q')
    expect(answer).toEqual({ id: 'q', action: 'pick', values: { selected: ['Yes'] }, revision: 2 })
    expect(checkedAnswer(answer, 'q', pick, 2)).toEqual(answer)
    expect(checkedAnswer(answer, 'q', pick, 1)).toBeNull()
  })
  it('keeps the revision when only the newest revision matches the composer text', () => {
    const pick = (label: string): ViewNode => ({ type: 'stack', children: [{ type: 'options', id: 'pick', options: [{ label }, { label: 'No' }] }] })
    const card = (revision: number, callId: string, view: ViewNode) => ({ callId, kind: 'tool-result' as const, meta: {
      owner: 'dsh-deep-view', viewId: 'q', title: 'Choose', view, awaitReply: true, revision,
    } })
    const nodes = new Map([
      ['r1', { kind: 'tool-call', data: { root: card(1, 'one', pick('One')) } }],
      ['r2', { kind: 'tool-call', data: { root: card(2, 'two', pick('Two')) } }],
      ['m', { kind: 'user', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Choose\nTwo' }] } }],
    ])
    const snapshot = { order: ['r1', 'r2', 'm'], locations: { getTurn: () => [] }, nodes: { get: (id: string) => nodes.get(id) } } as ReplySnapshot
    const answer = replyAnswers(snapshot).get('q')
    expect(answer).toEqual({ id: 'q', action: 'pick', values: { selected: ['Two'] }, revision: 2 })
    expect(checkedAnswer(answer, 'q', pick('Two'), 2)).toEqual(answer)
  })
  it('still rejects identical text answering different views and never matches future revisions', () => {
    const pick: ViewNode = { type: 'stack', children: [{ type: 'options', id: 'pick', options: [{ label: 'Yes' }, { label: 'No' }] }] }
    const card = (viewId: string, revision: number, callId: string) => ({ callId, kind: 'tool-result' as const, meta: {
      owner: 'dsh-deep-view', viewId, title: 'Choose', view: pick, awaitReply: true, revision,
    } })
    const message = { kind: 'user', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Choose\nYes' }] } }
    const all = new Map<string, { kind: string; data: unknown }>([
      ['a1', { kind: 'tool-call', data: { root: card('a', 1, 'a1') } }],
      ['b1', { kind: 'tool-call', data: { root: card('b', 1, 'b1') } }],
      ['m1', message],
      ['a2', { kind: 'tool-call', data: { root: card('a', 2, 'a2') } }],
      ['m2', message],
    ])
    const take = (order: string[]) => ({ order, locations: { getTurn: () => [] }, nodes: { get: (id: string) => all.get(id) } } as ReplySnapshot)
    // Two different views legitimately answerable by the same text stay ambiguous.
    expect(replyAnswers(take(['a1', 'b1', 'm1'])).size).toBe(0)
    // A message predating revision 2 cannot settle it, even with matching text;
    // revision 2 remains unanswered and stale-revision checks still reject it.
    const later = replyAnswers(take(['a1', 'm1', 'a2']))
    expect(later.get('a')).toEqual({ id: 'a', action: 'pick', values: { selected: ['Yes'] }, revision: 1 })
    expect(checkedAnswer(later.get('a'), 'a', pick, 2)).toBeNull()
    expect(checkedAnswer(later.get('a'), 'a', pick, 1)).toEqual(later.get('a'))
    // The first accepted reply settles a view; later identical text cannot move it to a newer revision.
    const next = replyAnswers(take(['a1', 'm1', 'a2', 'm2']))
    expect(next.get('a')).toEqual(later.get('a'))
  })
  it('round-trips legacy confirm, form, submit and scalar input replies', () => {
    const cases: { view: ViewNode; action: string; values: Record<string, unknown> }[] = [
      { view: { type: 'confirm', id: 'confirm' }, action: 'confirm', values: { confirmed: false } },
      { view: { type: 'form', id: 'form', fields: [{ id: 'name', label: 'Name' }] }, action: 'form', values: { fields: { name: 'Ada' } } },
      { view: { type: 'stack', children: [
        { type: 'toggle', id: 'on', label: 'Enabled', value: false },
        { type: 'choice', id: 'color', label: 'Color', options: [{ label: 'Red', value: 'red' }], value: 'red' },
        { type: 'submit', id: 'send', label: 'Send' },
      ] }, action: 'send', values: { inputs: { on: true, color: 'red' } } },
    ]
    for (const item of cases) {
      const card = { id: 'v', title: 'Title', view: item.view }
      expect(legacyAnswer(card, answerText(card, item.action, item.values))).toEqual({ id: 'v', action: item.action, values: item.values })
    }
  })
  it('round-trips actions and batch-two input replies', () => {
    const cases: { view: ViewNode; action: string; values: Record<string, unknown> }[] = [
      { view: { type: 'actions', id: 'go', actions: [{ label: 'Continue', value: 'yes', tone: 'primary' }, { label: 'Not now', value: 'no' }] }, action: 'go', values: { chosen: 'yes' } },
      { view: { type: 'stack', children: [
        { type: 'input', id: 'note', label: 'Note', value: '' },
        { type: 'rank', id: 'order', label: 'Order', items: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }] },
        { type: 'range', id: 'budget', label: 'Budget', min: 0, max: 100, value: [20, 60], unit: '元' },
        { type: 'rating', id: 'score', label: 'Score', value: 3 },
        { type: 'date', id: 'when', label: 'When', value: ['2026-01-01', '2026-01-31'] },
        { type: 'likert', id: 'survey', label: 'Survey', scale: [{ label: 'Low', value: 1 }, { label: 'High', value: 5 }], questions: [{ id: 'q1', label: 'Speed' }] },
        { type: 'submit', id: 'send' },
      ] }, action: 'send', values: { inputs: { note: 'ship it', order: ['b', 'a'], budget: [30, 70], score: 4, when: ['2026-02-01', '2026-02-28'], survey: { q1: 5 } } } },
    ]
    for (const item of cases) {
      const card = { id: 'v', title: 'Title', view: item.view }
      expect(legacyAnswer(card, answerText(card, item.action, item.values))).toEqual({ id: 'v', action: item.action, values: item.values })
    }
    // An unknown button label must never be guessed back into an answer.
    const actions = { id: 'v', title: 'Title', view: cases[0]!.view }
    expect(legacyAnswer(actions, 'Title\nMaybe')).toBeNull()
  })
  it('round-trips a wizard reply', () => {
    const view: ViewNode = { type: 'wizard', id: 'survey', label: 'Send', children: [
      { type: 'stack', children: [{ type: 'input', id: 'name', label: 'Name', value: '' }] },
      { type: 'stack', children: [{ type: 'toggle', id: 'fast', label: 'Fast', value: false }] },
    ] }
    const card = { id: 'v', title: 'Title', view }
    const values = { inputs: { name: 'Ada', fast: true } }
    expect(answerText(card, 'survey', values)).toBe('Title\nName=Ada; Fast=on\nSend')
    expect(legacyAnswer(card, answerText(card, 'survey', values))).toEqual({ id: 'v', action: 'survey', values })
  })
  it('reads a control nested in a wizard page and restores it from plain text', () => {
    const view: ViewNode = { type: 'wizard', id: 'w', children: [
      { type: 'stack', children: [{ type: 'actions', id: 'page1', actions: [{ label: 'Delete file', value: 'delete' }, { label: 'Keep', value: 'keep' }] }] },
      { type: 'stack', children: [{ type: 'confirm', id: 'page2', confirmLabel: '删除文件', cancelLabel: '保留' }] },
    ] }
    const card = { id: 'v', title: 'Title', view }
    const text = answerText(card, 'page1', { chosen: 'delete' })
    expect(text).toBe('Title\nDelete file')
    expect(legacyAnswer(card, text)).toEqual({ id: 'v', action: 'page1', values: { chosen: 'delete' } })
    const confirmText = answerText(card, 'page2', { confirmed: true })
    expect(confirmText).toBe('Title\n删除文件')
    expect(legacyAnswer(card, confirmText)).toEqual({ id: 'v', action: 'page2', values: { confirmed: true } })
    // A wizard's own last-page submit still restores as the wizard.
    const plain: ViewNode = { type: 'wizard', id: 'w', children: [{ type: 'stack', children: [{ type: 'text', text: 'A' }] }, { type: 'stack', children: [{ type: 'text', text: 'B' }] }] }
    const wizardCard = { id: 'v', title: 'Title', view: plain }
    expect(legacyAnswer(wizardCard, answerText(wizardCard, 'w', {}))).toEqual({ id: 'v', action: 'w', values: {} })
    // An option whose label equals the wizard's submit text stays ambiguous
    // instead of being recorded as an empty wizard submission.
    const ambiguous: ViewNode = { type: 'wizard', id: 'w', children: [{ type: 'stack', children: [{ type: 'options', id: 'pick', options: [{ label: 'Submit' }, { label: 'Cancel' }] }] }, { type: 'stack', children: [{ type: 'text', text: 'B' }] }] }
    expect(legacyAnswer({ id: 'v', title: 'Title', view: ambiguous }, 'Title\nSubmit')).toBeNull()
  })
  it('restores a calendar selection from plain text', () => {
    const view: ViewNode = { type: 'stack', children: [
      { type: 'calendar', id: 'plan', label: '日程', events: [{ id: 'review', label: '评审', date: '2026-01-07' }] },
      { type: 'input', id: 'note', label: '备注', value: '' },
      { type: 'submit', id: 'send' },
    ] }
    const card = { id: 'v', title: 'Title', view }
    const values = { inputs: { plan: 'review', note: 'ok' } }
    expect(answerText(card, 'send', values)).toBe('Title\n日程=评审; 备注=ok\nSubmit')
    expect(legacyAnswer(card, answerText(card, 'send', values))).toEqual({ id: 'v', action: 'send', values })
    const empty = { inputs: { plan: '', note: '' } }
    expect(legacyAnswer(card, answerText(card, 'send', empty))).toEqual({ id: 'v', action: 'send', values: empty })
  })
  it('restores synchronous ask_view answers from tool-result meta and multi-select legacy text', () => {
    const multiView: ViewNode = { type: 'stack', children: [
      { type: 'choice', id: 'mods', label: '模块', multi: true, allowCustom: true, options: [{ label: '缓存', value: 'cache' }, { label: '日志', value: 'log' }] },
      { type: 'options', id: 'pick', multi: true, allowCustom: true, options: [{ label: '通过' }, { label: '复核' }] },
    ] }
    const directAnswer = { id: 'ask-1', action: 'pick', values: { selected: ['通过', '补测'], inputs: { mods: ['cache', '告警'] } }, revision: 1 }
    const toolNode = { kind: 'tool-call', data: { root: { kind: 'tool-result', callId: 'c-ask', meta: {
      owner: 'dsh-deep-view', viewId: 'ask-1', title: '评审', view: multiView, interactive: true, awaitReply: true, revision: 1, answer: directAnswer,
    } } } }
    const snap = { order: ['t'], locations: { getTurn: () => ['t'] }, nodes: { get: (key: string) => key === 't' ? toolNode : undefined } } as ReplySnapshot
    expect(checkedAnswer(replyAnswers(snap).get('ask-1'), 'ask-1', multiView, 1)).toEqual(directAnswer)

    const card = { id: 'ask-1', title: '评审', view: multiView }
    const text = answerText(card, 'pick', directAnswer.values)
    expect(text).toBe('评审\n通过, 补测\n模块=缓存, 告警')
    expect(legacyAnswer(card, text)).toEqual({ id: 'ask-1', action: 'pick', values: directAnswer.values })
  })

  it('round-trips quiz, flashcard, stepper, and rich input answers through legacyAnswer', () => {
    const quizCard = {
      id: 'q1',
      title: 'Check',
      view: {
        type: 'quiz',
        id: 'quiz',
        questions: [
          { id: 'a', label: 'Capital', options: [{ label: 'Paris', value: 'paris' }, { label: 'Rome', value: 'rome' }], answer: 'paris' },
        ],
      } as ViewNode,
    }
    const quizValues = { answers: { a: 'paris' } }
    expect(legacyAnswer(quizCard, answerText(quizCard, 'quiz', quizValues))).toEqual({ id: 'q1', action: 'quiz', values: quizValues })

    const deckCard = {
      id: 'f1',
      title: 'Deck',
      view: { type: 'flashcard', id: 'deck', cards: [{ front: 'A', back: '1' }, { front: 'B', back: '2' }] } as ViewNode,
    }
    expect(legacyAnswer(deckCard, answerText(deckCard, 'deck', { seen: 2 }))).toEqual({ id: 'f1', action: 'deck', values: { seen: 2 } })

    const walkCard = {
      id: 's1',
      title: 'Walk',
      view: { type: 'stepper', id: 'walk', items: [{ label: 'One' }, { label: 'Two' }] } as ViewNode,
    }
    expect(legacyAnswer(walkCard, answerText(walkCard, 'walk', { reached: 2 }))).toEqual({ id: 's1', action: 'walk', values: { reached: 2 } })

    const richCard = {
      id: 'r1',
      title: 'Rich',
      view: {
        type: 'stack',
        children: [
          { type: 'flow', id: 'f', label: 'Flow', nodes: [{ id: 'n1', label: 'Start' }], edges: [] },
          { type: 'map', id: 'm', label: 'Place', locations: [{ id: 'bj', label: 'Beijing', coordinates: [116.4, 39.9] }] },
          { type: 'submit', id: 'send' },
        ],
      } as ViewNode,
    }
    const richValues = { inputs: { f: 'n1', m: 'bj' } }
    expect(legacyAnswer(richCard, answerText(richCard, 'send', richValues))).toEqual({ id: 'r1', action: 'send', values: richValues })
  })
})
