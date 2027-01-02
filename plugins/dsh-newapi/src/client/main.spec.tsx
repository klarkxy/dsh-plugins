import { act, type ReactNode } from 'react'
import { change as changeValue } from '@dsh-test/react-events'
import { SlotCore, type StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'
import { OFFICIAL_THEME_TOKEN_NAMES } from '@klarkxy/dsh-plugin-kit/official-ui'
import { PLUGIN_PAGE_SETTINGS_SLOT, type PluginPageSettingsProps } from '@klarkxy/dsh-plugin-kit/client-utils'
import type { GroupTokenStatus, MergedModelCatalogItem, NewapiStateSnapshot, SiteStateSnapshot } from '../protocol.ts'
import {
  ALERT_PREVIEW, CHANGELOG_LIMIT, GROUP_MODEL_PREVIEW, IDLE_POLL_MS, MODEL_CATALOG_COLLAPSE_AFTER, MODEL_TAG_PREVIEW, PLUGIN_NAME, SYNC_POLL_MS,
  NewApiSettingsPage, apply, assertResultOk, compactTokens, draftInt, filterModels, fmtTime, localizeError, newapiScopedCss, relayOriginError, stableSnapshot, syncStatusLabel, tokenStatusLabel,
} from './main.tsx'
import { formatModelPriceTooltip } from '../pricing-format.ts'

function model(id: string, patch: Partial<MergedModelCatalogItem> = {}): MergedModelCatalogItem {
  return {
    siteId: 'lab', providerId: 'newapi-lab', bareModel: id, displayName: id,
    supportedEndpointTypes: ['openai'],
    groups: [
      { group: 'default', description: 'Default', groupRatio: 1, quotaType: 0, inputUsdPer1M: 1, outputUsdPer1M: 2, badgeLabel: 'default $1/$2' },
      { group: 'vip', description: '半价分组', groupRatio: 0.5, quotaType: 0, inputUsdPer1M: 0.5, outputUsdPer1M: 1, cacheReadUsdPer1M: 0.1, badgeLabel: 'vip · 0.5x · $0.50/$1.0' },
    ],
    contextWindow: 128000, maxOutputTokens: 8192, inputModalities: ['text'], toolCall: true,
    reasoning: id.includes('reason'), reasoningEfforts: [], metadataSource: 'default', ...patch,
  }
}

function site(patch: Partial<SiteStateSnapshot> = {}): SiteStateSnapshot {
  return {
    siteId: 'lab', siteName: '实验室', providerId: 'newapi-lab', baseUrl: 'http://127.0.0.1:13300',
    relayBaseUrl: 'https://relay.example.com', patMasked: 'nap_****abcd', userId: '7', enabled: true,
    groups: [{
      name: 'vip', description: '半价分组', ratio: 0.5, enabled: true,
      providerId: 'newapi-lab-vip', tokenStatus: 'invalid', lastError: 'key rejected',
    }],
    catalog: { siteId: 'lab', providerId: 'newapi-lab', usableGroups: [], models: [model('mock-gpt'), model('mock-reasoner')] },
    modelsDevCoverage: { totalChatModels: 2, matched: 0 },
    syncStatus: 'idle', noticeText: '维护窗口 02:00', usingOfflineSnapshot: true,
    lastSyncAt: Date.parse('2026-11-30T00:00:00Z'), lastError: 'upstream timeout',
    balance: { siteId: 'lab', username: 'ada', defaultGroup: 'vip', quota: 1, usedQuota: 0, quotaPerUnit: 1, displayInCurrency: true, balanceUsd: 1.5, usedUsd: 0, updatedAt: 0 },
    disabledModels: [], modelMeta: {}, ...patch,
  }
}

function snapshot(sites: SiteStateSnapshot[], patch: Partial<NewapiStateSnapshot> = {}): NewapiStateSnapshot {
  return { sites, activeAlerts: [], piAiAvailable: true, ...patch }
}

function visibleText(document: Document): string {
  const clone = document.body.cloneNode(true) as HTMLElement
  clone.querySelectorAll('style, script').forEach(node => node.remove())
  return clone.textContent ?? ''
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
      const found = [...dom.window.document.querySelectorAll('button')].find(item => item.textContent === label)
      if (!found) throw new Error(`missing button ${label}`)
      return found
    },
    async cleanup() {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    },
  }
}

function clientFor(locale: string, value: NewapiStateSnapshot) {
  const calls: Array<{ channel: string; endpoint: string; payload: unknown }> = []
  const client = {
    locale: { getSnapshot: () => ({ active: locale }) },
    connection: { rpc: { call: async (channel: string, endpoint: string, payload: unknown) => {
      calls.push({ channel, endpoint, payload })
      if (endpoint === 'newapi.state.get') return { ok: true, value }
      if (endpoint === 'newapi.changelog.list') return { ok: true, value: [{ id: 'c1', siteId: 'lab', siteName: '实验室', timestamp: Date.parse('2026-11-30T01:00:00Z'), kind: 'model_catalog_changed', severity: 'silent', summary: '新增 mock-gpt', details: {} }] }
      return { ok: true, value: {} }
    } } },
  }
  return { client, calls }
}

async function settle() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

