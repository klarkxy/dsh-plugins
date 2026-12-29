import type { Context } from '@deepseek-ai/cordis'
import { Button, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { installClientPluginLogger } from '@klarkxy/dsh-plugin-kit/client-logger'
import { IconModelNetworkSettings, registerSettingsSectionIcon } from '@klarkxy/dsh-plugin-kit/client-utils'
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AccountState, AcpSettingsState, CliState, LoginOperationState, LoginStatus } from './protocol.ts'

export const name = 'dsh-acp-agents-client'
export const inject = ['slots', 'connection', 'locale'] as const
export const CHANNEL = '/dsh-acp-agents'
export const SECTION_ID = 'acp-agents'
export const SECTION_ORDER = 176

interface RpcValue<T> { ok: boolean; value?: T; error?: { message?: string } }
export interface AcpClient {
  slots: {
    inject(name: string, callback: () => unknown): unknown
    register(options: unknown, component: unknown): unknown
  }
  connection: { rpc: { call(channel: string, endpoint: string, payload: unknown): Promise<RpcValue<unknown>> } }
  locale?: { getSnapshot(): { active: string }; subscribe?(listener: () => void): () => void }
}

export const acpAgentsScopedCss = `
.dsh-acp-agents-root .acp-cli { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 14px 0 4px; }
.dsh-acp-agents-root .acp-cli + .acp-cli { margin-top: 4px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-acp-agents-root .acp-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.dsh-acp-agents-root .acp-main { flex: 1; min-width: 180px; overflow-wrap: anywhere; }
.dsh-acp-agents-root .acp-path { font-family: var(--ds-font-family-code); font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-acp-agents-root .acp-login { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); overflow-wrap: anywhere; }
.dsh-acp-agents-root .acp-login code, .dsh-acp-agents-root .acp-command { font-family: var(--ds-font-family-code); font-size: 12px; overflow-wrap: anywhere; }
.dsh-acp-agents-root .acp-form { display: grid; grid-template-columns: minmax(110px, 0.8fr) minmax(150px, 1.2fr); gap: 8px; min-width: 0; }
.dsh-acp-agents-root .acp-form .acp-wide { grid-column: 1 / -1; }
.dsh-acp-agents-root .acp-add-account { display: flex; gap: 8px; align-items: center; min-width: 0; }
.dsh-acp-agents-root .acp-add-account input { flex: 1; min-width: 120px; }
.dsh-acp-agents-root textarea { min-height: 72px; resize: vertical; }
`

function zhActive(client: AcpClient): boolean {
  return client.locale?.getSnapshot().active.toLowerCase().startsWith('zh') ?? true
}

function text(zh: boolean, zhText: string, enText: string): string {
  return zh ? zhText : enText
}

async function callRpc<T>(client: AcpClient, endpoint: string, payload: unknown): Promise<T> {
  const result = await client.connection.rpc.call(CHANNEL, endpoint, payload) as RpcValue<T>
  if (!result?.ok) throw new Error(result?.error?.message || 'Request failed')
  return result.value as T
}

function statusLabel(zh: boolean, status: LoginStatus): string {
  if (status === 'signed-in') return text(zh, '已登录', 'Signed in')
  if (status === 'signed-out') return text(zh, '未登录', 'Signed out')
  return text(zh, '未知', 'Unknown')
}

function statusTone(status: LoginStatus): 'success' | 'warning' | 'neutral' {
  if (status === 'signed-in') return 'success'
  if (status === 'signed-out') return 'warning'
  return 'neutral'
}

function loginFor(state: AcpSettingsState, cli: string, accountId?: string): LoginOperationState | undefined {
  return [...state.logins].reverse().find(login => login.cli === cli && login.accountId === accountId)
}

function ConfirmButton({ label, confirmLabel, cancelLabel, disabled, onConfirm }: {
  label: string
  confirmLabel: string
  cancelLabel: string
  disabled?: boolean
  onConfirm(): void
}) {
  const [armed, setArmed] = useState(false)
  if (!armed) return <Button size="sm" variant="outline" disabled={disabled} onClick={() => setArmed(true)}>{label}</Button>
  return <>
    <Button size="sm" variant="outline" onClick={() => setArmed(false)}>{cancelLabel}</Button>
    <Button size="sm" variant="outline" disabled={disabled} onClick={() => { setArmed(false); onConfirm() }}>{confirmLabel}</Button>
  </>
}

