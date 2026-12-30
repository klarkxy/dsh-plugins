/** @vitest-environment jsdom */
import { act, memo } from 'react'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, inject, ToolGraphNode, type ToolGraphProps } from './client.tsx'
import {
  MIRROR_IMAGES_SLOT, MIRROR_TOOLVIEW_SLOT, NATIVE_IMAGES_SLOT, NATIVE_TOOLVIEW_SLOT,
  TOOL_CALL_KEY, TOOL_CALL_PRIORITY, TOOL_CALL_SLOT,
} from './contracts.ts'
import * as geometry from './geometry.ts'
import { installToolGraphSlot, type BridgeSlotRegistry, type StoredSlotEntry } from './native-bridge.tsx'
import type { RootSnap, RootSnapNode } from './run.ts'
import type { ToolBlock } from './project.ts'
import { styles } from './styles.ts'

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
const enLocale = { getSnapshot: () => ({ active: 'en-US' }), subscribe: () => () => {} }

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

  it('leaves unchanged middle lines neutral and keeps their position between edits', () => {
    const edit = node('edit-node', settled('ed', 'edit', 0, 10, 1, {
      path: 'src/a.ts', old_string: 'a\nsame\nb', new_string: 'x\nsame\ny',
    }))
    const view = render({ node: edit, useChat: chat(snapFor([edit])), locale: zhLocale })
    mounted = view.root
    expect(view.element.querySelector('.tgr-diff-add')?.textContent).toBe('+2')
    expect(view.element.querySelector('.tgr-diff-remove')?.textContent).toBe('−2')
    act(() => { (view.element.querySelector('[data-call-id="ed"]') as HTMLButtonElement).click() })
    const block = view.element.querySelector('.tgr-line-remove')!.parentElement!
    expect(Array.from(block.children, line => line.textContent)).toEqual(['- a', '+ x', '  same', '- b', '+ y'])
    expect(block.children[2]!.className).toBe('')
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

  it('delegates each flattened row to DSH native ToolCallTree, strips subCalls, and forwards tool.call.toolview', () => {
    const sub = settled('sub-1', 'read', 10, 20, 1, { path: 'src/a.ts' })
    const parent = node('p', {
      ...settled('pa', 'subagent', 0, 30, 1, { description: 'Inspect code' }),
      subCalls: [sub],
    })
    const sibling = node('s', settled('pb', 'grep', 5, 25, 1, { pattern: 'foo' }))
    const snap = snapFor([parent, sibling])
    const seenSubCallLengths: number[] = []
    const seenSlotKeys: string[] = []

    function FakeNativeTree(treeProps: Record<string, unknown>) {
      const n = treeProps.node as { data: { root: ToolBlock } }
      const renderSlot = treeProps.renderSlot as (key: string, owner: object, opts?: Record<string, unknown>) => unknown
      seenSubCallLengths.push(n.data.root.subCalls?.length ?? -1)
      return (
        <div className="native-card" data-chat-call-id={n.data.root.callId}>
          <div data-disclosure-header>{n.data.root.call?.name ?? n.data.root.name}</div>
          {renderSlot(NATIVE_TOOLVIEW_SLOT, { callId: n.data.root.callId }, {
            entryKey: n.data.root.call?.name,
            fallback: <span className="native-fallback">fallback</span>,
          }) as React.ReactNode}
        </div>
      )
    }

    const view = render({
      node: parent,
      useChat: chat(snap),
      locale: zhLocale,
      nativeTree: FakeNativeTree,
      renderSlot: (key, _owner, opts) => {
        seenSlotKeys.push(`${key}:${String(opts?.entryKey ?? '')}`)
        return <span className="mirrored-toolview">{String(opts?.entryKey ?? '')}</span>
      },
    })
    mounted = view.root
    expect(view.element.querySelectorAll('.tgr-row[data-native]')).toHaveLength(3)
    expect(view.element.querySelectorAll('.native-card')).toHaveLength(3)
    expect(seenSubCallLengths).toEqual([0, 0, 0])
    expect(seenSlotKeys).toEqual([
      `${MIRROR_TOOLVIEW_SLOT}:subagent`,
      `${MIRROR_TOOLVIEW_SLOT}:read`,
      `${MIRROR_TOOLVIEW_SLOT}:grep`,
    ])
    expect(view.element.querySelectorAll('[data-chat-call-id="pa"]')).toHaveLength(1)
    expect(view.element.querySelector('.tgr-parallel')?.textContent).toBe('并行 ×2')
  })

  it('degrades a throwing native row cleanly to fallback (with anchor, open state, single parallel badge) and recovers on phase settlement', () => {
    const a = node('a', {
      phase: 'start', callId: 'boom-1', name: 'bash', turn: 1, step: 1, time: 10,
      argsRaw: JSON.stringify({ command: 'echo hi' }),
    })
    const b = node('b', {
      phase: 'start', callId: 'ok-1', name: 'read', turn: 1, step: 1, time: 12,
      argsRaw: JSON.stringify({ path: 'src/ok.ts' }),
    })
    const snap = snapFor([a, b])
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onNativeError = vi.fn()
    const events: Array<{ level: string; event: string; context?: Record<string, unknown> }> = []
    let sawPrivateProp = false
    const logger = {
      debug: (event: string, _msg: string, context?: Record<string, unknown>) => { events.push({ level: 'debug', event, context }); return true },
      info: (event: string, _msg: string, context?: Record<string, unknown>) => { events.push({ level: 'info', event, context }); return true },
      warn: (event: string, _msg: string, _err?: unknown, context?: Record<string, unknown>) => { events.push({ level: 'warn', event, context }); return true },
      error: (event: string, _msg: string, _err?: unknown, context?: Record<string, unknown>) => { events.push({ level: 'error', event, context }); return true },
    }

    function FlakyNativeTree(treeProps: Record<string, unknown>) {
      if ('logger' in treeProps || 'onNativeError' in treeProps) sawPrivateProp = true
      const n = treeProps.node as { data: { root: ToolBlock } }
      if (n.data.root.callId === 'boom-1' && n.data.root.kind !== 'tool-result') throw new Error('streaming crash')
      return <div className="native-ok">{n.data.root.callId}</div>
    }

    const view = render({ node: a, useChat: chat(snap), locale: zhLocale, nativeTree: FlakyNativeTree, onNativeError, logger })
    mounted = view.root
    consoleError.mockRestore()
    expect(sawPrivateProp).toBe(false)
    expect(onNativeError).toHaveBeenCalledTimes(1)
    expect(view.element.querySelector('.native-ok')?.textContent).toBe('ok-1')
    const degradedRow = view.element.querySelector('li[data-chat-call-id="boom-1"]')
    expect(degradedRow).not.toBeNull()
    expect(degradedRow?.getAttribute('data-chat-anchor-key')).toBe('call:boom-1')
    expect(degradedRow?.hasAttribute('data-native')).toBe(false)
    // Only one parallel badge even when the fork leader row crashes.
    expect(degradedRow?.querySelectorAll('.tgr-parallel')).toHaveLength(1)
    // Clicking the degraded fallback row sets data-open on the li.
    act(() => { (view.element.querySelector('.tgr-row-button[data-call-id="boom-1"]') as HTMLButtonElement).click() })
    expect(degradedRow?.hasAttribute('data-open')).toBe(true)
    expect(events).toContainEqual(expect.objectContaining({
      level: 'warn',
      event: 'row.native.crashed',
      context: expect.objectContaining({ toolName: 'bash', phase: 'running', lane: 0 }),
    }))

    // Once the call settles, the row recovers back to the native card.
    const aSettled = node('a', settled('boom-1', 'bash', 10, 20, 1, { command: 'echo hi' }, 'hi'))
    const bSettled = node('b', settled('ok-1', 'read', 12, 22, 1, { path: 'src/ok.ts' }))
    act(() => {
      view.root.render(<ToolGraphNode node={aSettled} useChat={chat(snapFor([aSettled, bSettled]))} locale={zhLocale} nativeTree={FlakyNativeTree} logger={logger} />)
    })
    expect(view.element.querySelectorAll('.native-ok')).toHaveLength(2)
    expect(view.element.querySelector('.tgr-row-button[data-call-id="boom-1"]')).toBeNull()
  })

  it('warns at most once per cooldown window when ResizeObserver measures burst repeatedly', () => {
    const callbacks: Array<() => void> = []
    class FakeResizeObserver {
      constructor(cb: () => void) { callbacks.push(cb) }
      observe() {}
      disconnect() {}
    }
    const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = []
    let nextRafId = 1
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextRafId++
      rafQueue.push({ id, cb })
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      const idx = rafQueue.findIndex(item => item.id === id)
      if (idx >= 0) rafQueue.splice(idx, 1)
    })
    const warns: Array<{ event: string; context?: Record<string, unknown> }> = []
    const logger = {
      debug: () => true,
      info: () => true,
      warn: (event: string, _msg: string, _err?: unknown, context?: Record<string, unknown>) => {
        warns.push({ event, context })
        return true
      },
      error: () => true,
    }
    try {
      const read = node('read-node', settled('rd', 'read', 0, 10, 1, { file_path: 'src/a.ts' }))
      const view = render({ node: read, useChat: chat(snapFor([read])), locale: zhLocale, logger })
      mounted = view.root
      act(() => {
        for (let i = 0; i < 40; i++) {
          callbacks[0]?.()
          const next = rafQueue.shift()
          next?.cb(i * 16)
        }
      })
      const burstWarns = warns.filter(w => w.event === 'layout.measure_burst')
      expect(burstWarns).toHaveLength(1)
      expect(burstWarns[0]?.context).toMatchObject({ rowCount: 1, useNative: false })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not re-render settled NativeToolRow items when only an active row updates across parent renders', () => {
    const settledA = node('a', settled('call-a', 'read', 0, 10, 1, { path: 'src/a.ts' }))
    const settledB = node('b', settled('call-b', 'grep', 11, 20, 1, { pattern: 'foo' }))
    const activeV1 = node('c', {
      phase: 'start', callId: 'call-c', name: 'bash', turn: 1, step: 2, time: 25,
      argsRaw: JSON.stringify({ command: 'echo 1' }),
    })
    const renderCounts = new Map<string, number>()

    function CountingNativeTree(treeProps: Record<string, unknown>) {
      const n = treeProps.node as { data: { root: ToolBlock } }
      const id = n.data.root.callId ?? 'unknown'
      renderCounts.set(id, (renderCounts.get(id) ?? 0) + 1)
      return <div className="native-card" data-call-id={id}>{id}</div>
    }

    const renderSlot = () => null
    let currentSnap = snapFor([settledA, settledB, activeV1])
    const stableUseChat: ToolGraphProps['useChat'] = selector => selector(currentSnap)
    const view = render({
      node: settledA,
      useChat: stableUseChat,
      locale: zhLocale,
      cwd: 'C:/repo',
      nativeTree: CountingNativeTree,
      renderSlot,
      customHostKey: 'stable',
    })
    mounted = view.root
    expect(renderCounts.get('call-a')).toBe(1)
    expect(renderCounts.get('call-b')).toBe(1)
    expect(renderCounts.get('call-c')).toBe(1)

    // Repeated parent renders where only active row's ToolBlock changes; forwarded host props stay identical by value.
    for (let i = 2; i <= 5; i++) {
      const activeNext = node('c', {
        phase: 'start', callId: 'call-c', name: 'bash', turn: 1, step: 2, time: 25 + i,
        argsRaw: JSON.stringify({ command: `echo ${i}` }),
      })
      currentSnap = snapFor([settledA, settledB, activeNext])
      act(() => {
        view.root.render(
          <ToolGraphNode
            node={settledA}
            useChat={stableUseChat}
            locale={zhLocale}
            cwd="C:/repo"
            nativeTree={CountingNativeTree}
            renderSlot={renderSlot}
            customHostKey="stable"
          />,
        )
      })
    }

    expect(renderCounts.get('call-a')).toBe(1)
    expect(renderCounts.get('call-b')).toBe(1)
    expect(renderCounts.get('call-c')).toBe(5)
  })

  it('propagates changes to forwarded passthrough host props such as cwd or custom keys to NativeToolRow', () => {
    const a = node('a', settled('call-a', 'read', 0, 10, 1, { path: 'src/a.ts' }))
    const snap = snapFor([a])
    const stableUseChat = chat(snap)
    const seenProps: Array<{ cwd: unknown; customHostKey: unknown; hasPrivate: boolean }> = []

    function InspectingNativeTree(treeProps: Record<string, unknown>) {
      seenProps.push({
        cwd: treeProps.cwd,
        customHostKey: treeProps.customHostKey,
        hasPrivate: 'nativeTree' in treeProps || 'locale' in treeProps || 'onNativeError' in treeProps || 'logger' in treeProps,
      })
      return <div className="native-card">{String(treeProps.cwd)}:{String(treeProps.customHostKey)}</div>
    }

    const view = render({
      node: a,
      useChat: stableUseChat,
      locale: zhLocale,
      cwd: 'C:/repo-1',
      customHostKey: 'v1',
      nativeTree: InspectingNativeTree,
    })
    mounted = view.root
    expect(seenProps).toEqual([{ cwd: 'C:/repo-1', customHostKey: 'v1', hasPrivate: false }])

    act(() => {
      view.root.render(
        <ToolGraphNode
          node={a}
          useChat={stableUseChat}
          locale={zhLocale}
          cwd="C:/repo-2"
          customHostKey="v1"
          nativeTree={InspectingNativeTree}
        />,
      )
    })
    expect(seenProps).toEqual([
      { cwd: 'C:/repo-1', customHostKey: 'v1', hasPrivate: false },
      { cwd: 'C:/repo-2', customHostKey: 'v1', hasPrivate: false },
    ])

    act(() => {
      view.root.render(
        <ToolGraphNode
          node={a}
          useChat={stableUseChat}
          locale={zhLocale}
          cwd="C:/repo-2"
          customHostKey="v2"
          nativeTree={InspectingNativeTree}
        />,
      )
    })
    expect(seenProps).toHaveLength(3)
    expect(seenProps[2]).toEqual({ cwd: 'C:/repo-2', customHostKey: 'v2', hasPrivate: false })
    expect(view.element.querySelector('.native-card')?.textContent).toBe('C:/repo-2:v2')
  })

  it('persists ResizeObserver across streaming updates, coalesces rAF callbacks, incrementally observes/unobserves rows, and cancels frames on unmount', () => {
    let constructions = 0
    let disconnects = 0
    const observed: Element[] = []
    const unobserved: Element[] = []
    const roCallbacks: Array<() => void> = []

    class TrackingResizeObserver {
      constructor(cb: () => void) {
        constructions += 1
        roCallbacks.push(cb)
      }
      observe(el: Element) { observed.push(el) }
      unobserve(el: Element) { unobserved.push(el) }
      disconnect() { disconnects += 1 }
    }

    const rafQueue = new Map<number, FrameRequestCallback>()
    let nextRafId = 1
    const cancelledRafIds: number[] = []
    vi.stubGlobal('ResizeObserver', TrackingResizeObserver)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextRafId++
      rafQueue.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      cancelledRafIds.push(id)
      rafQueue.delete(id)
    })

    let offsetHeightReads = 0
    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        offsetHeightReads += 1
        return 26
      },
    })

    try {
      const a = node('a', settled('call-a', 'read', 0, 10, 1, { path: 'src/a.ts' }))
      const bV1 = node('b', {
        phase: 'start', callId: 'call-b', name: 'bash', turn: 1, step: 2, time: 15,
        argsRaw: JSON.stringify({ command: 'echo 1' }),
      })
      let currentSnap = snapFor([a, bV1])
      const stableUseChat: ToolGraphProps['useChat'] = selector => selector(currentSnap)

      const view = render({ node: a, useChat: stableUseChat, locale: zhLocale })
      mounted = view.root
      expect(constructions).toBe(1)
      expect(disconnects).toBe(0)
      // Observed the <ol> list + 2 initial <li> rows.
      expect(observed).toHaveLength(3)
      const initialReads = offsetHeightReads
      expect(initialReads).toBeGreaterThan(0)

      // Streaming updates to existing row should not recreate ResizeObserver, re-observe, or run measure().
      observed.length = 0
      unobserved.length = 0
      offsetHeightReads = 0
      for (let i = 2; i <= 5; i++) {
        const bNext = node('b', {
          phase: 'start', callId: 'call-b', name: 'bash', turn: 1, step: 2, time: 15 + i,
          argsRaw: JSON.stringify({ command: `echo ${i}` }),
        })
        currentSnap = snapFor([a, bNext])
        act(() => {
          view.root.render(<ToolGraphNode node={a} useChat={stableUseChat} locale={zhLocale} />)
        })
      }
      expect(constructions).toBe(1)
      expect(disconnects).toBe(0)
      expect(observed).toHaveLength(0)
      expect(unobserved).toHaveLength(0)
      expect(offsetHeightReads).toBe(0)

      // Multiple ResizeObserver callbacks within the same frame coalesce to one rAF and one measure() pass.
      act(() => {
        roCallbacks[0]?.()
        roCallbacks[0]?.()
        roCallbacks[0]?.()
      })
      expect(rafQueue.size).toBe(1)
      expect(offsetHeightReads).toBe(0)
      act(() => {
        const [[id, cb]] = [...rafQueue.entries()]
        rafQueue.delete(id)
        cb(16)
      })
      expect(offsetHeightReads).toBe(initialReads)

      // Appending a new row observes only the newly added <li> without recreating the observer.
      const c = node('c', settled('call-c', 'grep', 30, 40, 3, { pattern: 'bar' }))
      currentSnap = snapFor([a, bV1, c])
      act(() => {
        view.root.render(<ToolGraphNode node={a} useChat={stableUseChat} locale={zhLocale} />)
      })
      expect(constructions).toBe(1)
      expect(disconnects).toBe(0)
      expect(observed).toHaveLength(1)
      expect(unobserved).toHaveLength(0)
      const addedRowEl = observed[0]

      // Removing that row calls unobserve() only for the removed <li>.
      observed.length = 0
      currentSnap = snapFor([a, bV1])
      act(() => {
        view.root.render(<ToolGraphNode node={a} useChat={stableUseChat} locale={zhLocale} />)
      })
      expect(constructions).toBe(1)
      expect(disconnects).toBe(0)
      expect(observed).toHaveLength(0)
      expect(unobserved).toEqual([addedRowEl])

      // Unmount cancels pending animation frames and disconnects the observer.
      act(() => {
        roCallbacks[0]?.()
      })
      expect(rafQueue.size).toBe(1)
      const [pendingId] = [...rafQueue.keys()]
      act(() => {
        view.root.unmount()
      })
      mounted = undefined
      expect(cancelledRafIds).toContain(pendingId)
      expect(disconnects).toBe(1)
    } finally {
      if (origOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight)
      else delete (HTMLElement.prototype as { offsetHeight?: unknown }).offsetHeight
      vi.unstubAllGlobals()
    }
  })

  it('falls back to microtask coalescing when requestAnimationFrame is unavailable and cancels on unmount', async () => {
    const roCallbacks: Array<() => void> = []
    let disconnects = 0
    class TrackingResizeObserver {
      constructor(cb: () => void) { roCallbacks.push(cb) }
      observe() {}
      unobserve() {}
      disconnect() { disconnects += 1 }
    }
    vi.stubGlobal('ResizeObserver', TrackingResizeObserver)
    vi.stubGlobal('requestAnimationFrame', undefined)
    vi.stubGlobal('cancelAnimationFrame', undefined)

    let offsetHeightReads = 0
    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        offsetHeightReads += 1
        return 26
      },
    })

    try {
      const a = node('a', settled('call-a', 'read', 0, 10, 1, { path: 'src/a.ts' }))
      const view = render({ node: a, useChat: chat(snapFor([a])), locale: zhLocale })
      mounted = view.root
      const mountReads = offsetHeightReads
      expect(mountReads).toBeGreaterThan(0)

      offsetHeightReads = 0
      act(() => {
        roCallbacks[0]?.()
        roCallbacks[0]?.()
        roCallbacks[0]?.()
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(offsetHeightReads).toBe(mountReads)

      // Schedule another microtask then unmount before it drains; measure() must not run.
      offsetHeightReads = 0
      act(() => {
        roCallbacks[0]?.()
        view.root.unmount()
      })
      mounted = undefined
      await act(async () => {
        await Promise.resolve()
      })
      expect(offsetHeightReads).toBe(0)
      expect(disconnects).toBe(1)
    } finally {
      if (origOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight)
      else delete (HTMLElement.prototype as { offsetHeight?: unknown }).offsetHeight
      vi.unstubAllGlobals()
    }
  })

  it('exposes keyboard-focusable labeled .tgr-block regions and accessible focus/target CSS rules', () => {
    const output = Array.from({ length: 16 }, (_, index) => `line ${index + 1}`).join('\n')
    const bash = node('bash-a11y', settled('sh-a11y', 'bash', 0, 10, 1, {
      command: 'pnpm test', description: 'Run tests',
    }, output))
    const view = render({ node: bash, useChat: chat(snapFor([bash])), locale: enLocale })
    mounted = view.root
    act(() => { (view.element.querySelector('[data-call-id="sh-a11y"]') as HTMLButtonElement).click() })

    const blocks = Array.from(view.element.querySelectorAll('.tgr-block')) as HTMLElement[]
    expect(blocks).toHaveLength(2)
    const labelIds = new Set<string>()
    for (const block of blocks) {
      expect(block.tabIndex).toBe(0)
      expect(block.getAttribute('role')).toBe('region')
      const labelledBy = block.getAttribute('aria-labelledby')
      expect(labelledBy).toBeTruthy()
      labelIds.add(labelledBy!)
      const labelEl = document.getElementById(labelledBy!)
      expect(labelEl?.classList.contains('tgr-detail-label')).toBe(true)
      expect(labelEl?.textContent).toBeTruthy()
    }
    expect(labelIds.size).toBe(2)

    // Toggling .tgr-more keeps static tabIndex and region labeling intact.
    const more = view.element.querySelector('.tgr-more') as HTMLButtonElement
    act(() => { more.click() })
    expect(blocks[1]?.tabIndex).toBe(0)
    expect(blocks[1]?.getAttribute('role')).toBe('region')

    // Verify stylesheet rules for focus ring, 24px target sizing, sr-only, and forced-colors.
    expect(styles).toMatch(/\.tgr-root \.tgr-block:focus-visible\s*\{[^}]*outline:[^}]*--dsw-focus-ring-width[^}]*--dsw-focus-ring-color/)
    expect(styles).toMatch(/\.tgr-root \.tgr-more\s*\{[^}]*display:\s*inline-flex[^}]*align-items:\s*center[^}]*min-width:\s*24px[^}]*min-height:\s*24px/)
    expect(styles).toContain('.tgr-root .tgr-sr-only')
    expect(styles).toMatch(/@media \(forced-colors: active\)\s*\{[\s\S]*\.tgr-root \.tgr-block:focus-visible[\s\S]*\.tgr-root \.tgr-more/)
  })

  it('renders timeline aria-label and .tgr-sr-only branch and parallel hierarchy text in fallback and native modes', () => {
    const subChild = settled('sub-1', 'read', 10, 20, 1, { path: 'src/a.ts' })
    const parent = node('p', {
      ...settled('pa', 'subagent', 0, 30, 1, { description: 'Inspect code' }),
      subCalls: [subChild],
    })
    const sibling = node('s', settled('pb', 'grep', 5, 25, 1, { pattern: 'foo' }))
    const nextStep = node('n', settled('pc', 'read', 40, 50, 2, { path: 'src/b.ts' }))
    const snap = snapFor([parent, sibling, nextStep])

    // Fallback mode (en)
    const fallbackView = render({ node: parent, useChat: chat(snap), locale: enLocale })
    mounted = fallbackView.root
    const fallbackList = fallbackView.element.querySelector('ol.tgr-rows')
    expect(fallbackList?.getAttribute('aria-label')).toBe('Tool call trajectory')
    expect(fallbackList?.querySelectorAll('ol')).toHaveLength(0)
    expect(fallbackList?.children).toHaveLength(4)

    const fallbackSr = (id: string) => fallbackView.element.querySelector(`.tgr-row-button[data-call-id="${id}"] .tgr-sr-only`)?.textContent ?? null
    expect(fallbackSr('pa')).toBe(', Parallel group item 1 of 2')
    expect(fallbackSr('sub-1')).toBe(', Child of Subtask Inspect code')
    expect(fallbackSr('pb')).toBe(', Branch depth 1, Parallel group item 2 of 2')
    expect(fallbackSr('pc')).toBeNull()
    expect(fallbackView.element.querySelector('.tgr-row-button[data-call-id="sub-1"]')?.textContent).toContain('src/a.ts, Child of Subtask Inspect code')

    act(() => { fallbackView.root.unmount() })
    mounted = undefined

    // Native mode (zh)
    function FakeNativeTree(treeProps: Record<string, unknown>) {
      const n = treeProps.node as { data: { root: ToolBlock } }
      return <div className="native-card">{n.data.root.callId}</div>
    }
    const nativeView = render({
      node: parent,
      useChat: chat(snap),
      locale: zhLocale,
      nativeTree: FakeNativeTree,
    })
    mounted = nativeView.root
    const nativeList = nativeView.element.querySelector('ol.tgr-rows')
    expect(nativeList?.getAttribute('aria-label')).toBe('工具调用轨迹')
    expect(nativeList?.querySelectorAll('ol')).toHaveLength(0)
    expect(nativeList?.children).toHaveLength(4)

    const nativeSr = (id: string) => nativeView.element.querySelector(`li.tgr-row[data-call-id="${id}"] .tgr-native-host > .tgr-sr-only`)?.textContent ?? null
    expect(nativeSr('pa')).toBe('并行组第 1 项，共 2 项')
    expect(nativeSr('sub-1')).toBe('属于 子任务 Inspect code')
    expect(nativeSr('pb')).toBe('分支层级 1，并行组第 2 项，共 2 项')
    expect(nativeSr('pc')).toBeNull()

    act(() => { nativeView.root.unmount() })
    mounted = undefined

    // An unnamed parent without a summary should not leak its raw callId into child sr-only text.
    const orphanSub = settled('sub-orphan', 'read', 10, 20, 1, { path: 'src/c.ts' })
    const unnamedParent = node('up', {
      ...settled('call_opaque_123', '', 0, 30, 1),
      call: { name: '', argsRaw: '' },
      subCalls: [orphanSub],
    })
    const unnamedView = render({ node: unnamedParent, useChat: chat(snapFor([unnamedParent])), locale: enLocale })
    mounted = unnamedView.root
    const orphanSr = unnamedView.element.querySelector('.tgr-row-button[data-call-id="sub-orphan"] .tgr-sr-only')?.textContent ?? null
    expect(orphanSr).toBeNull()
  })
})

