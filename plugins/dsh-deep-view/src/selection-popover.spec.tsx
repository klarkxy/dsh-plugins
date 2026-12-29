import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { uiEn, uiZh } from './copy.ts'
import type { ComposerActions, InputSnapshot } from './draft.ts'
import { SELECTION_INTERACTION_ID, SelectionPopover, admitsSelection } from './selection-popover.tsx'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => { createRoot = (await import('react-dom/client')).createRoot })
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const t = (key: string, params?: Record<string, unknown>) =>
  (uiEn[key as keyof typeof uiEn] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? '{' + name + '}'))
const zhT = (key: string, params?: Record<string, unknown>) =>
  (uiZh[key as keyof typeof uiZh] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? '{' + name + '}'))
const composer = (overrides: Partial<ComposerActions> = {}): ComposerActions => ({
  captureInsertion: () => ({ start: 0, end: 0 }),
  insertText: vi.fn(() => true),
  setDraft: vi.fn(),
  persistDraft: vi.fn(),
  ...overrides,
})
const useInput = (snapshot: InputSnapshot) => <T,>(selector: (value: InputSnapshot) => T): T => selector(snapshot)
const buttons = () => [...document.querySelectorAll('button')]
const button = (label: string) => buttons().find(item => item.textContent === label)!

async function mount(options: { actions?: ComposerActions; draft?: string; text?: string | null; t?: (key: string, params?: Record<string, unknown>) => string } = {}) {
  const root = createRoot(document.getElementById('root')!)
  const dismiss = vi.fn()
  const clearSelection = vi.fn()
  const readText = vi.fn(() => options.text === undefined ? 'the failing step' : options.text)
  const snapshot: InputSnapshot = { draft: options.draft ?? '', phase: 'plain' }
  await act(async () => root.render(<SelectionPopover
    dismiss={dismiss} readText={readText} clearSelection={clearSelection}
    {...options.actions ? { inputActions: options.actions } : {}}
    useInput={useInput(snapshot)} t={options.t ?? t}
  />))
  return { root, dismiss, clearSelection, readText }
}

describe('selection gesture admission', () => {
  it('admits only a gesture that carries selected text', () => {
    const gesture = (trigger: string, text: string | null) => ({ trigger, hasSelection: text !== null, readText: () => text })
    expect(admitsSelection(gesture('selection', 'text'))).toBe(true)
    expect(admitsSelection(gesture('contextmenu', 'text'))).toBe(false)
    expect(admitsSelection(gesture('contextmenu', null))).toBe(false)
    expect(admitsSelection(gesture('selection', '  '))).toBe(false)
    expect(admitsSelection(gesture('pointer', 'text'))).toBe(false)
  })
  it('keeps one stable id for the registry and its keyed surface', () => {
    expect(SELECTION_INTERACTION_ID).toBe('deep-view-followup')
  })
})

describe('selection popover', () => {
  it('fills the composer with the chosen instruction and closes without sending', async () => {
    const actions = composer()
    const { root, dismiss, clearSelection } = await mount({ actions })
    expect(buttons().map(item => item.textContent)).toEqual(['Explain', 'Draw', 'Example'])
    expect(document.querySelector('.dvui-selection')!.getAttribute('aria-label')).toBe('Follow-up actions')
    await act(async () => buttons()[1]!.click())
    expect(actions.setDraft).toHaveBeenCalledWith('Draw a diagram for this passage: "the failing step"')
    expect(actions.persistDraft).toHaveBeenCalledOnce()
    expect(actions.insertText).not.toHaveBeenCalled()
    expect(clearSelection).toHaveBeenCalledOnce()
    expect(dismiss).toHaveBeenCalledOnce()
    await act(async () => root.unmount())
  })

  it('reads its actions and instruction in the active language', async () => {
    const actions = composer()
    const { root, dismiss } = await mount({ actions, t: zhT })
    expect(buttons().map(item => item.textContent)).toEqual(['解释', '画图', '举例'])
    expect(document.querySelector('.dvui-selection')!.getAttribute('aria-label')).toBe('追问操作')
    await act(async () => buttons()[0]!.click())
    expect(actions.setDraft).toHaveBeenCalledWith('请解释这段内容：「the failing step」')
    expect(dismiss).toHaveBeenCalledOnce()
    await act(async () => root.unmount())
  })

  it('asks before touching an existing draft, then appends, replaces or cancels', async () => {
    const appending = composer()
    const first = await mount({ actions: appending, draft: 'keep me' })
    await act(async () => buttons()[0]!.click())
    expect(appending.setDraft).not.toHaveBeenCalled()
    expect(appending.insertText).not.toHaveBeenCalled()
    expect(first.dismiss).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('already has a draft')
    await act(async () => button('Keep and append').click())
    expect(appending.insertText).toHaveBeenCalledWith(expect.stringContaining('Explain this passage'), expect.anything())
    expect(first.dismiss).toHaveBeenCalledOnce()
    await act(async () => first.root.unmount())

    const replacing = composer()
    const second = await mount({ actions: replacing, draft: 'keep me' })
    await act(async () => buttons()[2]!.click())
    await act(async () => button('Replace draft').click())
    expect(replacing.setDraft).toHaveBeenCalledWith('Give an example of this passage: "the failing step"')
    expect(replacing.insertText).not.toHaveBeenCalled()
    await act(async () => second.root.unmount())

    const cancelling = composer()
    const third = await mount({ actions: cancelling, draft: 'keep me' })
    await act(async () => buttons()[0]!.click())
    await act(async () => button('Cancel').click())
    expect(cancelling.setDraft).not.toHaveBeenCalled()
    expect(cancelling.insertText).not.toHaveBeenCalled()
    expect(third.dismiss).toHaveBeenCalledOnce()
    await act(async () => third.root.unmount())
  })

  it('reports a composer it cannot reach instead of pretending it filled one', async () => {
    const { root, dismiss } = await mount({})
    await act(async () => buttons()[0]!.click())
    expect(document.querySelector('[role=alert]')!.textContent).toContain('Could not fill the composer')
    expect(dismiss).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('drops itself when the selection is gone by the time the user clicks', async () => {
    const actions = composer()
    const { root, dismiss, clearSelection } = await mount({ actions, text: null })
    await act(async () => buttons()[0]!.click())
    expect(actions.setDraft).not.toHaveBeenCalled()
    expect(clearSelection).not.toHaveBeenCalled()
    expect(dismiss).toHaveBeenCalledOnce()
    await act(async () => root.unmount())
  })
})
