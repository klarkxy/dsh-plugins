import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { createPresenceConfigModel, type PresenceHost } from './presence-model.ts'
import { SessionManagerSettings } from './settings-panel.tsx'
import { CONFIG_READ_ENDPOINT, CONFIG_WRITE_ENDPOINT, type ConfigView } from './contracts.ts'

async function useDom(run: (dom: JSDOM) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>')
  const previous = new Map<string, unknown>()
  const assign = (key: string, value: unknown) => {
    previous.set(key, (globalThis as Record<string, unknown>)[key])
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  assign('window', dom.window)
  assign('document', dom.window.document)
  assign('HTMLElement', dom.window.HTMLElement)
  assign('Node', dom.window.Node)
  assign('Element', dom.window.Element)
  assign('HTMLButtonElement', dom.window.HTMLButtonElement)
  dom.window.HTMLElement.prototype.scrollIntoView = () => {}
  assign('HTMLInputElement', dom.window.HTMLInputElement)
  assign('MouseEvent', dom.window.MouseEvent)
  assign('Event', dom.window.Event)
  assign('InputEvent', dom.window.InputEvent)
  assign('IS_REACT_ACT_ENVIRONMENT', true)
  try {
    await run(dom)
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete (globalThis as Record<string, unknown>)[key]
      else Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    dom.window.close()
  }
}

const initial: ConfigView = {
  recapMinutes: 15, compactMinutes: 60, continueText: '', continueMode: 'fixed', autoContinueMode: 'off', autoContinueMax: 3,
  allowSelfFork: false,
}

/** A model whose reads/writes run through a caller-owned "stored" view. */
function configModel(host: { read: () => ConfigView; apply?: (patch: Partial<ConfigView>) => void }) {
  const patches: Partial<ConfigView>[] = []
  const rpc: PresenceHost['rpc'] = {
    call: vi.fn(async (_channel: string, endpoint: string, payload: unknown) => {
      if (endpoint === CONFIG_READ_ENDPOINT) return { ok: true, value: host.read() }
      if (endpoint === CONFIG_WRITE_ENDPOINT) {
        const patch = (payload as { patch: Partial<ConfigView> }).patch
        patches.push(patch)
        host.apply?.(patch)
        return { ok: true, value: host.read() }
      }
      return { ok: false, error: { code: 'session-manager/failed', message: 'unknown endpoint' } }
    }),
  }
  return { model: createPresenceConfigModel({ rpc }, () => Promise.resolve()), patches, rpc }
}

function button(dom: JSDOM, text: string): HTMLElement {
  const found = [...dom.window.document.querySelectorAll('button')].find(item => item.textContent === text)
  if (!found) throw new Error(`missing button ${text}`)
  return found
}

function switchRow(dom: JSDOM, label: string): HTMLElement {
  const found = [...dom.window.document.querySelectorAll('[role="switch"]')]
    .find(item => item.getAttribute('aria-label') === label) as unknown as HTMLElement | undefined
  if (!found) throw new Error(`missing switch ${label}`)
  return found
}

function change(dom: JSDOM, element: HTMLElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement?.prototype ?? Object.getPrototypeOf(element), 'value')?.set
  if (element instanceof dom.window.HTMLInputElement && setter) setter.call(element, value)
  else (element as HTMLInputElement | HTMLSelectElement).value = value
  const propsKey = Object.keys(element).find(key => key.startsWith('__reactProps'))
  const props = propsKey ? (element as unknown as Record<string, { onChange?: (event: { target: HTMLElement; currentTarget: HTMLElement }) => void }>)[propsKey] : undefined
  if (props?.onChange) props.onChange({ target: element, currentTarget: element })
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  element.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
}

function press(dom: JSDOM, element: HTMLElement, key: string): void {
  const propsKey = Object.keys(element).find(name => name.startsWith('__reactProps'))
  const props = propsKey ? (element as unknown as Record<string, { onKeyDown?: (event: { key: string }) => void }>)[propsKey] : undefined
  props?.onKeyDown?.({ key })
}

/** One group of the entry, by the test id its row has carried since the host Settings list. */
function group(dom: JSDOM, name: 'composer' | 'auto-continue' | 'return' | 'agent-actions'): HTMLElement {
  const found = dom.window.document.querySelector<HTMLElement>(`[data-testid="session-manager-${name}-settings-item"]`)
  if (!found) throw new Error(`missing group ${name}`)
  return found
}

