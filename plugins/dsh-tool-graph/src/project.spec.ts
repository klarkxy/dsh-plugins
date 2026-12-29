import { describe, expect, it } from 'vitest'
import { argsRecord, callText, changeStats, compareEdit, displayPath, editDiff, projectRun, type ToolBlock } from './project.ts'

function call(name: string, args: Record<string, unknown>, extra: Partial<ToolBlock> = {}): ToolBlock {
  return { kind: 'tool-result', call: { name, argsRaw: JSON.stringify(args) }, callTime: 1, time: 2, content: [], ...extra }
}

describe('run projection', () => {
  it('uses identical ids in calls and blocks and keeps fallback ids unique across members', () => {
    const first: ToolBlock = {
      phase: 'start', name: 'read', time: 1,
      subCalls: [{ phase: 'start', name: 'grep', time: 2 }],
    }
    const second: ToolBlock = { phase: 'start', name: 'read', time: 3 }
    const projected = projectRun([
      { key: 'a', root: first, location: { turn: 1, step: 1 } },
      { key: 'b', root: second, location: { turn: 1, step: 1 } },
    ])
    expect(projected.calls.map(item => item.id)).toEqual(['a:call:0', 'a:call:1', 'b:call:0'])
    expect([...projected.blocks.keys()]).toEqual(projected.calls.map(item => item.id))
    expect(projected.calls.filter(item => item.parentId === null).map(item => item.order)).toEqual([0, 1])
  })

  it('shares duplicate call-id disambiguation across member roots', () => {
    const projected = projectRun([
      { key: 'a', root: { phase: 'start', callId: 'same', name: 'read', time: 1 }, location: {} },
      { key: 'b', root: { phase: 'start', callId: 'same', name: 'grep', time: 2 }, location: {} },
    ])
    expect(projected.calls.map(item => item.id)).toEqual(['same', 'same#1'])
    expect(projected.blocks.get('same#1')?.name).toBe('grep')
  })

  it('marks preparing blocks as queued with null start/end so they do not overlap running calls', () => {
    const projected = projectRun([
      { key: 'a', root: { phase: 'start', callId: 'run', name: 'pwsh', time: 10 }, location: { turn: 1, step: 1 } },
      { key: 'b', root: { phase: 'preparing', callId: 'wait', name: 'glob', time: 9 }, location: { turn: 1, step: 1 } },
    ])
    expect(projected.calls[0]).toMatchObject({ id: 'run', start: 10, end: null })
    expect(projected.calls[0]?.preparing).toBeUndefined()
    expect(projected.calls[1]).toMatchObject({ id: 'wait', start: null, end: null, preparing: true })
  })
})

