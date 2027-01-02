import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { NewApiRuntime, enabledBareModels } from './index.js'
import { SiteCatalogWatcher, diffSnapshots } from './host/watcher.js'
import { buildMergedCatalog, computeGroupPricing } from './host/sync-engine.js'
import { formatCompactUsd, formatModelPriceTooltip, isFreeGroupPricing, pickerPriceBadge } from './pricing-format.js'
import { normalizeSecretSegment } from './host/secrets.js'

function memoryCredentials() {
  const records = new Map<string, unknown>()
  return {
    async readRecord(key: string) { return records.get(String(key)) as never },
    async modifyRecord(key: string, mutate: (current: unknown) => Promise<unknown>) { const next = await mutate(records.get(String(key))); if (next) records.set(String(key), next); return next as never },
    async deleteRecord(key: string) { records.delete(String(key)) },
    async listRecords() { return [...records.keys()].map(key => ({ key, kind: 'grant' })) as never },
    async resolve() { return undefined }, async set() {}, async unset() {},
  }
}
function fakeCtx(credentials: unknown) { return { credentials, get() { return undefined }, logger: { warn() {} } } }
const options = { syncIntervalMinutes: 60, defaultContextWindow: 128000, defaultMaxOutputTokens: 8192 }
const row = { id: 'default', providerId: 'newapi-default', baseUrl: 'http://offline.test', userId: '1', enabled: true, disabledModels: [], modelMeta: {}, groupProviders: {}, createdAt: 1, updatedAt: 1 }

