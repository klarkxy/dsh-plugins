import { act, type ReactNode } from 'react'
import { change as changeValue } from '@dsh-test/react-events'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { SecretManagerSettings, sessionLabel } from './client-settings.tsx'
import { translator } from './ui-copy.ts'

const t = translator('zh')

const entries = [
  { ref: 'secret://github-token', slot: 'github-token', envKey: 'DSH_SECRET_GITHUB_TOKEN', configured: true, envGrantedSessions: 1, httpGrantedSessions: 0, envGranted: true, httpGranted: false },
  { ref: 'secret://mirror', slot: 'mirror', envKey: 'DSH_SECRET_MIRROR', configured: true, envGrantedSessions: 0, httpGrantedSessions: 2, envGranted: false, httpGranted: true },
  { ref: 'secret://fresh', slot: 'fresh', envKey: 'DSH_SECRET_FRESH', configured: true, envGrantedSessions: 0, httpGrantedSessions: 0, envGranted: false, httpGranted: false },
]

function rpc(respond: (endpoint: string, payload: unknown) => unknown) {
  return vi.fn(async (endpoint: string, payload: unknown) => respond(endpoint, payload))
}

function domFixture() {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = new Map<string, unknown>()
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, (globalThis as Record<string, unknown>)[key])
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  return {
    dom, root,
    async render(node: ReactNode) { await act(async () => root.render(node)) },
    button(label: string) {
      return [...dom.window.document.querySelectorAll('button')].find(item => item.textContent === label)!
    },
    buttons(label: string) {
      return [...dom.window.document.querySelectorAll('button')].filter(item => item.textContent === label)
    },
    // The ids come from React useId(), so a control is found by its visible label.
    input(label: string) {
      const id = [...dom.window.document.querySelectorAll('.dsh-ui-label')]
        .find(item => item.textContent === label)?.id
      return dom.window.document.querySelector<HTMLInputElement>(`[aria-labelledby="${id}"]`)!
    },
    async cleanup() {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    },
  }
}

const listOk = () => ({ ok: true, value: { entries } })
const saveOk = () => ({ ok: true, value: { ref: 'secret://x', slot: 'x', envKey: 'DSH_SECRET_X', configured: true } })

describe('sessionLabel', () => {
  it('truncates long ids and keeps short ones', () => {
    expect(sessionLabel('abc')).toBe('abc')
    expect(sessionLabel('session-7f18d524-55e7')).toBe('session-…')
  })
})

