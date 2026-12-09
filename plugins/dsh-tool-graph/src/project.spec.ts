import { describe, expect, it } from 'vitest'
import { parallelGroups } from './model.ts'
import { callText, timedCallsFromRoot, type ToolBlock } from './project.ts'
import { placementFor, type RootSnap } from './placement.ts'

describe('tool record projection', () => {
  it('reads start and result times and inherits a settled step from the chat location', () => {
    const root: ToolBlock = {
      kind: 'tool-result',
      callId: 'root',
      name: 'run_code',
      call: { name: 'run_code', argsRaw: '{"command":"pytest"}' },
      callTime: 100,
      time: 400,
      content: [{ type: 'text', text: 'ok' }],
      subCalls: [
        { kind: 'tool-result', callId: 'a', call: { name: 'read', argsRaw: '{"path":"a.py"}' }, callTime: 120, time: 180, content: [] },
        { kind: 'tool-result', callId: 'b', call: { name: 'grep', argsRaw: '{"pattern":"batch"}' }, callTime: 130, time: 190, content: [] },
      ],
    }
    const calls = timedCallsFromRoot(root, { turn: 4, step: 2 })
    expect(calls.map(call => [call.id, call.step, call.start, call.end])).toEqual([
      ['root', 2, 100, 400],
      ['a', 2, 120, 180],
      ['b', 2, 130, 190],
    ])
    expect(parallelGroups(calls.filter(call => call.parentId === 'root'))).toHaveLength(1)
    expect(callText(root.subCalls![0]!).summary).toBe('a.py')
    expect(callText(root).summary).toBe('pytest')
    expect(callText(root).resultText).toBe('ok')
  })

  it('does not invent a parallel group when the call head left the window', () => {
    const root: ToolBlock = {
      kind: 'tool-result', callId: 'root', call: { name: 'run_code' }, callTime: null, time: 50,
      subCalls: [
        { kind: 'tool-result', callId: 'a', call: { name: 'read' }, callTime: null, time: 40 },
        { phase: 'start', callId: 'b', name: 'grep', time: 10, turn: 1, step: 2 },
      ],
    }
    const calls = timedCallsFromRoot(root, { turn: 1, step: 2 })
    expect(parallelGroups(calls.filter(call => call.parentId === 'root'))).toEqual([])
  })

  it('fans adjacent overlapping root nodes and stops the braid at a reasoning row', () => {
    const tool = (id: string, start: number): RootSnap['nodes'] extends { get(key: string): infer N } ? N : never => ({
      kind: 'tool-call',
      location: { kind: 'step', turn: { turn: 1 }, step: { step: 3 } },
      data: { root: { phase: 'start', callId: id, name: 'read', time: start, turn: 1, step: 3 } },
    })
    const snap: RootSnap = {
      order: ['a', 'b', 'think', 'c'],
      nodes: {
        get(key) {
          if (key === 'a') return tool('a', 0)
          if (key === 'b') return tool('b', 5)
          if (key === 'think') return { kind: 'assistant-step' }
          if (key === 'c') return tool('c', 6)
          return undefined
        },
      },
    }
    expect(placementFor(snap, 'a')).toMatchObject({ lane: 1, batch: true, forkHere: true, continueDown: true, continueUp: false })
    expect(placementFor(snap, 'b')).toMatchObject({ lane: 2, batch: true, joinHere: true, continueUp: true, continueDown: false })
    expect(placementFor(snap, 'c')).toMatchObject({ lane: 0, batch: false, continueUp: false })
  })
})
