import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import type { AcpSettingsState } from './protocol.ts'
import { AcpSettingsPage, acpAgentsScopedCss } from './client.tsx'

function state(patch: Partial<AcpSettingsState> = {}): AcpSettingsState {
  return {
    clis: [
      {
        id: 'claude', name: 'Claude Code', found: true, path: 'C:/npm/claude-agent-acp.cmd', version: '1.2.3', multiAccount: true,
        accounts: [
          { name: 'Default', route: 'acp-claude', defaultAccount: true, status: 'signed-in', canDelete: false },
          { id: 'work', name: 'Work', route: 'acp-claude@work', defaultAccount: false, status: 'signed-out', canDelete: true },
        ],
      },
      { id: 'gemini', name: 'Gemini CLI', found: false, installHint: 'npm i -g @google/gemini-cli', multiAccount: false, accounts: [] },
    ],
    customAgents: [
      { id: 'conf', name: 'Configured', command: 'configured', args: [], route: 'acp-custom-conf', source: 'config' },
      { id: 'local', name: 'Local', command: 'localcmd', args: ['--acp'], route: 'acp-custom-local', source: 'storage' },
    ],
    logins: [{
      id: 'login-1', cli: 'claude', accountId: 'work', mode: 'command', status: 'running', startedAt: 1,
      url: 'https://example.com/login?state=ok', deviceCode: 'ABCD-EFGH', command: 'claude auth login',
    }],
    ...patch,
  }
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
    async cleanup() {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    },
  }
}

function clientFor(locale: string, value: AcpSettingsState) {
  const calls: Array<{ endpoint: string; payload: unknown }> = []
  const client = {
    locale: { getSnapshot: () => ({ active: locale }) },
    connection: { rpc: { call: async (_channel: string, endpoint: string, payload: unknown) => {
      calls.push({ endpoint, payload })
      return { ok: true, value }
    } } },
  }
  return { client, calls }
}

async function settle() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

function buttons(scope: ParentNode, label: string): HTMLButtonElement[] {
  return [...scope.querySelectorAll('button')].filter(item => item.textContent === label) as HTMLButtonElement[]
}

function setInput(dom: JSDOM, input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype = input instanceof dom.window.HTMLTextAreaElement ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
}