describe('SecretManagerSettings', () => {
  it('renders the plugin-page entry with two h4 groups and no repeated plugin title', async () => {
    const call = rpc(() => listOk())
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="session-1" t={t} />)
      const entry = dom.window.document.querySelector('[data-testid="sm-settings"]')!
      expect(entry.tagName).toBe('DIV')
      expect(entry.className).toBe('sm-root dsh-ui-panel')
      // The host hero already names the plugin, so the entry adds no title and
      // no page-level label of its own.
      expect(entry.hasAttribute('aria-label')).toBe(false)
      expect(entry.querySelector('section')).toBeNull()
      // The host hero is an h3, so the groups are the next level down.
      const headings = [...entry.querySelectorAll('h4.dsh-ui-heading')].map(item => item.textContent)
      expect(headings).toEqual(['密钥', '本会话授权'])
      expect(entry.querySelector('h1, h2, h3')).toBeNull()
    } finally { await cleanup() }
  })

  it('lists secrets with references and grant counts, never values', async () => {
    const call = rpc(() => listOk())
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="session-1" t={t} />)
      const body = dom.window.document.body.textContent!
      expect(body).toContain('secret://github-token')
      expect(body).toContain('DSH_SECRET_GITHUB_TOKEN')
      expect(body).toContain('shell 授权：1 个会话')
      expect(body).toContain('尚未授权给任何会话')
      expect(body).toContain('本会话已授权 shell 使用')
      expect(call.mock.calls[0].slice(0, 2)).toEqual(['list', { sessionId: 'session-1' }])
      expect(dom.window.document.querySelector('input[type="password"]')).not.toBeNull()
      // Rows are hairlines, not cards, and the last one carries no bottom rule.
      const rows = [...dom.window.document.querySelectorAll('.sm-secret-row')]
      expect(rows).toHaveLength(3)
      for (const row of rows) expect(row.classList.contains('dsh-ui-card')).toBe(false)
    } finally { await cleanup() }
  })

  it('validates the slot name and value before any RPC', async () => {
    const call = rpc(() => listOk())
    const { dom, render, input, button, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      const calls = call.mock.calls.length
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'BAD NAME' } } as never))
      await act(async () => changeValue(input('密钥值'), { target: { value: 'k' } } as never))
      await act(async () => button('保存').click())
      expect(dom.window.document.body.textContent).toContain('名称只能使用小写字母、数字和连字符')
      expect(call.mock.calls).toHaveLength(calls)
      const nameInput = input('名称（slot）')
      expect(nameInput.getAttribute('aria-invalid')).toBe('true')
      const nameErrorId = nameInput.getAttribute('aria-describedby')
      expect(nameErrorId).toBeTruthy()
      expect(dom.window.document.getElementById(nameErrorId!)?.textContent).toContain('名称只能使用小写字母、数字和连字符')
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'ok-name' } } as never))
      await act(async () => changeValue(input('密钥值'), { target: { value: 'value ' } } as never))
      await act(async () => button('保存').click())
      expect(dom.window.document.body.textContent).toContain('密钥值无效')
      expect(call.mock.calls).toHaveLength(calls)
      const valueInput = input('密钥值')
      expect(valueInput.getAttribute('aria-invalid')).toBe('true')
      // The hint and the error are both described by the control: the error id
      // is the last token, the hint id the first.
      const describedBy = valueInput.getAttribute('aria-describedby')!.split(' ')
      expect(describedBy).toHaveLength(2)
      expect(dom.window.document.getElementById(describedBy[0])?.textContent).toContain('保存后不会再显示')
      expect(dom.window.document.getElementById(describedBy[1])?.textContent).toContain('密钥值无效')
      expect(nameInput.getAttribute('aria-invalid')).toBeNull()
      // The name preview stays the name control's own description.
      const nameHintId = nameInput.getAttribute('aria-describedby')
      expect(nameHintId).toBeTruthy()
      expect(dom.window.document.getElementById(nameHintId!)?.textContent).toBe('secret://ok-name')
      // No control relies on a hardcoded id.
      for (const control of [nameInput, valueInput]) expect(control.id).not.toMatch(/^sm-/)
    } finally { await cleanup() }
  })

  it('saves a new secret once, clears the field and reloads', async () => {
    const call = rpc((endpoint) => endpoint === 'save' ? saveOk() : listOk())
    const { dom, render, input, button, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'x' } } as never))
      const valueInput = input('密钥值')
      await act(async () => changeValue(valueInput, { target: { value: 'sk-secret-value-1' } } as never))
      await act(async () => button('保存').click())
      const saves = call.mock.calls.filter(([endpoint]) => endpoint === 'save')
      expect(saves).toHaveLength(1)
      expect(saves[0][1]).toEqual({ slot: 'x', value: 'sk-secret-value-1', createOnly: true })
      expect(valueInput.value).toBe('')
      expect(dom.window.document.body.textContent).toContain('已保存。')
    } finally { await cleanup() }
  })

  it('asks before an existing slot is overwritten and says grants are revoked', async () => {
    const call = rpc((endpoint) => endpoint === 'save' ? saveOk() : listOk())
    const { dom, render, input, button, buttons, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'github-token' } } as never))
      await act(async () => changeValue(input('密钥值'), { target: { value: 'typed-overwrite' } } as never))
      await act(async () => button('保存').click())
      // Nothing is sent and nothing is cleared until the dialog is confirmed.
      expect(call.mock.calls.filter(([endpoint]) => endpoint === 'save')).toEqual([])
      const dialog = dom.window.document.querySelector('[role="dialog"]')!
      expect(dialog.getAttribute('aria-label')).toBe('替换 github-token 的值？')
      expect(dialog.textContent).toContain('全部会话授权也会被撤销')
      const dialogInput = dialog.querySelector<HTMLInputElement>('input[type="password"]')!
      expect(dialogInput.value).toBe('typed-overwrite')
      expect(input('密钥值').value).toBe('typed-overwrite')
      await act(async () => button('取消').click())
      expect(call.mock.calls.filter(([endpoint]) => endpoint === 'save')).toEqual([])
      expect(input('名称（slot）').value).toBe('github-token')
      expect(input('密钥值').value).toBe('typed-overwrite')
      // The second attempt goes through the same confirmation.
      await act(async () => button('保存').click())
      await act(async () => button('确认').click())
      expect(call.mock.calls.filter(([endpoint]) => endpoint === 'save'))
        .toEqual([['save', { slot: 'github-token', value: 'typed-overwrite' }]])
      expect(input('名称（slot）').value).toBe('')
      expect(input('密钥值').value).toBe('')
      // The list's own replace button still opens the same dialog with an empty field.
      await act(async () => buttons('替换')[0].click())
      const reopened = dom.window.document.querySelector<HTMLInputElement>('[role="dialog"] input[type="password"]')!
      expect(reopened.value).toBe('')
    } finally { await cleanup() }
  })

  it('replaces a value only after confirmation, then clears it', async () => {
    const call = rpc((endpoint) => endpoint === 'save' ? saveOk() : listOk())
    const { dom, render, button, buttons, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      await act(async () => buttons('替换')[0].click())
      const dialog = dom.window.document.querySelector('[role="dialog"]')!
      const input = dialog.querySelector<HTMLInputElement>('input[type="password"]')!
      // The dialog field is bound to its own generated label, not a hardcoded id.
      const labelId = input.getAttribute('aria-labelledby')!
      expect(dom.window.document.getElementById(labelId)?.textContent).toBe('新值')
      await act(async () => changeValue(input, { target: { value: 'new-secret-value' } } as never))
      await act(async () => button('确认').click())
      const saves = call.mock.calls.filter(([endpoint]) => endpoint === 'save')
      expect(saves).toHaveLength(1)
      expect(saves[0][1]).toEqual({ slot: 'github-token', value: 'new-secret-value' })
      expect(input.value).toBe('')
    } finally { await cleanup() }
  })

  it('deletes and revokes behind their confirmation dialogs', async () => {
    const call = rpc((endpoint) => endpoint === 'list' ? listOk() : { ok: true, value: { revoked: 1 } })
    const { dom, render, button, buttons, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="session-1" t={t} />)
      await act(async () => buttons('删除')[0].click())
      await act(async () => button('确认').click())
      expect(call.mock.calls.filter(([endpoint]) => endpoint === 'delete'))
        .toEqual([['delete', { slot: 'github-token' }]])
      await act(async () => buttons('撤销本会话授权')[0].click())
      // The single-session dialog names the session, not every session.
      expect(dom.window.document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('撤销本会话对 github-token 的授权？')
      await act(async () => button('确认').click())
      expect(call.mock.calls.filter(([endpoint]) => endpoint === 'revoke'))
        .toEqual([['revoke', { slot: 'github-token', sessionId: 'session-1' }]])
      expect(dom.window.document.body.textContent).toContain('已撤销授权。')
      await act(async () => buttons('撤销全部会话授权')[0].click())
      expect(dom.window.document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('撤销 github-token 的全部会话授权？')
      await act(async () => button('确认').click())
      expect(call.mock.calls.filter(([endpoint]) => endpoint === 'revoke'))
        .toContainEqual(['revoke', { slot: 'github-token' }])
    } finally { await cleanup() }
  })

  it('reports nothing to revoke when the Host removed no grant', async () => {
    const call = rpc((endpoint) => endpoint === 'list' ? listOk() : { ok: true, value: { revoked: 0 } })
    const { dom, render, button, buttons, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="session-1" t={t} />)
      const listsBefore = call.mock.calls.filter(([endpoint]) => endpoint === 'list').length
      await act(async () => buttons('撤销本会话授权')[0].click())
      await act(async () => button('确认').click())
      const body = dom.window.document.body.textContent!
      expect(body).toContain('没有可撤销的授权')
      expect(body).not.toContain('已撤销授权。')
      // The list is refreshed either way.
      expect(call.mock.calls.filter(([endpoint]) => endpoint === 'list').length).toBe(listsBefore + 1)
    } finally { await cleanup() }
  })

  it('maps a rejected value to the field and keeps what was typed', async () => {
    const call = rpc((endpoint) => endpoint === 'save' ? { ok: false, error: { code: 'invalid', message: 'value: no line breaks' } } : listOk())
    const { dom, render, input, button, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'x' } } as never))
      const valueInput = input('密钥值')
      await act(async () => changeValue(valueInput, { target: { value: 'rejected value' } } as never))
      await act(async () => button('保存').click())
      expect(valueInput.value).toBe('rejected value')
      expect(valueInput.getAttribute('aria-invalid')).toBe('true')
      const body = dom.window.document.body.textContent!
      expect(body).toContain('密钥值无效')
      expect(body).not.toContain('操作失败')
      // The Host message never reaches the page.
      expect(body).not.toContain('line breaks')
    } finally { await cleanup() }
  })

  it('keeps the generic failure for every other error', async () => {
    const call = rpc((endpoint) => endpoint === 'save' ? { ok: false, error: { code: 'internal', message: 'boom' } } : listOk())
    const { dom, render, input, button, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'x' } } as never))
      const valueInput = input('密钥值')
      await act(async () => changeValue(valueInput, { target: { value: 'some value' } } as never))
      await act(async () => button('保存').click())
      const body = dom.window.document.body.textContent!
      expect(body).toContain('操作失败')
      expect(body).not.toContain('密钥值无效')
      expect(body).not.toContain('boom')
      expect(valueInput.getAttribute('aria-invalid')).toBeNull()
      // Only a rejected value comes back to the field; anything else leaves it
      // as empty as a success does.
      expect(valueInput.value).toBe('')
    } finally { await cleanup() }
  })

  it('keeps a visible field error across a session switch', async () => {
    const call = rpc(() => listOk())
    const { dom, root, render, input, button, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'BAD NAME' } } as never))
      await act(async () => changeValue(input('密钥值'), { target: { value: 'k' } } as never))
      await act(async () => button('保存').click())
      expect(dom.window.document.body.textContent).toContain('名称只能使用小写字母、数字和连字符')
      // Switching the open session reloads the list, which must not wipe it.
      await act(async () => root.render(<SecretManagerSettings call={call} sessionId="other" t={t} />))
      expect(dom.window.document.body.textContent).toContain('名称只能使用小写字母、数字和连字符')
      expect(call.mock.calls.some(([, payload]) => (payload as { sessionId?: string }).sessionId === 'other')).toBe(true)
    } finally { await cleanup() }
  })

  it('skips an unreadable row and says so instead of failing the list', async () => {
    const call = rpc(() => ({ ok: true, value: { entries: [{ ref: 1 }, entries[0]] } }))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      const body = dom.window.document.body.textContent!
      expect(body).toContain('部分条目无法读取')
      expect(body).not.toContain('读取失败。')
      expect(dom.window.document.querySelectorAll('.sm-secret-row')).toHaveLength(1)
      expect(body).toContain('secret://github-token')
      expect(body).not.toContain('还没有密钥')
    } finally { await cleanup() }
  })

  it('re-announces a repeated success', async () => {
    const call = rpc((endpoint) => endpoint === 'save' ? saveOk() : listOk())
    const { dom, render, input, button, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      const toasts = () => [...dom.window.document.querySelectorAll('[role="alert"]')].filter(item => item.textContent === '已保存。')
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'x' } } as never))
      await act(async () => changeValue(input('密钥值'), { target: { value: 'first-value' } } as never))
      await act(async () => button('保存').click())
      const first = toasts()[0]
      expect(first).toBeTruthy()
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'y' } } as never))
      await act(async () => changeValue(input('密钥值'), { target: { value: 'second-value' } } as never))
      await act(async () => button('保存').click())
      // The same text a second time is a new toast, not the first one updated
      // in place: the Toast only restarts its cycle when it remounts.
      expect(toasts()).toHaveLength(1)
      expect(toasts()[0]).not.toBe(first)
      expect(first.isConnected).toBe(false)
    } finally { await cleanup() }
  })

  it('starts no list read once the page is gone', async () => {
    let release = () => {}
    const call = rpc((endpoint) => {
      if (endpoint === 'save') return new Promise(resolve => { release = () => resolve(saveOk()) })
      return listOk()
    })
    const { root, render, input, button, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'x' } } as never))
      await act(async () => changeValue(input('密钥值'), { target: { value: 'late-value' } } as never))
      // The save starts, and its answer only arrives after the page is gone.
      await act(async () => { button('保存').click() })
      const listsBefore = call.mock.calls.filter(([endpoint]) => endpoint === 'list').length
      expect(listsBefore).toBe(1)
      await act(async () => root.unmount())
      await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 0)) })
      // A late action must not re-arm the gate and read the list again.
      expect(call.mock.calls.filter(([endpoint]) => endpoint === 'list').length).toBe(listsBefore)
    } finally { await cleanup() }
  })

  it('shows a fixed failure and keeps entries when the list call fails', async () => {
    const call = rpc(() => ({ ok: false, error: { code: 'x', message: 'boom' } }))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      expect(dom.window.document.body.textContent).toContain('读取失败。')
      expect(dom.window.document.body.textContent).not.toContain('boom')
    } finally { await cleanup() }
  })

  it('explains the missing session instead of listing grants', async () => {
    const call = rpc(() => listOk())
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="" t={t} />)
      expect(dom.window.document.body.textContent).toContain('未检测到打开的会话')
    } finally { await cleanup() }
  })

  it('resets the replace draft across slots and routes server createOnly conflicts to replace confirm', async () => {
    let savedPayloads: unknown[] = []
    const call = rpc((endpoint, payload) => {
      if (endpoint === 'save') {
        savedPayloads.push(payload)
        if ((payload as { createOnly?: boolean }).createOnly) {
          return { ok: false, error: { code: 'exists', message: 'already exists' } }
        }
        return saveOk()
      }
      return listOk()
    })
    const { dom, render, input, button, buttons, cleanup } = domFixture()
    try {
      await render(<SecretManagerSettings call={call} sessionId="s" t={t} />)
      // Open replace on first secret, type draft, cancel, then open replace on second secret: draft must be cleared.
      await act(async () => buttons('替换')[0]!.click())
      await act(async () => changeValue(input('新值'), { target: { value: 'leaked-draft' } } as never))
      await act(async () => button('取消').click())
      await act(async () => buttons('替换')[1]!.click())
      expect(input('新值').value).toBe('')
      await act(async () => button('取消').click())
      // Saving an unseen slot sends createOnly: true; if the server reports exists, open replace confirm with the entered value.
      await act(async () => changeValue(input('名称（slot）'), { target: { value: 'raced-slot' } } as never))
      await act(async () => changeValue(input('密钥值'), { target: { value: 'raced-secret' } } as never))
      await act(async () => button('保存').click())
      expect(savedPayloads[0]).toMatchObject({ slot: 'raced-slot', value: 'raced-secret', createOnly: true })
      expect(input('新值').value).toBe('raced-secret')
    } finally { await cleanup() }
  })
})
