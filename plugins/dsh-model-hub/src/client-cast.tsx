/**
 * dsh-model-hub — subagent configuration page.
 *
 * Lists the allowlist of models subagents may pick from. Each row carries the
 * model, its reasoning effort and an optional free-text task tendency the main
 * agent consults when delegating.
 *
 * Writes are split by owner: the native settings CAS owns provider and model
 * (the native schema strips a reasoning effort), while the plugin's own file
 * CAS owns the per-route effort and tendency. A preference write answers with
 * the committed state, so the page never waits for a later refresh that could
 * still carry the previous value.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Button, Input, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { modelCatalogFailures, normalizeModelRoute, type ModelRoute } from '@klarkxy/dsh-model-route'
import { ModelCatalogStatus } from '@klarkxy/dsh-model-route/ui'
import type { RenderFactorySlot } from '@klarkxy/dsh-plugin-kit/model-picker'
import { hubMessage } from './client-copy.ts'
import { FieldMenu, checkedCatalog, messageOf } from './client-model-menu.tsx'
import type { CastCommit } from './cast.ts'

/**
 * Settings namespaces this page watches. The native route list and the
 * plugin-side preference store are its own scope; unrelated model-settings
 * traffic (for example a running subagent's route refresh) must not re-read it.
 * The literals mirror `CAST_NAMESPACE` and `CAST_TENDENCIES_NAMESPACE` in
 * cast.ts, which the browser half cannot import (it is host-only code).
 */
export const CAST_WATCH_NAMESPACES = ['subagent-model-selection-settings', '@klarkxy/dsh-model-hub/cast-tendencies'] as const

/** One cast entry as served by the host: a concrete route plus its preferences. */
export interface CastRoute {
  /** Raw index in the native allowedModels array; the write handle. The host
   * skips malformed entries when reading, so a route's position in `routes`
   * can diverge from this index — always address writes by `index`. */
  index?: number
  provider: string
  model: string
  /** Plugin-side preference; the native schema never carries it. */
  reasoningEffort?: string
  tendency?: string
}
/** Write payload for add/set: the native CAS owns provider and model only. */
export interface CastRouteInput { provider: string; model: string }
export interface CastState {
  enabled: boolean
  revision: number
  tendencyRevision?: number
  tendencyError?: string
  routes: CastRoute[]
}

/** The slice of the hub API this page needs; the full HubApi extends it. */
export interface CastApi {
  getCast(): Promise<CastState>
  setCastEnabled(payload: { enabled: boolean; expectedRevision: number }): Promise<CastCommit>
  addCastRoute(payload: { route: CastRouteInput; expectedRevision: number }): Promise<CastCommit>
  setCastRoute(payload: { index: number; route: CastRouteInput; expectedRevision: number; expectedTendencyRevision?: number }): Promise<CastCommit>
  removeCastRoute(payload: { index: number; expectedRevision: number }): Promise<CastCommit>
  setCastTendency(payload: { provider: string; model: string; tendency: string; expectedRevision: number }): Promise<CastState>
  /** Saves the plugin-side preferences of one route and answers with the
   * committed state, so the page shows the saved value at once. */
  setCastRoutePreferences(payload: {
    provider: string
    model: string
    preferences: { tendency?: string; reasoningEffort?: string }
    expectedRevision: number
  }): Promise<CastState>
  modelCatalog(): Promise<unknown>
  subscribeChanges?(onChange: () => void, onError?: (message: string) => void): () => void
}