function LoginPanel({ zh, login, busy, onCancel }: { zh: boolean; login: LoginOperationState; busy: boolean; onCancel(id: string): void }) {
  if (!login || !['running', 'manual', 'failed', 'cancelled'].includes(login.status)) return null
  return <div className="acp-login" data-testid={`acp-login-${login.id}`}>
    <div className="acp-row"><Tag tone={login.status === 'running' ? 'info' : login.status === 'failed' ? 'danger' : 'neutral'}>
      {login.status === 'running' ? text(zh, '登录中', 'Signing in') : login.status === 'manual' ? text(zh, '需要终端登录', 'Terminal login required') : login.status === 'failed' ? text(zh, '登录失败', 'Sign-in failed') : text(zh, '已取消', 'Cancelled')}
    </Tag>{login.status === 'running' ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onCancel(login.id)}>{text(zh, '取消登录', 'Cancel sign-in')}</Button> : null}</div>
    {login.url ? <div>{text(zh, '打开登录链接：', 'Open the sign-in link: ')}<a href={login.url} target="_blank" rel="noreferrer">{login.url}</a></div> : null}
    {login.deviceCode ? <div>{text(zh, '设备码：', 'Device code: ')}<code>{login.deviceCode}</code></div> : null}
    {login.command ? <div>{text(zh, '或在终端运行：', 'Or run in a terminal: ')}<code className="acp-command">{login.command}</code></div> : null}
    {login.message ? <div className="dsh-ui-meta">{login.message}</div> : null}
  </div>
}

function AccountRow({ zh, cli, account, state, busy, run }: {
  zh: boolean
  cli: CliState
  account: AccountState
  state: AcpSettingsState
  busy: boolean
  run(endpoint: string, payload: unknown): Promise<void>
}) {
  const login = loginFor(state, cli.id, account.id)
  return <div className="acp-row" data-testid={`acp-account-${cli.id}-${account.id ?? 'default'}`}>
    <div className="acp-main"><strong>{account.name}</strong> <span className="dsh-ui-meta">{account.route}</span></div>
    <Tag tone={statusTone(account.status)}>{account.id && !cli.multiAccount ? text(zh, '当前平台不支持隔离账号', 'Account isolation unavailable') : statusLabel(zh, account.status)}</Tag>
    <Button size="sm" variant="outline" disabled={busy || !cli.found || Boolean(account.id && !cli.multiAccount)} onClick={() => void run('acp.login.start', { cli: cli.id, accountId: account.id })}>{text(zh, '登录', 'Sign in')}</Button>
    <Button size="sm" variant="outline" disabled={busy || !cli.found || Boolean(account.id && !cli.multiAccount)} onClick={() => void run('acp.account.check', { cli: cli.id, accountId: account.id })}>{text(zh, '检查状态', 'Check status')}</Button>
    {account.canDelete ? <ConfirmButton label={text(zh, '删除', 'Delete')} confirmLabel={text(zh, '确认删除', 'Confirm delete')} cancelLabel={text(zh, '取消', 'Cancel')} disabled={busy} onConfirm={() => void run('acp.account.delete', { cli: cli.id, accountId: account.id })} /> : null}
    {login ? <LoginPanel zh={zh} login={login} busy={busy} onCancel={id => void run('acp.login.cancel', { id })} /> : null}
  </div>
}

