/** @vitest-environment jsdom */
import { act } from 'react'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, inject, ToolGraphNode, type ToolGraphProps } from './client.tsx'
import * as geometry from './geometry.ts'
import type { RootSnap, type RootSnapNode } from './run.ts'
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

function settled(id: string, name: string, start: number, end: number, step: number, args: Record<string, unknown> = {}, result = ''): ToolBlock {
  return {
    kind: 'tool-result', callId: id, turn: 1, step,
    call: { name, argsRaw: JSON.stringify(args) }, callTime: start, time: end,
    content: result ? [{ type: 'text', text: result }] : [],
  }
}

function node(key: string, root: ToolBlock): RootSnapNode & { key: string } {
  return {
    key,
    kind: 'tool-call',
    location: { kind: 'step', turn: { turn: 1 }, step: { step: 1 } },
    data: { root },
  }
}

function snapFor(entries: Array<RootSnapNode & { key: string }>): RootSnap {
  return {
    order: entries.map(entry => entry.key),
    nodes: { get: key => entries.find(entry => entry.key === key) },
  }
}

function chat(snap: RootSnap): ToolGraphProps['useChat'] {
  return selector => selector(snap)
}

function render(props: ToolGraphProps): { root: Root; element: HTMLElement } {
  const element = document.createElement('div')
  document.body.appendChild(element)
  const root = createRoot(element)
  act(() => { root.render(<ToolGraphNode {...props} />) })
  return { root, element }
}

const zhLocale = { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} }