/* One language at a time, chosen from the host locale. */
const TEXT = {
  zh: {
    title: '子代理配置',
    enabledLabel: '启用子代理选模',
    enabledHint: '名单用于新建会话；思考强度用于新建子代理。',
    loading: '正在读取…',
    failed: (message: string) => `读取失败：${message}`,
    syncFailed: (message: string) => `自动同步不可用：${message}`,
    writeFailed: (message: string) => `未保存：${message}。请刷新后重试。`,
    saved: '已保存。',
    savedRefreshFailed: (message: string) => `已保存；配置刷新失败：${message}。请刷新以读取最新设置。`,
    conflict: '配置已在别处修改，当前输入保留。请刷新核对后重试。',
    tendencyFailed: (message: string) => `任务倾向不可用：${message}。原文件已保留；修复后刷新。`,
    draftChanged: (saved: string) => `此任务倾向已在别处更新。当前已保存：${saved || '（空）'}。输入已保留；刷新核对后再保存。`,
    refresh: '刷新',
    refreshing: '正在刷新…',
    saving: '正在保存…',
    empty: '先添加模型，再启用显式模型选择。移除最后一个模型会关闭开关。',
    addModel: '添加模型…',
    remove: '移除',
    removeRoute: (label: string) => `移除 ${label}`,
    tendencyLabel: (label: string) => `${label} 的任务倾向`,
    tendencyPlaceholder: '例如：代码审查、快速问答…',
    routeExists: (route: string) => `路由 ${route} 已在列表中`,
    follow: '跟随宿主默认',
    model: '模型',
    effort: '思考强度',
    effortDefault: '默认',
    searchModels: '搜索模型…',
    noModels: '没有匹配的模型',
    clearSearch: '清除搜索',
    effortNotSaved: (message: string) => `模型已保存；思考强度未保存：${message}。请刷新后重试。`,
  },
  en: {
    title: 'Subagent configuration',
    enabledLabel: 'Enable subagent model selection',
    enabledHint: 'Model lists apply to new sessions; reasoning applies to new subagents.',
    loading: 'Loading…',
    failed: (message: string) => `Load failed: ${message}`,
    syncFailed: (message: string) => `Live sync unavailable: ${message}`,
    writeFailed: (message: string) => `Not saved: ${message}. Refresh, then try again.`,
    saved: 'Saved.',
    savedRefreshFailed: (message: string) => `Saved; configuration refresh failed: ${message}. Refresh to read the latest settings.`,
    conflict: 'Settings changed elsewhere; your draft is preserved. Refresh, review, then try again.',
    tendencyFailed: (message: string) => `Task tendencies unavailable: ${message}. The original file is preserved; repair it, then refresh.`,
    draftChanged: (saved: string) => `This tendency changed elsewhere. Currently saved: ${saved || '(empty)'}. Your draft is preserved; refresh and review before saving.`,
    refresh: 'Refresh',
    refreshing: 'Refreshing…',
    saving: 'Saving…',
    empty: 'Add a model before enabling explicit model selection. Removing the last model turns the switch off.',
    addModel: 'Add model…',
    remove: 'Remove',
    removeRoute: (label: string) => `Remove ${label}`,
    tendencyLabel: (label: string) => `Task tendency for ${label}`,
    tendencyPlaceholder: 'e.g. code review, quick Q&A…',
    routeExists: (route: string) => `Route ${route} is already in the list`,
    follow: 'Follow host default',
    model: 'Model',
    effort: 'Reasoning',
    effortDefault: 'Default',
    searchModels: 'Search models…',
    noModels: 'No matching models',
    clearSearch: 'Clear search',
    effortNotSaved: (message: string) => `Model saved; reasoning effort not saved: ${message}. Refresh, then try again.`,
  },
}
/* Exported so the i18n spec can check zh/en key alignment. */
export const castCopy = TEXT
type TextKey = keyof typeof TEXT.en

type LocaleLike = string | { getSnapshot?: () => { active?: string }; subscribe?: (fn: () => void) => () => void } | undefined
function useText(locale: LocaleLike) {
  const subscribe = useCallback((notify: () => void) => typeof locale === 'object' ? locale.subscribe?.(notify) ?? (() => {}) : () => {}, [locale])
  const snapshot = useCallback(() => typeof locale === 'string' ? locale : locale?.getSnapshot?.()?.active ?? 'en', [locale])
  const active = useSyncExternalStore(subscribe, snapshot, snapshot)
  const table = String(active || 'en').toLowerCase().startsWith('zh') ? TEXT.zh : TEXT.en
  return useMemo(() => Object.assign((key: TextKey, ...args: string[]) => {
    const value = table[key]
    return typeof value === 'function' ? (value as (...rest: string[]) => string)(...args) : value
  }, { language: table === TEXT.zh ? 'zh' as const : 'en' as const }), [table])
}