function CliCard({ zh, cli, state, busy, run }: {
  zh: boolean
  cli: CliState
  state: AcpSettingsState
  busy: boolean
  run(endpoint: string, payload: unknown, saved?: () => void): Promise<void>
}) {
  const [accountName, setAccountName] = useState('')
  return <section className="acp-cli" data-testid={`acp-cli-${cli.id}`}>
    <div className="acp-row">
      <div className="acp-main"><h3 className="dsh-ui-heading">{cli.name}</h3></div>
      <Tag tone={cli.found ? 'success' : 'warning'}>{cli.found ? text(zh, '已找到', 'Found') : text(zh, '未找到', 'Not found')}</Tag>
      {cli.version ? <Tag tone="neutral">{cli.version}</Tag> : null}
    </div>
    {cli.path ? <div className="acp-path">{cli.path}</div> : null}
    {!cli.found && cli.installHint ? <div className="dsh-ui-meta">{text(zh, '安装：', 'Install: ')}<code>{cli.installHint}</code></div> : null}
    {cli.versionError ? <div className="dsh-ui-meta">{text(zh, '版本探测失败：', 'Version probe failed: ')}{cli.versionError}</div> : null}
    {cli.accounts.map(account => <AccountRow key={account.route} zh={zh} cli={cli} account={account} state={state} busy={busy} run={run} />)}
    {cli.multiAccount && cli.found ? <div className="acp-add-account">
      <Input disabled={busy} value={accountName} placeholder={text(zh, '新账号名称', 'New account name')} onChange={event => setAccountName(event.currentTarget.value)} />
      <Button size="sm" variant="outline" disabled={busy || !accountName.trim()} onClick={() => {
        const name = accountName.trim()
        void run('acp.account.add', { cli: cli.id, name }, () => setAccountName(''))
      }}>{text(zh, '新增账号', 'Add account')}</Button>
    </div> : null}
  </section>
}

function CustomAgents({ zh, state, busy, run }: {
  zh: boolean
  state: AcpSettingsState
  busy: boolean
  run(endpoint: string, payload: unknown, saved?: () => void): Promise<void>
}) {
  const [editing, setEditing] = useState('')
  const [id, setId] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  // One argument per line. Encode ambiguous values as JSON strings.
  const decodeArg = (line: string) => {
    if (line.startsWith('"')) {
      try { const value = JSON.parse(line); if (typeof value === 'string') return value } catch { /* literal */ }
    }
    return line
  }
  const encodeArg = (value: string) => !value || /^"|[\r\n]/.test(value) ? JSON.stringify(value) : value
  const reset = () => { setEditing(''); setId(''); setDisplayName(''); setCommand(''); setArgs('') }
  const save = () => {
    const payload = {
      ...(editing ? { id: editing, edit: true } : id.trim() ? { id: id.trim() } : {}),
      name: displayName.trim(),
      command: command.trim(),
      args: args === '' ? [] : args.split(/\r?\n/).map(decodeArg),
    }
    void run('acp.custom.upsert', payload, reset)
  }
  return <section className="acp-cli" data-testid="acp-custom-agents">
    <div className="acp-row"><div className="acp-main"><h3 className="dsh-ui-heading">{text(zh, '自定义智能体', 'Custom agents')}</h3></div></div>
    {state.customAgents.map(agent => <div className="acp-row" key={agent.id} data-testid={`acp-custom-${agent.id}`}>
      <div className="acp-main"><strong>{agent.name}</strong> <span className="dsh-ui-meta">{agent.command} {agent.args.join(' ')}</span></div>
      {agent.source === 'config' ? <Tag tone="neutral">{text(zh, '来自配置', 'From config')}</Tag> : <>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => {
          setEditing(agent.id); setId(agent.id); setDisplayName(agent.name); setCommand(agent.command); setArgs(agent.args.map(encodeArg).join('\n'))
        }}>{text(zh, '编辑', 'Edit')}</Button>
        <ConfirmButton label={text(zh, '删除', 'Delete')} confirmLabel={text(zh, '确认删除', 'Confirm delete')} cancelLabel={text(zh, '取消', 'Cancel')} disabled={busy} onConfirm={() => void run('acp.custom.delete', { id: agent.id }, editing === agent.id ? reset : undefined)} />
      </>}
    </div>)}
    <div className="acp-form">
      {!editing ? <Input disabled={busy} value={id} placeholder={text(zh, 'ID（可选）', 'ID (optional)')} onChange={event => setId(event.currentTarget.value)} /> : null}
      <Input disabled={busy} value={displayName} placeholder={text(zh, '显示名', 'Display name')} onChange={event => setDisplayName(event.currentTarget.value)} />
      <Input className="acp-wide" disabled={busy} value={command} placeholder={text(zh, '命令或绝对路径', 'Command or absolute path')} onChange={event => setCommand(event.currentTarget.value)} />
      <textarea className="acp-wide" disabled={busy} value={args} placeholder={text(zh, '参数（每行一个）', 'Arguments (one per line)')} onChange={event => setArgs(event.currentTarget.value)} />
    </div>
    <div className="dsh-ui-actions">
      <Button size="sm" variant="primary" disabled={busy || !displayName.trim() || !command.trim()} onClick={save}>{editing ? text(zh, '保存智能体', 'Save agent') : text(zh, '添加智能体', 'Add agent')}</Button>
      {editing ? <Button size="sm" variant="outline" onClick={reset}>{text(zh, '取消编辑', 'Cancel edit')}</Button> : null}
    </div>
  </section>
}