interface Reply { ok: boolean; value?: unknown; error?: { message?: string } }

/** A client whose endpoints answer from handlers; an unlisted endpoint succeeds with `{}`. */
function rpcClient(locale: string, handlers: Record<string, (payload: unknown) => Reply | Promise<Reply>> = {}) {
  const calls: Array<{ endpoint: string; payload: unknown }> = []
  const client = {
    locale: { getSnapshot: () => ({ active: locale }) },
    connection: { rpc: { call: async (_channel: string, endpoint: string, payload: unknown) => {
      calls.push({ endpoint, payload })
      return handlers[endpoint]?.(payload) ?? { ok: true, value: {} }
    } } },
  }
  return { client, calls }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

/** Advance fake timers inside act, so React sees every state update the timers cause. */
async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

function alertText(document: Document): string {
  return [...document.querySelectorAll('[role="alert"]')].map(node => node.textContent ?? '').join('\n')
}

function successText(document: Document): string {
  return document.querySelector('.dsh-ui-banner--success')?.textContent ?? ''
}

function buttons(document: Document, label: string): HTMLButtonElement[] {
  return [...document.querySelectorAll('button')].filter(node => node.textContent === label) as HTMLButtonElement[]
}

describe('settings copy', () => {
  it('localizes sync and token status instead of showing the raw enum', () => {
    expect(syncStatusLabel(true, 'idle', 1)).toBe('已同步')
    expect(syncStatusLabel(true, 'idle')).toBe('尚未同步')
    expect(syncStatusLabel(true, 'syncing', 1)).toBe('同步中')
    expect(syncStatusLabel(true, 'error', 1)).toBe('同步失败')
    expect(syncStatusLabel(false, 'error', 1)).toBe('Sync failed')
    const statuses: GroupTokenStatus[] = ['ready', 'missing', 'invalid', 'unknown']
    expect(statuses.map(status => tokenStatusLabel(true, status))).toEqual(['可用', '未创建', '已失效', '未测试'])
    expect(statuses.map(status => tokenStatusLabel(false, status))).toEqual(['Ready', 'Not created', 'Failed', 'Untested'])
    for (const label of [...statuses.map(status => tokenStatusLabel(false, status)), syncStatusLabel(false, 'idle', 1)]) {
      expect(label).not.toMatch(/^(idle|syncing|error|ready|missing|invalid|unknown)$/)
    }
  })

  it('accepts the positive integers a number field can produce', () => {
    expect(draftInt('1e5')).toEqual({ ok: true, value: 100_000 })
    expect(draftInt('100000')).toEqual({ ok: true, value: 100_000 })
    expect(draftInt('0')).toEqual({ ok: true })
    expect(draftInt('')).toEqual({ ok: true })
    expect(draftInt('1.5').ok).toBe(false)
    expect(draftInt('-1').ok).toBe(false)
    expect(draftInt('Infinity').ok).toBe(false)
  })

  it('formats token counts compactly', () => {
    expect(compactTokens(undefined)).toBe('—')
    expect(compactTokens(0)).toBe('—')
    expect(compactTokens(999)).toBe('999')
    expect(compactTokens(64_000)).toBe('64K')
    expect(compactTokens(200_000)).toBe('200K')
    expect(compactTokens(999_949)).toBe('999.9K')
    expect(compactTokens(999_950)).toBe('1M')
    expect(compactTokens(999_999)).toBe('1M')
    expect(compactTokens(1_048_576)).toBe('1M')
    expect(compactTokens(1_050_000)).toBe('1.1M')
  })

  it('filters models by bare id or display name', () => {
    const models = [model('mock-gpt', { displayName: 'GPT' }), model('mock-reasoner')]
    expect(filterModels(models, '  REASON ')).toEqual([models[1]])
    expect(filterModels(models, 'gpt')).toEqual([models[0]])
    expect(filterModels(models, '')).toEqual(models)
  })

  it('colors the settings sheet only with official host tokens', () => {
    const tokens = [...newapiScopedCss.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map(match => match[1])
    expect(tokens.length).toBeGreaterThan(0)
    for (const token of tokens) expect(OFFICIAL_THEME_TOKEN_NAMES).toContain(token)
    expect(newapiScopedCss).not.toMatch(/var\(\s*--[a-z0-9-]+\s*,\s*(#|rgb|hsl|\d)/i)
    expect(newapiScopedCss).not.toContain('width: 88px')
    expect(newapiScopedCss).toContain("@supports (content-visibility: hidden)")
    expect(newapiScopedCss.indexOf('.newapi-check {')).toBeLessThan(newapiScopedCss.indexOf('.newapi-check.newapi-model-check'))
    expect(newapiScopedCss).toContain('.newapi-check.newapi-model-check:focus-within span')
    expect(newapiScopedCss).toContain('.newapi-group-card')
    expect(newapiScopedCss).toContain('.newapi-group-models')
    expect(newapiScopedCss).toContain('.newapi-check.newapi-group-check span')
  })

  it('maps the host\'s own failure strings and leaves anything else alone', () => {
    expect(localizeError(true, 'site disabled')).toBe('站点已停用，请先启用站点。')
    expect(localizeError(false, 'site disabled')).toBe('The site is disabled; enable it first.')
    expect(localizeError(false, 'site not found: lab')).toBe('The site no longer exists.')
    expect(localizeError(true, 'group is not available: vip')).toBe('分组「vip」在站点上已不可用。')
    expect(localizeError(true, 'upstream said no')).toBe('upstream said no')
    expect(assertResultOk({ ok: true })).toBeUndefined()
    expect(() => assertResultOk({ ok: false, error: 'HTTP 401' })).toThrow('HTTP 401')
    expect(() => assertResultOk({ ok: false })).toThrow('Request failed')
  })

  it('validates the relay origin inline', () => {
    expect(relayOriginError('', true)).toBeUndefined()
    expect(relayOriginError('https://relay.example.com', true)).toBeUndefined()
    expect(relayOriginError('relay.example.com', true)).toContain('http(s)')
    expect(relayOriginError('ftp://relay.example.com', false)).toContain('http and https')
    expect(relayOriginError('https://relay.example.com/v1', true)).toContain('origin')
    expect(relayOriginError('https://user@relay.example.com', false)).toContain('origin')
  })

  it('keeps the previous objects when a poll changed nothing', () => {
    const before = snapshot([site(), site({ siteId: 'other', siteName: 'Other' })])
    expect(stableSnapshot(before, JSON.parse(JSON.stringify(before)) as NewapiStateSnapshot)).toBe(before)
    const next = stableSnapshot(before, snapshot([site({ lastSyncAt: 2 }), site({ siteId: 'other', siteName: 'Other' })]))
    expect(next).not.toBe(before)
    expect(next.sites[0]).not.toBe(before.sites[0])
    expect(next.sites[1]).toBe(before.sites[1])
  })
})

describe('New API settings page', () => {
  /** The host half apply() sees: a real SlotCore ledger behind the slot
   * service, and an effect that keeps each disposer for unload. */
  function mountApply() {
    const core = new SlotCore()
    const injected: string[] = []
    const registrations: Array<{ spec: Record<string, unknown>; render: unknown }> = []
    const disposers: Array<(() => void) | void> = []
    const ctx = {
      effect(run: () => (() => void) | void) {
        const dispose = run()
        disposers.push(dispose)
        return dispose
      },
      slots: {
        inject(key: string, callback: () => unknown) {
          injected.push(key)
          if (!core.specDynamic(key)) return () => {}
          const dispose = callback()
          return () => { if (typeof dispose === 'function') dispose() }
        },
        register(spec: Record<string, unknown>, render: unknown) {
          registrations.push({ spec, render })
          return core.register(spec as never, render as never)
        },
      },
    }
    return { core, injected, registrations, ctx, unload() { for (const dispose of [...disposers].reverse()) dispose?.() } }
  }

  it('registers its settings on its own Plugins page and nowhere else', () => {
    const mounted = mountApply()
    const host = mounted.core.register({ name: 'root', children: { [PLUGIN_PAGE_SETTINGS_SLOT]: { kind: 'list', scope: 'root' } } }, () => null)
    apply(mounted.ctx as never)
    // One settings entry on the Plugins page seat, plus the non-chat media views.
    expect(mounted.injected).toEqual([PLUGIN_PAGE_SETTINGS_SLOT, 'tool.call.toolview', 'conversation.chat.commandview'])
    const entries: readonly StoredEntry[] = mounted.core.entriesOfSlot(PLUGIN_PAGE_SETTINGS_SLOT)
    expect(entries.map(entry => entry.options.id)).toEqual([PLUGIN_NAME])
    // Nothing in the host's Settings list.
    for (const seat of ['settings.section', 'settings.general.item', 'settings.models.footer', 'settings.section.icon']) {
      expect(mounted.injected).not.toContain(seat)
      expect(mounted.registrations.some(entry => entry.spec.name === seat)).toBe(false)
    }
    const render = entries[0]!.component as (props: PluginPageSettingsProps) => unknown
    // Another bundle's page, a row page and a switched-off bundle render nothing.
    expect(render({ subject: { kind: 'bundle', pkg: { name: '@klarkxy/dsh-other', enabled: true } } })).toBeNull()
    expect(render({ subject: { kind: 'row', pkg: { name: PLUGIN_NAME } } })).toBeNull()
    expect(render({ subject: { kind: 'bundle', pkg: { name: PLUGIN_NAME, enabled: false } } })).toBeNull()
    // The host composes the entry's props; the plugin reads nothing from them.
    const own = render({ subject: { kind: 'bundle', pkg: { name: PLUGIN_NAME, enabled: true } } }) as { type: (props: PluginPageSettingsProps) => { type: unknown; props: { client: unknown } }; props: PluginPageSettingsProps }
    expect(own).not.toBeNull()
    // The entry is the plugin's own settings page, handed the plugin's client.
    const page = own.type(own.props)
    expect(page.type).toBe(NewApiSettingsPage)
    expect(page.props.client).toBe(mounted.ctx)
    // Unloading the plugin leaves no entry behind.
    mounted.unload()
    expect(mounted.core.entriesOfSlot(PLUGIN_PAGE_SETTINGS_SLOT)).toEqual([])
    host()
  })

  it('groups a site into labeled sections and asks before remove', async () => {
    const { client, calls } = clientFor('zh-CN', snapshot([site()]))
    const { dom, render, button, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      const body = visibleText(dom.window.document)
      const root = dom.window.document.querySelector('[data-testid="newapi-settings"]')!
      // The host owns the page title; the entry is a plain panel with no heading of its own.
      expect(root.tagName).toBe('DIV')
      expect(root.className).toBe('dsh-newapi-root dsh-ui-panel')
      expect(root.getAttribute('aria-label')).toBeNull()
      expect(root.querySelector('h2')).toBeNull()
      expect(body).not.toContain('New API 网关')
      expect(body).toContain('已同步')
      expect(body).toContain('使用缓存')
      expect(body).toContain('$1.50')
      expect(body).toContain('已失效')
      expect(body).toContain('倍率 ×0.5')
      expect(body).not.toMatch(/\b(idle|syncing|invalid|cached)\b/)
      const glance = dom.window.document.querySelector('[data-section="glance"]')!
      expect(glance.textContent).toContain('余额')
      expect(glance.textContent).toContain('最近同步')
      expect(glance.textContent).not.toContain('站点地址')
      expect(glance.textContent).not.toContain('状态')
      const details = dom.window.document.querySelector('[data-testid="newapi-site-details-lab"]')!
      const notice = dom.window.document.querySelector('[data-testid="newapi-notice-lab"]')!
      const account = dom.window.document.querySelector('[data-section="account"]')!
      const remove = dom.window.document.querySelector('[data-section="remove"]')!
      for (const fold of [details, notice, account, remove]) {
        expect(fold.querySelector('[aria-expanded="false"]')).not.toBeNull()
        expect(fold.querySelector('.newapi-disclosure-body')?.getAttribute('hidden')).toBe('until-found')
      }
      expect(account.textContent).not.toContain('移除站点')
      expect(dom.window.document.querySelector('.newapi-group-name')?.getAttribute('title')).toBe('vip')
      const vipGroup = dom.window.document.querySelector('[data-group="vip"]')!
      expect(vipGroup.querySelector('.newapi-group-head')).toBeNull()
      expect(vipGroup.querySelector('.newapi-group-toolbar')).not.toBeNull()
      expect(vipGroup.textContent).toContain('mock-gpt')
      expect(vipGroup.textContent).toContain('mock-reasoner')
      expect(vipGroup.textContent).toContain('输入 $0.5 / 1M')
      expect(vipGroup.textContent).toContain('输出 $1.0 / 1M')
      expect(vipGroup.textContent).toContain('缓存读取 $0.1 / 1M')
      const gptRow = dom.window.document.querySelector('[data-model="mock-gpt"]')!
      expect(gptRow.querySelector('.newapi-caps')).toBeNull()
      expect(gptRow.querySelector('.newapi-model-name')?.getAttribute('title')).toBe('mock-gpt')
      expect(gptRow.textContent).toContain('上下文 128K · 输出 8.2K')
      for (const section of ['overview', 'groups', 'models', 'account', 'remove']) {
        expect(dom.window.document.querySelector(`[data-section="${section}"]`)).not.toBeNull()
      }
      await act(async () => button('站点详情').click())
      expect(details.textContent).toContain('站点地址')
      const noticeBody = notice.querySelector('.newapi-disclosure-body')!
      await act(async () => { noticeBody.dispatchEvent(new dom.window.Event('beforematch')) })
      expect(noticeBody.hasAttribute('hidden')).toBe(false)
      expect(notice.querySelector('[aria-expanded="true"]')).not.toBeNull()
      expect(notice.textContent).toContain('维护窗口 02:00')
      await act(async () => button('账号维护').click())
      expect(account.textContent).toContain('站点别名')
      expect(account.textContent).toContain('更换访问令牌')
      expect(account.textContent).toContain('同步')

      const removesBefore = () => calls.filter(call => call.endpoint === 'newapi.site.remove')
      await act(async () => button('移除站点').click())
      expect(removesBefore()).toEqual([])
      const danger = remove.querySelector('.newapi-remove') as HTMLButtonElement
      await act(async () => danger.click())
      expect(removesBefore()).toEqual([])
      expect(remove.textContent).toContain('确认移除「实验室」')
      expect(dom.window.document.activeElement).toBe(button('取消'))
      await act(async () => button('移除站点').click())
      await act(async () => button('移除站点').click())
      expect(remove.textContent).not.toContain('确认移除')
      const again = remove.querySelector('.newapi-remove') as HTMLButtonElement
      await act(async () => again.click())
      expect(remove.textContent).toContain('确认移除「实验室」')
      await act(async () => button('确认移除').click())
      await settle()
      expect(removesBefore()).toEqual([{ channel: '/dsh-newapi', endpoint: 'newapi.site.remove', payload: { siteId: 'lab' } }])
    } finally { await cleanup() }
  })

  it('searches a long catalog without dropping capability controls, and can collapse it', async () => {
    const models = Array.from({ length: MODEL_CATALOG_COLLAPSE_AFTER + 1 }, (_, index) => model(`model-${index + 1}`))
    const { client } = clientFor('zh-CN', snapshot([site({ catalog: { siteId: 'lab', providerId: 'newapi-lab', usableGroups: [], models }, noticeText: undefined, usingOfflineSnapshot: false })]))
    const { dom, render, button, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      expect(dom.window.document.querySelector('[data-model="model-1"]')).toBeNull()
      expect(dom.window.document.body.textContent).toContain(`展开目录（${models.length}）`)
      const filter = dom.window.document.querySelector<HTMLInputElement>('[data-testid="newapi-model-filter-lab"] input')!
      await act(async () => changeValue(filter, { target: { value: 'model-9' } } as never))
      const match = dom.window.document.querySelector('[data-model="model-9"]')
      expect(match).not.toBeNull()
      expect(match?.querySelector('.newapi-caps')).toBeNull()
      await act(async () => {
        const toggle = [...match!.querySelectorAll('button')].find(item => item.textContent === '能力覆盖')
        toggle?.click()
      })
      expect(match?.querySelector('.newapi-caps')).not.toBeNull()
      expect(match?.textContent).toContain('上下文窗口')
      expect(match?.textContent).toContain('保存能力')
      expect(dom.window.document.querySelector('[data-model="model-1"]')).toBeNull()
      await act(async () => changeValue(filter, { target: { value: '' } } as never))
      await act(async () => button(`展开目录（${models.length}）`).click())
      expect(dom.window.document.querySelector('[data-model="model-1"]')).not.toBeNull()
      await act(async () => button('收起目录').click())
      expect(dom.window.document.querySelector('[data-model="model-1"]')).toBeNull()
    } finally { await cleanup() }
  })

  it('shows the remaining models after a collapsed catalog shrinks to the threshold', async () => {
    const long = Array.from({ length: MODEL_CATALOG_COLLAPSE_AFTER + 1 }, (_, index) => model(`model-${index + 1}`))
    let models = long
    const client = {
      locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
      connection: { rpc: { call: async (_channel: string, endpoint: string) => {
        if (endpoint === 'newapi.site.sync') models = long.slice(0, MODEL_CATALOG_COLLAPSE_AFTER)
        if (endpoint === 'newapi.state.get') {
          return { ok: true, value: snapshot([site({
            catalog: { siteId: 'lab', providerId: 'newapi-lab', usableGroups: [], models },
            noticeText: undefined, usingOfflineSnapshot: false,
          })]) }
        }
        return { ok: true, value: [] }
      } } },
    }
    const { dom, render, button, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      expect(dom.window.document.querySelector('[data-model="model-1"]')).toBeNull()
      await act(async () => button(`展开目录（${long.length}）`).click())
      await act(async () => button('收起目录').click())
      expect(dom.window.document.querySelector('[data-model="model-1"]')).toBeNull()
      await act(async () => button('账号维护').click())
      await act(async () => button('同步').click())
      await settle()
      await settle()
      expect(dom.window.document.querySelector('[data-model="model-1"]')).not.toBeNull()
      expect(dom.window.document.body.textContent).not.toContain('展开目录')
    } finally { await cleanup() }
  })

  it('opens capability fields from the model values at that moment', async () => {
    let contextWindow = 1000
    const client = {
      locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
      connection: { rpc: { call: async (_channel: string, endpoint: string) => {
        if (endpoint === 'newapi.site.sync') contextWindow = 4096
        if (endpoint === 'newapi.state.get') {
          return { ok: true, value: snapshot([site({
            catalog: { siteId: 'lab', providerId: 'newapi-lab', usableGroups: [], models: [model('mock-gpt', { contextWindow })] },
            noticeText: undefined, usingOfflineSnapshot: false,
          })]) }
        }
        return { ok: true, value: [] }
      } } },
    }
    const { dom, render, button, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      await act(async () => button('账号维护').click())
      await act(async () => button('同步').click())
      await settle()
      await settle()
      const row = dom.window.document.querySelector('[data-model="mock-gpt"]')!
      expect(row.querySelector('.newapi-caps')).toBeNull()
      await act(async () => {
        const toggle = [...row.querySelectorAll('button')].find(item => item.textContent === '能力覆盖')
        toggle?.click()
      })
      expect(row.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('4096')
    } finally { await cleanup() }
  })

  it('keeps the add form short and explains the token', async () => {
    const { client } = clientFor('en-US', snapshot([]))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      const form = dom.window.document.querySelector('[data-testid="newapi-add-form"]')
      expect(form?.textContent).toContain('Starts with nap_')
      expect(form?.textContent).toContain('api_key:read')
      expect(form?.textContent).toContain('api_key:reveal')
      expect(form?.textContent).toContain('api_key:write')
      expect(form?.textContent).toContain('profile:read')
      expect(form?.textContent).toContain('View full key')
      expect(form?.querySelector('[data-testid="newapi-scope-guide"]')?.textContent).toContain('Leave every other permission unticked')
      expect(form?.textContent).not.toContain('usage:read')
      expect(form?.querySelector('input[placeholder="http://127.0.0.1:13300"]')).not.toBeNull()
      expect(form?.querySelector('input[placeholder="nap_…"]')).not.toBeNull()
      expect(dom.window.document.querySelector('[data-section="remove"]')).toBeNull()
    } finally { await cleanup() }
  })

  it('names the missing permission and points at token replacement', async () => {
    const access = { scopes: { 'profile:read': { grant: 'granted' as const, at: 1 }, 'api_key:write': { grant: 'denied' as const, at: 2 } } }
    const { client } = clientFor('zh-CN', snapshot([site({ access, lastError: '访问令牌缺少 API 密钥「编辑」权限' })]))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      const banner = dom.window.document.querySelector('[data-testid="newapi-access-banner"]')
      expect(banner?.textContent).toContain('访问令牌权限不足')
      expect(banner?.textContent).toContain('API 密钥「编辑」')
      expect(banner?.textContent).toContain('账号维护')
      expect(visibleText(dom.window.document)).toContain('缺少 1 项权限')
      // The raw sync error repeats the banner, so only the banner is shown.
      expect(visibleText(dom.window.document).match(/缺少 API 密钥/g)).toBeNull()
      expect(dom.window.document.querySelector('[data-section="account"] [data-testid="newapi-scope-guide"]')).not.toBeNull()
    } finally { await cleanup() }
  })

  it('refreshes the site card to show the access banner when an action fails', async () => {
    let denied = false
    const client = {
      locale: { getSnapshot: () => ({ active: 'zh-CN' }) },
      connection: { rpc: { call: async (_channel: string, endpoint: string) => {
        if (endpoint === 'newapi.groups.setEnabled') {
          denied = true
          return { ok: false, error: { message: '访问令牌缺少 API 密钥「编辑」权限（api_key:write）' } }
        }
        if (endpoint === 'newapi.state.get') {
          return { ok: true, value: snapshot([site({
            access: denied ? { scopes: { 'api_key:write': { grant: 'denied', at: 1 } } } : undefined,
            lastError: undefined,
          })]) }
        }
        return { ok: true, value: [] }
      } } },
    }
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      expect(dom.window.document.querySelector('[data-testid="newapi-access-banner"]')).toBeNull()
      const checkbox = dom.window.document.querySelector('[data-section="groups"] input[type="checkbox"], [data-section="groups"] [role="checkbox"]') as HTMLElement | null
      await act(async () => { checkbox?.click() })
      await settle()
      await settle()
      const alerts = [...dom.window.document.querySelectorAll('[role="alert"]')]
      expect(alerts.some(node => node.textContent?.includes('操作失败'))).toBe(true)
      expect(dom.window.document.querySelector('[data-testid="newapi-access-banner"]')?.textContent).toContain('API 密钥「编辑」')
    } finally { await cleanup() }
  })

  it('renders English section labels for an error status', async () => {
    const { client } = clientFor('en', snapshot([site({ syncStatus: 'error', usingOfflineSnapshot: false, siteName: 'Lab' })]))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      const body = visibleText(dom.window.document)
      expect(body).toContain('Sync failed')
      expect(body).toContain('Groups and providers')
      expect(body).toContain('Model catalog')
      expect(body).toContain('Account')
      expect(dom.window.document.querySelector('[data-model="mock-gpt"] .newapi-caps')).toBeNull()
      await act(async () => {
        const toggle = [...dom.window.document.querySelectorAll('[data-model="mock-gpt"] button')].find(item => item.textContent === 'Capabilities')
        toggle?.click()
      })
      expect(body).not.toContain('Context window')
      expect(dom.window.document.body.textContent).toContain('Context window')
      const account = dom.window.document.querySelector('[data-section="account"]')!
      expect(account.querySelector('[aria-expanded="false"]')).not.toBeNull()
      expect(account.querySelector('.newapi-disclosure-body')?.getAttribute('hidden')).toBe('until-found')
      expect(account.querySelector('input[placeholder="e.g. Company gateway"]')).not.toBeNull()
      expect(body).toContain('Remove site')
      expect(body).not.toMatch(/\b(idle|syncing|error|invalid)\b/)
    } finally { await cleanup() }
  })

  it('exposes status/alert roles on SiteCard banners and links invalid CapabilityEditor inputs to inline errors', async () => {
    const { client } = clientFor('en', snapshot(
      [site({ lastError: 'Upstream gateway timeout' })],
      { activeAlerts: [{ id: 'a1', siteId: 'lab', at: 1, kind: 'model_added', severity: 'info', summary: 'Added gpt-5' } as never] },
    ))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      const infoBanner = dom.window.document.querySelector('.dsh-ui-banner--info')
      expect(infoBanner?.getAttribute('role')).toBe('status')
      const dangerBanner = dom.window.document.querySelector('.dsh-ui-banner--danger')
      expect(dangerBanner?.getAttribute('role')).toBe('alert')
      expect(dangerBanner?.getAttribute('aria-live')).toBeNull()
      expect(dangerBanner?.textContent).toContain('Upstream gateway timeout')

      await act(async () => {
        const toggle = [...dom.window.document.querySelectorAll('[data-model="mock-gpt"] button')].find(item => item.textContent === 'Capabilities')
        toggle?.click()
      })
      const caps = dom.window.document.querySelector('[data-model="mock-gpt"] .newapi-caps')!
      const inputs = [...caps.querySelectorAll<HTMLInputElement>('input[type="number"]')]
      expect(inputs).toHaveLength(2)
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
        setter.call(inputs[0], '-5')
        inputs[0].dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        inputs[0].dispatchEvent(new dom.window.Event('change', { bubbles: true }))
      })
      expect(inputs[0].getAttribute('aria-invalid')).toBe('true')
      const errorId = inputs[0].getAttribute('aria-describedby')
      expect(errorId).toBeTruthy()
      const errorEl = dom.window.document.getElementById(errorId!)
      expect(errorEl?.textContent).toContain('Enter a non-negative whole number')
      expect(errorEl?.getAttribute('role')).toBeNull()
      expect(inputs[1].getAttribute('aria-invalid')).toBeNull()
    } finally { await cleanup() }
  })

  it('previews up to three group tags per model and expands the rest on demand', async () => {
    const groups = Array.from({ length: MODEL_TAG_PREVIEW + 2 }, (_, index) => ({
      group: `g${index + 1}`,
      description: `Group ${index + 1}`,
      groupRatio: 1,
      quotaType: 0 as const,
      badgeLabel: `group-${index + 1} $1/$2`,
    }))
    const { client } = clientFor('zh-CN', snapshot([site({
      catalog: { siteId: 'lab', providerId: 'newapi-lab', usableGroups: [], models: [model('very-long-model-name-with-many-groups', { groups })] },
      disabledModels: ['very-long-model-name-with-many-groups'],
      modelMeta: { 'very-long-model-name-with-many-groups': { reasoning: true } },
    })]))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      const row = dom.window.document.querySelector('[data-model="very-long-model-name-with-many-groups"]')!
      expect(row.getAttribute('data-disabled')).toBe('true')
      expect(row.querySelector('.newapi-model-name')?.getAttribute('title')).toBe('very-long-model-name-with-many-groups')
      expect(row.textContent).toContain('已覆盖')
      expect(row.querySelectorAll('.newapi-tags .dsh-stub-tag').length).toBe(MODEL_TAG_PREVIEW)
      const toggle = row.querySelector<HTMLButtonElement>('.newapi-tags-more')!
      expect(toggle.textContent).toBe('+2')
      expect(toggle.getAttribute('aria-expanded')).toBe('false')
      await act(async () => toggle.click())
      expect(row.querySelectorAll('.newapi-tags .dsh-stub-tag').length).toBe(groups.length)
      expect(toggle.textContent).toBe('收起')
      expect(toggle.getAttribute('aria-expanded')).toBe('true')
      await act(async () => toggle.click())
      expect(row.querySelectorAll('.newapi-tags .dsh-stub-tag').length).toBe(MODEL_TAG_PREVIEW)
    } finally { await cleanup() }
  })

  it('shows expression pricing states instead of invented prices in group tooltips', async () => {
    const fixedExpr = model('expr-fixed', {
      groups: [{ group: 'vip', description: 'VIP', groupRatio: 0.1, quotaType: 0, billingMode: 'tiered_expr', expressionState: 'fixed', inputUsdPer1M: 0.2, outputUsdPer1M: 1, badgeLabel: 'vip · 0.1x · $0.2/$1.0' }],
    })
    const dynamicExpr = model('expr-dynamic', {
      groups: [{ group: 'vip', description: 'VIP', groupRatio: 0.1, quotaType: 0, billingMode: 'tiered_expr', expressionState: 'dynamic', badgeLabel: 'vip · 0.1x · 动态计价' }],
    })
    const redactedExpr = model('expr-redacted', {
      groups: [{ group: 'vip', description: 'VIP', groupRatio: 0.1, quotaType: 0, billingMode: 'tiered_expr', expressionState: 'unavailable', badgeLabel: 'vip · 0.1x · 未公开计价' }],
    })
    const { client } = clientFor('zh-CN', snapshot([site({
      groups: [{ name: 'vip', description: 'VIP', ratio: 0.1, enabled: true, providerId: 'newapi-lab-vip', tokenStatus: 'ready' }],
      catalog: { siteId: 'lab', providerId: 'newapi-lab', usableGroups: [], models: [fixedExpr, dynamicExpr, redactedExpr] },
    })]))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      const vip = dom.window.document.querySelector('[data-group="vip"]')!
      expect(vip.querySelectorAll('.newapi-group-model').length).toBe(3)
      // Hover copy comes from the shared formatter; jsdom does not render the portal.
      expect(formatModelPriceTooltip(true, fixedExpr, fixedExpr.groups[0])).toContain('输入 $0.2 / 1M')
      expect(formatModelPriceTooltip(true, fixedExpr, fixedExpr.groups[0])).toContain('表达式计价')
      expect(formatModelPriceTooltip(true, dynamicExpr, dynamicExpr.groups[0])).toContain('动态计价')
      expect(formatModelPriceTooltip(true, redactedExpr, redactedExpr.groups[0])).toContain('未公开')
      // The model list badges carry the explicit states instead of a bogus $7.50.
      const modelRows = [...dom.window.document.querySelectorAll('.newapi-model-row')]
      const badges = modelRows.map(row => row.querySelector('.newapi-tags')?.textContent ?? '').join('\n')
      expect(badges).toContain('动态计价')
      expect(badges).toContain('未公开计价')
      expect(badges).toContain('$0.2/$1.0')
    } finally { await cleanup() }
  })
  it('lists each group\'s models in the open page and folds a huge chip row', async () => {
    const extra = Array.from({ length: GROUP_MODEL_PREVIEW + 3 }, (_, index) => model(`gpt-extra-${index + 1}`, {
      displayName: `GPT Extra ${index + 1}`,
      groups: [{ group: 'vip', description: '半价分组', groupRatio: 0.5, quotaType: 0, inputUsdPer1M: 0.5, outputUsdPer1M: 1, badgeLabel: 'vip · 0.5x · $0.50/$1.0' }],
    }))
    const freeModel = model('gpt-6-sol', {
      displayName: 'GPT-6 Sol',
      groups: [{ group: 'free', description: '免费 ultrafast', groupRatio: 0, quotaType: 0, inputUsdPer1M: 0, outputUsdPer1M: 0, badgeLabel: 'free · 0x · 免费' }],
    })
    const unknownModel = model('dynamic-only', {
      groups: [{ group: 'free', description: '免费 ultrafast', groupRatio: 1, quotaType: 0, badgeLabel: 'free' }],
    })
    const { client } = clientFor('zh-CN', snapshot([site({
      groups: [
        { name: 'vip', description: '半价分组', ratio: 0.5, enabled: true, providerId: 'newapi-lab-vip', tokenStatus: 'ready' },
        { name: 'free', description: '免费 ultrafast', ratio: 0, enabled: true, providerId: 'newapi-lab-free', tokenStatus: 'missing' },
      ],
      catalog: {
        siteId: 'lab', providerId: 'newapi-lab', usableGroups: [],
        models: [model('mock-gpt'), model('mock-reasoner'), ...extra, freeModel, unknownModel],
      },
    })]))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      const vip = dom.window.document.querySelector('[data-group="vip"]')!
      expect(vip.querySelector('[data-testid="newapi-group-models-lab-vip"]')).not.toBeNull()
      expect(vip.textContent).toContain('GPT Extra 1')
      expect(vip.textContent).toContain(`还有 ${extra.length + 2 - GROUP_MODEL_PREVIEW} 个`)
      expect(vip.textContent).not.toContain(`GPT Extra ${GROUP_MODEL_PREVIEW + 1}`)
      const expand = [...vip.querySelectorAll('button')].find(item => item.textContent?.startsWith('还有'))!
      await act(async () => expand.click())
      expect(vip.textContent).toContain(`GPT Extra ${GROUP_MODEL_PREVIEW + 1}`)
      expect(expand.textContent).toBe('收起')
      const free = dom.window.document.querySelector('[data-group="free"]')!
      expect(free.textContent).toContain('GPT-6 Sol')
      expect(free.textContent).toContain('免费 · $0 / 1M')
      expect(free.textContent).toContain('dynamic-only')
      expect(free.textContent).toContain('暂无稳定标价')
    } finally { await cleanup() }
  })

  it('preserves unrelated saved overrides and skips no-op capability saves', async () => {
    const existing = { contextWindow: 128000, reasoningEfforts: ['low', 'high'] as const, toolCall: false }
    const { client, calls } = clientFor('zh-CN', snapshot([site({
      catalog: { siteId: 'lab', providerId: 'newapi-lab', usableGroups: [], models: [model('mock-gpt', { contextWindow: 128000, maxOutputTokens: 8192 })] },
      modelMeta: { 'mock-gpt': existing },
      noticeText: undefined, usingOfflineSnapshot: false,
    })]))
    const { dom, render, cleanup } = domFixture()
    try {
      await render(<NewApiSettingsPage client={client as never} />)
      await settle()
      await settle()
      const row = dom.window.document.querySelector('[data-model="mock-gpt"]')!
      await act(async () => {
        const toggle = [...row.querySelectorAll('button')].find(item => item.textContent === '能力覆盖')
        toggle?.click()
      })
      // Clicking save without changes must NOT wipe existing overrides.
      await act(async () => {
        const save = [...row.querySelectorAll('button')].find(item => item.textContent === '保存能力')
        save?.click()
      })
      await settle()
      expect(calls.filter(call => call.endpoint === 'newapi.models.setMeta')).toEqual([])
      // Changing only maxOutputTokens must preserve existing contextWindow, reasoningEfforts, and toolCall.
      const numberInputs = [...row.querySelectorAll<HTMLInputElement>('input[type="number"]')]
      await act(async () => changeValue(numberInputs[1]!, { target: { value: '16384' } } as never))
      await act(async () => {
        const save = [...row.querySelectorAll('button')].find(item => item.textContent === '保存能力')
        save?.click()
      })
      await settle()
      expect(calls.filter(call => call.endpoint === 'newapi.models.setMeta')).toEqual([{
        channel: '/dsh-newapi',
        endpoint: 'newapi.models.setMeta',
        payload: {
          siteId: 'lab',
          model: 'mock-gpt',
          meta: { contextWindow: 128000, maxOutputTokens: 16384, reasoningEfforts: ['low', 'high'], toolCall: false },
        },
      }])
    } finally { await cleanup() }
  })
})
