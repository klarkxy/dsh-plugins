/** @vitest-environment jsdom */
import { act } from 'react'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, inject, ToolGraphNode, type ToolGraphProps } from './client.tsx'
import { trajectorySummary } from './contracts.ts'
import type { RootSnap } from './placement.ts'
import type { ToolBlock } from './project.ts'

describe('tool-call slot', () => {
  it('injects locale and slots and replaces only the tool-call chat node', () => {
    expect([...inject]).toEqual(['slots', 'locale'])
    const registrations: Array<Record<string, unknown>> = []
    const effects: Array<() => void> = []
    const documentNodes: Array<{ attrs: Map<string, string>; textContent: string; remove(): void }> = []
    vi.stubGlobal('document', {
      head: { appendChild(node: (typeof documentNodes)[number]) { documentNodes.push(node) } },
      createElement() {
        return {
          attrs: new Map<string, string>(),
          textContent: '',
          setAttribute(key: string, value: string) { this.attrs.set(key, value) },
          remove() {
            const index = documentNodes.indexOf(this as never)
            if (index >= 0) documentNodes.splice(index, 1)
          },
        }
      },
    })
    apply({
      effect(run: () => (() => void) | void) {
        const dispose = run()
        if (typeof dispose === 'function') effects.push(dispose)
      },
      slots: {
        inject(_name: string, callback: () => unknown) { return callback() },
        register(spec: Record<string, unknown>) { registrations.push(spec); return () => {} },
      },
      locale: { getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} },
    } as never)
    expect(registrations).toEqual([{ name: 'conversation.chat.node', key: 'tool-call', priority: -10 }])
    expect(registrations.some(spec => spec.name === 'conversation.chat.flow' || spec.name === 'conversation.view')).toBe(false)
    expect(documentNodes[0]?.attrs.get('data-plugin')).toBe('@klarkxy/dsh-tool-graph')
    for (const dispose of effects) dispose()
    expect(documentNodes).toHaveLength(0)
    vi.unstubAllGlobals()
  })
})

const rootBlock: ToolBlock = {
  phase: 'start',
  callId: 'root',
  name: 'run_code',
  time: 0,
  turn: 1,
  step: 1,
  argsRaw: '{"command":"pytest -q"}',
  subCalls: [
    { phase: 'start', callId: 'read', name: 'read', time: 10, turn: 1, step: 1, argsRaw: '{"path":"execution.py"}' },
    { phase: 'start', callId: 'grep', name: 'grep', time: 12, turn: 1, step: 1, argsRaw: '{"pattern":"batch_id"}' },
  ],
}

function chat(block: ToolBlock = rootBlock): ToolGraphProps['useChat'] {
  const snap: RootSnap = {
    order: ['tool'],
    nodes: {
      get: key => key === 'tool' ? {
        kind: 'tool-call',
        location: { kind: 'step', turn: { turn: 1 }, step: { step: 1 } },
        data: { root: block },
      } : undefined,
    },
  }
  return selector => selector(snap)
}

function render(props: ToolGraphProps): { root: Root; element: HTMLElement } {
  const element = document.createElement('div')
  document.body.appendChild(element)
  const root = createRoot(element)
  act(() => { root.render(<ToolGraphNode {...props} />) })
  return { root, element }
}

describe('trajectory rendering', () => {
  let mounted: Root | undefined
  afterEach(() => {
    act(() => mounted?.unmount())
    document.body.innerHTML = ''
    mounted = undefined
  })

  it('draws overlapping nested calls on side lanes and keeps the summary free of an invented batch id', () => {
    const view = render({
      node: { key: 'tool', kind: 'tool-call', data: { root: rootBlock }, location: { kind: 'step', turn: { turn: 1 }, step: { step: 1 } } },
      useChat: chat(),
      locale: { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} },
    })
    mounted = view.root
    const lane = (id: string) => view.element.querySelector(`[data-call-id="${id}"]`)?.getAttribute('data-lane')
    expect(lane('root')).toBe('0')
    expect(lane('read')).toBe('1')
    expect(lane('grep')).toBe('2')
    expect(view.element.querySelector('[data-call-id="read"]')?.getAttribute('data-glyph')).toBe('bullet')
    expect(view.element.querySelector('.tgr-summary-text')?.textContent).toContain('3 个调用')
    expect(view.element.querySelector('.tgr-summary-text')?.textContent).toContain('2 路并行')
    expect(view.element.querySelector('.tgr-summary-text')?.textContent).not.toContain('batch')
    expect(view.element.querySelector('.tgr-summary-text')?.textContent).not.toContain('pytest')
    expect(trajectorySummary({ calls: 1, parallelBranches: 0, subagents: 0, running: 0 }, 'en')).toBe('1 call')
  })

  it('opens the recorded arguments without rendering a second view tab', () => {
    const view = render({
      node: { key: 'tool', kind: 'tool-call', data: { root: rootBlock } },
      useChat: chat(),
      locale: { getSnapshot: () => ({ active: 'en' }), subscribe: () => () => {} },
    })
    mounted = view.root
    const button = view.element.querySelector('[data-call-id="read"]') as HTMLButtonElement
    act(() => { button.click() })
    expect(view.element.querySelector('.tgr-detail pre')?.textContent).toContain('{"path":"execution.py"}')
    expect(view.element.querySelector('[data-call-id="read"]')?.getAttribute('aria-expanded')).toBe('true')
  })

  it('shows a recorded label on the row and leads the summary with the root label', () => {
    const block: ToolBlock = {
      phase: 'start',
      callId: 'root',
      name: 'bash',
      time: 0,
      turn: 1,
      step: 1,
      argsRaw: '{"description":"List files in the workspace","command":"ls"}',
      subCalls: [
        { phase: 'start', callId: 'read', name: 'read', time: 10, turn: 1, step: 1, argsRaw: '{"path":"execution.py"}' },
        {
          phase: 'start', callId: 'child', name: 'subagent', time: 12, turn: 1, step: 1,
          argsRaw: '{"name":"reviewer","description":"Fix the login bug","prompt":"Patch the login form."}',
        },
      ],
    }
    const view = render({
      node: { key: 'tool', kind: 'tool-call', data: { root: block }, location: { kind: 'step', turn: { turn: 1 }, step: { step: 1 } } },
      useChat: chat(block),
      locale: { getSnapshot: () => ({ active: 'en' }), subscribe: () => () => {} },
    })
    mounted = view.root
    const arg = (id: string) => view.element.querySelector(`[data-call-id="${id}"] .tgr-arg`)?.textContent
    expect(arg('root')).toBe('List files in the workspace')
    expect(arg('read')).toBe('execution.py')
    expect(arg('child')).toBe('reviewer · Fix the login bug')
    expect(view.element.querySelector('[data-call-id="root"] .tgr-name')?.textContent).toBe('bash')
    expect(view.element.querySelector('.tgr-summary-text')?.textContent).toBe('List files in the workspace · 3 calls · 2 parallel branches · 1 subtask · Running')
    const toggle = view.element.querySelector('.tgr-toggle') as HTMLButtonElement
    act(() => { toggle.click() })
    expect(view.element.querySelector('.tgr-row')).toBeNull()
    expect(view.element.querySelector('.tgr-summary-text')?.textContent).toBe('List files in the workspace · 3 calls · 2 parallel branches · 1 subtask · Running')
  })
})