const castCss = `
.dsh-model-hub .cast-root{container-type:inline-size}
.dsh-model-hub .cast-head{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.dsh-model-hub .cast-row{display:grid;grid-template-columns:minmax(180px,1fr) minmax(160px,1fr) auto;gap:12px;align-items:center;padding:8px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
/* The host draws its own top rule for the rows below this entry. */
.dsh-model-hub .cast-row-last{border-bottom:0}
.dsh-model-hub .cast-row-model{min-width:0}
.dsh-model-hub .cast-row-model .dsh-model-menu-root{max-width:100%}
.dsh-model-hub .cast-row-model .dsh-model-menu-trigger{max-width:100%}
.dsh-model-hub .cast-row-tendency{min-width:0}
.dsh-model-hub .cast-banner{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.dsh-model-hub .cast-add{display:flex}
.dsh-model-hub .cast-add .dsh-model-menu-root{max-width:100%}
.dsh-model-hub .cast-add .dsh-model-menu-trigger{max-width:100%}
/* The entry follows the host column, not the window: the panel is the query
 * container, so a narrow Plugins page stacks the row even on a wide screen. */
@container(max-width:520px){.dsh-model-hub .cast-row{grid-template-columns:minmax(0,1fr);gap:8px}}
`

/** CAS rejections all carry a refresh hint in either language. */
function isConflict(message: string): boolean {
  /* The host's own SettingsConflictError ("… changed since it was read")
   * carries no refresh hint of its own. */
  return /refresh and retry|reload and retry|changed since it was read|刷新后重试|重新加载后重试|请先刷新/i.test(message)
}

/** The host's duplicate-route error interpolates the route; localize it here. */
function localizeCastError(message: string, t: ReturnType<typeof useText>): string {
  const duplicate = /^Route "(.+)" already exists$/.exec(message)
  if (duplicate) return t('routeExists', duplicate[1]!)
  return hubMessage(message, t.language)
}

/** The native write carries provider and model only; the effort is separate. */
function routeInput(route: ModelRoute): CastRouteInput {
  const normalized = normalizeModelRoute(route)
  return { provider: normalized.provider, model: normalized.model }
}

interface RequestScope { api: CastApi; active: boolean; busy: boolean; queued: boolean; queuedReview: boolean; reviewed: boolean }

/** One cast entry: model picker, tendency input saved on blur, remove button. */
function CastRow({ t, catalog, route, tendencyRevision, draftReview, disabled, tendencyDisabled, menuDisabled, reasoningEffort, last, renderFactorySlot, onSetRoute, onSetTendency, onRemove }: {
  t: ReturnType<typeof useText>
  catalog: unknown
  route: CastRoute
  tendencyRevision: number | undefined
  draftReview: number
  disabled: boolean
  tendencyDisabled: boolean
  menuDisabled: boolean
  /** Whether the menu offers the reasoning-effort pane at all. */
  reasoningEffort: boolean
  /** Framework-composed factory renderer; absent under direct test renders. */
  renderFactorySlot?: RenderFactorySlot
  /** The entry's last row draws no hairline; the host owns the next rule. */
  last?: boolean
  onSetRoute: (route: ModelRoute) => void
  onSetTendency: (tendency: string, expectedRevision: number) => void
  onRemove: () => void
}) {
  const label = `${route.provider} / ${route.model}`
  const routeId = JSON.stringify([route.provider, route.model])
  const saved = route.tendency ?? ''
  const [draft, setDraft] = useState({ routeId, text: saved, saved, revision: tendencyRevision, review: draftReview })
  useEffect(() => {
    setDraft(current => {
      if (current.routeId !== routeId) return { routeId, text: saved, saved, revision: tendencyRevision, review: draftReview }
      if (current.text.trim() === current.saved || current.text.trim() === saved) return { routeId, text: saved, saved, revision: tendencyRevision, review: draftReview }
      // Only an explicit user refresh rebases an unsaved draft. Automatic
      // notifications keep the version it was based on, so blur cannot clobber.
      return current.review !== draftReview ? { ...current, routeId, saved, revision: tendencyRevision, review: draftReview } : current
    })
  }, [routeId, saved, tendencyRevision, draftReview])
  return <div className={last ? 'cast-row cast-row-last' : 'cast-row'}>
    <div className="cast-row-model">
      {/* The native AllowedModelRoute schema is {provider, model} only, so the
       * effort lives in the plugin's own preference store; the picker still
       * offers it next to the model. */}
      <FieldMenu t={t} catalog={catalog} current={route} allowFollow={false} reasoningEffort={reasoningEffort} display="short" disabled={menuDisabled} renderFactorySlot={renderFactorySlot} onSet={onSetRoute} />
    </div>
    <div className="cast-row-tendency">
      <Input type="text" aria-label={t('tendencyLabel', label)} placeholder={t('tendencyPlaceholder')}
        value={draft.text} disabled={tendencyDisabled} maxLength={500}
        onChange={event => setDraft(current => ({ ...current, text: event.target.value }))}
        onBlur={() => { const tendency = draft.text.trim(); if (!tendencyDisabled && draft.revision !== undefined && tendency !== saved) onSetTendency(tendency, draft.revision) }} />
      {draft.text.trim() !== saved && draft.revision !== tendencyRevision ? <p role="status" className="dsh-ui-help dsh-ui-wrap">{t('draftChanged', saved)}</p> : null}
    </div>
    <Button variant="outline" aria-label={t('removeRoute', label)} disabled={disabled} onClick={onRemove}>{t('remove')}</Button>
  </div>
}

