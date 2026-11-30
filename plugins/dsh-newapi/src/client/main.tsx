import type { Context } from '@deepseek-ai/cordis'
import { Button, Checkbox, Input, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { officialUiCss } from '@klarkxy/dsh-plugin-kit/official-ui'
import { IconModelNetworkSettings, registerSettingsSectionIcon } from '@klarkxy/dsh-plugin-kit/client-utils'
import { useCallback, useEffect, useState } from 'react'
import type { ChangelogEvent, ManualModelMeta, MergedModelCatalogItem, NewapiStateSnapshot, SiteStateSnapshot } from '../protocol.js'

export const name = 'dsh-newapi-client'
export const inject = ['slots', 'connection', 'locale'] as const
export const CHANNEL = '/dsh-newapi'
export const SECTION_ID = 'newapi'
export const SECTION_ORDER = 170

interface RpcValue<T> { ok: boolean; value?: T; error?: { message?: string } }
interface Client {
  slots: {
    inject(name: string, callback: () => unknown): unknown
    register(options: unknown, component: unknown): unknown
  }
  connection: { rpc: { call(channel: string, endpoint: string, payload: unknown): Promise<RpcValue<unknown>> } }
  locale?: { getSnapshot(): { active: string } }
  effect?(callback: () => unknown): unknown
}

const scopedCss = `
.dsh-newapi-root .newapi-table { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 20px; }
.dsh-newapi-root .newapi-table th { text-align: left; font-weight: 500; color: var(--dsw-alias-label-tertiary); padding: 6px 8px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dsh-newapi-root .newapi-table td { padding: 7px 8px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); vertical-align: top; }
.dsh-newapi-root .newapi-table tr:last-child td { border-bottom: 0; }
.dsh-newapi-root .newapi-model { font-family: var(--ds-font-family-code); font-size: 12px; overflow-wrap: anywhere; }
.dsh-newapi-root .newapi-site-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.dsh-newapi-root .newapi-site-title { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.dsh-newapi-root .newapi-inline { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
.dsh-newapi-root .newapi-inline input { width: 88px; }
.dsh-newapi-root .newapi-token-input { width: min(280px, 100%); }
.dsh-newapi-root .newapi-details summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dsh-newapi-root .newapi-details > div { margin-top: 6px; color: var(--dsw-alias-label-secondary); font-size: 13px; overflow-wrap: anywhere; }
.dsh-newapi-root .newapi-log { display: flex; flex-direction: column; gap: 4px; }
.dsh-newapi-root .newapi-log-row { display: flex; justify-content: space-between; gap: 10px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsh-newapi-root .newapi-log-row time { color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
`
const css = `${officialUiCss('dsh-newapi-root')}\n${scopedCss}`
function isZh(client: Client): boolean {
  return (client.locale?.getSnapshot().active ?? 'zh').toLowerCase().startsWith('zh')
}
function text(zh: boolean, zhText: string, enText: string): string {
  return zh ? zhText : enText
}
async function callRpc<T>(client: Client, endpoint: string, payload: unknown): Promise<T> {
  const result = await client.connection.rpc.call(CHANNEL, endpoint, payload)
  if (!result?.ok) throw new Error(result?.error?.message || 'Request failed')
  return result.value as T
}
function fmtTime(timestamp?: number): string {
  return timestamp ? new Date(timestamp).toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
}

export function NewApiSettingsPage({ client }: { client: Client }) {
  const zh = isZh(client)
  const [state, setState] = useState<NewapiStateSnapshot>({ sites: [], activeAlerts: [], piAiAvailable: true })
  const [baseUrl, setBaseUrl] = useState('')
  const [pat, setPat] = useState('')
  const [userId, setUserId] = useState('')
  const [alias, setAlias] = useState('')
  const [relayBaseUrl, setRelayBaseUrl] = useState('')
  const [showAdd, setShowAdd] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const reload = useCallback(async () => {
    try {
      setState(await callRpc<NewapiStateSnapshot>(client, 'newapi.state.get', {}))
      setError('')
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
  }, [client])
  useEffect(() => { void reload() }, [reload])
  useEffect(() => { setShowAdd(state.sites.length === 0) }, [state.sites.length])
  useEffect(() => {
    if (!state.sites.some(site => site.syncStatus === 'syncing')) return undefined
    const timer = setTimeout(() => void reload(), 1500)
    return () => clearTimeout(timer)
  }, [reload, state.sites])

  const run = async (fn: () => Promise<unknown>, okMessage?: string) => {
    setBusy(true); setError(''); setNotice('')
    try { await fn(); await reload(); if (okMessage) setNotice(okMessage) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }

  const addSite = () => run(async () => {
    await callRpc(client, 'newapi.site.add', { baseUrl, pat, userId, alias, relayBaseUrl })
    setBaseUrl(''); setPat(''); setUserId(''); setAlias(''); setRelayBaseUrl('')
  }, text(zh, '站点已保存，正在同步', 'Site saved; syncing'))

  return <section className="dsh-newapi-root dsh-ui-page" aria-label="New API">
    <style>{css}</style>
    <div>
      <h2 className="dsh-ui-title">{text(zh, 'New API 网关', 'New API gateway')}</h2>
      <p className="dsh-ui-help">{text(zh, '使用个人访问令牌同步账户、模型与分组；勾选分组后生成原生自定义模型提供商。', 'Sync accounts, models and groups with a personal access token; enabled groups become native custom model providers.')}</p>
    </div>
    {!state.piAiAvailable ? <div className="dsh-ui-banner dsh-ui-banner--danger" role="alert"><strong className="dsh-ui-banner-title">{text(zh, '原生 pi-ai 适配器不可用', 'Native pi-ai adapter unavailable')}</strong><p>{text(zh, '未找到 llm-pi-ai 设置命名空间；请升级或启用宿主内置 pi-ai 适配器。分组令牌可以管理，但不会生成模型提供商。', 'The llm-pi-ai settings namespace is missing; upgrade or enable the host pi-ai adapter. Group keys can be managed, but no model providers will be generated.')}</p></div> : null}
    {error ? <div className="dsh-ui-banner dsh-ui-banner--danger" role="alert"><strong className="dsh-ui-banner-title">{text(zh, '操作失败', 'Operation failed')}</strong><p>{error}</p></div> : null}
    {notice ? <div className="dsh-ui-banner dsh-ui-banner--success" role="status"><p>{notice}</p></div> : null}

    {!showAdd ? <div className="dsh-ui-actions"><Button variant="outline" onClick={() => setShowAdd(true)}>{text(zh, '添加站点', 'Add site')}</Button></div> : null}
    {showAdd ? <section className="dsh-ui-card">
      <div className="newapi-site-head"><h3 className="dsh-ui-heading">{text(zh, '添加站点', 'Add site')}</h3>{state.sites.length > 0 ? <Button size="sm" variant="outline" onClick={() => setShowAdd(false)}>{text(zh, '收起', 'Collapse')}</Button> : null}</div>
      <div className="dsh-ui-fields-grid">
        <label className="dsh-ui-field"><span className="dsh-ui-label">{text(zh, '站点地址', 'Base URL')}</span><Input value={baseUrl} onChange={event => setBaseUrl(event.target.value)} placeholder="http://127.0.0.1:13300" /></label>
        <label className="dsh-ui-field"><span className="dsh-ui-label">{text(zh, '用户 ID', 'User ID')}</span><Input value={userId} onChange={event => setUserId(event.target.value)} placeholder="1" /></label>
        <label className="dsh-ui-field"><span className="dsh-ui-label">{text(zh, '别名（可选）', 'Alias (optional)')}</span><Input value={alias} onChange={event => setAlias(event.target.value)} /></label>
        <label className="dsh-ui-field"><span className="dsh-ui-label">{text(zh, '个人访问令牌', 'Personal access token')}</span><Input value={pat} onChange={event => setPat(event.target.value)} type="password" placeholder="nap_…" /></label>
        <label className="dsh-ui-field"><span className="dsh-ui-label">{text(zh, '模型 API 地址（可选）', 'Model API origin (optional)')}</span><Input value={relayBaseUrl} onChange={event => setRelayBaseUrl(event.target.value)} placeholder="https://relay.example.com" /></label>
      </div>
      <div className="dsh-ui-actions"><Button variant="primary" disabled={busy || !baseUrl.trim() || !pat.trim() || !userId.trim()} onClick={() => void addSite()}>{text(zh, '保存并同步', 'Save and sync')}</Button></div>
    </section> : null}

    {state.sites.length === 0 ? <div className="dsh-ui-empty">{text(zh, '尚未配置 New API 站点。', 'No New API site configured yet.')}</div> : null}
    {state.sites.map(site => <SiteCard key={site.siteId} zh={zh} site={site} state={state} busy={busy} run={run} client={client} />)}
  </section>
}

function SiteCard({ zh, site, state, busy, run, client }: {
  zh: boolean
  site: SiteStateSnapshot
  state: NewapiStateSnapshot
  busy: boolean
  run: (fn: () => Promise<unknown>, message?: string) => Promise<void>
  client: Client
}) {
  const [replacement, setReplacement] = useState('')
  const [aliasEdit, setAliasEdit] = useState(site.siteName === site.baseUrl ? '' : site.siteName)
  const [relayEdit, setRelayEdit] = useState(site.relayBaseUrl ?? '')
  const [logs, setLogs] = useState<ChangelogEvent[]>([])
  const models = site.catalog?.models ?? []
  const alerts = state.activeAlerts.filter(alert => alert.siteId === site.siteId).slice(0, 5)
  useEffect(() => {
    let alive = true
    void callRpc<ChangelogEvent[]>(client, 'newapi.changelog.list', { siteId: site.siteId, limit: 10 }).then(rows => { if (alive) setLogs(rows) }).catch(() => {})
    return () => { alive = false }
  }, [client, site.siteId, site.lastSyncAt])
  const saveReplacement = () => run(async () => {
    await callRpc(client, 'newapi.site.update', { siteId: site.siteId, pat: replacement })
    setReplacement('')
  }, text(zh, '令牌已更换', 'Token replaced'))

  return <section className="dsh-ui-card">
    <div className="newapi-site-head">
      <div className="newapi-site-title">
        <div className="newapi-inline"><h3 className="dsh-ui-heading">{site.siteName}</h3><Tag tone={site.syncStatus === 'error' ? 'danger' : site.syncStatus === 'syncing' ? 'info' : 'success'}>{site.syncStatus}</Tag>{site.usingOfflineSnapshot ? <Tag tone="neutral">{text(zh, '缓存', 'cached')}</Tag> : null}</div>
        <div className="dsh-ui-meta dsh-ui-wrap">{site.providerId} · {site.baseUrl} · user {site.userId}{site.relayBaseUrl ? ` · API ${site.relayBaseUrl}` : ''}{site.patMasked ? ` · ${site.patMasked}` : ''}</div>
      </div>
      <Switch checked={site.enabled !== false} disabled={busy} label={text(zh, '启用站点', 'Enable site')} onChange={enabled => void run(() => callRpc(client, 'newapi.site.update', { siteId: site.siteId, enabled }), enabled ? text(zh, '站点已启用', 'Site enabled') : text(zh, '站点已停用', 'Site disabled'))} />
    </div>

    {alerts.length ? <div className="dsh-ui-banner dsh-ui-banner--info"><strong className="dsh-ui-banner-title">{text(zh, '站点变化提醒', 'Site change alerts')}</strong>{alerts.map(alert => <p key={alert.id}>{alert.summary}</p>)}<div className="dsh-ui-actions"><Button size="sm" variant="outline" onClick={() => void run(() => callRpc(client, 'newapi.changelog.dismissAlerts', { ids: alerts.map(alert => alert.id) }), text(zh, '提醒已忽略', 'Alerts dismissed'))}>{text(zh, '忽略提醒', 'Dismiss')}</Button></div></div> : null}
    {site.lastError ? <div className="dsh-ui-banner dsh-ui-banner--danger"><p>{site.lastError}</p></div> : null}
    {site.noticeText ? <details className="newapi-details"><summary>{text(zh, '站点公告', 'Site notice')}</summary><div>{site.noticeText}</div></details> : null}

    <div className="dsh-ui-fields-grid">
      <div className="dsh-ui-readonly"><dt>{text(zh, '余额', 'Balance')}</dt><dd>{site.balance ? `$${site.balance.balanceUsd.toFixed(2)}` : text(zh, '未知', 'Unknown')}</dd></div>
      <div className="dsh-ui-readonly"><dt>{text(zh, '最近同步', 'Last sync')}</dt><dd>{fmtTime(site.lastSyncAt)}</dd></div>
    </div>
    {site.groups?.length ? <div className="newapi-log"><div className="dsh-ui-heading">{text(zh, '分组与生成提供商', 'Groups and generated providers')}</div>{site.groups.map(group => <div className="newapi-inline" key={group.name}>
      <Checkbox checked={group.enabled} label={text(zh, `启用分组 ${group.name}`, `Enable group ${group.name}`)} onChange={enabled => void run(() => callRpc(client, 'newapi.groups.setEnabled', { siteId: site.siteId, group: group.name, enabled }), enabled ? text(zh, '分组已启用', 'Group enabled') : text(zh, '分组已停用', 'Group disabled'))} />
      <Tag tone={group.ratio < 1 ? 'info' : group.ratio > 1 ? 'warning' : 'neutral'}>{group.name} ×{group.ratio}</Tag>
      <Tag tone={group.tokenStatus === 'ready' ? 'success' : group.tokenStatus === 'invalid' ? 'danger' : 'neutral'}>{group.tokenStatus === 'ready' ? '✓' : group.tokenStatus === 'missing' ? text(zh, '未创建', 'not created') : group.tokenStatus === 'invalid' ? text(zh, '失效', 'invalid') : text(zh, '未测试', 'untested')}</Tag>
      {group.providerId ? <span className="dsh-ui-meta">{group.providerId}</span> : null}
      <Button size="sm" variant="outline" disabled={busy || !group.enabled} onClick={() => void run(() => callRpc(client, 'newapi.groups.test', { siteId: site.siteId, group: group.name }), text(zh, '分组测试完成', 'Group test finished'))}>{text(zh, '测试', 'Test')}</Button>
      {group.lastError ? <span className="dsh-ui-meta">{group.lastError}</span> : null}
    </div>)}</div> : null}

    <div className="newapi-inline">
      <Input aria-label={text(zh, '站点别名', 'Site alias')} value={aliasEdit} onChange={event => setAliasEdit(event.target.value)} />
      <Input aria-label={text(zh, '模型 API 地址', 'Model API origin')} value={relayEdit} placeholder={text(zh, '模型 API 地址（可选）', 'Model API origin (optional)')} onChange={event => setRelayEdit(event.target.value)} />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => callRpc(client, 'newapi.site.update', { siteId: site.siteId, alias: aliasEdit, relayBaseUrl: relayEdit }), text(zh, '站点信息已保存', 'Site details saved'))}>{text(zh, '保存信息', 'Save details')}</Button>
    </div>

    <div className="newapi-inline">
      <Input className="newapi-token-input" type="password" value={replacement} placeholder={text(zh, '输入新 nap_ 令牌', 'Enter new nap_ token')} onChange={event => setReplacement(event.target.value)} />
      <Button size="sm" variant="outline" disabled={busy || !replacement.trim()} onClick={() => void saveReplacement()}>{text(zh, '更换令牌', 'Replace token')}</Button>
      <Button size="sm" disabled={busy || site.enabled === false} onClick={() => void run(() => callRpc(client, 'newapi.site.sync', { siteId: site.siteId }), text(zh, '同步完成', 'Sync finished'))}>{text(zh, '同步', 'Sync')}</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => callRpc(client, 'newapi.site.remove', { siteId: site.siteId }))}>{text(zh, '移除', 'Remove')}</Button>
    </div>

    {models.length ? <table className="newapi-table"><thead><tr><th>{text(zh, '启用', 'Enabled')}</th><th>{text(zh, '模型', 'Model')}</th><th>{text(zh, '分组与价格', 'Groups and prices')}</th><th>{text(zh, '能力覆盖', 'Capability override')}</th></tr></thead><tbody>
      {models.map(model => <ModelRow key={model.bareModel} zh={zh} client={client} run={run} siteId={site.siteId} model={model} disabled={(site.disabledModels ?? []).includes(model.bareModel)} override={(site.modelMeta ?? {})[model.bareModel] as ManualModelMeta | undefined} />)}
    </tbody></table> : <p className="dsh-ui-muted">{text(zh, '同步后显示可用模型。', 'Available models appear after synchronization.')}</p>}

    {logs.length ? <div className="newapi-log"><div className="dsh-ui-heading">{text(zh, '最近变化', 'Recent changes')}</div>{logs.slice(0, 10).map(log => <div className="newapi-log-row" key={log.id}><span className="dsh-ui-truncate">{log.summary}</span><time>{fmtTime(log.timestamp)}</time></div>)}</div> : null}
  </section>
}