describe('row summaries and change stats', () => {
  it('summarizes grep by pattern and relative path', () => {
    const text = callText(call('grep', { pattern: 'needle', path: 'c:/Users/me/repo/src/a.js' }), { cwd: 'C:\\Users\\me\\repo' })
    expect(text.summary).toBe('needle · src/a.js')
    expect(displayPath('c:/Users/me/repo/src/a.js', 'C:\\Users\\me\\repo')).toBe('src/a.js')
    expect(displayPath('D:/elsewhere/a.js', 'C:\\Users\\me\\repo')).toBe('D:/elsewhere/a.js')
  })

  it('falls back to argument text for string values in sealed argument views', () => {
    const view = {
      keys: () => ['path', 'count'],
      value: (key: string) => key === 'count' ? 2 : undefined,
      text: (key: string) => key === 'path' ? 'src/a.ts' : undefined,
    }
    expect(argsRecord({ phase: 'start', name: 'read', time: 1, args: view })).toEqual({ path: 'src/a.ts', count: 2 })
  })

  it('summarizes file and command tools by their kind-specific fields', () => {
    expect(callText(call('read', { path: 'c:/Users/me/repo/src/a.js' }), { cwd: 'C:/Users/me/repo' }).summary).toBe('src/a.js')
    expect(callText(call('glob', { pattern: '*.ts', path: 'c:/Users/me/repo/src' }), { cwd: 'C:/Users/me/repo' }).summary).toBe('*.ts · src')
    expect(callText(call('bash', { command: 'pnpm test' })).summary).toBe('pnpm test')
    expect(callText(call('run_code', { code: 'print(1)' })).summary).toBe('print(1)')
    expect(callText(call('web_search', { query: 'dsh plugins' })).summary).toBe('dsh plugins')
    expect(callText(call('web_fetch', { url: 'https://example.com' })).summary).toBe('https://example.com')
    expect(callText(call('apply_patch', { input: '*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** Add File: src/b.ts\n+new\n*** End Patch' })).summary).toBe('src/a.ts · src/b.ts')
    expect(callText(call('apply_patch', { patch: '--- a/src/a.ts\n+++ b/src/a.ts\n@@\n-old\n+new' })).summary).toBe('src/a.ts')
    expect(callText(call('apply_patch', { patch: '--- /dev/null\n+++ b/C:/repo/src/new.ts\n@@\n+hello' }), { cwd: 'C:/repo' }).summary).toBe('src/new.ts')
  })

  it('keeps a recorded title or description ahead of kind-specific fields', () => {
    expect(callText(call('bash', { description: 'List files', command: 'ls' })).summary).toBe('List files')
    expect(callText(call('read', { title: 'Open runner', path: 'execution.py' })).summary).toBe('Open runner')
    expect(callText(call('subagent', { name: 'reviewer', description: 'Fix login' })).summary).toBe('reviewer · Fix login')
  })

  it('counts edit, write, and apply-patch changes accurately', () => {
    expect(changeStats(call('edit', { old_string: 'a\nb', new_string: 'a\nc\nd' }))).toEqual({ added: 2, removed: 1 })
    expect(changeStats(call('edit', { old_string: '1\n2\n3\n4\n5', new_string: '1\n2\nX\n4\n5' }))).toEqual({ added: 1, removed: 1 })
    expect(changeStats(call('write', { content: 'a\nb\nc' }))).toEqual({ added: 3, removed: 0 })
    expect(changeStats(call('write', { content: 'report\n' }))).toEqual({ added: 1, removed: 0 })
    expect(changeStats(call('apply_patch', { patch: '--- a/x\n+++ b/x\n@@\n-old\n+new\n+more' }))).toEqual({ added: 2, removed: 1 })
    expect(changeStats(call('apply_patch', { patch: '--- a/x\n+++ b/x\n@@\n--- note\n+++i\n+keep' }))).toEqual({ added: 2, removed: 1 })
    expect(changeStats(call('apply_patch', { input: '*** Begin Patch\n*** Update File: x\n@@\n-old\n+new\n*** End Patch' }))).toEqual({ added: 1, removed: 1 })
  })

  it('pretty-prints JSON tool results larger than the display cap before truncating', () => {
    const payload = JSON.stringify({ items: Array.from({ length: 200 }, (_, i) => ({ id: i, value: `item-${i}` })) })
    expect(payload.length).toBeGreaterThan(4000)
    const text = callText(call('custom_tool', {}, { content: [{ type: 'text', text: payload }] }))
    expect(text.resultText).toContain('\n  "items": [\n')
    expect(text.resultText.length).toBe(4000)
    expect(text.resultText.endsWith('…')).toBe(true)
  })
})

describe('disjoint edits', () => {
  it('shares a comparison without mutating it and bounds the matrix at 40,000 cells', () => {
    const middle = 'same\n'.repeat(198)
    const before = 'first\n' + middle + 'last'
    const after = 'changed\n' + middle + 'updated'
    const comparison = compareEdit(before, after)
    expect(comparison).toMatchObject({ added: 2, removed: 2 })
    expect(editDiff(comparison)).toEqual(editDiff(comparison))
    expect(comparison.matches).toHaveLength(198)
    expect(compareEdit(before, after + '\nextra').matches).toHaveLength(0)
  })

  it('counts only changed lines, including with repeated context and CRLF', () => {
    const oldString = 'first\r\nkeep\r\nkeep\r\nlast\r\n'
    const newString = 'one\nkeep\nkeep\ntwo\n'
    expect(changeStats(call('edit', { oldString, newString }))).toEqual({ added: 2, removed: 2 })
    expect(editDiff(compareEdit(oldString, newString)).map(line => line.kind)).toEqual([
      'remove', 'add', 'context', 'context', 'remove', 'add',
    ])
    expect(changeStats(call('edit', { oldString, newString: oldString }))).toBeUndefined()
    expect(changeStats(call('edit', { oldString: '', newString: 'x\n' }))).toEqual({ added: 1, removed: 0 })
    expect(changeStats(call('edit', { oldString: 'x\n', newString: '' }))).toEqual({ added: 0, removed: 1 })
  })

  it('strips shared outer context before the matrix budget and bounds large replacements', () => {
    const padding = 'same\n'.repeat(1000)
    expect(editDiff(compareEdit(padding + 'a\nb\nc', padding + 'x\nb\nz')).filter(line => line.kind === 'context')).toHaveLength(1)
    const old_string = 'old\n'.repeat(5000) + 'keep\nend'
    const new_string = 'new\n'.repeat(5000) + 'keep\nlast'
    expect(changeStats(call('edit', { old_string, new_string }))).toEqual({ added: 5002, removed: 5002 })
  })
})