export function AcpSettingsPage({ client }: { client: AcpClient }) {
  const zh = zhActive(client)
  const [state, setState] = useState<AcpSettingsState>({ clis: [], customAgents: [], logins: [] })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sequence = useRef(0)
  const load = useCallback(async (probeVersions = false) => {
    const request = ++sequence.current
    try {
      const value = await callRpc<AcpSettingsState>(client, 'acp.state.get', { probeVersions })
      if (request === sequence.current) setState(value)
    } catch (error) {
      if (request === sequence.current) throw error
    }
  }, [client])
  useEffect(() => {
    void load(true).catch(err => setError(err instanceof Error ? err.message : String(err)))
    return () => { ++sequence.current }
  }, [load])
  useEffect(() => {
    if (busy || !state.logins.some(login => login.status === 'running')) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try { await load() } catch { /* Retry a transient failure on the next tick. */ }
      if (!stopped) timer = setTimeout(poll, 1000)
    }
    timer = setTimeout(poll, 1000)
    return () => { stopped = true; clearTimeout(timer) }
  }, [busy, load, state.logins])
  const run = useCallback(async (endpoint: string, payload: unknown, saved?: () => void) => {
    ++sequence.current
    setBusy(true); setError('')
    try {
      const value = await callRpc<AcpSettingsState | LoginOperationState>(client, endpoint, payload)
      if (value && typeof value === 'object' && 'clis' in value) setState(value)
      else {
        if (value && 'id' in value) setState(previous => ({
          ...previous, logins: [...previous.logins.filter(login => login.id !== value.id), value],
        }))
        await load(false)
      }
      saved?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      if (!state.clis.length) await load(false).catch(() => {})
    } finally { setBusy(false) }
  }, [client, load, state.clis.length])
  return <section className="dsh-acp-agents-root dsh-ui-page" aria-label={text(zh, 'ACP 智能体', 'ACP Agents')}>
    <style>{officialUiCss('dsh-acp-agents-root')}{acpAgentsScopedCss}</style>
    <div className="acp-row">
      <div className="acp-main"><h2 className="dsh-ui-title">{text(zh, 'ACP 智能体', 'ACP Agents')}</h2><p className="dsh-ui-meta">{text(zh, '发现本机命令行智能体，管理隔离账号和自定义 ACP 命令。', 'Discover local CLI agents and manage isolated accounts and custom ACP commands.')}</p></div>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('acp.refresh', {})}>{text(zh, '刷新', 'Refresh')}</Button>
    </div>
    {error ? <div className="dsh-ui-banner dsh-ui-banner--danger" role="alert">{error}</div> : null}
    {state.clis.map(cli => <CliCard key={cli.id} zh={zh} cli={cli} state={state} busy={busy} run={run} />)}
    <CustomAgents zh={zh} state={state} busy={busy} run={run} />
  </section>
}

export function apply(ctx: unknown): void {
  const client = ctx as AcpClient
  installClientPluginLogger(ctx, '@klarkxy/dsh-acp-agents')
  client.slots.inject('settings.section', () => [
    client.slots.register({
      name: 'settings.section', id: SECTION_ID, order: SECTION_ORDER,
      label: () => zhActive(client) ? 'ACP 智能体' : 'ACP Agents',
      inject: () => ({ client }),
    }, AcpSettingsPage),
    registerSettingsSectionIcon(ctx as Context, SECTION_ID, SECTION_ORDER, IconModelNetworkSettings),
  ])
}
