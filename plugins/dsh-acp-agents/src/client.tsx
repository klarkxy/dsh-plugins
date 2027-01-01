import type { Context } from '@deepseek-ai/cordis'
import { Button, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { installClientPluginLogger } from '@klarkxy/dsh-plugin-kit/client-logger'
import { IconModelNetworkSettings, registerSettingsSectionIcon } from '@klarkxy/dsh-plugin-kit/client-utils'
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { FormField, LiveRegion } from '@klarkxy/dsh-plugin-kit/ui-helpers'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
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

type RunAction = (
  endpoint: string,
  payload: unknown,
  saved?: () => void,
  announce?: string | ((next?: AcpSettingsState) => string),
) => Promise<void>

export const acpAgentsScopedCss = `
.dsh-acp-agents-root .acp-cli { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 14px 0 4px; }
.dsh-acp-agents-root .acp-cli + .acp-cli { margin-top: 4px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-acp-agents-root .acp-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.dsh-acp-agents-root .acp-main { flex: 1; min-width: 180px; overflow-wrap: anywhere; }
.dsh-acp-agents-root .acp-path { font-family: var(--ds-font-family-code); font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-acp-agents-root .acp-login { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2); overflow-wrap: anywhere; }
.dsh-acp-agents-root .acp-login-row { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; min-width: 0; }
.dsh-acp-agents-root .acp-login-summary { flex: 1; min-width: 180px; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.dsh-acp-agents-root .acp-login code, .dsh-acp-agents-root .acp-command { font-family: var(--ds-font-family-code); font-size: 12px; overflow-wrap: anywhere; }
.dsh-acp-agents-root .acp-form { display: grid; grid-template-columns: minmax(110px, 0.8fr) minmax(150px, 1.2fr); gap: 8px; min-width: 0; }
.dsh-acp-agents-root .acp-form .acp-wide { grid-column: 1 / -1; }
.dsh-acp-agents-root .acp-add-account { display: flex; gap: 8px; align-items: flex-end; min-width: 0; }
.dsh-acp-agents-root .acp-add-account .dsh-ui-field { flex: 1; min-width: 120px; }
.dsh-acp-agents-root .acp-status { margin: 0; }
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

function ConfirmButton({
  label,
  confirmLabel,
  cancelLabel,
  ariaLabel,
  confirmAriaLabel,
  cancelAriaLabel,
  disabled,
  onConfirm,
}: {
  label: string
  confirmLabel: string
  cancelLabel: string
  ariaLabel?: string
  confirmAriaLabel?: string
  cancelAriaLabel?: string
  disabled?: boolean
  onConfirm(): void
}) {
  const [armed, setArmed] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  const userToggledRef = useRef(false)

  useEffect(() => {
    if (!userToggledRef.current) return
    userToggledRef.current = false
    if (armed) cancelRef.current?.focus()
    else triggerRef.current?.focus()
  }, [armed])

  if (!armed) {
    return (
      <Button
        ref={triggerRef}
        size="sm"
        variant="outline"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          userToggledRef.current = true
          setArmed(true)
        }}
      >
        {label}
      </Button>
    )
  }
  return <>
    <Button
      ref={cancelRef}
      size="sm"
      variant="outline"
      aria-label={cancelAriaLabel}
      onClick={() => {
        userToggledRef.current = true
        setArmed(false)
      }}
    >
      {cancelLabel}
    </Button>
    <Button
      size="sm"
      variant="outline"
      aria-label={confirmAriaLabel}
      disabled={disabled}
      onClick={() => {
        userToggledRef.current = false
        setArmed(false)
        onConfirm()
      }}
    >
      {confirmLabel}
    </Button>
  </>
}

const LoginStatusSummary = memo(function LoginStatusSummary({
  zh,
  status,
  url,
  deviceCode,
  command,
  message,
}: {
  zh: boolean
  status: LoginOperationState['status']
  url?: string
  deviceCode?: string
  command?: string
  message?: string
}) {
  return (
    <LiveRegion
      tone={status === 'failed' ? 'alert' : 'status'}
      className="acp-login-summary"
    >
      <Tag tone={status === 'running' ? 'info' : status === 'failed' ? 'danger' : 'neutral'}>
        {status === 'running'
          ? text(zh, '登录中', 'Signing in')
          : status === 'manual'
            ? text(zh, '需要终端登录', 'Terminal login required')
            : status === 'failed'
              ? text(zh, '登录失败', 'Sign-in failed')
              : text(zh, '已取消', 'Cancelled')}
      </Tag>
      {url ? <div>{text(zh, '打开登录链接：', 'Open the sign-in link: ')}<a href={url} target="_blank" rel="noreferrer">{url}</a></div> : null}
      {deviceCode ? <div>{text(zh, '设备码：', 'Device code: ')}<code>{deviceCode}</code></div> : null}
      {command ? <div>{text(zh, '或在终端运行：', 'Or run in a terminal: ')}<code className="acp-command">{command}</code></div> : null}
      {message ? <div className="dsh-ui-meta">{message}</div> : null}
    </LiveRegion>
  )
})

function LoginPanel({ zh, login, busy, onCancel }: { zh: boolean; login: LoginOperationState; busy: boolean; onCancel(id: string): void }) {
  if (!login || !['running', 'manual', 'failed', 'cancelled'].includes(login.status)) return null
  return <div className="acp-login" data-testid={`acp-login-${login.id}`}>
    <div className="acp-login-row">
      <LoginStatusSummary
        zh={zh}
        status={login.status}
        url={login.url}
        deviceCode={login.deviceCode}
        command={login.command}
        message={login.message}
      />
      {login.status === 'running'
        ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onCancel(login.id)}>{text(zh, '取消登录', 'Cancel sign-in')}</Button>
        : null}
    </div>
  </div>
}

function AccountRow({ zh, cli, account, state, busy, run, onDeleted }: {
  zh: boolean
  cli: CliState
  account: AccountState
  state: AcpSettingsState
  busy: boolean
  run: RunAction
  onDeleted(): void
}) {
  const login = loginFor(state, cli.id, account.id)
  return <div className="acp-row" data-testid={`acp-account-${cli.id}-${account.id ?? 'default'}`}>
    <div className="acp-main"><strong>{account.name}</strong> <span className="dsh-ui-meta">{account.route}</span></div>
    <Tag tone={statusTone(account.status)}>{account.id && !cli.multiAccount ? text(zh, '当前平台不支持隔离账号', 'Account isolation unavailable') : statusLabel(zh, account.status)}</Tag>
    <Button
      size="sm"
      variant="outline"
      aria-label={text(zh, `登录 ${cli.name} 账号 ${account.name}`, `Sign in to ${cli.name} account ${account.name}`)}
      disabled={busy || !cli.found || Boolean(account.id && !cli.multiAccount)}
      onClick={() => void run(
        'acp.login.start',
        { cli: cli.id, accountId: account.id },
        undefined,
        text(zh, `已开始 ${cli.name} 账号 ${account.name} 登录。`, `Started sign-in for ${cli.name} account ${account.name}.`),
      )}
    >{text(zh, '登录', 'Sign in')}</Button>
    <Button
      size="sm"
      variant="outline"
      aria-label={text(zh, `检查 ${cli.name} 账号 ${account.name} 状态`, `Check status for ${cli.name} account ${account.name}`)}
      disabled={busy || !cli.found || Boolean(account.id && !cli.multiAccount)}
      onClick={() => void run(
        'acp.account.check',
        { cli: cli.id, accountId: account.id },
        undefined,
        next => {
          const updated = next?.clis.find(item => item.id === cli.id)?.accounts.find(item => item.id === account.id)
          const label = statusLabel(zh, updated?.status ?? account.status)
          return text(zh, `已检查 ${cli.name} 账号 ${account.name} 状态：${label}。`, `Checked status for ${cli.name} account ${account.name}: ${label}.`)
        },
      )}
    >{text(zh, '检查状态', 'Check status')}</Button>
    {account.canDelete ? (
      <ConfirmButton
        label={text(zh, '删除', 'Delete')}
        confirmLabel={text(zh, '确认删除', 'Confirm delete')}
        cancelLabel={text(zh, '取消', 'Cancel')}
        ariaLabel={text(zh, `删除 ${cli.name} 账号 ${account.name}`, `Delete ${cli.name} account ${account.name}`)}
        confirmAriaLabel={text(zh, `确认删除 ${cli.name} 账号 ${account.name}`, `Confirm delete ${cli.name} account ${account.name}`)}
        cancelAriaLabel={text(zh, `取消删除 ${cli.name} 账号 ${account.name}`, `Cancel deleting ${cli.name} account ${account.name}`)}
        disabled={busy}
        onConfirm={() => void run(
          'acp.account.delete',
          { cli: cli.id, accountId: account.id },
          onDeleted,
          text(zh, `已删除 ${cli.name} 账号 ${account.name}。`, `Deleted ${cli.name} account ${account.name}.`),
        )}
      />
    ) : null}
    {login ? <LoginPanel zh={zh} login={login} busy={busy} onCancel={id => void run('acp.login.cancel', { id }, undefined, text(zh, '已取消登录。', 'Cancelled sign-in.'))} /> : null}
  </div>
}

function CliCard({ zh, cli, state, busy, run }: {
  zh: boolean
  cli: CliState
  state: AcpSettingsState
  busy: boolean
  run: RunAction
}) {
  const [accountName, setAccountName] = useState('')
  const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null)
  const sectionRef = useRef<HTMLElement | null>(null)
  const newAccountInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (pendingDeleteIndex === null || busy) return
    const index = pendingDeleteIndex
    setPendingDeleteIndex(null)
    const section = sectionRef.current
    if (!section) return
    const candidates = [
      ...cli.accounts.slice(index),
      ...cli.accounts.slice(0, index).reverse(),
    ]
    for (const target of candidates) {
      const button = section.querySelector<HTMLButtonElement>(
        `[data-testid="acp-account-${cli.id}-${target.id ?? 'default'}"] button:not([disabled])`,
      )
      if (button) {
        button.focus()
        return
      }
    }
    if (newAccountInputRef.current && !newAccountInputRef.current.disabled) {
      newAccountInputRef.current.focus()
      return
    }
    section.focus()
  }, [busy, cli.accounts, cli.id, pendingDeleteIndex])

  return <section ref={sectionRef} tabIndex={-1} className="acp-cli" data-testid={`acp-cli-${cli.id}`}>
    <div className="acp-row">
      <div className="acp-main"><h3 className="dsh-ui-heading">{cli.name}</h3></div>
      <Tag tone={cli.found ? 'success' : 'warning'}>{cli.found ? text(zh, '已找到', 'Found') : text(zh, '未找到', 'Not found')}</Tag>
      {cli.version ? <Tag tone="neutral">{cli.version}</Tag> : null}
    </div>
    {cli.path ? <div className="acp-path">{cli.path}</div> : null}
    {!cli.found && cli.installHint ? <div className="dsh-ui-meta">{text(zh, '安装：', 'Install: ')}<code>{cli.installHint}</code></div> : null}
    {cli.versionError ? <div className="dsh-ui-meta">{text(zh, '版本探测失败：', 'Version probe failed: ')}{cli.versionError}</div> : null}
    {cli.accounts.map((account, index) => (
      <AccountRow
        key={account.route}
        zh={zh}
        cli={cli}
        account={account}
        state={state}
        busy={busy}
        run={run}
        onDeleted={() => setPendingDeleteIndex(index)}
      />
    ))}
    {cli.multiAccount && cli.found ? <div className="acp-add-account">
      <FormField label={text(zh, '新账号名称', 'New account name')}>
        {field => (
          <Input
            {...field.controlProps}
            ref={newAccountInputRef}
            disabled={busy}
            value={accountName}
            placeholder={text(zh, '新账号名称', 'New account name')}
            onChange={event => setAccountName(event.currentTarget.value)}
          />
        )}
      </FormField>
      <Button
        size="sm"
        variant="outline"
        aria-label={text(zh, `为 ${cli.name} 新增账号`, `Add account for ${cli.name}`)}
        disabled={busy || !accountName.trim()}
        onClick={() => {
          const name = accountName.trim()
          void run(
            'acp.account.add',
            { cli: cli.id, name },
            () => setAccountName(''),
            text(zh, `已为 ${cli.name} 新增账号 ${name}。`, `Added account ${name} for ${cli.name}.`),
          )
        }}
      >{text(zh, '新增账号', 'Add account')}</Button>
    </div> : null}
  </section>
}

type CustomAgentFocusRequest =
  | { type: 'editButton'; id: string }
  | { type: 'displayName' }
  | { type: 'afterDelete'; index: number }

function CustomAgents({ zh, state, busy, run }: {
  zh: boolean
  state: AcpSettingsState
  busy: boolean
  run: RunAction
}) {
  const [editing, setEditing] = useState('')
  const [id, setId] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [command, setCommand] = useState('')
  const [args, setArgs] = useState('')
  const [pendingFocus, setPendingFocus] = useState<CustomAgentFocusRequest | null>(null)
  const sectionRef = useRef<HTMLElement | null>(null)
  const displayNameInputRef = useRef<HTMLInputElement | null>(null)
  const editButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map())

  useEffect(() => {
    if (!pendingFocus || busy) return
    const request = pendingFocus
    setPendingFocus(null)
    const fallback = () => {
      if (displayNameInputRef.current && !displayNameInputRef.current.disabled) {
        displayNameInputRef.current.focus()
        return
      }
      sectionRef.current?.focus()
    }
    if (request.type === 'displayName') {
      fallback()
      return
    }
    if (request.type === 'editButton') {
      const button = editButtonRefs.current.get(request.id)
      if (button && !button.disabled) {
        button.focus()
        return
      }
      fallback()
      return
    }
    const candidates = [
      ...state.customAgents.slice(request.index),
      ...state.customAgents.slice(0, request.index).reverse(),
    ]
    for (const agent of candidates) {
      const button = editButtonRefs.current.get(agent.id)
      if (button && !button.disabled) {
        button.focus()
        return
      }
    }
    fallback()
  }, [busy, pendingFocus, state.customAgents])

  // One argument per line. Encode ambiguous values as JSON strings.
  const decodeArg = (line: string) => {
    if (line.startsWith('"')) {
      try { const value = JSON.parse(line); if (typeof value === 'string') return value } catch { /* literal */ }
    }
    return line
  }
  const encodeArg = (value: string) => !value || /^"|[\r\n]/.test(value) ? JSON.stringify(value) : value
  const reset = () => { setEditing(''); setId(''); setDisplayName(''); setCommand(''); setArgs('') }
  const cancelEdit = () => {
    const targetId = editing
    reset()
    if (targetId) setPendingFocus({ type: 'editButton', id: targetId })
  }
  const save = () => {
    const trimmedName = displayName.trim()
    const isEdit = Boolean(editing)
    const payload = {
      ...(editing ? { id: editing, edit: true } : id.trim() ? { id: id.trim() } : {}),
      name: trimmedName,
      command: command.trim(),
      args: args === '' ? [] : args.split(/\r?\n/).map(decodeArg),
    }
    void run(
      'acp.custom.upsert',
      payload,
      reset,
      isEdit
        ? text(zh, `已保存自定义智能体 ${trimmedName}。`, `Saved custom agent ${trimmedName}.`)
        : text(zh, `已添加自定义智能体 ${trimmedName}。`, `Added custom agent ${trimmedName}.`),
    )
  }
  return <section ref={sectionRef} tabIndex={-1} className="acp-cli" data-testid="acp-custom-agents">
    <div className="acp-row"><div className="acp-main"><h3 className="dsh-ui-heading">{text(zh, '自定义智能体', 'Custom agents')}</h3></div></div>
    {state.customAgents.map((agent, index) => <div className="acp-row" key={agent.id} data-testid={`acp-custom-${agent.id}`}>
      <div className="acp-main"><strong>{agent.name}</strong> <span className="dsh-ui-meta">{agent.command} {agent.args.join(' ')}</span></div>
      {agent.source === 'config' ? <Tag tone="neutral">{text(zh, '来自配置', 'From config')}</Tag> : <>
        <Button
          ref={node => {
            if (node) editButtonRefs.current.set(agent.id, node)
            else editButtonRefs.current.delete(agent.id)
          }}
          size="sm"
          variant="outline"
          aria-label={text(zh, `编辑自定义智能体 ${agent.name}`, `Edit custom agent ${agent.name}`)}
          disabled={busy}
          onClick={() => {
            setEditing(agent.id); setId(agent.id); setDisplayName(agent.name); setCommand(agent.command); setArgs(agent.args.map(encodeArg).join('\n'))
          }}
        >{text(zh, '编辑', 'Edit')}</Button>
        <ConfirmButton
          label={text(zh, '删除', 'Delete')}
          confirmLabel={text(zh, '确认删除', 'Confirm delete')}
          cancelLabel={text(zh, '取消', 'Cancel')}
          ariaLabel={text(zh, `删除自定义智能体 ${agent.name}`, `Delete custom agent ${agent.name}`)}
          confirmAriaLabel={text(zh, `确认删除自定义智能体 ${agent.name}`, `Confirm delete custom agent ${agent.name}`)}
          cancelAriaLabel={text(zh, `取消删除自定义智能体 ${agent.name}`, `Cancel deleting custom agent ${agent.name}`)}
          disabled={busy}
          onConfirm={() => {
            const deletingEdited = editing === agent.id
            void run(
              'acp.custom.delete',
              { id: agent.id },
              () => {
                if (deletingEdited) {
                  reset()
                  setPendingFocus({ type: 'displayName' })
                } else {
                  setPendingFocus({ type: 'afterDelete', index })
                }
              },
              text(zh, `已删除自定义智能体 ${agent.name}。`, `Deleted custom agent ${agent.name}.`),
            )
          }}
        />
      </>}
    </div>)}
    <div className="acp-form dsh-ui-fields-grid">
      {!editing ? (
        <FormField label={text(zh, 'ID（可选）', 'ID (optional)')}>
          {field => (
            <Input
              {...field.controlProps}
              disabled={busy}
              value={id}
              placeholder={text(zh, 'ID（可选）', 'ID (optional)')}
              onChange={event => setId(event.currentTarget.value)}
            />
          )}
        </FormField>
      ) : null}
      <FormField
        className={editing ? 'acp-wide' : undefined}
        label={<>{text(zh, '显示名', 'Display name')}<span className="dsh-ui-required" aria-hidden="true">*</span></>}
      >
        {field => (
          <Input
            {...field.controlProps}
            ref={displayNameInputRef}
            required
            aria-required="true"
            disabled={busy}
            value={displayName}
            placeholder={text(zh, '显示名', 'Display name')}
            onChange={event => setDisplayName(event.currentTarget.value)}
          />
        )}
      </FormField>
      <FormField
        className="acp-wide"
        label={<>{text(zh, '命令或绝对路径', 'Command or absolute path')}<span className="dsh-ui-required" aria-hidden="true">*</span></>}
      >
        {field => (
          <Input
            {...field.controlProps}
            required
            aria-required="true"
            disabled={busy}
            value={command}
            placeholder={text(zh, '命令或绝对路径', 'Command or absolute path')}
            onChange={event => setCommand(event.currentTarget.value)}
          />
        )}
      </FormField>
      <FormField className="acp-wide" label={text(zh, '参数（每行一个）', 'Arguments (one per line)')}>
        {field => (
          <textarea
            {...field.controlProps}
            className="dsh-ui-textarea"
            disabled={busy}
            value={args}
            placeholder={text(zh, '参数（每行一个）', 'Arguments (one per line)')}
            onChange={event => setArgs(event.currentTarget.value)}
          />
        )}
      </FormField>
    </div>
    <div className="dsh-ui-actions">
      <Button size="sm" variant="primary" disabled={busy || !displayName.trim() || !command.trim()} onClick={save}>{editing ? text(zh, '保存智能体', 'Save agent') : text(zh, '添加智能体', 'Add agent')}</Button>
      {editing ? <Button size="sm" variant="outline" onClick={cancelEdit}>{text(zh, '取消编辑', 'Cancel edit')}</Button> : null}
    </div>
  </section>
}

export function AcpSettingsPage({ client }: { client: AcpClient }) {
  const zh = zhActive(client)
  const [state, setState] = useState<AcpSettingsState>({ clis: [], customAgents: [], logins: [] })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const sequence = useRef(0)
  const load = useCallback(async (probeVersions = false): Promise<AcpSettingsState | undefined> => {
    const request = ++sequence.current
    try {
      const value = await callRpc<AcpSettingsState>(client, 'acp.state.get', { probeVersions })
      if (request === sequence.current) {
        setState(value)
        return value
      }
      return undefined
    } catch (error) {
      if (request === sequence.current) throw error
      return undefined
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
  const run = useCallback<RunAction>(async (endpoint, payload, saved, announce) => {
    ++sequence.current
    setBusy(true); setError(''); setStatusMessage('')
    try {
      let latestState: AcpSettingsState | undefined
      const value = await callRpc<AcpSettingsState | LoginOperationState>(client, endpoint, payload)
      if (value && typeof value === 'object' && 'clis' in value) {
        setState(value)
        latestState = value
      } else {
        if (value && 'id' in value) setState(previous => ({
          ...previous, logins: [...previous.logins.filter(login => login.id !== value.id), value],
        }))
        latestState = await load(false)
      }
      saved?.()
      if (announce) {
        const message = typeof announce === 'function' ? announce(latestState) : announce
        if (message) setStatusMessage(message)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      if (!state.clis.length) await load(false).catch(() => {})
    } finally { setBusy(false) }
  }, [client, load, state.clis.length])
  return <section className="dsh-acp-agents-root dsh-ui-page" aria-label={text(zh, 'ACP 智能体', 'ACP Agents')}>
    <style>{officialUiCss('dsh-acp-agents-root')}{acpAgentsScopedCss}</style>
    <div className="acp-row">
      <div className="acp-main"><h2 className="dsh-ui-title">{text(zh, 'ACP 智能体', 'ACP Agents')}</h2><p className="dsh-ui-meta">{text(zh, '发现本机命令行智能体，管理隔离账号和自定义 ACP 命令。', 'Discover local CLI agents and manage isolated accounts and custom ACP commands.')}</p></div>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => void run('acp.refresh', {}, undefined, text(zh, '已刷新 ACP 智能体状态。', 'Refreshed ACP agent status.'))}
      >{text(zh, '刷新', 'Refresh')}</Button>
    </div>
    <LiveRegion as="p" className="dsh-ui-meta acp-status" data-testid="acp-status">{statusMessage}</LiveRegion>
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
