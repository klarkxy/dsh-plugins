import { act } from 'react'
import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { CONTAINER_TYPES, checkShownView, validateView, validateViewAnswer, viewInputs, viewSummary } from './core/index.js'
import { compileDeepUiLang } from './lang/index.ts'
import type { ViewNode } from './contracts.ts'
import { themeStyles } from './theme-styles.ts'
import { viewStyles } from './styles.ts'
import { mathStyles } from './math-styles.ts'
import { richStyles } from './rich-styles.ts'
import { DeepViewRoot, DvuiRoot, WidgetCard, WidgetView, deepViewStyles, settledCardSummary } from './widget.tsx'

const dom = new JSDOM('<div id="root"></div>', { url: 'https://local.test' })
vi.stubGlobal('window', dom.window)
vi.stubGlobal('document', dom.window.document)
vi.stubGlobal('navigator', dom.window.navigator)
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
let createRoot: typeof import('react-dom/client').createRoot
beforeAll(async () => {
  createRoot = (await import('react-dom/client')).createRoot
})
const t = (key: string, params?: Record<string, unknown>) =>
  key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? `{${name}}`))
const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
afterEach(() => { document.body.innerHTML = '<div id="root"></div>' })

const mount = async () => {
  const root = createRoot(document.getElementById('root')!)
  return async (element: React.ReactElement) => { await act(async () => root.render(element)) }
}

describe('host surface exports', () => {
  it('exports the complete stylesheet as the client plugin composes it', () => {
    expect(deepViewStyles).toBe(officialUiCss(['dvui-root']) + themeStyles + viewStyles + mathStyles + richStyles)
    for (const selector of ['.dvui-root .dvui-code', '.dvui-root .dvui-diff', '.dvui-root .dvui-disclosure', '.dvui-root .dvui-submit[data-tone=danger]']) {
      expect(deepViewStyles).toContain(selector)
    }
  })

  it('exports the .dvui-root wrapper and keeps the old name as an alias', async () => {
    expect(DeepViewRoot).toBe(DvuiRoot)
    const render = await mount()
    await render(<DeepViewRoot data-testid="wrap"><WidgetCard view={{ type: 'code', code: 'let x = 1' }} t={t} labels={labels} /></DeepViewRoot>)
    const wrap = document.querySelector('[data-testid="wrap"]') as HTMLElement
    expect(wrap.classList.contains('dvui-root')).toBe(true)
    expect(wrap.getAttribute('data-dvui-scheme')).toBe('light')
    expect(wrap.querySelector('.dvui-code')).toBeTruthy()
  })
})