describe('runtime persisted state', () => {
  it('uses disabledModels as a deny-list', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
    const runtime = new NewApiRuntime(fakeCtx(memoryCredentials()) as never, options, dir)
    runtime.state.sites.push({ ...row } as never)
    await runtime.setModelEnabled('default', 'mock-gpt', false)
    expect(runtime.state.sites[0].disabledModels).toEqual(['mock-gpt'])
    expect(enabledBareModels(runtime.state.sites[0].disabledModels, [{ bareModel: 'mock-gpt' }, { bareModel: 'other' }] as never)).toEqual(['other'])
    const persisted = JSON.parse(await readFile(join(dir, 'sites.json'), 'utf8'))
    expect(persisted.sites[0].groupProviders).toEqual({})
    runtime.dispose()
  })

  it('restores a cached catalog offline before any network fetch', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
    await writeFile(join(dir, 'sites.json'), JSON.stringify({ version: 1, sites: [row] }))
    await new SiteCatalogWatcher(dir, 'default').commitAndDiff({
      siteId: 'default', siteName: 'offline', quotaPerUnit: 500000,
      payload: { noticeContent: 'cached notice', groups: [{ name: 'default', ratio: 1, description: 'Default' }], models: [{ model_name: 'mock-gpt', quota_type: 0, model_ratio: 1, completion_ratio: 1, model_price: 0, enable_groups: ['default'], supported_endpoint_types: ['openai'] }] },
      enabledModels: ['mock-gpt'],
    })
    const credentials = memoryCredentials()
    const first = new NewApiRuntime(fakeCtx(credentials) as never, options, dir)
    await first.secrets.writePat('default', 'nap_test_secret')
    const runtime = new NewApiRuntime(fakeCtx(credentials) as never, options, dir)
    await runtime.load()
    expect(runtime.catalogs.get('default')?.models.map(model => model.bareModel)).toEqual(['mock-gpt'])
    expect(runtime.snapshots.get('default')).toMatchObject({ usingOfflineSnapshot: true, online: false, noticeText: 'cached notice' })
    expect(runtime.snapshots.get('default')?.patMasked).toBe('nap_****cret')
    runtime.dispose()
  })

  it('falls back to hostname for a non-ASCII alias', () => {
    const runtime = new NewApiRuntime(fakeCtx(memoryCredentials()) as never, options, '/tmp/x')
    expect(runtime.generateSiteId('https://example.com', '1', '测试站')).toBe('example-com')
    runtime.dispose()
  })

  it('serializes concurrent state saves', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
    const runtime = new NewApiRuntime(fakeCtx(memoryCredentials()) as never, options, dir)
    runtime.state.sites.push({ ...row } as never)

    await Promise.all(Array.from({ length: 20 }, () => runtime.save()))
    const persisted = JSON.parse(await readFile(join(dir, 'sites.json'), 'utf8'))
    expect(persisted.version).toBe(1)
    expect(persisted.sites).toHaveLength(1)
    runtime.dispose()
  })

  it('clamps changelog limits instead of returning unbounded history', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
    const logDir = join(dir, 'sites', 'site')
    await mkdir(logDir, { recursive: true })
    const lines = Array.from({ length: 205 }, (_, index) => JSON.stringify({
      id: String(index), siteId: 'site', siteName: 'site', timestamp: index,
      kind: 'model_catalog_changed', severity: 'silent', summary: `event ${index}`, details: {},
    }))
    await writeFile(join(logDir, 'changelog.jsonl'), `${lines.join('\n')}\n`, 'utf8')
    const watcher = new SiteCatalogWatcher(dir, 'site')

    expect(await watcher.readRecentChangelog(0)).toHaveLength(1)
    expect(await watcher.readRecentChangelog(Number.NaN)).toHaveLength(50)
    expect(await watcher.readRecentChangelog(500)).toHaveLength(200)
  })

  it('keeps secret key digests while truncating long site ids', () => {
    expect(normalizeSecretSegment('site-a', 'pat')).toBe('pat-site-a-d74a1ffe00')
    const shared = 'a'.repeat(95)
    const first = normalizeSecretSegment(`${shared}1`, 'pat')
    const second = normalizeSecretSegment(`${shared}2`, 'pat')
    expect(first).not.toBe(second)
    expect(first.length).toBeLessThanOrEqual(80)
    expect(second.length).toBeLessThanOrEqual(80)
  })

  it('leaves missing model_ratio and model_price undefined instead of inventing $0', () => {
    const perCallMissing = computeGroupPricing({
      group: 'vip', description: 'VIP', groupRatio: 1,
      item: { model_name: 'call-undisclosed', quota_type: 1, enable_groups: ['vip'] } as never,
    })
    expect(perCallMissing.perCallUsd).toBeUndefined()
    expect(perCallMissing.badgeLabel).toBe('vip')
    expect(perCallMissing.badgeLabel).not.toContain('免费')
    expect(isFreeGroupPricing(perCallMissing)).toBe(false)
    expect(pickerPriceBadge(perCallMissing)).toBe('No fixed price')
    expect(formatModelPriceTooltip(true, { bareModel: 'call-undisclosed', displayName: 'call-undisclosed' } as never, perCallMissing)).toContain('暂无稳定按次标价')

    const perTokenMissing = computeGroupPricing({
      group: 'vip', description: 'VIP', groupRatio: 1,
      item: { model_name: 'token-undisclosed', quota_type: 0, enable_groups: ['vip'] } as never,
    })
    expect(perTokenMissing.inputUsdPer1M).toBeUndefined()
    expect(perTokenMissing.outputUsdPer1M).toBeUndefined()
    expect(perTokenMissing.badgeLabel).toBe('vip · 1x')
    expect(perTokenMissing.badgeLabel).not.toContain('免费')
    expect(isFreeGroupPricing(perTokenMissing)).toBe(false)
    expect(pickerPriceBadge(perTokenMissing)).toBe('No fixed price')
    expect(formatModelPriceTooltip(false, { bareModel: 'token-undisclosed', displayName: 'token-undisclosed' } as never, perTokenMissing)).toContain('No stable list price')

    const explicitZeroCall = computeGroupPricing({
      group: 'vip', description: 'VIP', groupRatio: 1,
      item: { model_name: 'call-zero', quota_type: 1, model_price: 0, enable_groups: ['vip'] } as never,
    })
    expect(explicitZeroCall.perCallUsd).toBe(0)
    expect(isFreeGroupPricing(explicitZeroCall)).toBe(true)
    expect(explicitZeroCall.badgeLabel).toContain('免费')
    expect(pickerPriceBadge(explicitZeroCall)).toBe('$0/call')

    const explicitZeroToken = computeGroupPricing({
      group: 'vip', description: 'VIP', groupRatio: 1,
      item: { model_name: 'token-zero', quota_type: 0, model_ratio: 0, enable_groups: ['vip'] } as never,
    })
    expect(explicitZeroToken.inputUsdPer1M).toBe(0)
    expect(explicitZeroToken.outputUsdPer1M).toBe(0)
    expect(isFreeGroupPricing(explicitZeroToken)).toBe(true)
    expect(explicitZeroToken.badgeLabel).toContain('免费')

    const groupRatioZero = computeGroupPricing({
      group: 'free', description: 'Free', groupRatio: 0,
      item: { model_name: 'ratio-free', quota_type: 0, model_ratio: 7.5, enable_groups: ['free'] } as never,
    })
    expect(groupRatioZero.inputUsdPer1M).toBe(0)
    expect(isFreeGroupPricing(groupRatioZero)).toBe(true)
    expect(groupRatioZero.badgeLabel).toContain('免费')

    const groupRatioZeroMissing = computeGroupPricing({
      group: 'free', description: 'Free', groupRatio: 0,
      item: { model_name: 'ratio-free-undisclosed', quota_type: 1, enable_groups: ['free'] } as never,
    })
    expect(groupRatioZeroMissing.perCallUsd).toBeUndefined()
    expect(isFreeGroupPricing(groupRatioZeroMissing)).toBe(true)
    expect(groupRatioZeroMissing.badgeLabel).toContain('免费')
  })

  it('keeps missing raw rates unknown through catalog merge', () => {
    const merged = buildMergedCatalog({
      siteId: 'site', providerId: 'newapi-site', userDefaultGroup: 'default', userGroups: null,
      pricing: {
        data: [
          { model_name: 'call-undisclosed', quota_type: 1, enable_groups: ['default'], supported_endpoint_types: ['openai'] },
          { model_name: 'token-undisclosed', quota_type: 0, enable_groups: ['default'], supported_endpoint_types: ['openai'] },
          { model_name: 'call-zero', quota_type: 1, model_price: 0, enable_groups: ['default'], supported_endpoint_types: ['openai'] },
          { model_name: 'token-zero', quota_type: 0, model_ratio: 0, enable_groups: ['default'], supported_endpoint_types: ['openai'] },
        ],
        group_ratio: { default: 1 }, usable_group: { default: 'Default' },
      } as never,
    })
    const byId = Object.fromEntries(merged.models.map(model => [model.bareModel, model.groups[0]]))
    expect(byId['call-undisclosed']).toMatchObject({ quotaType: 1 })
    expect(byId['call-undisclosed']?.perCallUsd).toBeUndefined()
    expect(isFreeGroupPricing(byId['call-undisclosed']!)).toBe(false)
    expect(pickerPriceBadge(byId['call-undisclosed']!)).toBe('No fixed price')
    expect(byId['token-undisclosed']?.inputUsdPer1M).toBeUndefined()
    expect(byId['token-undisclosed']?.outputUsdPer1M).toBeUndefined()
    expect(isFreeGroupPricing(byId['token-undisclosed']!)).toBe(false)
    expect(byId['call-zero']?.perCallUsd).toBe(0)
    expect(isFreeGroupPricing(byId['call-zero']!)).toBe(true)
    expect(byId['token-zero']?.inputUsdPer1M).toBe(0)
    expect(isFreeGroupPricing(byId['token-zero']!)).toBe(true)
  })

  it('formats a tiny positive per-call rate without collapsing it to $0', () => {
    expect(formatCompactUsd(0)).toBe('$0')
    expect(formatCompactUsd(0.00002)).toBe('$0.00002')
    const tiny = computeGroupPricing({
      group: 'micro', description: 'Micro', groupRatio: 0.001,
      item: { model_name: 'tiny-call', quota_type: 1, model_price: 0.02, enable_groups: ['micro'] } as never,
    })
    expect(tiny.perCallUsd).toBe(0.00002)
    expect(formatCompactUsd(tiny.perCallUsd!)).toBe('$0.00002')
    expect(pickerPriceBadge(tiny)).toBe('$0.00002/call')
    expect(pickerPriceBadge(tiny)).not.toBe('$0/call')
    expect(isFreeGroupPricing(tiny)).toBe(false)
    const zero = computeGroupPricing({
      group: 'micro', description: 'Micro', groupRatio: 1,
      item: { model_name: 'zero-call', quota_type: 1, model_price: 0, enable_groups: ['micro'] } as never,
    })
    expect(formatCompactUsd(zero.perCallUsd!)).toBe('$0')
    expect(pickerPriceBadge(zero)).toBe('$0/call')
  })

  it('does not re-zero missing snapshot rates when restoring a cached catalog', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
    await writeFile(join(dir, 'sites.json'), JSON.stringify({ version: 1, sites: [row] }))
    await new SiteCatalogWatcher(dir, 'default').commitAndDiff({
      siteId: 'default', siteName: 'offline', quotaPerUnit: 500000,
      payload: {
        noticeContent: 'cached notice',
        groups: [{ name: 'default', ratio: 1, description: 'Default' }],
        models: [
          { model_name: 'undisclosed-call', quota_type: 1, completion_ratio: 1, enable_groups: ['default'], supported_endpoint_types: ['openai'] },
          { model_name: 'undisclosed-token', quota_type: 0, completion_ratio: 1, enable_groups: ['default'], supported_endpoint_types: ['openai'] },
        ],
      },
      enabledModels: ['undisclosed-call', 'undisclosed-token'],
    })
    const credentials = memoryCredentials()
    const first = new NewApiRuntime(fakeCtx(credentials) as never, options, dir)
    await first.secrets.writePat('default', 'nap_test_secret')
    const runtime = new NewApiRuntime(fakeCtx(credentials) as never, options, dir)
    await runtime.load()
    const byId = Object.fromEntries((runtime.catalogs.get('default')?.models ?? []).map(model => [model.bareModel, model.groups[0]]))
    expect(byId['undisclosed-call']?.perCallUsd).toBeUndefined()
    expect(isFreeGroupPricing(byId['undisclosed-call']!)).toBe(false)
    expect(byId['undisclosed-token']?.inputUsdPer1M).toBeUndefined()
    expect(isFreeGroupPricing(byId['undisclosed-token']!)).toBe(false)
    runtime.dispose()
  })

  it('preserves explicit zero completion ratios and defaults only missing values', () => {
    const pricing = (completionRatio: number | undefined) => computeGroupPricing({
      group: 'default', description: 'Default', groupRatio: 1,
      item: { model_name: 'mock-gpt', quota_type: 0, model_ratio: 1, ...(completionRatio !== undefined ? { completion_ratio: completionRatio } : {}) } as never,
    })
    expect(pricing(0).outputUsdPer1M).toBe(0)
    expect(pricing(undefined).outputUsdPer1M).toBe(2)
  })

  it('treats zero completion ratio as a real watcher cost', () => {
    const model = (completion_ratio: number) => ({
      model_name: 'mock-gpt', quota_type: 0 as const, model_ratio: 1, completion_ratio, model_price: 0,
      enable_groups: ['default'], supported_endpoint_types: ['openai'],
    })
    const events = diffSnapshots(
      { noticeContent: '', groups: [], models: [model(0)] },
      { noticeContent: '', groups: [], models: [model(1)] },
      { siteId: 'site', siteName: 'site', enabledModels: ['mock-gpt'] },
    )
    expect(events.find(event => event.kind === 'pricing_changed')?.severity).toBe('active')
  })

  it('deduplicates pricing rows by trimmed bare model with the first row winning', () => {
    const pricingRow = (model_name: string, model_ratio: number) => ({
      model_name, quota_type: 0, model_ratio, completion_ratio: 1, model_price: 0,
      enable_groups: ['default'], supported_endpoint_types: ['openai'],
    })
    const merged = buildMergedCatalog({
      siteId: 'site', providerId: 'newapi-site', userDefaultGroup: 'default', userGroups: null,
      pricing: { data: [pricingRow(' mock-gpt ', 1), pricingRow('mock-gpt', 2)], group_ratio: { default: 1 }, usable_group: { default: 'Default' } } as never,
    })

    expect(merged.models).toHaveLength(1)
    expect(merged.models[0].bareModel).toBe('mock-gpt')
    expect(merged.models[0].groups[0].inputUsdPer1M).toBe(2)
  })

  it('prices tiered_expr models from billing_expr instead of the stale model_ratio', () => {
    // Zoo-style rows: model_ratio 37.5 is a legacy leftover; the expression is authoritative.
    const item = (model_name: string, billing_expr: string | undefined, extra: Record<string, unknown> = {}) => ({
      model_name, quota_type: 0, model_ratio: 37.5, completion_ratio: 1, model_price: 0,
      billing_mode: 'tiered_expr', ...(billing_expr !== undefined ? { billing_expr } : {}),
      enable_groups: ['opencode'], supported_endpoint_types: ['openai'], ...extra,
    })
    const merged = buildMergedCatalog({
      siteId: 'site', providerId: 'newapi-site', userDefaultGroup: 'opencode', userGroups: null,
      pricing: {
        data: [
          item('fixed-token', 'tier("base", p * 2 + c * 10 + cr * 0.2)'),
          item('fixed-per-call', 'tier("standard", fixed(0.02))'),
          item('constant-per-call', 'tier("per_call", 60000)'),
          item('dynamic-time', 'weekday("Asia/Shanghai") >= 1 ? tier("peak", p * 0.3 + c * 1.2) : tier("off_peak", p * 0.15 + c * 0.6)'),
          item('redacted', undefined, { billing_expr_redacted: true }),
          item('no-expr', undefined),
        ],
        group_ratio: { opencode: 0.1 }, usable_group: { opencode: 'OpenCode' },
      } as never,
    })
    const byId = Object.fromEntries(merged.models.map(model => [model.bareModel, model.groups[0]]))

    // Fixed token rates scale by the group ratio, not by the stale 37.5 ratio.
    expect(byId['fixed-token']).toMatchObject({
      billingMode: 'tiered_expr', expressionState: 'fixed', groupRatio: 0.1,
      inputUsdPer1M: 0.2, outputUsdPer1M: 1, cacheReadUsdPer1M: 0.02,
    })
    expect(byId['fixed-token']?.inputUsdPer1M).not.toBe(7.5)
    expect(pickerPriceBadge(byId['fixed-token']!)).toBe('$0.2/$1.0')
    expect(formatModelPriceTooltip(true, { bareModel: 'fixed-token', displayName: 'fixed-token' } as never, byId['fixed-token']!)).toContain('输入 $0.2 / 1M')
    expect(formatModelPriceTooltip(true, { bareModel: 'fixed-token', displayName: 'fixed-token' } as never, byId['fixed-token']!)).toContain('表达式计价')

    expect(byId['fixed-per-call']).toMatchObject({ billingMode: 'tiered_expr', expressionState: 'fixed', quotaType: 1, perCallUsd: 0.002 })
    expect(pickerPriceBadge(byId['fixed-per-call']!)).toBe('$0.002/call')
    expect(byId['constant-per-call']).toMatchObject({ billingMode: 'tiered_expr', expressionState: 'fixed', quotaType: 1, perCallUsd: 0.006 })

    // Dynamic and undisclosed expressions must never fall back to the legacy ratio price.
    for (const id of ['dynamic-time', 'redacted', 'no-expr']) {
      expect(byId[id]?.billingMode).toBe('tiered_expr')
      expect(byId[id]?.inputUsdPer1M).toBeUndefined()
      expect(byId[id]?.outputUsdPer1M).toBeUndefined()
      expect(isFreeGroupPricing(byId[id]!)).toBe(false)
    }
    expect(byId['dynamic-time']?.expressionState).toBe('dynamic')
    expect(byId['redacted']?.expressionState).toBe('unavailable')
    expect(byId['no-expr']?.expressionState).toBe('unavailable')
    expect(pickerPriceBadge(byId['dynamic-time']!)).toBe('Dynamic pricing')
    expect(pickerPriceBadge(byId['redacted']!)).toBe('No fixed price')
    expect(byId['dynamic-time']?.badgeLabel).toContain('动态计价')
    expect(byId['redacted']?.badgeLabel).toContain('未公开计价')
    expect(formatModelPriceTooltip(true, { bareModel: 'dynamic-time', displayName: 'dynamic-time' } as never, byId['dynamic-time']!)).toContain('动态计价')
    expect(formatModelPriceTooltip(false, { bareModel: 'redacted', displayName: 'redacted' } as never, byId['redacted']!)).toContain('did not disclose')
  })

  it('keeps legacy ratio pricing for rows without billing_mode', () => {
    const ratioRow = computeGroupPricing({
      group: 'default', description: 'Default', groupRatio: 0.5,
      item: { model_name: 'legacy', quota_type: 0, model_ratio: 1, completion_ratio: 2, enable_groups: ['default'] } as never,
    })
    expect(ratioRow).toMatchObject({ billingMode: 'ratio', inputUsdPer1M: 1, outputUsdPer1M: 2 })
    // An expression row with a zero group ratio stays free without parsing.
    const freeExpr = computeGroupPricing({
      group: 'free', description: 'Free', groupRatio: 0,
      item: { model_name: 'expr-free', quota_type: 0, billing_mode: 'tiered_expr', billing_expr: 'tier("base", p * 2 + c * 10)', enable_groups: ['free'] } as never,
    })
    expect(freeExpr).toMatchObject({ billingMode: 'tiered_expr', expressionState: 'fixed', inputUsdPer1M: 0, outputUsdPer1M: 0 })
    expect(isFreeGroupPricing(freeExpr)).toBe(true)
  })

  it('alerts on billing_expr changes and ignores inert ratio noise on expression rows', () => {
    const exprModel = (billing_expr: string, model_ratio = 37.5) => ({
      model_name: 'deepseek', quota_type: 0 as const, model_ratio, completion_ratio: 1, model_price: 0,
      billing_mode: 'tiered_expr' as const, billing_expr,
      enable_groups: ['default'], supported_endpoint_types: ['openai'],
    })
    const ctx = { siteId: 'site', siteName: 'site', enabledModels: ['deepseek'] }
    const base = exprModel('tier("base", p * 2 + c * 10)')
    // Legacy ratio field changed while the expression is identical: no alert.
    expect(diffSnapshots(
      { noticeContent: '', groups: [], models: [base] },
      { noticeContent: '', groups: [], models: [exprModel('tier("base", p * 2 + c * 10)', 50)] },
      ctx,
    )).toEqual([])
    // The expression itself changed: price move surfaces as pricing_changed.
    const raised = diffSnapshots(
      { noticeContent: '', groups: [], models: [base] },
      { noticeContent: '', groups: [], models: [exprModel('tier("base", p * 4 + c * 20)')] },
      ctx,
    )
    const event = raised.find(row => row.kind === 'pricing_changed')
    expect(event?.severity).toBe('active')
    expect(event?.summary).toContain('表达式计费')
    expect((event?.details as { new: { billing_expr: string } }).new.billing_expr).toContain('p * 4')
    // Disclosing a previously redacted expression also alerts.
    const redacted = diffSnapshots(
      { noticeContent: '', groups: [], models: [{ ...base, billing_expr: undefined }] },
      { noticeContent: '', groups: [], models: [base] },
      ctx,
    )
    expect(redacted.find(row => row.kind === 'pricing_changed')?.summary).toContain('表达式计费')
  })
  it('keeps expression pricing through the persisted snapshot and offline restore', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
    await writeFile(join(dir, 'sites.json'), JSON.stringify({ version: 1, sites: [row] }))
    await new SiteCatalogWatcher(dir, 'default').commitAndDiff({
      siteId: 'default', siteName: 'offline', quotaPerUnit: 500000,
      payload: {
        noticeContent: '',
        groups: [{ name: 'default', ratio: 0.1, description: 'Default' }],
        models: [
          { model_name: 'expr-fixed', quota_type: 0, model_ratio: 37.5, completion_ratio: 1, model_price: 0, billing_mode: 'tiered_expr', billing_expr: 'tier("base", p * 2 + c * 10)', enable_groups: ['default'], supported_endpoint_types: ['openai'] },
          { model_name: 'expr-redacted', quota_type: 0, model_ratio: 37.5, completion_ratio: 1, model_price: 0, billing_mode: 'tiered_expr', enable_groups: ['default'], supported_endpoint_types: ['openai'] },
        ],
      },
      enabledModels: ['expr-fixed', 'expr-redacted'],
    })
    const credentials = memoryCredentials()
    const first = new NewApiRuntime(fakeCtx(credentials) as never, options, dir)
    await first.secrets.writePat('default', 'nap_test_secret')
    const runtime = new NewApiRuntime(fakeCtx(credentials) as never, options, dir)
    await runtime.load()
    const byId = Object.fromEntries((runtime.catalogs.get('default')?.models ?? []).map(model => [model.bareModel, model.groups[0]]))
    expect(byId['expr-fixed']).toMatchObject({ billingMode: 'tiered_expr', expressionState: 'fixed', inputUsdPer1M: 0.2, outputUsdPer1M: 1 })
    expect(byId['expr-redacted']).toMatchObject({ billingMode: 'tiered_expr', expressionState: 'unavailable' })
    expect(byId['expr-redacted']?.inputUsdPer1M).toBeUndefined()
    runtime.dispose()
  })
  it('uses the models.dev display name and keeps the gateway id as bareModel', () => {
    const merged = buildMergedCatalog({
      siteId: 'site', providerId: 'newapi-site', userDefaultGroup: 'default', userGroups: null,
      pricing: {
        data: [{ model_name: 'gpt-6.2-sol', quota_type: 0, model_ratio: 7.5, completion_ratio: 2, model_price: 0, enable_groups: ['default'], supported_endpoint_types: ['openai'] }],
        group_ratio: { default: 0.3 }, usable_group: { default: 'Default' },
      } as never,
      modelsDev: {
        lookup: (name: string) => name === 'gpt-6.2-sol'
          ? { candidates: [name], inferredReasoningFromSuffix: false, entry: { matchedId: name, providerId: 'openai', displayName: 'GPT-6.2 Sol' } }
          : { candidates: [name], inferredReasoningFromSuffix: false },
      } as never,
    })
    expect(merged.models[0]).toMatchObject({
      bareModel: 'gpt-6.2-sol',
      displayName: 'GPT-6.2 Sol',
    })
    expect(merged.models[0]!.groups[0]).toMatchObject({
      groupRatio: 0.3,
      inputUsdPer1M: 4.5,
      outputUsdPer1M: 9,
    })
  })

  it('handles zero groupRatio, redacted expressions, tiny fees, and watcher unit/disclosure transitions consistently', () => {
    // 1. Zero groupRatio on dynamic/unavailable tiered_expr is consistently free across badge, picker, and tooltip.
    const freeDynamic = computeGroupPricing({
      group: 'free', description: 'Free', groupRatio: 0,
      item: { model_name: 'dyn-free', quota_type: 0, billing_mode: 'tiered_expr', billing_expr: 'len <= 1000 ? p * 2 : p * 4', enable_groups: ['free'] } as never,
    })
    expect(isFreeGroupPricing(freeDynamic)).toBe(true)
    expect(pickerPriceBadge(freeDynamic)).toBe('$0')
    expect(freeDynamic.badgeLabel).toContain('免费')
    expect(freeDynamic.badgeLabel).not.toContain('动态计价')
    expect(formatModelPriceTooltip(true, { bareModel: 'dyn-free', displayName: 'dyn-free' } as never, freeDynamic)).toContain('免费')

    // 2. Redacted expression with placeholder or non-string value always yields unavailable without throwing.
    const redactedPlaceholder = computeGroupPricing({
      group: 'default', description: 'Default', groupRatio: 1,
      item: { model_name: 'redacted-zero', quota_type: 0, billing_mode: 'tiered_expr', billing_expr_redacted: true, billing_expr: '0', enable_groups: ['default'] } as never,
    })
    expect(redactedPlaceholder.expressionState).toBe('unavailable')
    expect(isFreeGroupPricing(redactedPlaceholder)).toBe(false)
    const nonStringExpr = computeGroupPricing({
      group: 'default', description: 'Default', groupRatio: 1,
      item: { model_name: 'non-string', quota_type: 0, billing_mode: 'tiered_expr', billing_expr_redacted: true, billing_expr: 0, enable_groups: ['default'] } as never,
    })
    expect(nonStringExpr.expressionState).toBe('unavailable')

    // 3. Tiny positive discounted per-call fee does not round to 0 / free.
    const tinyExpr = computeGroupPricing({
      group: 'micro', description: 'Micro', groupRatio: 0.1,
      item: { model_name: 'tiny-expr', quota_type: 0, billing_mode: 'tiered_expr', billing_expr: 'tier("per_call", 1)', enable_groups: ['micro'] } as never,
    })
    expect(tinyExpr.perCallUsd).toBeGreaterThan(0)
    expect(isFreeGroupPricing(tinyExpr)).toBe(false)
    expect(tinyExpr.badgeLabel).not.toContain('免费')
    expect(pickerPriceBadge(tinyExpr)).not.toBe('$0/call')

    // 4. Watcher: disclosing previously redacted expression is neutral (not a price increase);
    // legacy rows ignore inert billing_expr; legacy per-call keeps '$' sign; unit switch keeps active alert & neutral label.
    const ctx = { siteId: 'site', siteName: 'site', enabledModels: ['m'] }
    const disclosed = diffSnapshots(
      { noticeContent: '', groups: [], models: [{ model_name: 'm', quota_type: 0, model_ratio: 1, completion_ratio: 1, billing_mode: 'tiered_expr', enable_groups: ['default'], supported_endpoint_types: ['openai'] }] },
      { noticeContent: '', groups: [], models: [{ model_name: 'm', quota_type: 0, model_ratio: 1, completion_ratio: 1, billing_mode: 'tiered_expr', billing_expr: 'tier("base", p * 2 + c * 10)', enable_groups: ['default'], supported_endpoint_types: ['openai'] }] },
      ctx,
    )
    expect(disclosed).toHaveLength(1)
    expect(disclosed[0]?.severity).toBe('silent')
    expect(disclosed[0]?.summary).toContain('价格调整')
    expect(disclosed[0]?.summary).not.toContain('价格上调')

    const legacyInertExpr = diffSnapshots(
      { noticeContent: '', groups: [], models: [{ model_name: 'm', quota_type: 0, model_ratio: 1, completion_ratio: 2, enable_groups: ['default'], supported_endpoint_types: ['openai'] }] },
      { noticeContent: '', groups: [], models: [{ model_name: 'm', quota_type: 0, model_ratio: 1, completion_ratio: 2, billing_expr: 'p * 3 + c * 6', enable_groups: ['default'], supported_endpoint_types: ['openai'] }] },
      ctx,
    )
    expect(legacyInertExpr).toEqual([])

    const unitSwitch = diffSnapshots(
      { noticeContent: '', groups: [], models: [{ model_name: 'm', quota_type: 0, model_ratio: 1, completion_ratio: 1, enable_groups: ['default'], supported_endpoint_types: ['openai'] }] },
      { noticeContent: '', groups: [], models: [{ model_name: 'm', quota_type: 1, model_price: 0.02, completion_ratio: 1, enable_groups: ['default'], supported_endpoint_types: ['openai'] }] },
      ctx,
    )
    expect(unitSwitch).toHaveLength(1)
    expect(unitSwitch[0]?.severity).toBe('active')
    expect(unitSwitch[0]?.summary).toContain('按次 $0.02')
    expect(unitSwitch[0]?.summary).toContain('计费方式调整')
  })

  it('does not schedule microtasks or intervals when disposed while load() is pending', async () => {
    vi.useFakeTimers()
    try {
      const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
      const runtime = new NewApiRuntime(fakeCtx(memoryCredentials()) as never, options, dir)
      runtime.state.sites.push({ ...row } as never)

      let resolveLoad!: () => void
      vi.spyOn(runtime, 'load').mockImplementation(() => new Promise<void>(resolve => {
        resolveLoad = resolve
      }))
      const purgeSpy = vi.spyOn(runtime, 'purgeLegacyPiAiProfiles').mockResolvedValue({ changed: false, ops: 0 })
      const reconcileSpy = vi.spyOn(runtime, 'reconcileSiteProfiles').mockResolvedValue({ available: true, changed: false, ops: 0 })
      const syncSpy = vi.spyOn(runtime, 'syncSite').mockResolvedValue(undefined as never)
      const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')

      const startPromise = runtime.start()
      runtime.dispose()
      resolveLoad()
      await startPromise
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(options.syncIntervalMinutes * 60_000 * 2)

      expect(purgeSpy).not.toHaveBeenCalled()
      expect(reconcileSpy).not.toHaveBeenCalled()
      expect(setIntervalSpy).not.toHaveBeenCalled()
      expect(syncSpy).not.toHaveBeenCalled()
      expect((runtime as unknown as { timer?: unknown }).timer).toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })

  it('does not schedule microtasks or intervals when disposed during the last reconcileSiteProfiles()', async () => {
    vi.useFakeTimers()
    try {
      const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
      const runtime = new NewApiRuntime(fakeCtx(memoryCredentials()) as never, options, dir)
      runtime.state.sites.push({ ...row } as never)

      vi.spyOn(runtime, 'load').mockResolvedValue(undefined)
      vi.spyOn(runtime, 'purgeLegacyPiAiProfiles').mockResolvedValue({ changed: false, ops: 0 })
      let resolveReconcile!: (value: { available: boolean; changed: boolean; ops: number }) => void
      let reconcileStarted!: () => void
      const reconcileEntered = new Promise<void>(resolve => {
        reconcileStarted = resolve
      })
      vi.spyOn(runtime, 'reconcileSiteProfiles').mockImplementation(() => {
        reconcileStarted()
        return new Promise(resolve => {
          resolveReconcile = resolve
        })
      })
      const syncSpy = vi.spyOn(runtime, 'syncSite').mockResolvedValue(undefined as never)
      const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')

      const startPromise = runtime.start()
      await reconcileEntered
      runtime.dispose()
      resolveReconcile({ available: true, changed: false, ops: 0 })
      await startPromise
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(options.syncIntervalMinutes * 60_000 * 2)

      expect(setIntervalSpy).not.toHaveBeenCalled()
      expect(syncSpy).not.toHaveBeenCalled()
      expect((runtime as unknown as { timer?: unknown }).timer).toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })

  it('clears prior interval on repeated start() calls and leaves zero active timers after dispose()', async () => {
    vi.useFakeTimers()
    try {
      const dir = await mkdtemp(join(tmpdir(), 'newapi-runtime-'))
      const runtime = new NewApiRuntime(fakeCtx(memoryCredentials()) as never, options, dir)
      runtime.state.sites.push({ ...row } as never)

      vi.spyOn(runtime, 'load').mockResolvedValue(undefined)
      vi.spyOn(runtime, 'purgeLegacyPiAiProfiles').mockResolvedValue({ changed: false, ops: 0 })
      vi.spyOn(runtime, 'reconcileSiteProfiles').mockResolvedValue({ available: true, changed: false, ops: 0 })
      const syncSpy = vi.spyOn(runtime, 'syncSite').mockResolvedValue(undefined as never)

      await runtime.start()
      expect(vi.getTimerCount()).toBe(1)

      await runtime.start()
      expect(vi.getTimerCount()).toBe(1)

      await Promise.resolve()
      const callsBeforeDispose = syncSpy.mock.calls.length
      runtime.dispose()
      expect((runtime as unknown as { timer?: unknown }).timer).toBeUndefined()
      expect(vi.getTimerCount()).toBe(0)

      await vi.advanceTimersByTimeAsync(options.syncIntervalMinutes * 60_000 * 3)
      expect(syncSpy.mock.calls.length).toBe(callsBeforeDispose)
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })

})
