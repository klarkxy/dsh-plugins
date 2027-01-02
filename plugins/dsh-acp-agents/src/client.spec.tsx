import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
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
      expect(text).toContain('发现本机命令行智能体')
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
})