describe('code, diff and disclosure validation', () => {
  it('accepts code props, lifts its root title to the card title once and normalizes string booleans and numbers', () => {
    const shown = checkShownView('', {
      type: 'code',
      code: 'const x = 1',
      language: 'ts',
      title: 'Example',
      lineNumbers: 'true',
      maxLines: '12',
      wrap: 'false',
    })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    expect(shown.title).toBe('Example')
    expect(shown.view).toMatchObject({ type: 'code', code: 'const x = 1', language: 'ts', lineNumbers: true, maxLines: 12, wrap: false })
    expect(shown.view.title).toBeUndefined()
  })

  it('shows a root title once and only aliases node titles below the root', () => {
    const rootDisclosure = checkShownView('', {
      type: 'disclosure',
      title: 'Card title',
      summary: 'Details',
      children: [{ type: 'text', text: 'x' }],
    })
    expect(rootDisclosure).not.toHaveProperty('error')
    if ('error' in rootDisclosure) throw new Error(rootDisclosure.error)
    expect(rootDisclosure.title).toBe('Card title')
    expect(rootDisclosure.view.title).toBeUndefined()
    expect(rootDisclosure.view.summary).toBe('Details')

    const titleOnly = checkShownView('', { type: 'disclosure', title: 'More', children: [{ type: 'text', text: 'x' }] })
    expect('error' in titleOnly && titleOnly.error).toContain('summary')

    const explicit = checkShownView('Outer', { type: 'code', code: 'x', title: 'Inner' })
    expect(explicit).not.toHaveProperty('error')
    if ('error' in explicit) throw new Error(explicit.error)
    expect(explicit.title).toBe('Outer')
    expect(explicit.view.title).toBeUndefined()

    const nested = checkShownView('', {
      type: 'stack',
      children: [
        { type: 'disclosure', title: 'More', children: [{ type: 'text', text: 'x' }] },
        { type: 'code', code: 'x', title: 'Snippet' },
      ],
    })
    expect(nested).not.toHaveProperty('error')
    if ('error' in nested) throw new Error(nested.error)
    expect(nested.view.children?.[0]?.summary).toBe('More')
    expect(nested.view.children?.[1]?.title).toBe('Snippet')

    const blank = checkShownView('   ', { type: 'code', code: 'x', title: 'Snippet' })
    expect(blank).not.toHaveProperty('error')
    if ('error' in blank) throw new Error(blank.error)
    expect(blank.title).toBe('Snippet')
    expect(blank.view.title).toBeUndefined()
    const rechecked = checkShownView(blank.title, blank.view)
    expect(rechecked).not.toHaveProperty('error')
    if (!('error' in rechecked)) expect(rechecked.title).toBe('Snippet')
  })

  it('rejects broken code props', () => {
    expect(validateView({ type: 'code' }).error).toContain('code')
    expect(validateView({ type: 'code', code: 42 }).error).toContain('expected a string')
    expect(validateView({ type: 'code', code: 'a'.repeat(2001) }).error).toContain('exceeds the limit')
    expect(validateView({ type: 'code', code: 'x', language: 7 }).error).toContain('language')
    expect(validateView({ type: 'code', code: 'x', title: 7 }).error).toContain('title')
    expect(validateView({ type: 'code', code: 'x', lineNumbers: 'yes' }).error).toContain('lineNumbers')
    expect(validateView({ type: 'code', code: 'x', wrap: 1 }).error).toContain('wrap')
    expect(validateView({ type: 'code', code: 'x', maxLines: 0 }).error).toContain('maxLines')
    expect(validateView({ type: 'code', code: 'x', maxLines: 1.5 }).error).toContain('maxLines')
    expect(validateView({ type: 'code', code: 'x', maxLines: 20000 }).error).toContain('maxLines')
    expect(validateView({ type: 'code', code: 'x', unknown: true }).error).toContain('unknown property')
  })

  it('accepts structured diff hunks and rejects malformed ones within the model limits', () => {
    const ok = checkShownView('', {
      type: 'diff',
      hunks: [
        { header: '@@ -1,2 +1,2 @@', lines: [{ type: 'context', text: 'a' }, { type: 'del', text: 'b' }] },
        { lines: [{ type: 'add', text: 'c' }] },
      ],
      stat: { added: 1, removed: 1 },
      maxLines: 8,
    })
    expect(ok).not.toHaveProperty('error')
    expect(validateView({ type: 'diff' }).error).toContain('hunks')
    expect(validateView({ type: 'diff', hunks: [] }).error).toContain('1 to 16 hunks')
    expect(validateView({ type: 'diff', hunks: Array.from({ length: 17 }, () => ({ lines: [] })) }).error).toContain('1 to 16 hunks')
    expect(validateView({ type: 'diff', hunks: [{ lines: [{ type: 'modify', text: 'x' }] }] }).error).toContain('unknown line type')
    expect(validateView({ type: 'diff', hunks: [{ lines: [{ type: 'add' }] }] }).error).toContain('text')
    expect(validateView({ type: 'diff', hunks: [{ lines: [{ type: 'add', text: 'x', extra: 1 }] }] }).error).toContain('unknown property')
    expect(validateView({ type: 'diff', hunks: [{ lines: 'no' }] }).error).toContain('lines')
    expect(validateView({ type: 'diff', hunks: [{ header: 7, lines: [] }] }).error).toContain('header')
    expect(validateView({ type: 'diff', hunks: [{ lines: [], other: 1 }] }).error).toContain('unknown property')
    expect(validateView({ type: 'diff', hunks: [{ lines: Array.from({ length: 201 }, () => ({ type: 'context', text: 'x' })) }] }).error).toContain('exceeds the limit')
    expect(validateView({ type: 'diff', hunks: [{ lines: [] }], stat: { added: -1, removed: 0 } }).error).toContain('stat.added')
    expect(validateView({ type: 'diff', hunks: [{ lines: [] }], stat: { added: 1, removed: 0, total: 1 } }).error).toContain('unknown property')
    expect(validateView({ type: 'diff', hunks: [{ lines: [] }], maxLines: 0 }).error).toContain('maxLines')
  })

  it('accepts disclosure children, walks nested inputs and aliases a title to summary', () => {
    const shown = checkShownView('', {
      type: 'disclosure',
      summary: 'Details',
      defaultOpen: true,
      tone: 'warn',
      children: [
        { type: 'text', text: 'Inside' },
        { type: 'input', id: 'note', label: 'Note' },
      ],
    })
    expect(shown).not.toHaveProperty('error')
    if ('error' in shown) throw new Error(shown.error)
    expect(viewSummary(shown.view)).toContain('disclosure: Details')
    expect(viewInputs(shown.view).map(node => node.id)).toEqual(['note'])
    const aliased = checkShownView('', { type: 'stack', children: [{ type: 'disclosure', title: 'More', children: [{ type: 'text', text: 'x' }] }] })
    expect(aliased).not.toHaveProperty('error')
    if (!('error' in aliased)) expect(aliased.view.children?.[0]?.summary).toBe('More')
    expect(validateView({ type: 'disclosure', summary: 'S', children: [] }).error).toContain('1 to 16 children')
    expect(validateView({ type: 'disclosure', summary: 'S', children: Array.from({ length: 17 }, () => ({ type: 'text', text: 'x' })) }).error).toContain('1 to 16 children')
    expect(validateView({ type: 'disclosure', children: [{ type: 'text', text: 'x' }] }).error).toContain('summary')
    expect(validateView({ type: 'disclosure', summary: 'S', children: [{ type: 'text', text: 'x' }], tone: 'accent' }).error).toContain('unknown tone')
    expect(validateView({ type: 'disclosure', summary: 'S', children: [{ type: 'text', text: 'x' }], defaultOpen: 'yes' }).error).toContain('defaultOpen')
  })

  it('accepts submit tones, busy and disabled and keeps the answer contract', () => {
    for (const tone of ['primary', 'neutral', 'danger']) {
      const view = { type: 'stack', children: [{ type: 'submit', id: 'go', label: 'Go', tone, busy: true, disabled: false }] }
      const checked = validateView(view)
      expect(checked).toEqual({ ok: true, interactive: true })
      expect(validateViewAnswer(view as unknown as ViewNode, 'go', {})).toEqual({})
    }
    const formulaTone = checkShownView('', { type: 'submit', id: 'go', label: 'Go', tone: { '=': '"danger"' } })
    expect(formulaTone).not.toHaveProperty('error')
    expect(validateView({ type: 'submit', id: 'go', tone: 'bad' }).error).toContain('unknown tone')
    expect(validateView({ type: 'submit', id: 'go', busy: 'yes' }).error).toContain('busy')
    expect(validateView({ type: 'submit', id: 'go', disabled: 1 }).error).toContain('disabled')
    expect(validateView({ type: 'submit', label: 'Go' }).error).toContain('id')
  })

  it('lowers the new components through deepui-lang', () => {
    const compiled = compileDeepUiLang([
      'root = Stack([note, change, more])',
      'note = Code("let x = 1", { language: "ts", lineNumbers: true })',
      'change = Diff([{ header: "@@ -1 +1 @@", lines: [{ type: "add", text: "x" }] }], { stat: { added: 1, removed: 0 } })',
      'more = Disclosure("More", [Text("Inside")], { defaultOpen: true, tone: "info" })',
    ].join('\n'), true)
    if (compiled.state !== 'complete') throw new Error(compiled.state === 'invalid' ? compiled.error : compiled.state)
    const view = compiled.shown.view
    expect(view.children?.map(node => node.type)).toEqual(['code', 'diff', 'disclosure'])
    expect(validateView(view)).toEqual({ ok: true, interactive: false })
  })
})

