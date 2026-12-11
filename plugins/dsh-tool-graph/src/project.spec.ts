import { describe, expect, it } from 'vitest'
import { parallelGroups } from './model.ts'
import { callText, indexBlocks, timedCallsFromRoot, type ToolBlock } from './project.ts'
import { placementFor, type RootSnap } from './placement.ts'

function call(name: string, args: Record<string, unknown>): ToolBlock {
  return { kind: 'tool-result', callId: name, call: { name, argsRaw: JSON.stringify(args) } }
}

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

  it('keeps duplicate and missing ids addressable and treats an error object as a failure', () => {
    const root: ToolBlock = {
      phase: 'start', callId: 'root', name: 'run_code', time: 1,
      subCalls: [
        { phase: 'start', name: 'read', time: 2 },
        { phase: 'start', callId: 'same', name: 'grep', time: 3 },
        { phase: 'start', callId: 'same', name: 'grep', time: 4 },
        { kind: 'tool-result', callId: 'bad', call: { name: 'bash', argsRaw: 'x'.repeat(5000) }, callTime: 5, time: 6, error: { code: 'EXIT', reason: 'failed' } },
      ],
    }
    const calls = timedCallsFromRoot(root)
    expect(calls.map(call => call.id)).toEqual(['root', 'call:1', 'same', 'same#1', 'bad'])
    expect(calls[4]?.error).toBe(true)
    const blocks = indexBlocks(root)
    expect(blocks.get('call:1')?.name).toBe('read')
    expect(blocks.get('same#1')?.callId).toBe('same')
    expect(callText(root.subCalls![3]!).argumentsText.length).toBe(4000)
    expect(callText(root.subCalls![3]!).resultText).toContain('failed')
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

  it('prefers a recorded title or description over the command, path, or query', () => {
    expect(callText(call('bash', { description: 'List files in the workspace', command: 'ls' })).summary).toBe('List files in the workspace')
    expect(callText(call('bash', { title: 'Show the working tree', command: 'git status', description: 'longer note' })).summary).toBe('Show the working tree')
    expect(callText(call('read', { description: 'Open the runner', path: 'execution.py' })).summary).toBe('Open the runner')
    expect(callText(call('grep', { title: 'Find the batch id', pattern: 'batch', query: 'batch' })).summary).toBe('Find the batch id')
    expect(callText(call('schedule_create', { title: 'Daily report', prompt: 'Summarize the inbox', target: 'this_session' })).summary).toBe('Daily report')
    expect(callText(call('bash', { description: '  ', command: 'ls' })).summary).toBe('ls')
    expect(callText(call('read', { path: 'a.py', files: [{ description: 'Deliverable' }] })).summary).toBe('a.py')
  })

  it('names a delegation with its agent name and task label', () => {
    const named = call('subagent', {
      name: 'reviewer',
      description: 'Fix the login bug',
      prompt: 'Investigate the login failure and patch it.',
    })
    expect(callText(named).summary).toBe('reviewer · Fix the login bug')
    expect(callText(named).labeled).toBe(true)
    const unnamed = call('subagent_fork', { description: 'Research rate limits', prompt: 'Find the documented limits.' })
    expect(callText(unnamed).summary).toBe('Research rate limits')
    const external = call('subagent_oar', { name: 'codex', description: 'Review the patch', prompt: 'Read the diff.' })
    expect(callText(external).summary).toBe('codex · Review the patch')
  })

  it('keeps the command, path, or query when the call recorded no label', () => {
    expect(callText(call('bash', { command: 'pytest -q' })).summary).toBe('pytest -q')
    expect(callText(call('read', { path: 'a.py' })).summary).toBe('a.py')
    expect(callText(call('grep', { pattern: 'batch' })).summary).toBe('batch')
    expect(callText(call('web_search', { query: 'tool title' })).summary).toBe('tool title')
    expect(callText(call('subagent', { name: 'reviewer', prompt: 'Investigate the login failure.' })).summary).toBe('Investigate the login failure.')
    const fromArgs = callText({
      phase: 'start',
      name: 'bash',
      args: {
        keys: () => ['command', 'description'],
        text: key => key === 'description' ? 'List files' : key === 'command' ? 'ls' : undefined,
      },
    })
    expect(fromArgs.summary).toBe('List files')
    expect(fromArgs.labeled).toBe(true)
  })

  it('braids a root that has a start time before its call id arrives', () => {
    const tool = (time: number): RootSnap['nodes'] extends { get(key: string): infer Node } ? Node : never => ({
      kind: 'tool-call',
      location: { kind: 'step', turn: { turn: 1 }, step: { step: 1 } },
      data: { root: { phase: 'start', name: 'read', time, turn: 1, step: 1 } },
    })
    const snap: RootSnap = {
      order: ['a', 'b'],
      nodes: { get: key => key === 'a' ? tool(0) : key === 'b' ? tool(1) : undefined },
    }
    expect(placementFor(snap, 'a')).toMatchObject({ lane: 1, batch: true })
  })
})