function ModelRow({ zh, client, run, siteId, model, disabled, override }: {
  zh: boolean
  client: Client
  run: (fn: () => Promise<unknown>, message?: string) => Promise<void>
  siteId: string
  model: MergedModelCatalogItem
  disabled: boolean
  override?: ManualModelMeta
}) {
  return <tr>
    <td><Checkbox checked={!disabled} label={text(zh, `启用 ${model.bareModel}`, `Enable ${model.bareModel}`)} onChange={enabled => void run(() => callRpc(client, 'newapi.models.setEnabled', { siteId, id: model.bareModel, enabled }))} /></td>
    <td><div className="newapi-model">{model.bareModel}</div><div className="dsh-ui-meta">{model.contextWindow} ctx{model.maxOutputTokens ? ` · ${model.maxOutputTokens} out` : ''}{model.reasoning ? ` · ${text(zh, '推理', 'reasoning')}` : ''}</div></td>
    <td><div className="newapi-inline">{model.groups.map(group => <Tag key={group.group} tone={group.groupRatio < 1 ? 'info' : 'neutral'}>{group.badgeLabel}</Tag>)}</div></td>
    <td><CapabilityEditor zh={zh} client={client} run={run} siteId={siteId} model={model} override={override} /></td>
  </tr>
}

function CapabilityEditor({ zh, client, run, siteId, model, override }: {
  zh: boolean
  client: Client
  run: (fn: () => Promise<unknown>, message?: string) => Promise<void>
  siteId: string
  model: MergedModelCatalogItem
  override?: ManualModelMeta
}) {
  const [ctx, setCtx] = useState(String(override?.contextWindow ?? model.contextWindow ?? ''))
  const [out, setOut] = useState(String(override?.maxOutputTokens ?? model.maxOutputTokens ?? ''))
  const [image, setImage] = useState(Boolean(override?.inputModalities?.includes('image') ?? model.inputModalities.includes('image')))
  const [reasoning, setReasoning] = useState(Boolean(override?.reasoning ?? model.reasoning))
  const save = () => run(() => callRpc(client, 'newapi.models.setMeta', {
    siteId,
    model: model.bareModel,
    meta: {
      contextWindow: Number(ctx) > 0 ? Number(ctx) : undefined,
      maxOutputTokens: Number(out) > 0 ? Number(out) : undefined,
      inputModalities: image ? ['text', 'image'] : ['text'],
      reasoning,
    },
  }), text(zh, '能力覆盖已保存，正在重新同步', 'Capability override saved; resyncing'))
  return <div className="newapi-inline" aria-label={text(zh, `${model.bareModel} 能力覆盖`, `${model.bareModel} capability override`)}>
    <Input aria-label={text(zh, '上下文窗口', 'Context window')} type="number" value={ctx} onChange={event => setCtx(event.target.value)} />
    <Input aria-label={text(zh, '最大输出', 'Max output')} type="number" value={out} onChange={event => setOut(event.target.value)} />
    <Checkbox checked={image} label={text(zh, '图像输入', 'Image input')} onChange={setImage} />
    <Checkbox checked={reasoning} label={text(zh, '推理', 'Reasoning')} onChange={setReasoning} />
    <Button size="sm" variant="outline" onClick={() => void save()}>{text(zh, '保存', 'Save')}</Button>
  </div>
}

export function apply(ctx: unknown): void {
  const client = ctx as Client
  const register = () => client.slots.inject('settings.section', () => [
    client.slots.register({
      name: 'settings.section',
      id: SECTION_ID,
      order: SECTION_ORDER,
      label: () => 'New API',
    }, () => <NewApiSettingsPage client={client} />),
    registerSettingsSectionIcon(ctx as Context, SECTION_ID, SECTION_ORDER, IconModelNetworkSettings),
  ])
  if (client.effect) client.effect(register)
  else register()
}