describe('callout live regions and submit-row container', () => {
  it('maps callout live to status or alert and accepts only polite and assertive', async () => {
    expect(validateView({ type: 'callout', text: 'Saved', live: 'polite' })).toEqual({ ok: true, interactive: false })
    expect(validateView({ type: 'callout', text: 'Failed', live: 'assertive' })).toEqual({ ok: true, interactive: false })
    expect(validateView({ type: 'callout', text: 'Plain' })).toEqual({ ok: true, interactive: false })
    expect(validateView({ type: 'callout', text: 'Saved', live: 'loud' }).error).toBe('view.live: unknown value "loud"; allowed: polite, assertive')
    expect(validateView({ type: 'callout', text: 'Saved', live: true }).error).toBe('view.live: unknown value true; allowed: polite, assertive')
    // Tone wording is unchanged for real tone props.
    expect(validateView({ type: 'callout', text: 'Saved', tone: 'loud' }).error).toBe('view.tone: unknown tone "loud"; allowed: info, good, warn, bad')
    const normalized = checkShownView('', { type: 'callout', text: 'Saved', live: 'polite' })
    expect(normalized).not.toHaveProperty('error')
    if ('error' in normalized) throw new Error(normalized.error)
    expect(normalized.view).toMatchObject({ live: 'polite' })

    const render = await mount()
    await render(<WidgetCard view={{ type: 'callout', text: 'Saved', live: 'polite' }} t={t} labels={labels} />)
    expect(document.querySelector('.dvui-callout')?.getAttribute('role')).toBe('status')
    await render(<WidgetCard view={{ type: 'callout', text: 'Failed', live: 'assertive' }} t={t} labels={labels} />)
    expect(document.querySelector('.dvui-callout')?.getAttribute('role')).toBe('alert')
    await render(<WidgetCard view={{ type: 'callout', text: 'Plain' }} t={t} labels={labels} />)
    expect(document.querySelector('.dvui-callout')?.hasAttribute('role')).toBe(false)
  })

  it('lowers submit-row and rejects non-submit children, empty rows and nested rows', () => {
    const lowered = compileDeepUiLang([
      'root = SubmitRow([save, remove])',
      'save = Submit("保存", { tone: "primary" })',
      'remove = Submit("删除", { tone: "danger", disabled: true })',
    ].join('\n'), true)
    if (lowered.state !== 'complete') throw new Error(lowered.state === 'invalid' ? lowered.error : lowered.state)
    expect(lowered.shown.view).toMatchObject({ type: 'submit-row' })
    expect(lowered.shown.view.children?.map(node => [node.type, node.id])).toEqual([['submit', 'save'], ['submit', 'remove']])
    expect(validateView(lowered.shown.view)).toEqual({ ok: true, interactive: true })
    expect(validateViewAnswer(lowered.shown.view, 'remove', {})).toEqual({})

    const textChild = checkShownView('', { type: 'submit-row', children: [{ type: 'text', text: 'x' }] })
    expect('error' in textChild && textChild.error).toContain('submit')
    const nested = checkShownView('', { type: 'submit-row', children: [{ type: 'submit-row', children: [{ type: 'submit' }] }] })
    expect('error' in nested && nested.error).toContain('submit-row')
    expect(validateView({ type: 'submit-row', children: [] }).error).toContain('1 to 8 submit buttons')
    expect(validateView({ type: 'submit-row', children: Array.from({ length: 9 }, (_, index) => ({ type: 'submit', id: `s${index}`, label: 'Go' })) }).error).toContain('1 to 8 submit buttons')
    expect(validateView({ type: 'submit-row', children: [{ type: 'submit', id: 'ok' }], label: 'Actions' }).error).toContain('unknown property')
  })

  it('renders one actions row for submit-row buttons in order with per-button tones, busy and disabled', async () => {
    const render = await mount()
    const onSubmit = vi.fn()
    const view: ViewNode = {
      type: 'submit-row',
      children: [
        { type: 'submit', id: 'save', label: 'Save', tone: 'primary' },
        { type: 'submit', id: 'remove', label: 'Remove', tone: 'danger', busy: true },
        { type: 'submit', id: 'cancel', label: 'Cancel', tone: 'neutral', disabled: true },
      ],
    }
    await render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} />)
    const actions = document.querySelectorAll('.dvui-actions')
    expect(actions).toHaveLength(1)
    const buttons = [...actions[0]!.querySelectorAll<HTMLButtonElement>('button')]
    expect(buttons.map(button => button.textContent)).toEqual(['Save', 'Remove', 'Cancel'])
    expect(buttons.map(button => button.getAttribute('data-tone'))).toEqual(['primary', 'danger', 'neutral'])
    expect(buttons.map(button => button.disabled)).toEqual([false, true, true])
    expect(buttons[1]!.getAttribute('aria-busy')).toBe('true')
    expect(settledCardSummary('Card', view, { id: 'a1', action: 'remove', values: {} }, t)).toBe('Card · Remove')
    await act(async () => buttons[0]!.click())
    expect(onSubmit).toHaveBeenCalledWith('save', {})
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('keeps a standalone submit in its own actions row and groups only submit-row children', async () => {
    const render = await mount()
    const onSubmit = vi.fn()
    const view: ViewNode = {
      type: 'stack',
      children: [
        { type: 'submit-row', children: [
          { type: 'submit', id: 'a', label: 'A' },
          { type: 'submit', id: 'b', label: 'B' },
        ] },
        { type: 'submit', id: 'solo', label: 'Solo' },
      ],
    }
    await render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} />)
    const actions = [...document.querySelectorAll('.dvui-actions')]
    expect(actions).toHaveLength(2)
    expect([...actions[0]!.querySelectorAll('button')].map(button => button.textContent)).toEqual(['A', 'B'])
    expect([...actions[1]!.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Solo'])
    await act(async () => (actions[1]!.querySelector('button') as HTMLButtonElement).click())
    expect(onSubmit).toHaveBeenCalledWith('solo', {})
  })

  it('skips a disabled submit inside submit-row for Enter-key submission', async () => {
    const render = await mount()
    const onSubmit = vi.fn()
    const view: ViewNode = {
      type: 'stack',
      children: [
        { type: 'input', id: 'note', label: 'Note', value: 'hi' },
        { type: 'submit-row', children: [
          { type: 'submit', id: 'first', label: 'First', disabled: true },
          { type: 'submit', id: 'second', label: 'Second', tone: 'danger' },
        ] },
      ],
    }
    await render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} />)
    const input = document.querySelector('input') as HTMLInputElement
    await act(async () => {
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onSubmit).toHaveBeenCalledWith('second', { inputs: { note: 'hi' } })
  })

  it('never answers from a host-built submit without a usable id', async () => {
    const render = await mount()
    const onSubmit = vi.fn()
    const onFillDraft = vi.fn()
    const view: ViewNode = {
      type: 'stack',
      children: [
        { type: 'submit', label: 'No id' },
        { type: 'submit', id: '', label: 'Empty id' },
        { type: 'submit', id: 42 as unknown as string, label: 'Numeric id' },
        { type: 'submit-row', children: [
          { type: 'submit', label: 'Row no id' },
          { type: 'submit', id: '', label: 'Row empty id' },
        ] },
      ],
    }
    await render(<WidgetCard view={view} onSubmit={onSubmit} onFillDraft={onFillDraft} t={t} labels={labels} />)
    expect(document.querySelector('.dvui-actions')).toBeNull()
    expect(document.querySelector('button')).toBeNull()
    expect(onSubmit).not.toHaveBeenCalled()
    expect(onFillDraft).not.toHaveBeenCalled()

    // Only the button carrying a usable id draws and answers.
    const mixed: ViewNode = {
      type: 'submit-row',
      children: [
        { type: 'submit', label: 'No id' },
        { type: 'submit', id: 'keep', label: 'Keep' },
      ],
    }
    await render(<WidgetCard view={mixed} onSubmit={onSubmit} t={t} labels={labels} />)
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.dvui-actions button')]
    expect(buttons.map(button => button.textContent)).toEqual(['Keep'])
    await act(async () => buttons[0]!.click())
    expect(onSubmit).toHaveBeenCalledWith('keep', {})
    expect(onSubmit).toHaveBeenCalledTimes(1)

    // Enter in a card whose only submit has no id answers nothing.
    const form: ViewNode = {
      type: 'stack',
      children: [
        { type: 'input', id: 'note', label: 'Note' },
        { type: 'submit', label: 'No id' },
      ],
    }
    await render(<WidgetCard view={form} onSubmit={onSubmit} t={t} labels={labels} />)
    const input = document.querySelector('input') as HTMLInputElement
    await act(async () => {
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('renders no row when every submit in a host-built submit-row is hidden', async () => {
    const render = await mount()
    const onSubmit = vi.fn()
    const view: ViewNode = {
      type: 'submit-row',
      children: [
        { type: 'submit', id: 'a', label: 'A', when: false },
        { type: 'submit', id: 'b', label: 'B', when: false },
      ],
    }
    await render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} />)
    expect(document.querySelector('.dvui-actions')).toBeNull()
    expect(document.querySelector('button')).toBeNull()
  })

  it('renders no row while any submit-row slot is still pending', async () => {
    const render = await mount()
    const onSubmit = vi.fn()
    const view: ViewNode = { type: 'submit-row', children: [{ type: 'submit', id: 'save', label: 'Save' }] }
    // A pending slot beside a parsed button holds the whole row back: drawing
    // the button now would shift it once the missing button arrives.
    await render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} skeletons={[{ path: [], index: 1, shape: 'block' }]} />)
    expect(document.querySelector('.dvui-actions')).toBeNull()
    expect(document.querySelector('button')).toBeNull()
    expect(document.querySelector('[data-dvui-skeleton]')).toBeNull()
    expect(onSubmit).not.toHaveBeenCalled()

    // A skeleton whose shape stands for something else holds the row back too.
    await render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} skeletons={[{ path: [], index: 1, shape: 'metric' }]} />)
    expect(document.querySelector('.dvui-actions')).toBeNull()
    expect(document.querySelector('button')).toBeNull()

    // Zero parsed buttons with skeletons stay pending the same way.
    await render(<WidgetCard view={{ type: 'submit-row', children: [] }} onSubmit={onSubmit} t={t} labels={labels} skeletons={[{ path: [], index: 0, shape: 'block' }, { path: [], index: 1, shape: 'block' }]} />)
    expect(document.querySelector('.dvui-actions')).toBeNull()
    expect(document.querySelector('button')).toBeNull()

    // More skeletons than parsed buttons keep the whole row pending.
    await render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} skeletons={[{ path: [], index: 0, shape: 'block' }, { path: [], index: 1, shape: 'block' }]} />)
    expect(document.querySelector('.dvui-actions')).toBeNull()
    expect(document.querySelector('button')).toBeNull()
    expect(onSubmit).not.toHaveBeenCalled()

    // Every slot filled: the row draws its button at its final width and answers.
    await render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} />)
    const button = document.querySelector('.dvui-actions button') as HTMLButtonElement
    expect(button.textContent).toBe('Save')
    await act(async () => button.click())
    expect(onSubmit).toHaveBeenCalledWith('save', {})

    // Settled and closed cards draw no row at all.
    const skeletons = [{ path: [], index: 1, shape: 'block' }] as const
    await render(<WidgetCard view={view} onSubmit={onSubmit} settled t={t} labels={labels} skeletons={skeletons} />)
    expect(document.querySelector('.dvui-actions')).toBeNull()
    await render(<WidgetCard view={view} onSubmit={onSubmit} closed t={t} labels={labels} skeletons={skeletons} />)
    expect(document.querySelector('.dvui-actions')).toBeNull()
  })

  it('traverses submit-row children like stack, row and disclosure children', () => {
    expect(CONTAINER_TYPES.has('submit-row')).toBe(true)
    const view: ViewNode = {
      type: 'stack',
      children: [
        { type: 'input', id: 'note', label: 'Note' },
        { type: 'submit-row', children: [{ type: 'submit', id: 'go', label: 'Go' }] },
      ],
    }
    // Answers find the submit through the submit-row container, values see the
    // sibling input, and the summary lists the submit like a stack child.
    expect(validateViewAnswer(view, 'go', { inputs: { note: 'hi' } })).toEqual({ inputs: { note: 'hi' } })
    expect(viewInputs(view).map(node => node.id)).toEqual(['note'])
    expect(viewSummary({ type: 'stack', children: [view.children![1]!] })).toBe('submit: Go')
    // A host-built view skipping validation still exposes inputs under a row.
    const nested: ViewNode = { type: 'submit-row', children: [{ type: 'input', id: 'inner', label: 'Inner' }] }
    expect(viewInputs(nested).map(node => node.id)).toEqual(['inner'])
  })
})