export function CastPage({ api, locale, renderFactorySlot }: {
  api: CastApi
  locale: LocaleLike
  /** Framework-composed factory renderer; absent under direct test renders. */
  renderFactorySlot?: RenderFactorySlot
}) {
  const t = useText(locale)
  const [cast, setCast] = useState<CastState | null>(null)
  const [catalog, setCatalog] = useState<unknown>(null)
  const [loadError, setLoadError] = useState('')
  const [catalogError, setCatalogError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [writeError, setWriteError] = useState('')
  const [saved, setSaved] = useState(false)
  /* A route write whose second step (the preference CAS) failed: the route
   * is committed, so this never locks the page. */
  const [effortError, setEffortError] = useState('')
  const [conflict, setConflict] = useState(false)
  const [saving, setSaving] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [draftReview, setDraftReview] = useState(0)
  /* The model the add control last offered: it keeps the effort pane of that
   * model reachable, so a newly added model can take an effort right away. */
  const [pending, setPending] = useState<ModelRoute | undefined>(undefined)
  const scopeRef = useRef<RequestScope | null>(null)
  const [rowKeysOf, setRowKeysOf] = useState<number[] | undefined>(undefined)
  /* Row identity must survive a model change: a key built from the route
   * remounts the row and drops keyboard focus to the body. Positions keep
   * their key, so removing an earlier row keeps the later rows' drafts. */
  const rowKeys = useRef<{ ids: string[]; keys: number[] }>({ ids: [], keys: [] })
  const nextRowKey = useRef(0)
  /**
   * One key per row, reconciled with the previous list. A route that is still
   * there keeps its key wherever the list moved it, so removing an earlier row
   * keeps the later rows' drafts. A row whose model changed takes the key of
   * the row it replaced, so the row is not remounted and keyboard focus stays
   * on its trigger. Only a row that fits neither takes a fresh key.
   */
  const reconcileRowKeys = (routes: readonly CastRoute[]): number[] => {
    const ids = routes.map(route => JSON.stringify([route.provider, route.model]))
    const previous = rowKeys.current
    const keys: number[] = ids.map(() => -1)
    const claimed = new Set<number>()
    ids.forEach((id, position) => {
      const at = previous.ids.indexOf(id)
      if (at < 0 || claimed.has(previous.keys[at]!)) return
      keys[position] = previous.keys[at]!
      claimed.add(keys[position]!)
    })
    ids.forEach((_, position) => {
      if (keys[position] !== -1) return
      const reused = position < previous.keys.length ? previous.keys[position]! : -1
      if (reused !== -1 && !claimed.has(reused)) { keys[position] = reused; claimed.add(reused) }
      else keys[position] = nextRowKey.current++
    })
    rowKeys.current = { ids, keys }
    return keys
  }
  const applyCast = (next: CastState): void => { setCast(next); setRowKeysOf(reconcileRowKeys(next.routes)) }
  const refresh = useCallback(async (scope: RequestScope, reviewDrafts = false) => {
    if (!scope.active) return
    if (scope.busy) {
      scope.queued = true
      if (reviewDrafts) scope.queuedReview = true
      return
    }
    scope.queued = false
    scope.queuedReview = false
    scope.busy = true
    if (reviewDrafts) scope.reviewed = true
    setRefreshing(true)
    // These independent reads both run even when one fails. Retain each last
    // successful result, and never replay a rejected write after refreshing.
    const [castResult, models] = await Promise.allSettled([
      Promise.resolve().then(() => scope.api.getCast()),
      Promise.resolve().then(() => scope.api.modelCatalog()).then(checkedCatalog),
    ])
    if (!scope.active) return
    if (castResult.status === 'fulfilled') {
      applyCast(castResult.value); setLoadError('')
      /* Only the user's own refresh clears a write error, the conflict lock
       * and the saved notice: an automatic notification must not make a
       * conflict from another tab disappear unreviewed. */
      if (scope.reviewed) {
        scope.reviewed = false
        setWriteError(''); setConflict(false); setEffortError(''); setSaved(false)
        setDraftReview(current => current + 1)
      }
    }
    else { setLoadError(messageOf(castResult.reason)); scope.reviewed = false }
    if (models.status === 'fulfilled') { setCatalog(models.value); setCatalogError('') }
    else setCatalogError(messageOf(models.reason))
    scope.busy = false
    setRefreshing(false)
    if (scope.queued) {
      const nextReview = scope.queuedReview
      scope.queuedReview = false
      void refresh(scope, nextReview)
    }
  }, [])
  useEffect(() => {
    const scope: RequestScope = { api, active: true, busy: false, queued: false, queuedReview: false, reviewed: false }
    scopeRef.current = scope
    setSaving('')
    setWriteError('')
    setEffortError('')
    setSaved(false)
    setConflict(false)
    setLoadError('')
    setCatalogError('')
    setSyncError('')
    setCast(null)
    setRowKeysOf(undefined)
    rowKeys.current = { ids: [], keys: [] }
    setCatalog(null)
    setPending(undefined)
    /* Subscribe before the initial read so any change after listener setup is
     * observed. Synchronous ready callbacks during subscribeChanges are covered
     * by the initial refresh below; async ready frames trigger a re-read so no
     * commit between the initial read and server listener setup can be missed. */
    let subscribed = false
    const unsubscribe = api.subscribeChanges?.(() => {
      if (!scope.active) return
      setSyncError('')
      if (!subscribed) return
      void refresh(scope)
    }, message => { if (scope.active) setSyncError(message) })
    subscribed = true
    void refresh(scope)
    return () => { scope.active = false; unsubscribe?.(); scopeRef.current = null }
  }, [api, refresh])
  const mutate = (key: string, run: (scope: RequestScope) => Promise<CastState | CastCommit>) => {
    const scope = scopeRef.current
    if (!scope?.active || scope.api !== api || scope.busy || writeError || (saved && loadError)) return
    // Lock before React's next commit so same-tick selections cannot race CAS.
    scope.busy = true
    setSaved(false)
    setEffortError('')
    setSaving(key)
    Promise.resolve().then(() => run(scope))
      .then(value => {
        if (!scope.active) return
        // A committed state is the final word: no refresh may overwrite it with
        // a value read before the write.
        if ('committed' in value) { setSaved(true); scope.queued = true }
        else { applyCast(value); setSaved(true) }
        setWriteError(''); setConflict(false); setEffortError('')
      },
        error => { if (scope.active) { const message = messageOf(error); setWriteError(message); setConflict(isConflict(message)) } })
      .finally(() => {
        if (scope.active) {
          scope.busy = false
          setSaving('')
          if (scope.queued) void refresh(scope)
        }
      })
  }
  const refreshNow = async () => {
    const scope = scopeRef.current
    if (scope?.api === api && !scope.busy) await refresh(scope, true)
  }
  /** The catalog status's retry only re-reads: it must never rebase an
   * unsaved tendency draft onto a value from elsewhere. */
  const refreshQuietly = async () => {
    const scope = scopeRef.current
    if (scope?.api === api && !scope.busy) await refresh(scope)
  }
  // The add picker may retain a newly added route for an effort pick. Derive
  // its current reasoningEffort from the committed cast state so a failed
  // effort save never leaves an uncommitted effort stuck in the add control.
  const pendingMatch = pending ? cast?.routes.find(route => route.provider === pending.provider && route.model === pending.model) : undefined
  const activePending: ModelRoute | undefined = pendingMatch
    ? { provider: pendingMatch.provider, model: pendingMatch.model, ...(pendingMatch.reasoningEffort ? { reasoningEffort: pendingMatch.reasoningEffort } : {}) }
    : undefined
  /* A failed second step leaves the route committed and the queued refresh
   * already re-read the revisions, so that message never locks the page. */
  const disabled = saving !== '' || refreshing || writeError !== '' || (saved && loadError !== '') || cast === null
  /* The preference store answers the effort write; without it the pane could
   * only fail, so the model menu stays and the effort pane goes. */
  const effortAvailable = cast?.tendencyRevision !== undefined && !cast.tendencyError
  const catalogStatus = {
    loading: refreshing,
    error: catalogError ? hubMessage(catalogError, t.language) : '',
    failures: modelCatalogFailures(catalog),
    refresh: refreshQuietly,
  }
  /* The preference revision is the plugin's own CAS domain; the native route
   * list keeps its own revision. */
  const preferencesRevision = cast?.tendencyRevision ?? 0
  /** Save one route's plugin-side preferences; the answer is the new state. */
  const savePreferences = (provider: string, model: string, preferences: { tendency?: string; reasoningEffort?: string }, key: string) => {
    mutate(key, scope => scope.api.setCastRoutePreferences({ provider, model, preferences, expectedRevision: preferencesRevision }))
  }
  /**
   * The route CAS first, then the preference CAS for a carried-over effort.
   * A failure of the second step leaves the route committed: keep it, queue a
   * refresh so the page shows the committed routes, and report the effort on
   * its own instead of locking the page as a conflict.
   */
  const mutateRoute = (key: string, commit: (scope: RequestScope) => Promise<CastCommit>, effort?: (scope: RequestScope, committed: CastCommit) => Promise<CastState>) => {
    const scope = scopeRef.current
    if (!scope?.active || scope.api !== api || scope.busy || writeError || (saved && loadError)) return
    scope.busy = true
    setSaved(false)
    setEffortError('')
    setSaving(key)
    void (async () => {
      let committed = false
      try {
        const commitResult = await commit(scope)
        committed = true
        const state = await effort?.(scope, commitResult)
        if (!scope.active) return
        if (state) applyCast(state)
        setSaved(true); setWriteError(''); setConflict(false); setEffortError('')
        if (!state) scope.queued = true
      } catch (error) {
        if (!scope.active) return
        const message = messageOf(error)
        if (!committed) { setWriteError(message); setConflict(isConflict(message)); return }
        // The route is saved; only the effort is missing. Store raw error so locale switch re-translates.
        setSaved(true); setWriteError(''); setConflict(false)
        setEffortError(message)
        scope.queued = true
      } finally {
        if (scope.active) {
          scope.busy = false
          setSaving('')
          if (scope.queued) void refresh(scope)
        }
      }
    })()
  }
  /** Apply one pick of the row's menu: a new model, or only a new effort. */
  const applyRoute = (handle: number, route: CastRoute, next: ModelRoute) => {
    const effort = next.reasoningEffort ?? ''
    if (next.provider === route.provider && next.model === route.model) {
      // The route stays; only the plugin-side effort changes.
      if (effort === (route.reasoningEffort ?? '')) return
      savePreferences(route.provider, route.model, { reasoningEffort: effort }, `effort:${handle}`)
      return
    }
    // The native CAS owns provider and model; a carried-over effort is a
    // separate plugin-side write for the new route.
    mutateRoute(`route:${handle}`,
      scope => scope.api.setCastRoute({
        index: handle,
        route: routeInput(next),
        expectedRevision: cast?.revision ?? 0,
        ...(next.reasoningEffort && cast?.tendencyRevision !== undefined ? { expectedTendencyRevision: cast.tendencyRevision } : {}),
      }),
      // An effort the new model does not support is dropped, so nothing follows the route write.
      next.reasoningEffort
        ? (scope, commitResult) => scope.api.setCastRoutePreferences({
          provider: next.provider, model: next.model,
          preferences: { reasoningEffort: next.reasoningEffort },
          expectedRevision: commitResult.tendencyRevision ?? preferencesRevision,
        })
        : undefined)
  }
  /* The root also carries the hub root class so officialUiCss('dsh-model-hub')
   * and castCss (both scoped under .dsh-model-hub) still apply when CastPage
   * renders outside HubPage's own subtree. */
  return <div className="cast-root dsh-model-hub dsh-ui-stack" aria-busy={saving !== '' || refreshing}>
    <style>{castCss}</style>
    <div className="cast-head">
      <Switch checked={cast?.enabled ?? false} label={t('enabledLabel')} disabled={disabled || cast === null || (!cast.enabled && cast.routes.length === 0)}
        onChange={next => { if (cast) mutate('enabled', scope => scope.api.setCastEnabled({ enabled: next, expectedRevision: cast.revision })) }} />
      <Button variant="ghost" disabled={saving !== '' || refreshing} onClick={refreshNow}>{refreshing ? t('refreshing') : t('refresh')}</Button>
    </div>
    <p className="dsh-ui-help">{t('enabledHint')}</p>
    {loadError ? <p role="alert" className="dsh-ui-error dsh-ui-wrap">{t(saved ? 'savedRefreshFailed' : 'failed', hubMessage(loadError, t.language))}</p> : null}
    {cast?.tendencyError ? <p role="alert" className="dsh-ui-error dsh-ui-wrap">{t('tendencyFailed', hubMessage(cast.tendencyError, t.language))}</p> : null}
    {syncError ? <p role="alert" className="dsh-ui-error dsh-ui-wrap">{t('syncFailed', hubMessage(syncError, t.language))}</p> : null}
    <ModelCatalogStatus state={catalogStatus} locale={t.language} />
    {writeError ? <div className="dsh-ui-banner dsh-ui-banner--danger cast-banner" role="alert">
      <span className="dsh-ui-wrap">{conflict ? t('conflict') : t('writeFailed', localizeCastError(writeError, t))}</span>
      <Button variant="outline" size="sm" disabled={saving !== '' || refreshing} onClick={refreshNow}>{refreshing ? t('refreshing') : t('refresh')}</Button>
    </div> : null}
    {saving ? <p role="status" className="dsh-ui-help">{t('saving')}</p> : null}
    {effortError ? <p role="alert" className="dsh-ui-error dsh-ui-wrap">{t('effortNotSaved', localizeCastError(effortError, t))}</p> : null}
    {saved && !loadError ? <p role="status" className="dsh-ui-help">{t('saved')}</p> : null}
    {cast === null && !loadError ? <p className="dsh-ui-loading">{t('loading')}</p> : null}
    {cast !== null && cast.routes.length === 0 ? <p className="dsh-ui-help">{t('empty')}</p> : null}
    {(rowKeysOf ?? []).map((key, position) => {
      const route = cast!.routes[position]!
      /* Writes address the host's raw route index; fall back to the array
       * position only for contract-conforming hosts that omit it. */
      const handle = route.index ?? position
      return <CastRow key={key} last={position === cast!.routes.length - 1}
        t={t} catalog={catalog} route={route} renderFactorySlot={renderFactorySlot}
        tendencyRevision={cast!.tendencyRevision} draftReview={draftReview}
        tendencyDisabled={disabled || !effortAvailable}
        reasoningEffort={effortAvailable}
        disabled={disabled} menuDisabled={disabled || catalog === null}
        onSetRoute={next => applyRoute(handle, route, next)}
        onSetTendency={(tendency, expectedRevision) => mutate(`tendency:${handle}`, scope => scope.api.setCastTendency({ provider: route.provider, model: route.model, tendency, expectedRevision }))}
        onRemove={() => mutate(`remove:${handle}`, scope => scope.api.removeCastRoute({ index: handle, expectedRevision: cast!.revision }))}
      />
    })}
    <div className="cast-add">
      <FieldMenu t={t} catalog={catalog} current={activePending} allowFollow={false} followLabel={t('addModel')}
        purpose={t('addModel')}
        reasoningEffort={effortAvailable} display="short" disabled={disabled || catalog === null} renderFactorySlot={renderFactorySlot}
        onSet={picked => {
          if (!picked.provider || !picked.model) { setPending(undefined); return }
          if (activePending && activePending.provider === picked.provider && activePending.model === picked.model) {
            // The model is already in the list; only its effort changed.
            const effort = picked.reasoningEffort ?? ''
            if (effort === (activePending.reasoningEffort ?? '')) return
            mutate('add-effort', async scope => {
              const state = await scope.api.setCastRoutePreferences({
                provider: picked.provider, model: picked.model,
                preferences: { reasoningEffort: effort },
                expectedRevision: preferencesRevision,
              })
              setPending(undefined)
              return state
            })
            return
          }
          mutateRoute('add',
            scope => scope.api.addCastRoute({ route: routeInput(picked), expectedRevision: cast?.revision ?? 0 }).then(commit => { setPending({ provider: picked.provider, model: picked.model }); return commit }),
            picked.reasoningEffort
              ? scope => scope.api.setCastRoutePreferences({
                provider: picked.provider, model: picked.model,
                preferences: { reasoningEffort: picked.reasoningEffort },
                expectedRevision: preferencesRevision,
              })
              : undefined)
        }} />
    </div>
  </div>
}