describe('native slot bridge', () => {
  it('forwards native ToolCallTree metadata, mirrors toolviews/images, and logs lifecycle transitions', () => {
    const entriesBySlot = new Map<string, StoredSlotEntry[]>()
    const listeners = new Map<string, Set<() => void>>()
    const errorListeners = new Set<(key: string, entry: StoredSlotEntry, error: unknown) => void>()
    const events: Array<{ level: string; event: string; context?: Record<string, unknown> }> = []
    const logger = {
      debug: (event: string, _msg: string, context?: Record<string, unknown>) => { events.push({ level: 'debug', event, context }); return true },
      info: (event: string, _msg: string, context?: Record<string, unknown>) => { events.push({ level: 'info', event, context }); return true },
      warn: (event: string, _msg: string, _err?: unknown, context?: Record<string, unknown>) => { events.push({ level: 'warn', event, context }); return true },
      error: (event: string, _msg: string, _err?: unknown, context?: Record<string, unknown>) => { events.push({ level: 'error', event, context }); return true },
    }

    const notify = (slot: string) => {
      for (const listener of [...(listeners.get(slot) ?? [])]) listener()
    }

    const slots: BridgeSlotRegistry = {
      inject(_name, callback) {
        const res = callback()
        return typeof res === 'function' ? (res as () => void) : () => {}
      },
      register(spec, component) {
        const name = String(spec.name)
        const entry: StoredSlotEntry = {
          component,
          options: { key: spec.key as string | undefined, priority: spec.priority as number | undefined },
          locale: spec.locale as string | undefined,
          inject: spec.inject,
          children: spec.children as Record<string, unknown> | undefined,
          store: spec.store,
        }
        const list = entriesBySlot.get(name) ?? []
        list.push(entry)
        entriesBySlot.set(name, list)
        notify(name)
        return () => {
          const current = entriesBySlot.get(name)
          if (!current) return
          const idx = current.indexOf(entry)
          if (idx >= 0) current.splice(idx, 1)
          notify(name)
        }
      },
      entries: name => entriesBySlot.get(name) ?? [],
      entriesOfSlot: name => entriesBySlot.get(name) ?? [],
      subscribe(name, listener) {
        let set = listeners.get(name)
        if (!set) {
          set = new Set()
          listeners.set(name, set)
        }
        set.add(listener)
        return () => { set.delete(listener) }
      },
      onEntryError(listener) {
        errorListeners.add(listener)
        return () => { errorListeners.delete(listener) }
      },
    }

    const nativeInject = () => ({ resolveFilePath: (p: string) => p })
    const NativeTree = memo(function NativeTree() { return null })
    const BashView = memo(function BashView() { return null })
    const ImageView = (props: Record<string, unknown>) =>
      (props.renderSlot as (k: string, o: object) => unknown)(NATIVE_IMAGES_SLOT, { images: [] })
    const Gallery = () => 'gallery'

    slots.register({ name: TOOL_CALL_SLOT, key: TOOL_CALL_KEY, priority: 0, locale: 'conversation', inject: nativeInject }, NativeTree)
    slots.register({ name: NATIVE_TOOLVIEW_SLOT, key: 'bash', locale: 'conversation' }, BashView)
    slots.register({
      name: NATIVE_TOOLVIEW_SLOT,
      key: 'read_image',
      locale: 'conversation',
      children: { [NATIVE_IMAGES_SLOT]: { kind: 'single', scope: 'session' } },
    }, ImageView)
    slots.register({
      name: NATIVE_TOOLVIEW_SLOT,
      key: 'custom_nested',
      children: { 'unknown.child': { kind: 'single', scope: 'session' } },
    }, () => null)
    slots.register({ name: NATIVE_IMAGES_SLOT, priority: 100 }, Gallery)

    let capturedNative: unknown
    const dispose = installToolGraphSlot(slots, (_props, nativeTree) => {
      capturedNative = nativeTree
      return null
    }, logger)

    const mainEntry = (entriesBySlot.get(TOOL_CALL_SLOT) ?? []).find(e => e.options?.priority === TOOL_CALL_PRIORITY)
    expect(mainEntry?.locale).toBe('conversation')
    expect(mainEntry?.inject).toBe(nativeInject)
    expect(mainEntry?.children).toEqual({ [MIRROR_TOOLVIEW_SLOT]: { kind: 'keyed', scope: 'session' } })
    ;(mainEntry?.component as (p: Record<string, unknown>) => unknown)({})
    expect(capturedNative).toBe(NativeTree)

    const mirroredViews = entriesBySlot.get(MIRROR_TOOLVIEW_SLOT) ?? []
    expect(mirroredViews.map(e => e.options?.key)).toEqual(['bash', 'read_image'])
    const mirroredImageView = mirroredViews.find(e => e.options?.key === 'read_image')
    expect(mirroredImageView?.children).toEqual({ [MIRROR_IMAGES_SLOT]: { kind: 'single', scope: 'session' } })
    expect((entriesBySlot.get(MIRROR_IMAGES_SLOT) ?? []).map(e => e.component)).toEqual([Gallery])
    expect(events.map(e => e.event)).toEqual(expect.arrayContaining([
      'bridge.toolview.skipped',
      'bridge.toolview.synced',
      'bridge.images.synced',
      'bridge.native.mounted',
    ]))

    // Late-registered third-party plugin toolview is mirrored automatically.
    const CustomView = () => null
    slots.register({ name: NATIVE_TOOLVIEW_SLOT, key: 'show_view', locale: 'deep-view' }, CustomView)
    expect((entriesBySlot.get(MIRROR_TOOLVIEW_SLOT) ?? []).some(e => e.options?.key === 'show_view' && e.component === CustomView)).toBe(true)

    // Entry error on main slot degrades cleanly to fallback mode without throwing and logs both error + fallback mount.
    for (const listener of errorListeners) listener(TOOL_CALL_SLOT, mainEntry!, new Error('boom'))
    const degraded = (entriesBySlot.get(TOOL_CALL_SLOT) ?? []).find(e => e.options?.priority === TOOL_CALL_PRIORITY)
    expect(degraded?.inject).toBeUndefined()
    ;(degraded?.component as (p: Record<string, unknown>) => unknown)({})
    expect(capturedNative).toBeUndefined()
    expect(events).toContainEqual(expect.objectContaining({ level: 'error', event: 'bridge.entry.error' }))
    expect(events).toContainEqual(expect.objectContaining({
      level: 'info',
      event: 'bridge.fallback.mounted',
      context: expect.objectContaining({ reason: 'entry-error' }),
    }))

    dispose()
    expect((entriesBySlot.get(MIRROR_TOOLVIEW_SLOT) ?? [])).toHaveLength(0)
    expect((entriesBySlot.get(MIRROR_IMAGES_SLOT) ?? [])).toHaveLength(0)
  })

  it('latches fallback without looping when native slot registration throws', () => {
    const entriesBySlot = new Map<string, StoredSlotEntry[]>()
    const listeners = new Map<string, Set<() => void>>()
    const events: Array<{ level: string; event: string; context?: Record<string, unknown> }> = []
    let nativeRegisterAttempts = 0
    const logger = {
      debug: (event: string, _msg: string, context?: Record<string, unknown>) => { events.push({ level: 'debug', event, context }); return true },
      info: (event: string, _msg: string, context?: Record<string, unknown>) => { events.push({ level: 'info', event, context }); return true },
      warn: (event: string, _msg: string, _err?: unknown, context?: Record<string, unknown>) => { events.push({ level: 'warn', event, context }); return true },
      error: (event: string, _msg: string, _err?: unknown, context?: Record<string, unknown>) => { events.push({ level: 'error', event, context }); return true },
    }
    const notify = (slot: string) => {
      for (const listener of [...(listeners.get(slot) ?? [])]) listener()
    }
    const slots: BridgeSlotRegistry = {
      inject(_name, callback) {
        const res = callback()
        return typeof res === 'function' ? (res as () => void) : () => {}
      },
      register(spec, component) {
        if (spec.priority === TOOL_CALL_PRIORITY && spec.children) {
          nativeRegisterAttempts += 1
          throw new Error('rejected child slot')
        }
        const name = String(spec.name)
        const entry: StoredSlotEntry = {
          component,
          options: { key: spec.key as string | undefined, priority: spec.priority as number | undefined },
        }
        const list = entriesBySlot.get(name) ?? []
        list.push(entry)
        entriesBySlot.set(name, list)
        notify(name)
        return () => {
          const current = entriesBySlot.get(name)
          if (!current) return
          const idx = current.indexOf(entry)
          if (idx >= 0) current.splice(idx, 1)
          notify(name)
        }
      },
      entries: name => entriesBySlot.get(name) ?? [],
      entriesOfSlot: name => entriesBySlot.get(name) ?? [],
      subscribe(name, listener) {
        let set = listeners.get(name)
        if (!set) {
          set = new Set()
          listeners.set(name, set)
        }
        set.add(listener)
        return () => { set.delete(listener) }
      },
    }

    slots.register({ name: TOOL_CALL_SLOT, key: TOOL_CALL_KEY, priority: 0 }, () => null)
    const dispose = installToolGraphSlot(slots, () => null, logger)
    expect(nativeRegisterAttempts).toBe(1)
    expect(events.filter(e => e.event === 'bridge.native.register_failed')).toHaveLength(1)
    expect(events.filter(e => e.event === 'bridge.fallback.mounted')).toEqual([
      expect.objectContaining({ context: expect.objectContaining({ reason: 'register-failed' }) }),
    ])
    dispose()
  })
})