describe('code, diff and disclosure rendering', () => {
  it('renders a code header, line numbers and a scroll window as plain text', async () => {
    const render = await mount()
    const code = '<img src=x onerror="alert(1)">\nsecond line'
    await render(<WidgetCard view={{ type: 'code', code, language: 'html', title: 'Example', lineNumbers: true, wrap: true, maxLines: 5 }} t={t} labels={labels} />)
    expect(document.querySelector('.dvui-code-title')?.textContent).toBe('Example')
    expect(document.querySelector('.dvui-code-lang')?.textContent).toBe('html')
    const wrapper = document.querySelector('.dvui-code') as HTMLElement
    expect(wrapper.hasAttribute('data-wrap')).toBe(true)
    expect(wrapper.hasAttribute('data-line-numbers')).toBe(true)
    const rows = document.querySelectorAll('.dvui-code-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.querySelector('.dvui-code-lineno')?.textContent).toBe('1')
    expect(rows[1]!.querySelector('.dvui-code-text')?.textContent).toBe('second line')
    expect(rows[0]!.querySelector('.dvui-code-text')?.textContent).toBe('<img src=x onerror="alert(1)">')
    expect(document.querySelector('.dvui-code img')).toBeNull()
    expect((document.querySelector('.dvui-code-scroll') as HTMLElement).style.maxHeight).toBe('100px')
  })

  it('renders long host-built code without truncation and caps only the scroll window', async () => {
    const render = await mount()
    const lines = Array.from({ length: 300 }, (_, index) => `line ${index + 1}`)
    const long = lines.join('\n')
    await render(<WidgetCard view={{ type: 'code', code: long, lineNumbers: true }} t={t} labels={labels} />)
    const rows = document.querySelectorAll('.dvui-code-row')
    expect(rows).toHaveLength(300)
    expect(rows[299]!.querySelector('.dvui-code-text')?.textContent).toBe('line 300')
    expect((document.querySelector('.dvui-code-scroll') as HTMLElement).style.maxHeight).toBe('480px')

    await render(<WidgetCard view={{ type: 'code', code: 'a'.repeat(5000) }} t={t} labels={labels} />)
    expect(document.querySelector('.dvui-code-pre')?.textContent).toHaveLength(5000)
    expect(document.querySelectorAll('.dvui-code-row')).toHaveLength(0)
  })

  it('renders diff hunks with stat and per-line types', async () => {
    const render = await mount()
    await render(<WidgetCard view={{
      type: 'diff',
      hunks: [{ header: '@@ -1,2 +1,2 @@', lines: [{ type: 'context', text: 'same' }, { type: 'del', text: 'old' }, { type: 'add', text: 'new' }] }],
      stat: { added: 3, removed: 1 },
      maxLines: 5,
    }} t={t} labels={labels} />)
    expect(document.querySelector('.dvui-diff-hunk-header')?.textContent).toBe('@@ -1,2 +1,2 @@')
    const lines = document.querySelectorAll('.dvui-diff-line')
    expect([...lines].map(node => node.getAttribute('data-type'))).toEqual(['context', 'del', 'add'])
    expect(lines[2]!.textContent).toContain('+')
    expect(lines[2]!.textContent).toContain('new')
    expect(document.querySelector('.dvui-diff-added')?.textContent).toBe('+3')
    expect(document.querySelector('.dvui-diff-removed')?.textContent).toBe('-1')
    expect((document.querySelector('.dvui-diff-scroll') as HTMLElement).style.maxHeight).toBe('100px')
  })

  it('derives diff counts, renders long diffs fully and tolerates malformed host hunks', async () => {
    const render = await mount()
    const bigLines = Array.from({ length: 400 }, (_, index) => ({ type: index % 2 === 0 ? 'add' as const : 'del' as const, text: `row ${index}` }))
    await render(<WidgetCard view={{ type: 'diff', hunks: [{ lines: bigLines }] }} t={t} labels={labels} />)
    expect(document.querySelectorAll('.dvui-diff-line')).toHaveLength(400)
    expect(document.querySelector('.dvui-diff-added')?.textContent).toBe('+200')
    expect(document.querySelector('.dvui-diff-removed')?.textContent).toBe('-200')
    expect((document.querySelector('.dvui-diff-scroll') as HTMLElement).style.maxHeight).toBe('480px')

    await render(<WidgetCard view={{ type: 'diff', hunks: 'broken' } as unknown as ViewNode} t={t} labels={labels} />)
    expect(document.querySelector('.dvui-diff')).toBeTruthy()
    await render(<WidgetCard view={{ type: 'diff', hunks: [null, { lines: [null, { type: 'weird', text: 42 }] }] } as unknown as ViewNode} t={t} labels={labels} />)
    expect(document.querySelectorAll('.dvui-diff-line')).toHaveLength(1)
    expect(document.querySelector('.dvui-diff-line')?.getAttribute('data-type')).toBe('context')
  })

  it('mounts disclosure children on first open and keeps them in scope after collapse', async () => {
    const render = await mount()
    const view = {
      type: 'stack' as const,
      children: [{
        type: 'disclosure' as const,
        summary: 'More',
        tone: 'warn' as const,
        children: [{ type: 'input' as const, id: 'note', label: 'Note', value: 'kept' }],
      }],
    }
    await render(<WidgetView view={view} t={t} labels={labels} />)
    const details = document.querySelector('details.dvui-disclosure') as HTMLDetailsElement
    expect(details).toBeTruthy()
    expect(details.open).toBe(false)
    expect(details.getAttribute('data-tone')).toBe('warn')
    expect(details.querySelector('.dvui-disclosure-summary')?.textContent).toBe('More')
    expect(details.querySelector('.dvui-disclosure-body')).toBeNull()
    expect(details.querySelector('input')).toBeNull()

    await act(async () => {
      details.open = true
      details.dispatchEvent(new dom.window.Event('toggle'))
    })
    expect(details.querySelector('.dvui-disclosure-body')).toBeTruthy()
    expect((details.querySelector('input') as HTMLInputElement).value).toBe('kept')

    await act(async () => {
      details.open = false
      details.dispatchEvent(new dom.window.Event('toggle'))
    })
    expect(details.open).toBe(false)
    expect(details.querySelector('.dvui-disclosure-body')).toBeTruthy()
    expect((details.querySelector('input') as HTMLInputElement).value).toBe('kept')
  })

  it('keeps staged Options selections and Fill composer state across disclosure collapse', async () => {
    const render = await mount()
    const onFillDraft = vi.fn()
    const view = {
      type: 'disclosure' as const,
      summary: 'Pick',
      children: [{
        type: 'options' as const,
        id: 'pick',
        multi: true,
        options: [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }],
      }],
    }
    await render(<WidgetCard view={view} onFillDraft={onFillDraft} t={t} labels={labels} />)
    const details = document.querySelector('details.dvui-disclosure') as HTMLDetailsElement
    expect(details.querySelector('.dvui-options')).toBeNull()
    const toggle = async (next: boolean) => {
      await act(async () => {
        details.open = next
        details.dispatchEvent(new dom.window.Event('toggle'))
      })
    }
    const fillButton = () => [...details.querySelectorAll('button')].find(button => button.textContent === 'Fill composer') as HTMLButtonElement | undefined

    await toggle(true)
    const buttons = [...details.querySelectorAll<HTMLButtonElement>('button.dvui-option')]
    expect(buttons).toHaveLength(3)
    await act(async () => { buttons[0]!.click(); buttons[1]!.click() })
    expect(buttons.map(button => button.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false'])
    expect(fillButton()?.disabled).toBe(false)

    await toggle(false)
    expect(details.open).toBe(false)
    expect(details.querySelector('.dvui-disclosure-body')).toBeTruthy()
    expect(fillButton()?.disabled).toBe(false)
    expect([...details.querySelectorAll('button.dvui-option')].map(button => button.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false'])

    await toggle(true)
    const reopened = [...details.querySelectorAll<HTMLButtonElement>('button.dvui-option')]
    expect(reopened.map(button => button.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false'])
    expect(fillButton()?.disabled).toBe(false)
    await act(async () => fillButton()!.click())
    expect(onFillDraft).toHaveBeenCalledWith('pick', { selected: ['One', 'Two'] })
  })

  it('renders deep disclosure trees and more than 64 nodes without throwing', async () => {
    const render = await mount()
    let node: ViewNode = { type: 'text', text: 'leaf' }
    for (let index = 0; index < 80; index += 1) {
      node = { type: 'disclosure', summary: `Level ${index}`, defaultOpen: true, children: [node] }
    }
    const siblings: ViewNode[] = Array.from({ length: 90 }, (_, index) => ({ type: 'text', text: `node ${index}` }))
    await render(<WidgetCard view={{ type: 'stack', children: [node, ...siblings] }} t={t} labels={labels} />)
    expect(document.querySelectorAll('details.dvui-disclosure')).toHaveLength(80)
    expect(document.body.textContent).toContain('leaf')
    expect(document.body.textContent).toContain('node 89')
  })

  it('exposes diff line semantics with ins, del, and sr-only prefixes and makes diff scroll regions focusable', async () => {
    const render = await mount()
    await render(<WidgetCard view={{
      type: 'diff',
      hunks: [{
        header: '@@ -1,2 +1,2 @@',
        lines: [
          { type: 'context', text: 'same' },
          { type: 'del', text: 'old' },
          { type: 'add', text: 'new' },
        ],
      }],
      stat: { added: 3, removed: 1 },
    }} t={t} labels={labels} />)

    const scroll = document.querySelector('.dvui-diff-scroll') as HTMLElement
    expect(scroll.tabIndex).toBe(0)
    expect(scroll.getAttribute('role')).toBe('region')
    expect(scroll.getAttribute('aria-label')).toBe('Diff, 3 added, 1 removed')

    const lines = [...document.querySelectorAll('.dvui-diff-line')]
    expect(lines).toHaveLength(3)

    // Context line: no ins/del and no sr-only prefix.
    expect(lines[0]!.querySelector('.dvui-diff-sign')?.getAttribute('aria-hidden')).toBe('true')
    expect(lines[0]!.querySelector('.dvui-sr-only')).toBeNull()
    expect(lines[0]!.querySelector('ins, del')).toBeNull()
    expect(lines[0]!.querySelector('span.dvui-diff-text')?.textContent).toBe('same')

    // Removed line: del element + sr-only "Removed" prefix + aria-hidden sign.
    expect(lines[1]!.querySelector('.dvui-diff-sign')?.getAttribute('aria-hidden')).toBe('true')
    expect(lines[1]!.querySelector('.dvui-sr-only')?.textContent?.trim()).toBe('Removed')
    expect(lines[1]!.querySelector('del.dvui-diff-text')?.textContent).toBe('old')
    expect(lines[1]!.querySelector('ins')).toBeNull()

    // Added line: ins element + sr-only "Added" prefix + aria-hidden sign.
    expect(lines[2]!.querySelector('.dvui-diff-sign')?.getAttribute('aria-hidden')).toBe('true')
    expect(lines[2]!.querySelector('.dvui-sr-only')?.textContent?.trim()).toBe('Added')
    expect(lines[2]!.querySelector('ins.dvui-diff-text')?.textContent).toBe('new')
    expect(lines[2]!.querySelector('del')).toBeNull()

    // Context-only diff without declared stat omits counts from the region label.
    await render(<WidgetCard view={{
      type: 'diff',
      hunks: [{ lines: [{ type: 'context', text: 'unchanged' }] }],
    }} t={t} labels={labels} />)
    const plainScroll = document.querySelector('.dvui-diff-scroll') as HTMLElement
    expect(plainScroll.tabIndex).toBe(0)
    expect(plainScroll.getAttribute('role')).toBe('region')
    expect(plainScroll.getAttribute('aria-label')).toBe('Diff')
  })

  it('makes code scroll regions keyboard-focusable with descriptive aria-labels', async () => {
    const render = await mount()
    await render(<WidgetCard view={{ type: 'code', code: 'x = 1', title: 'Config', language: 'yaml' }} t={t} labels={labels} />)
    let scroll = document.querySelector('.dvui-code-scroll') as HTMLElement
    expect(scroll.tabIndex).toBe(0)
    expect(scroll.getAttribute('role')).toBe('region')
    expect(scroll.getAttribute('aria-label')).toBe('Config (yaml)')

    await render(<WidgetCard view={{ type: 'code', code: 'x = 1', title: 'Config' }} t={t} labels={labels} />)
    scroll = document.querySelector('.dvui-code-scroll') as HTMLElement
    expect(scroll.getAttribute('aria-label')).toBe('Config')

    await render(<WidgetCard view={{ type: 'code', code: 'x = 1', language: 'ts' }} t={t} labels={labels} />)
    scroll = document.querySelector('.dvui-code-scroll') as HTMLElement
    expect(scroll.getAttribute('aria-label')).toBe('Code (ts)')

    await render(<WidgetCard view={{ type: 'code', code: 'x = 1' }} t={t} labels={labels} />)
    scroll = document.querySelector('.dvui-code-scroll') as HTMLElement
    expect(scroll.tabIndex).toBe(0)
    expect(scroll.getAttribute('role')).toBe('region')
    expect(scroll.getAttribute('aria-label')).toBe('Code')
  })

  it('defines sr-only, ins/del text-decoration, and inset focus rules in deepViewStyles', () => {
    expect(deepViewStyles).toMatch(/\.dvui-root \.dvui-sr-only\s*\{[^}]*clip-path:\s*inset\(50%\)[^}]*user-select:\s*none/)
    expect(deepViewStyles).toMatch(/\.dvui-root \.dvui-diff-scroll\s*\{[^}]*isolation:\s*isolate/)
    expect(deepViewStyles).toMatch(/\.dvui-root \.dvui-diff-line\s*\{[^}]*position:\s*relative;[^}]*z-index:\s*-1/)
    expect(deepViewStyles).toMatch(/\.dvui-root \.dvui-diff-text\s*\{[^}]*text-decoration:\s*none/)
    expect(deepViewStyles).toMatch(/\.dvui-root \.dvui-code-scroll:focus-visible\s*\{[^}]*outline-offset:\s*-2px/)
    expect(deepViewStyles).toMatch(/\.dvui-root \.dvui-diff-scroll:focus-visible\s*\{[^}]*outline-offset:\s*-2px/)
    expect(deepViewStyles).toMatch(/\.dvui-root \.dvui-disclosure-summary:focus-visible\s*\{[^}]*outline-offset:\s*-2px/)
  })
})

describe('submit tones, busy and disabled', () => {
  it('renders primary, neutral and danger tones and keeps onSubmit(action, values)', async () => {
    const render = await mount()
    for (const [tone, className] of [['primary', 'dvui-submit'], ['neutral', 'dvui-button'], ['danger', 'dvui-submit']] as const) {
      const onSubmit = vi.fn()
      await render(<WidgetCard view={{ type: 'stack', children: [{ type: 'submit', id: 'go', label: 'Go', tone }] }} onSubmit={onSubmit} t={t} labels={labels} />)
      const button = document.querySelector('.dvui-actions button') as HTMLButtonElement
      expect(button.classList.contains(className)).toBe(true)
      expect(button.getAttribute('data-tone')).toBe(tone)
      await act(async () => button.click())
      expect(onSubmit).toHaveBeenCalledWith('go', {})
    }
  })

  it('resolves a formula tone and falls back to primary for an unknown host tone', async () => {
    const render = await mount()
    await render(<WidgetCard view={{ type: 'submit', id: 'go', label: 'Go', tone: { '=': '"danger"' } }} t={t} labels={labels} />)
    expect((document.querySelector('button.dvui-submit') as HTMLButtonElement).getAttribute('data-tone')).toBe('danger')
    await render(<WidgetCard view={{ type: 'submit', id: 'go', label: 'Go', tone: 'weird' }} t={t} labels={labels} />)
    expect((document.querySelector('button.dvui-submit') as HTMLButtonElement).getAttribute('data-tone')).toBe('primary')
  })

  it('blocks busy and disabled submits, including Enter-triggered submit from an input', async () => {
    const render = await mount()
    for (const state of [{ busy: true }, { disabled: true }]) {
      const onSubmit = vi.fn()
      const view = {
        type: 'stack' as const,
        children: [
          { type: 'input' as const, id: 'note', label: 'Note', value: 'hi' },
          { type: 'submit' as const, id: 'go', label: 'Go', ...state },
        ],
      }
      await render(<WidgetCard view={view} onSubmit={onSubmit} t={t} labels={labels} />)
      const button = document.querySelector('button.dvui-submit') as HTMLButtonElement
      expect(button.disabled).toBe(true)
      if (state.busy) expect(button.getAttribute('aria-busy')).toBe('true')
      await act(async () => button.click())
      expect(onSubmit).not.toHaveBeenCalled()
      const input = document.querySelector('input') as HTMLInputElement
      await act(async () => {
        input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      expect(onSubmit).not.toHaveBeenCalled()
    }
  })
})