describe('session manager settings groups', () => {
  it('renders no model pickers in composer, auto-continue, or return settings', async () => {
    await useDom(async dom => {
      let current: ConfigView = { ...initial, continueMode: 'auto', recapMinutes: 15 }
      const { model } = configModel({
        read: () => current,
        apply: patch => { current = { ...current, ...patch } },
      })
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="zh" />)
        })
        expect(dom.window.document.querySelectorAll('.dsh-model-menu-trigger')).toHaveLength(0)
        expect(dom.window.document.body.textContent).not.toContain('默认辅助模型')
        expect(dom.window.document.body.textContent).not.toContain('摘要模型')
        expect(dom.window.document.body.textContent).not.toContain('判断模型')
        expect(dom.window.document.body.textContent).not.toContain('生成模型')
        expect(group(dom, 'composer').textContent).toContain('复用当前会话模型')
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('shows one loading line until the first read lands, then every group', async () => {
    await useDom(async dom => {
      let release: (value: unknown) => void = () => {}
      const model = createPresenceConfigModel({ rpc: { call: () => new Promise(resolve => { release = resolve }) } }, () => Promise.resolve())
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="en" />)
        })
        // One shared gate for the whole entry, not one per group.
        expect(dom.window.document.querySelectorAll('.dsh-ui-loading')).toHaveLength(1)
        expect(dom.window.document.querySelector('.dsm-group')).toBeNull()
        await act(async () => { release({ ok: true, value: initial }) })
        expect(dom.window.document.querySelector('.dsh-ui-loading')).toBeNull()
        expect(dom.window.document.querySelectorAll('.dsm-group')).toHaveLength(4)
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('keeps every group when a later refresh fails', async () => {
    await useDom(async dom => {
      let offline = false
      const { model } = configModel({ read: () => { if (offline) throw new Error('offline'); return initial } })
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="en" />)
        })
        expect(dom.window.document.querySelectorAll('.dsm-group')).toHaveLength(4)
        offline = true
        await act(async () => { await model.load() })
        // A failed background read must not take the controls away or drop a draft.
        expect(dom.window.document.querySelectorAll('.dsm-group')).toHaveLength(4)
        expect(group(dom, 'composer').querySelector<HTMLInputElement>('input')!.value).toBe('')
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('saves the segmented source instantly and a changed fixed text on blur', async () => {
    await useDom(async dom => {
      let current = initial
      const { model, patches } = configModel({
        read: () => current,
        apply: patch => { current = { ...current, ...patch } },
      })
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="zh" />)
        })
        expect(dom.window.document.body.textContent).toContain('固定文本内容')
        const fixed = group(dom, 'composer').querySelector<HTMLInputElement>('input')!
        await act(async () => { change(dom, fixed, 'please continue') })
        expect(group(dom, 'composer').textContent).not.toContain('已保存')
        await act(async () => { fixed.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true })) })
        expect(patches).toEqual([{ continueText: 'please continue' }])
        expect(group(dom, 'composer').textContent).toContain('已保存')
        await act(async () => { fixed.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true })) })
        expect(patches).toHaveLength(1)
        await act(async () => { button(dom, '模型生成').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
        expect(patches[1]).toEqual({ continueMode: 'auto' })
        expect(group(dom, 'composer').textContent).toContain('复用当前会话模型')
        expect(group(dom, 'composer').textContent).toContain('按 Tab 填入建议')
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('rejects invalid input without saving and keeps the error', async () => {
    await useDom(async dom => {
      const { model, patches } = configModel({ read: () => initial })
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="en" />)
        })
        const auto = group(dom, 'auto-continue')
        expect(auto.textContent).toContain('Maximum continuations')
        expect(auto.textContent).toContain('per session when creating it')
        const input = auto.querySelector<HTMLInputElement>('input')!
        await act(async () => { change(dom, input, '0') })
        expect(input.getAttribute('aria-invalid')).toBe('true')
        expect(auto.textContent).toContain('from 1 to 10')
        await act(async () => { input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true })) })
        expect(patches).toEqual([])
        await act(async () => { change(dom, input, '5') })
        await act(async () => { press(dom, input, 'Enter') })
        expect(patches).toEqual([{ autoContinueMax: 5 }])
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('keeps a dirty draft across an external reload and saves it on blur', async () => {
    await useDom(async dom => {
      let current = initial
      const { model, patches } = configModel({ read: () => current })
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="en" />)
        })
        const input = group(dom, 'composer').querySelector<HTMLInputElement>('input')!
        await act(async () => { change(dom, input, 'my draft') })
        current = { ...current, continueText: 'external' }
        await act(async () => { await model.load() })
        expect(input.value).toBe('my draft')
        await act(async () => { input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true })) })
        expect(patches).toEqual([{ continueText: 'my draft' }])
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('follows external writes while the input is clean', async () => {
    await useDom(async dom => {
      let current = initial
      const { model } = configModel({ read: () => current })
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="en" />)
        })
        const input = group(dom, 'composer').querySelector<HTMLInputElement>('input')!
        expect(input.value).toBe('')
        current = { ...current, continueText: 'external' }
        await act(async () => { await model.load() })
        expect(input.value).toBe('external')
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('toggles the return features with 0/off writes and gates their minutes inputs', async () => {
    await useDom(async dom => {
      let current: ConfigView = { ...initial, compactMinutes: 0 }
      const { model, patches } = configModel({
        read: () => current,
        apply: patch => { current = { ...current, ...patch } },
      })
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="zh" />)
        })
        expect(switchRow(dom, '显示会话摘要').getAttribute('aria-checked')).toBe('true')
        expect(switchRow(dom, '建议压缩上下文').getAttribute('aria-checked')).toBe('false')
        const back = group(dom, 'return')
        const inputs = [...back.querySelectorAll<HTMLInputElement>('input')]
        expect(inputs).toHaveLength(2)
        const compactInput = inputs[1]!
        expect(compactInput.value).toBe('60')
        expect(compactInput.disabled).toBe(true)
        expect(back.querySelectorAll('.dsm-feature')).toHaveLength(2)
        expect(back.querySelectorAll('.dsm-minutes-control')).toHaveLength(2)
        await act(async () => { switchRow(dom, '建议压缩上下文').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
        expect(patches).toEqual([{ compactMinutes: 60 }])
        await act(async () => { switchRow(dom, '显示会话摘要').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
        expect(patches[1]).toEqual({ recapMinutes: 0 })
        await act(async () => { change(dom, compactInput, '90') })
        await act(async () => { compactInput.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true })) })
        expect(patches[2]).toEqual({ compactMinutes: 90 })
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('flushes a second group edit made while another group is saving, and shows the status only in the writing group', async () => {
    await useDom(async dom => {
      let current: ConfigView = { ...initial, compactMinutes: 0 }
      const patches: Partial<ConfigView>[] = []
      let release: () => void = () => {}
      const rpc: PresenceHost['rpc'] = {
        call: vi.fn(async (_channel: string, endpoint: string, payload: unknown) => {
          if (endpoint === CONFIG_READ_ENDPOINT) return { ok: true, value: current }
          const patch = (payload as { patch: Partial<ConfigView> }).patch
          patches.push(patch)
          if (patches.length === 1) await new Promise<void>(resolve => { release = resolve })
          current = { ...current, ...patch }
          return { ok: true, value: current }
        }),
      }
      const model = createPresenceConfigModel({ rpc }, () => Promise.resolve())
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="en" />)
        })
        await act(async () => { button(dom, 'Model-generated').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
        expect(patches).toEqual([{ continueMode: 'auto' }])
        await act(async () => { switchRow(dom, 'Suggest context compaction').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
        expect(patches).toHaveLength(1)
        await act(async () => { release() })
        expect(patches).toEqual([{ continueMode: 'auto' }, { compactMinutes: 60 }])
        expect(current).toMatchObject({ continueMode: 'auto', compactMinutes: 60 })
        expect(group(dom, 'return').textContent).toContain('Saved')
        expect(group(dom, 'composer').textContent).not.toContain('Saved')
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('surfaces a write failure instead of a saved notice', async () => {
    await useDom(async dom => {
      const rpc: PresenceHost['rpc'] = {
        call: vi.fn(async (_channel: string, endpoint: string) => endpoint === CONFIG_READ_ENDPOINT
          ? { ok: true, value: initial }
          : { ok: false, error: { code: 'session-manager/failed', message: 'write failed' } }),
      }
      const model = createPresenceConfigModel({ rpc }, () => Promise.resolve())
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={model} locale="en" />)
        })
        await act(async () => { switchRow(dom, 'Show session recap').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
        expect(group(dom, 'return').textContent).toContain("This action's result could not be confirmed")
        expect(group(dom, 'return').textContent).not.toContain('Saved')
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })

  it('shows the unavailable state when the host cannot edit', async () => {
    await useDom(async dom => {
      const rpc: PresenceHost['rpc'] = {
        call: vi.fn(async () => ({ ok: false, error: { code: 'session-manager/unavailable', message: 'no editor' } })),
      }
      const unavailable = createPresenceConfigModel({ rpc })
      let root: Root | undefined
      try {
        await act(async () => {
          root = createRoot(dom.window.document.getElementById('root')!)
          root.render(<SessionManagerSettings model={unavailable} locale="en" />)
        })
        expect(dom.window.document.body.textContent).toContain('This runtime cannot complete that action')
        // Nothing is known to edit: the entry shows the failure instead of the groups.
        expect(dom.window.document.querySelector('.dsm-group')).toBeNull()
      } finally {
        await act(async () => { root?.unmount() })
      }
    })
  })
})