describe('ACP settings page', () => {
  it('renders discovered CLIs, accounts, login details and read-only configured agents in Chinese', async () => {
    const { client, calls } = clientFor('zh-CN', state())
    const fixture = domFixture()
    try {
      await fixture.render(<AcpSettingsPage client={client as never} />)
      await settle()
      const text = fixture.dom.window.document.body.textContent ?? ''
      expect(calls[0]).toEqual({ endpoint: 'acp.state.get', payload: { probeVersions: true } })
      expect(text).toContain('ACP 智能体')
      expect(text).toContain('Claude Code')
      expect(text).toContain('已找到')
      expect(text).toContain('1.2.3')
      expect(text).toContain('acp-claude@work')
      expect(text).toContain('未登录')
      expect(text).toContain('https://example.com/login?state=ok')
      expect(text).toContain('ABCD-EFGH')
      expect(text).toContain('Gemini CLI')
      expect(text).toContain('npm i -g @google/gemini-cli')
      expect(text).toContain('来自配置')
      expect(fixture.dom.window.document.querySelector('[data-testid="acp-custom-conf"] button')).toBeNull()
    } finally { await fixture.cleanup() }
  })

  it('sends refresh, account and login cancellation operations', async () => {
    const { client, calls } = clientFor('en-US', state())
    const fixture = domFixture()
    try {
      await fixture.render(<AcpSettingsPage client={client as never} />)
      await settle()
      const document = fixture.dom.window.document
      await act(async () => { buttons(document, 'Refresh')[0].click() })
      expect(calls.at(-1)).toEqual({ endpoint: 'acp.refresh', payload: {} })

      const claude = document.querySelector('[data-testid="acp-cli-claude"]')!
      const input = claude.querySelector('.acp-add-account input') as HTMLInputElement
      await act(async () => { setInput(fixture.dom, input, 'Team') })
      await act(async () => { buttons(claude, 'Add account')[0].click() })
      expect(calls.at(-1)).toEqual({ endpoint: 'acp.account.add', payload: { cli: 'claude', name: 'Team' } })

      await act(async () => { buttons(document, 'Cancel sign-in')[0].click() })
      expect(calls.at(-1)).toEqual({ endpoint: 'acp.login.cancel', payload: { id: 'login-1' } })
    } finally { await fixture.cleanup() }
  })

  it('requires confirmation before deleting an account and submits custom agent edits', async () => {
    const { client, calls } = clientFor('en-US', state())
    const fixture = domFixture()
    try {
      await fixture.render(<AcpSettingsPage client={client as never} />)
      await settle()
      const document = fixture.dom.window.document
      const work = document.querySelector('[data-testid="acp-account-claude-work"]')!
      const before = calls.length
      await act(async () => { buttons(work, 'Delete')[0].click() })
      expect(calls.length).toBe(before)
      await act(async () => { buttons(work, 'Confirm delete')[0].click() })
      expect(calls.at(-1)).toEqual({ endpoint: 'acp.account.delete', payload: { cli: 'claude', accountId: 'work' } })

      const custom = document.querySelector('[data-testid="acp-custom-local"]')!
      await act(async () => { buttons(custom, 'Edit')[0].click() })
      const form = document.querySelector('[data-testid="acp-custom-agents"]')!
      const inputs = [...form.querySelectorAll('.acp-form input')] as HTMLInputElement[]
      const textarea = form.querySelector('textarea')!
      await act(async () => {
        setInput(fixture.dom, inputs[0], 'Local two')
        setInput(fixture.dom, inputs[1], 'localcmd2')
        setInput(fixture.dom, textarea, '--acp\n--verbose')
      })
      await act(async () => { buttons(form, 'Save agent')[0].click() })
      expect(calls.at(-1)).toEqual({
        endpoint: 'acp.custom.upsert',
        payload: { id: 'local', edit: true, name: 'Local two', command: 'localcmd2', args: ['--acp', '--verbose'] },
      })
    } finally { await fixture.cleanup() }
  })

  it('uses official design tokens rather than hard-coded colors', () => {
    expect(acpAgentsScopedCss).toContain('var(--dsw-alias-border-l2)')
    expect(acpAgentsScopedCss).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(acpAgentsScopedCss).not.toMatch(/\brgba?\(/i)
  })

  it.each([
    {
      locale: 'en-US',
      newAccount: 'New account name',
      idLabel: 'ID (optional)',
      displayName: 'Display name',
      command: 'Command or absolute path',
      args: 'Arguments (one per line)',
    },
    {
      locale: 'zh-CN',
      newAccount: '新账号名称',
      idLabel: 'ID（可选）',
      displayName: '显示名',
      command: '命令或绝对路径',
      args: '参数（每行一个）',
    },
  ])('binds visible labels, required markers, and official field classes in $locale', async ({
    locale, newAccount, idLabel, displayName, command, args,
  }) => {
    const { client } = clientFor(locale, state())
    const fixture = domFixture()
    try {
      await fixture.render(<AcpSettingsPage client={client as never} />)
      await settle()
      const document = fixture.dom.window.document

      const addAccountWrap = document.querySelector('[data-testid="acp-cli-claude"] .acp-add-account')!
      const addAccountField = addAccountWrap.querySelector('.dsh-ui-field')!
      const addAccountLabel = addAccountField.querySelector('label.dsh-ui-label') as HTMLLabelElement
      const addAccountInput = addAccountField.querySelector('input') as HTMLInputElement
      expect(addAccountLabel.textContent).toBe(newAccount)
      expect(addAccountLabel.htmlFor).toBe(addAccountInput.id)
      expect(addAccountInput.id).not.toBe('')

      const customForm = document.querySelector('[data-testid="acp-custom-agents"] .acp-form')!
      expect(customForm.classList.contains('dsh-ui-fields-grid')).toBe(true)
      const fields = [...customForm.querySelectorAll('.dsh-ui-field')]
      expect(fields).toHaveLength(4)

      const labels = fields.map(field => field.querySelector('label.dsh-ui-label') as HTMLLabelElement)
      const controls = fields.map(field => field.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement)
      for (let i = 0; i < fields.length; i++) {
        expect(labels[i].htmlFor).toBe(controls[i].id)
        expect(controls[i].id).not.toBe('')
      }

      expect(labels[0].textContent).toContain(idLabel)
      expect(labels[0].querySelector('.dsh-ui-required')).toBeNull()
      expect(controls[0].required).toBe(false)
      expect(controls[0].getAttribute('aria-required')).toBeNull()

      expect(labels[1].textContent).toContain(displayName)
      expect(labels[1].querySelector('.dsh-ui-required')).not.toBeNull()
      expect(controls[1].required).toBe(true)
      expect(controls[1].getAttribute('aria-required')).toBe('true')

      expect(labels[2].textContent).toContain(command)
      expect(labels[2].querySelector('.dsh-ui-required')).not.toBeNull()
      expect(controls[2].required).toBe(true)
      expect(controls[2].getAttribute('aria-required')).toBe('true')

      expect(labels[3].textContent).toContain(args)
      expect(labels[3].querySelector('.dsh-ui-required')).toBeNull()
      expect(controls[3].tagName).toBe('TEXTAREA')
      expect(controls[3].classList.contains('dsh-ui-textarea')).toBe(true)
      expect(controls[3].required).toBe(false)
    } finally { await fixture.cleanup() }
  })

  it.each([
    {
      locale: 'en-US',
      refreshLabel: 'Refresh',
      refreshStatus: 'Refreshed ACP agent status.',
      checkLabel: 'Check status',
      checkStatus: 'Checked status for Claude Code account Work: Signed out.',
      addAccountLabel: 'Add account',
      addAccountStatus: 'Added account Team for Claude Code.',
      deleteLabel: 'Delete',
      confirmDeleteLabel: 'Confirm delete',
      deleteAccountStatus: 'Deleted Claude Code account Work.',
      addAgentLabel: 'Add agent',
      addAgentStatus: 'Added custom agent MyBot.',
      deleteAgentStatus: 'Deleted custom agent Local.',
    },
    {
      locale: 'zh-CN',
      refreshLabel: '刷新',
      refreshStatus: '已刷新 ACP 智能体状态。',
      checkLabel: '检查状态',
      checkStatus: '已检查 Claude Code 账号 Work 状态：未登录。',
      addAccountLabel: '新增账号',
      addAccountStatus: '已为 Claude Code 新增账号 Team。',
      deleteLabel: '删除',
      confirmDeleteLabel: '确认删除',
      deleteAccountStatus: '已删除 Claude Code 账号 Work。',
      addAgentLabel: '添加智能体',
      addAgentStatus: '已添加自定义智能体 MyBot。',
      deleteAgentStatus: '已删除自定义智能体 Local。',
    },
  ])('keeps a mounted polite status live region and announces actions in $locale', async ({
    locale, refreshLabel, refreshStatus, checkLabel, checkStatus,
    addAccountLabel, addAccountStatus, deleteLabel, confirmDeleteLabel,
    deleteAccountStatus, addAgentLabel, addAgentStatus, deleteAgentStatus,
  }) => {
    const { client } = clientFor(locale, state())
    const fixture = domFixture()
    try {
      await fixture.render(<AcpSettingsPage client={client as never} />)
      await settle()
      const document = fixture.dom.window.document

      const statusRegion = document.querySelector('[data-testid="acp-status"]') as HTMLElement
      expect(statusRegion).not.toBeNull()
      expect(statusRegion.getAttribute('role')).toBe('status')
      expect(statusRegion.textContent).toBe('')

      await act(async () => { buttons(document, refreshLabel)[0].click() })
      expect(statusRegion.textContent).toBe(refreshStatus)

      const work = document.querySelector('[data-testid="acp-account-claude-work"]')!
      await act(async () => { buttons(work, checkLabel)[0].click() })
      expect(statusRegion.textContent).toBe(checkStatus)

      const claude = document.querySelector('[data-testid="acp-cli-claude"]')!
      const newAccountInput = claude.querySelector('.acp-add-account input') as HTMLInputElement
      await act(async () => { setInput(fixture.dom, newAccountInput, 'Team') })
      await act(async () => { buttons(claude, addAccountLabel)[0].click() })
      expect(statusRegion.textContent).toBe(addAccountStatus)

      await act(async () => { buttons(work, deleteLabel)[0].click() })
      await act(async () => { buttons(work, confirmDeleteLabel)[0].click() })
      expect(statusRegion.textContent).toBe(deleteAccountStatus)

      const customSection = document.querySelector('[data-testid="acp-custom-agents"]')!
      const customInputs = [...customSection.querySelectorAll('.acp-form input')] as HTMLInputElement[]
      await act(async () => {
        setInput(fixture.dom, customInputs[1], 'MyBot')
        setInput(fixture.dom, customInputs[2], '/usr/bin/mybot')
      })
      await act(async () => { buttons(customSection, addAgentLabel)[0].click() })
      expect(statusRegion.textContent).toBe(addAgentStatus)

      const localRow = document.querySelector('[data-testid="acp-custom-local"]')!
      await act(async () => { buttons(localRow, deleteLabel)[0].click() })
      await act(async () => { buttons(localRow, confirmDeleteLabel)[0].click() })
      expect(statusRegion.textContent).toBe(deleteAgentStatus)
    } finally { await fixture.cleanup() }
  })

  it('uses role="status" for running/manual/cancelled login states, role="alert" for failed, and avoids duplicate mutations on polling', async () => {
    vi.useFakeTimers()
    const fixture = domFixture()
    try {
      let current = state({
        logins: [{
          id: 'login-1', cli: 'claude', accountId: 'work', mode: 'command', status: 'running', startedAt: 1,
          url: 'https://example.com/login', deviceCode: 'CODE-1', command: 'claude auth login', message: 'Waiting',
        }],
      })
      const client = {
        locale: { getSnapshot: () => ({ active: 'en-US' }) },
        connection: { rpc: { call: async () => ({ ok: true, value: current }) } },
      }
      await fixture.render(<AcpSettingsPage client={client as never} />)
      await act(async () => { await Promise.resolve() })
      const document = fixture.dom.window.document

      const loginPanel = document.querySelector('[data-testid="acp-login-login-1"]')!
      const live = loginPanel.querySelector('[role="status"]') as HTMLElement
      expect(live).not.toBeNull()
      expect(live.textContent).toContain('Signing in')
      expect(live.textContent).toContain('CODE-1')
      expect(live.querySelector('button')).toBeNull()

      const observer = new fixture.dom.window.MutationObserver(() => { mutations += 1 })
      let mutations = 0
      observer.observe(live, { childList: true, subtree: true, characterData: true, attributes: true })

      // Identical 1000ms poll should not mutate the live region
      current = state({
        logins: [{
          id: 'login-1', cli: 'claude', accountId: 'work', mode: 'command', status: 'running', startedAt: 1,
          url: 'https://example.com/login', deviceCode: 'CODE-1', command: 'claude auth login', message: 'Waiting',
        }],
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
      expect(mutations).toBe(0)

      // Changing message updates the polite live region
      current = state({
        logins: [{
          id: 'login-1', cli: 'claude', accountId: 'work', mode: 'command', status: 'manual', startedAt: 1,
          command: 'claude auth login', message: 'Run in terminal',
        }],
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
      expect(mutations).toBeGreaterThan(0)
      expect(loginPanel.querySelector('[role="status"]')?.textContent).toContain('Terminal login required')
      observer.disconnect()

      // Failed state switches to role="alert"
      current = state({
        logins: [{
          id: 'login-1', cli: 'claude', accountId: 'work', mode: 'command', status: 'failed', startedAt: 1,
          message: 'Auth expired',
        }],
      })
      await act(async () => { buttons(document, 'Refresh')[0].click() })
      const alertLive = loginPanel.querySelector('[role="alert"]') as HTMLElement
      expect(alertLive).not.toBeNull()
      expect(alertLive.textContent).toContain('Sign-in failed')
      expect(alertLive.textContent).toContain('Auth expired')

      // Cancelled state uses role="status"
      current = state({
        logins: [{
          id: 'login-1', cli: 'claude', accountId: 'work', mode: 'command', status: 'cancelled', startedAt: 1,
        }],
      })
      await act(async () => { buttons(document, 'Refresh')[0].click() })
      const cancelledLive = loginPanel.querySelector('[role="status"]') as HTMLElement
      expect(cancelledLive).not.toBeNull()
      expect(cancelledLive.textContent).toContain('Cancelled')
    } finally {
      vi.useRealTimers()
      await fixture.cleanup()
    }
  })

  it('restores keyboard focus across ConfirmButton, account deletion, Cancel edit, and custom agent deletion', async () => {
    let current = state({
      customAgents: [
        { id: 'conf', name: 'Configured', command: 'configured', args: [], route: 'acp-custom-conf', source: 'config' },
        { id: 'local1', name: 'Local One', command: 'localcmd1', args: [], route: 'acp-custom-local1', source: 'storage' },
        { id: 'local2', name: 'Local Two', command: 'localcmd2', args: [], route: 'acp-custom-local2', source: 'storage' },
      ],
    })
    const client = {
      locale: { getSnapshot: () => ({ active: 'en-US' }) },
      connection: {
        rpc: {
          call: async (_channel: string, endpoint: string, payload: Record<string, unknown>) => {
            if (endpoint === 'acp.account.delete') {
              current = {
                ...current,
                clis: current.clis.map(cli => cli.id === payload.cli
                  ? { ...cli, accounts: cli.accounts.filter(acc => acc.id !== payload.accountId) }
                  : cli),
              }
            } else if (endpoint === 'acp.custom.delete') {
              current = {
                ...current,
                customAgents: current.customAgents.filter(agent => agent.id !== payload.id),
              }
            }
            return { ok: true, value: current }
          },
        },
      },
    }
    const fixture = domFixture()
    try {
      await fixture.render(<AcpSettingsPage client={client as never} />)
      await settle()
      const document = fixture.dom.window.document

      // Initial mount must not steal focus to any ConfirmButton
      expect(document.activeElement).toBe(document.body)

      // ConfirmButton arm -> Cancel gets focus; Cancel -> Delete gets focus
      const workRow = document.querySelector('[data-testid="acp-account-claude-work"]')!
      const deleteBtn = buttons(workRow, 'Delete')[0]
      await act(async () => { deleteBtn.focus(); deleteBtn.click() })
      const cancelBtn = buttons(workRow, 'Cancel')[0]
      expect(document.activeElement).toBe(cancelBtn)

      await act(async () => { cancelBtn.click() })
      expect(document.activeElement).toBe(buttons(workRow, 'Delete')[0])

      // Confirming account deletion moves focus to remaining account row's button
      await act(async () => { buttons(workRow, 'Delete')[0].click() })
      await act(async () => { buttons(workRow, 'Confirm delete')[0].click() })
      const defaultRow = document.querySelector('[data-testid="acp-account-claude-default"]')!
      expect(document.activeElement).toBe(buttons(defaultRow, 'Sign in')[0])

      // Cancel edit returns focus to that custom agent's Edit button
      const local1Row = document.querySelector('[data-testid="acp-custom-local1"]')!
      const local1Edit = buttons(local1Row, 'Edit')[0]
      await act(async () => { local1Edit.click() })
      const customSection = document.querySelector('[data-testid="acp-custom-agents"]')!
      await act(async () => { buttons(customSection, 'Cancel edit')[0].click() })
      expect(document.activeElement).toBe(buttons(local1Row, 'Edit')[0])

      // Deleting non-edited custom agent moves focus to next editable row's Edit button
      await act(async () => { buttons(local1Row, 'Delete')[0].click() })
      await act(async () => { buttons(local1Row, 'Confirm delete')[0].click() })
      const local2Row = document.querySelector('[data-testid="acp-custom-local2"]')!
      expect(document.activeElement).toBe(buttons(local2Row, 'Edit')[0])

      // Deleting currently edited custom agent falls back focus to displayName input
      await act(async () => { buttons(local2Row, 'Edit')[0].click() })
      await act(async () => { buttons(local2Row, 'Delete')[0].click() })
      await act(async () => { buttons(local2Row, 'Confirm delete')[0].click() })
      const displayNameInput = customSection.querySelector('.acp-form input[required]') as HTMLInputElement
      expect(document.activeElement).toBe(displayNameInput)
    } finally { await fixture.cleanup() }
  })

  it.each([
    {
      locale: 'en-US',
      signIn: { text: 'Sign in', aria: 'Sign in to Claude Code account Work' },
      check: { text: 'Check status', aria: 'Check status for Claude Code account Work' },
      delAcc: { text: 'Delete', aria: 'Delete Claude Code account Work' },
      confirmAcc: { text: 'Confirm delete', aria: 'Confirm delete Claude Code account Work' },
      cancelAcc: { text: 'Cancel', aria: 'Cancel deleting Claude Code account Work' },
      addAcc: { text: 'Add account', aria: 'Add account for Claude Code' },
      editCustom: { text: 'Edit', aria: 'Edit custom agent Local' },
      delCustom: { text: 'Delete', aria: 'Delete custom agent Local' },
      confirmCustom: { text: 'Confirm delete', aria: 'Confirm delete custom agent Local' },
      cancelCustom: { text: 'Cancel', aria: 'Cancel deleting custom agent Local' },
    },
    {
      locale: 'zh-CN',
      signIn: { text: '登录', aria: '登录 Claude Code 账号 Work' },
      check: { text: '检查状态', aria: '检查 Claude Code 账号 Work 状态' },
      delAcc: { text: '删除', aria: '删除 Claude Code 账号 Work' },
      confirmAcc: { text: '确认删除', aria: '确认删除 Claude Code 账号 Work' },
      cancelAcc: { text: '取消', aria: '取消删除 Claude Code 账号 Work' },
      addAcc: { text: '新增账号', aria: '为 Claude Code 新增账号' },
      editCustom: { text: '编辑', aria: '编辑自定义智能体 Local' },
      delCustom: { text: '删除', aria: '删除自定义智能体 Local' },
      confirmCustom: { text: '确认删除', aria: '确认删除自定义智能体 Local' },
      cancelCustom: { text: '取消', aria: '取消删除自定义智能体 Local' },
    },
  ])('provides contextual aria-labels while preserving visible button text in $locale', async ({
    locale, signIn, check, delAcc, confirmAcc, cancelAcc, addAcc, editCustom, delCustom, confirmCustom, cancelCustom,
  }) => {
    const { client } = clientFor(locale, state())
    const fixture = domFixture()
    try {
      await fixture.render(<AcpSettingsPage client={client as never} />)
      await settle()
      const document = fixture.dom.window.document

      const workRow = document.querySelector('[data-testid="acp-account-claude-work"]')!
      expect(buttons(workRow, signIn.text)[0].getAttribute('aria-label')).toBe(signIn.aria)
      expect(buttons(workRow, check.text)[0].getAttribute('aria-label')).toBe(check.aria)
      const delAccBtn = buttons(workRow, delAcc.text)[0]
      expect(delAccBtn.getAttribute('aria-label')).toBe(delAcc.aria)
      await act(async () => { delAccBtn.click() })
      expect(buttons(workRow, confirmAcc.text)[0].getAttribute('aria-label')).toBe(confirmAcc.aria)
      expect(buttons(workRow, cancelAcc.text)[0].getAttribute('aria-label')).toBe(cancelAcc.aria)

      const claudeCard = document.querySelector('[data-testid="acp-cli-claude"]')!
      expect(buttons(claudeCard, addAcc.text)[0].getAttribute('aria-label')).toBe(addAcc.aria)

      const localRow = document.querySelector('[data-testid="acp-custom-local"]')!
      expect(buttons(localRow, editCustom.text)[0].getAttribute('aria-label')).toBe(editCustom.aria)
      const delCustomBtn = buttons(localRow, delCustom.text)[0]
      expect(delCustomBtn.getAttribute('aria-label')).toBe(delCustom.aria)
      await act(async () => { delCustomBtn.click() })
      expect(buttons(localRow, confirmCustom.text)[0].getAttribute('aria-label')).toBe(confirmCustom.aria)
      expect(buttons(localRow, cancelCustom.text)[0].getAttribute('aria-label')).toBe(cancelCustom.aria)
    } finally { await fixture.cleanup() }
  })
})