describe('run trajectory rendering', () => {
  let mounted: Root | undefined
  afterEach(() => {
    act(() => mounted?.unmount())
    document.body.innerHTML = ''
    mounted = undefined
  })

  function threeNodeSnap() {
    const a = node('a', settled('ga', 'grep', 0, 20, 1, { pattern: 'alpha' }))
    const b = node('b', settled('gb', 'grep', 5, 25, 1, { pattern: 'beta' }))
    const c = node('c', settled('rd', 'read', 30, 40, 2, { path: 'src/a.ts' }))
    return { entries: [a, b, c], snap: snapFor([a, b, c]) }
  }

  it('renders a contiguous run once: parallel roots on lanes 0 and 1, the next step on lane 0', () => {
    const { entries, snap } = threeNodeSnap()
    const view = render({ node: entries[0]!, useChat: chat(snap), locale: zhLocale, cwd: 'C:/repo' })
    mounted = view.root
    const lane = (id: string) => view.element.querySelector(`[data-call-id="${id}"]`)?.getAttribute('data-lane')
    expect(view.element.querySelectorAll('.tgr-row')).toHaveLength(3)
    expect(lane('ga')).toBe('0')
    expect(lane('gb')).toBe('1')
    expect(lane('rd')).toBe('0')
    expect(view.element.querySelectorAll('.tgr-parallel')).toHaveLength(1)
    expect(view.element.querySelector('.tgr-parallel')?.textContent).toBe('并行 ×2')
    expect(view.element.querySelector('.tgr-toggle')).toBeNull()
    expect(view.element.querySelector('[data-chat-anchor-key="call:ga"]')).not.toBeNull()
  })

  it('renders nothing for a follower key', () => {
    const { entries, snap } = threeNodeSnap()
    const view = render({ node: entries[1]!, useChat: chat(snap), locale: zhLocale })
    mounted = view.root
    expect(view.element.innerHTML).toBe('')
  })

  it('expands an edit into human-readable red and green diff lines with unchanged context stripped', () => {
    const edit = node('edit-node', settled('ed', 'edit', 0, 10, 1, {
      path: 'src/a.ts',
      old_string: 'keep top\nold line\nkeep bottom',
      new_string: 'keep top\nnew line\nkeep bottom',
    }))
    const view = render({ node: edit, useChat: chat(snapFor([edit])), locale: zhLocale })
    mounted = view.root
    expect(view.element.querySelector('.tgr-diff-add')?.textContent).toBe('+1')
    expect(view.element.querySelector('.tgr-diff-remove')?.textContent).toBe('−1')
    act(() => { (view.element.querySelector('[data-call-id="ed"]') as HTMLButtonElement).click() })
    expect(Array.from(view.element.querySelectorAll('.tgr-line-remove')).map(el => el.textContent)).toEqual(['- old line'])
    expect(Array.from(view.element.querySelectorAll('.tgr-line-add')).map(el => el.textContent)).toEqual(['+ new line'])
    expect(view.element.querySelector('[data-call-id="ed"]')?.getAttribute('aria-expanded')).toBe('true')
  })

  it('resolves session cwd from sessionId and useSessions for both row summary and expanded details', () => {
    const read = node('read-node', settled('rd', 'read', 0, 10, 1, {
      file_path: 'C:/repo/src/a.ts',
    }))
    const view = render({
      node: read,
      useChat: chat(snapFor([read])),
      sessionId: 'sess-1',
      useSessions: selector => selector({ byId: { 'sess-1': { cwd: 'C:\\repo' } } }),
      locale: zhLocale,
    })
    mounted = view.root
    expect(view.element.querySelector('.tgr-arg')?.textContent).toBe('src/a.ts')
    act(() => { (view.element.querySelector('[data-call-id="rd"]') as HTMLButtonElement).click() })
    expect(view.element.querySelector('.tgr-detail-text')?.textContent).toContain('src/a.ts')
    expect(view.element.querySelector('.tgr-detail-text')?.textContent).not.toContain('C:/repo')
  })

  it('colors unified diff headers as mute while keeping hunk lines starting with -- or ++ as edits', () => {
    const patch = node('patch-node', settled('pt', 'apply_patch', 0, 10, 1, {
      patch: '--- a/x.sql\n+++ b/x.sql\n@@\n--- note\n+++i\n+keep',
    }))
    const view = render({ node: patch, useChat: chat(snapFor([patch])), locale: zhLocale })
    mounted = view.root
    expect(view.element.querySelector('.tgr-arg')?.textContent).toBe('x.sql')
    expect(view.element.querySelector('.tgr-diff-add')?.textContent).toBe('+2')
    expect(view.element.querySelector('.tgr-diff-remove')?.textContent).toBe('−1')
    act(() => { (view.element.querySelector('[data-call-id="pt"]') as HTMLButtonElement).click() })
    expect(Array.from(view.element.querySelectorAll('.tgr-line-mute')).map(el => el.textContent)).toEqual(['--- a/x.sql', '+++ b/x.sql', '@@'])
    expect(Array.from(view.element.querySelectorAll('.tgr-line-remove')).map(el => el.textContent)).toEqual(['--- note'])
    expect(Array.from(view.element.querySelectorAll('.tgr-line-add')).map(el => el.textContent)).toEqual(['+++i', '+keep'])
  })

  it('expands bash into a prefixed command and output, clamped to twelve lines until asked', () => {
    const output = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join('\n')
    const bash = node('bash-node', settled('sh', 'bash', 0, 10, 1, {
      command: 'pnpm test', description: 'Run the tests',
    }, output))
    const view = render({ node: bash, useChat: chat(snapFor([bash])), locale: zhLocale })
    mounted = view.root
    act(() => { (view.element.querySelector('[data-call-id="sh"]') as HTMLButtonElement).click() })
    expect(view.element.querySelector('.tgr-detail-text')).toBeNull()
    expect(view.element.querySelector('.tgr-detail')?.textContent).toContain('$ pnpm test')
    const outputBlock = view.element.querySelectorAll('.tgr-block')[1]
    expect(outputBlock?.querySelectorAll('div')).toHaveLength(12)
    const more = view.element.querySelector('.tgr-more') as HTMLButtonElement
    expect(more.textContent).toBe('显示全部（20 行）')
    act(() => { more.click() })
    expect(view.element.querySelectorAll('.tgr-block')[1]?.querySelectorAll('div')).toHaveLength(20)
    expect(view.element.querySelector('.tgr-more')?.textContent).toBe('收起')
  })

  it('shows generic arguments as key/value rows and objects as blocks', () => {
    const custom = node('custom-node', settled('cu', 'custom_tool', 0, 10, 1, {
      mode: 'fast', count: 2, options: { deep: true },
    }, '{"ok":true}'))
    const view = render({ node: custom, useChat: chat(snapFor([custom])), locale: zhLocale })
    mounted = view.root
    act(() => { (view.element.querySelector('[data-call-id="cu"]') as HTMLButtonElement).click() })
    expect(view.element.querySelector('.tgr-kv')?.textContent).toContain('mode')
    expect(view.element.querySelector('.tgr-kv')?.textContent).toContain('fast')
    expect(view.element.querySelector('.tgr-detail')?.textContent).toContain('"deep": true')
    expect(view.element.querySelector('.tgr-detail')?.textContent).toContain('"ok": true')
  })

  it('keeps preparing calls queued on the trunk instead of falsely braiding them as running parallel calls', () => {
    const running = node('sh', {
      phase: 'start', callId: 'sh', name: 'pwsh', turn: 1, step: 1, time: 100,
      argsRaw: JSON.stringify({ description: 'List files', command: 'ls' }),
    })
    const queuedA = node('g1', {
      phase: 'preparing', callId: 'g1', name: 'glob', turn: 1, step: 1, time: 90,
      argsRaw: JSON.stringify({ pattern: 'mobile/**/*.ts' }),
    })
    const queuedB = node('g2', {
      phase: 'preparing', callId: 'g2', name: 'glob', turn: 1, step: 1, time: 95,
      argsRaw: JSON.stringify({ pattern: 'link/**/*.ts' }),
    })
    const view = render({ node: running, useChat: chat(snapFor([running, queuedA, queuedB])), locale: zhLocale })
    mounted = view.root
    const lane = (id: string) => view.element.querySelector(`[data-call-id="${id}"]`)?.getAttribute('data-lane')
    expect([lane('sh'), lane('g1'), lane('g2')]).toEqual(['0', '0', '0'])
    expect(view.element.querySelector('.tgr-parallel')).toBeNull()
    expect(view.element.querySelector('[data-chat-call-id="sh"] .tgr-state')?.textContent).toBe('运行中')
    expect(view.element.querySelector('[data-chat-call-id="g1"] .tgr-state-queued')?.textContent).toBe('等待中')
    expect(view.element.querySelector('[data-chat-call-id="g2"] .tgr-state-queued')?.textContent).toBe('等待中')
  })

  it('does not recompute railPaths on re-renders when graph and measured boxes stay unchanged', () => {
    const { entries, snap } = threeNodeSnap()
    const memoChat = (): ToolGraphProps['useChat'] => {
      let prev: unknown
      let hasPrev = false
      return (selector, equal) => {
        const next = selector(snap)
        if (hasPrev && equal?.(prev as never, next)) return prev as typeof next
        prev = next
        hasPrev = true
        return next
      }
    }
    const useChat = memoChat()
    const railPathsSpy = vi.spyOn(geometry, 'railPaths')
    try {
      // Fallback estimated boxes path (jsdom offsetHeight === 0).
      const view = render({ node: entries[0]!, useChat, locale: zhLocale, cwd: 'C:/repo' })
      mounted = view.root
      const afterMountCalls = railPathsSpy.mock.calls.length
      expect(afterMountCalls).toBeGreaterThan(0)
      act(() => {
        view.root.render(<ToolGraphNode node={entries[0]!} useChat={useChat} locale={zhLocale} cwd="C:/other" />)
      })
      expect(railPathsSpy).toHaveBeenCalledTimes(afterMountCalls)
      act(() => {
        view.root.unmount()
      })
      mounted = undefined

      // Measured positive-height boxes path (boxesFor returns measured directly).
      const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
      const origOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 26 })
      Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
        configurable: true,
        get(this: HTMLElement) {
          const parent = this.parentElement
          if (!parent) return 0
          return Array.prototype.indexOf.call(parent.children, this) * 26
        },
      })
      try {
        railPathsSpy.mockClear()
        const measuredUseChat = memoChat()
        const measuredView = render({ node: entries[0]!, useChat: measuredUseChat, locale: zhLocale, cwd: 'C:/repo' })
        mounted = measuredView.root
        const afterMeasuredMount = railPathsSpy.mock.calls.length
        expect(afterMeasuredMount).toBeGreaterThan(0)
        act(() => {
          measuredView.root.render(<ToolGraphNode node={entries[0]!} useChat={measuredUseChat} locale={zhLocale} cwd="C:/other" />)
        })
        expect(railPathsSpy).toHaveBeenCalledTimes(afterMeasuredMount)
      } finally {
        if (origOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight)
        else delete (HTMLElement.prototype as { offsetHeight?: unknown }).offsetHeight
        if (origOffsetTop) Object.defineProperty(HTMLElement.prototype, 'offsetTop', origOffsetTop)
        else delete (HTMLElement.prototype as { offsetTop?: unknown }).offsetTop
      }
    } finally {
      railPathsSpy.mockRestore()
    }
  })
})
