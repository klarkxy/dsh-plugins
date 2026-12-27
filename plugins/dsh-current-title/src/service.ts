import type { AuxiliarySlot } from '@deepseek-ai/dsh-auxiliary-model'
import type { RpcResult } from '@klarkxy/dsh-plugin-kit/contracts'
import { isSubagentSession } from '@klarkxy/dsh-plugin-kit/contracts'
import type { LlmTextCaller } from '@klarkxy/dsh-plugin-kit'
import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/log-shared'
import type { GenerateConfig, TitleSettings, TitleSnapshot, TitleStatus, TitleSupport } from './contracts.ts'
import { PROVIDER_ID, defaultGenerateConfig } from './contracts.ts'
import { generateCurrentTitle } from './generate.ts'
import { collectHumanMessages, type SessionLike } from './messages.ts'
import {
  createNativeTitleSlot, restoreOwnDisplacement, type LoaderFace, type SessionTitleServiceLike,
} from './native-slot.ts'
import { claimTitleSlot, releaseTitleSlot, type OwnershipClaim } from './ownership.ts'
import { settingsPatch, storedSettings } from './storage.ts'
import type { TitleLocaleMode } from './output.ts'

export interface TitleSettingsStore {
  load(): TitleSettings | undefined
  save(settings: TitleSettings): Promise<void>
}

export interface CurrentTitleHost {
  get(name: string): unknown
}

export class CurrentTitleService {
  private settings: TitleSettings
  private config: GenerateConfig
  private slot?: AuxiliarySlot
  private claim?: OwnershipClaim
  private nativeSlot?: ReturnType<typeof createNativeTitleSlot>
  private generation = 0
  private settingsPending: Promise<void> = Promise.resolve()
  private disposed = false
  private readonly inFlight = new Map<string, AbortController>()
  private readonly generations = new Set<Promise<unknown>>()
  readonly support: TitleSupport

  constructor(private readonly options: {
    plugin: string
    logger?: PluginLogger
    llm?: LlmTextCaller
    slot?: AuxiliarySlot
    host?: unknown
    sessionTitle?: SessionTitleServiceLike
    loader?: LoaderFace
    sessions?: { get(id: string): SessionLike | undefined }
    store?: TitleSettingsStore
    localePreference?: () => string | undefined
    initialLocale?: TitleLocaleMode
    now?: () => Date
    onSettingsChanged?: (revision: number) => void
  }) {
    const stored = storedSettings(options.store?.load(), options.initialLocale ?? 'auto')
    this.settings = stored
    this.config = defaultGenerateConfig(this.settings.locale)
    this.slot = options.slot
    this.support = { nativeOwner: null, weOwn: false }
  }

  setSlot(slot: AuxiliarySlot): void {
    this.slot = slot
  }

  async start(): Promise<void> {
    const { llm, sessionTitle, loader, sessions } = this.options
    if (!llm || !sessionTitle?.register || !sessions || !loader) {
      this.support.weOwn = false
      this.support.limitation = 'required host services are missing'
      this.options.logger?.warn('slot.missing-services', 'Required host services for session title generation are missing.')
      return
    }
    this.nativeSlot = createNativeTitleSlot({
      sessionTitle,
      loader,
      automatic: () => this.settings.cadence,
      generate: request => this.nativeGenerate(request),
    })
    try {
      this.claim = await claimTitleSlot(this.nativeSlot, PROVIDER_ID)
      this.support.weOwn = true
      this.support.nativeOwner = PROVIDER_ID
      delete this.support.limitation
      this.options.logger?.info('slot.claimed', 'Claimed native session title provider slot.', {
        cadence: this.settings.cadence,
      })
    } catch (error) {
      this.support.weOwn = false
      this.support.nativeOwner = this.nativeSlot.owner() ?? null
      this.support.limitation = error instanceof Error ? error.message : 'native title provider slot is occupied'
      this.options.logger?.warn('slot.occupied', 'Could not claim native session title provider slot.', error, {
        owner: this.support.nativeOwner,
      })
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.generation += 1
    for (const controller of this.inFlight.values()) controller.abort(new Error('current-title disabled'))
    this.inFlight.clear()
    await Promise.allSettled([...this.generations])
    await this.settingsPending
    const snapshot = this.nativeSlot?.displacement
    const outcome = await releaseTitleSlot(this.nativeSlot ?? { owner: () => undefined, occupy: async () => () => {} }, this.claim)
    if (outcome === 'released') await restoreOwnDisplacement(this.options.loader, snapshot)
    this.claim = undefined
    this.support.weOwn = false
    this.support.nativeOwner = this.nativeSlot?.owner() ?? null
    if (outcome === 'left-other-owner') {
      this.support.limitation = 'another title provider owns the slot; previous owner was not restored'
      this.options.logger?.debug('slot.left-other-owner', 'Another title provider owned the slot during dispose.', {
        owner: this.support.nativeOwner,
      })
    }
  }

  status(sessionId?: string): TitleStatus {
    const session = sessionId && this.options.sessions ? this.options.sessions.get(sessionId) : undefined
    const snapshot = session ? this.read(session) : undefined
    return {
      settings: { ...this.settings, model: { ...this.settings.model } },
      support: { ...this.support, nativeOwner: this.nativeSlot?.owner() ?? this.support.nativeOwner },
      ...(sessionId ? {
        session: {
          sessionId,
          title: snapshot?.title,
          sourceKind: snapshot?.source.kind,
          generating: this.inFlight.has(sessionId),
          pinned: snapshot?.source.kind === 'user',
        },
      } : {}),
    }
  }

  async updateSettings(patch: {
    prompt?: unknown
    model?: unknown
    cadence?: unknown
    expectedRevision: number
  }): Promise<TitleSettings> {
    patch = structuredClone(patch)
    const result = this.settingsPending.then(async () => {
      if (this.disposed) throw Object.assign(new Error('current-title disabled'), { code: 'unavailable' })
      if (this.settings.revision !== patch.expectedRevision) {
        throw Object.assign(new Error('current-title settings changed'), { code: 'revision' })
      }
      const previous = this.settings
      const next: TitleSettings = {
        revision: this.settings.revision + 1,
        ...settingsPatch(this.settings, patch),
      }
      if (this.options.store) await this.options.store.save(next)
      this.settings = next
      // Observer failures cannot roll back a committed settings write.
      try { this.options.onSettingsChanged?.(next.revision) } catch {}
      this.config = { ...this.config, locale: 'auto' }
      if (!this.disposed && next.cadence !== previous.cadence) await this.reclaimWithCadence()
      this.options.logger?.info('settings.updated', 'Updated session title settings.', {
        revision: next.revision,
        cadence: next.cadence,
        hasCustomPrompt: Boolean(next.prompt.trim()),
      })
      return {
        revision: next.revision,
        locale: next.locale,
        prompt: next.prompt,
        model: { ...next.model },
        cadence: next.cadence,
      }
    })
    this.settingsPending = result.then(() => {}, () => {})
    return result
  }

  /** Re-register the provider so a cadence change takes effect without a restart. */
  private async reclaimWithCadence(): Promise<void> {
    if (!this.claim || !this.nativeSlot) return
    const stale = this.claim
    this.claim = undefined
    await stale.dispose()
    try {
      this.claim = await claimTitleSlot(this.nativeSlot, PROVIDER_ID)
      this.support.weOwn = true
      this.support.nativeOwner = PROVIDER_ID
      delete this.support.limitation
    } catch (error) {
      this.support.weOwn = false
      this.support.nativeOwner = this.nativeSlot.owner() ?? null
      this.support.limitation = error instanceof Error ? error.message : 'native title provider slot is occupied'
      this.options.logger?.warn('slot.reclaim-failed', 'Failed to reclaim session title slot after cadence update.', error, {
        cadence: this.settings.cadence,
        owner: this.support.nativeOwner,
      })
    }
  }

  /** @deprecated Locale is always auto. Kept so older clients still save a revision. */
  async updateLocale(_locale: TitleLocaleMode, expectedRevision: number): Promise<TitleSettings> {
    return this.updateSettings({ expectedRevision })
  }

  async regenerate(sessionId: string, signal: AbortSignal): Promise<TitleSnapshot | undefined> {
    if (!this.support.weOwn) throw Object.assign(new Error('title provider is inactive'), { code: 'unavailable' })
    const session = this.options.sessions?.get(sessionId)
    if (!session) throw Object.assign(new Error('session not found'), { code: 'not-found' })
    await this.options.sessionTitle?.refresh(session, signal)
    return this.read(session)
  }

  read(session: SessionLike): TitleSnapshot | undefined {
    const snapshot = this.options.sessionTitle?.get(session)
    if (!snapshot?.title) return undefined
    const kind = snapshot.source?.kind
    return {
      title: snapshot.title,
      messageSeqs: snapshot.messageSeqs ? [...snapshot.messageSeqs] : [],
      source: {
        kind: kind === 'user' || kind === 'fallback' || kind === 'provider' ? kind : 'provider',
        ...(typeof snapshot.source?.provider === 'string' ? { provider: snapshot.source.provider } : {}),
      },
      eventSeq: Number(snapshot.eventSeq ?? 0),
      updatedAt: snapshot.updatedAt ?? 0,
    }
  }

  private nativeGenerate(request: Parameters<CurrentTitleService['runNativeGenerate']>[0]) {
    if (this.disposed) return Promise.reject(new Error('dsh-current-title: plugin disabled'))
    const pending = this.runNativeGenerate(request)
    this.generations.add(pending)
    void pending.then(() => this.generations.delete(pending), () => this.generations.delete(pending))
    return pending
  }

  private async runNativeGenerate(request: {
    session: { id: string; snapshotEvents(): readonly unknown[] }
    messages: ReadonlyArray<{ seq: number; text: string }>
    route?: { provider: string; model: string }
    signal: AbortSignal
  }) {
    const llm = this.options.llm
    if (!llm) throw new Error('dsh-current-title: llm is not available')
    const generation = this.generation
    const controller = new AbortController()
    this.inFlight.get(request.session.id)?.abort(new Error('newer title generation superseded older work'))
    this.inFlight.set(request.session.id, controller)
    try {
      const combined = AbortSignal.any([request.signal, controller.signal])
      const session = this.options.sessions?.get(request.session.id)
      // The host writes a free deterministic fallback title before it consults a
      // provider, and this provider contract has no "decline" result. Declining is
      // therefore the only way to keep delegated child threads off the model: their
      // dispatch prompt arrives as the child's own user message, so `source.kind`
      // cannot exclude them. The host logs the rejection and keeps the fallback.
      if (isSubagentSession(session)) {
        this.options.logger?.debug('title.skipped-subagent', 'Skipped title generation for delegated child session.', {
          sessionId: request.session.id,
        })
        throw Object.assign(new Error('dsh-current-title: delegated child thread keeps the host fallback title'), { code: 'subagent-session' })
      }
      this.options.logger?.debug('title.started', 'Generating session title.', {
        sessionId: request.session.id,
        messageCount: request.messages.length,
      })
      const messages = collectHumanMessages(
        request.messages.map(message => ({
          type: 'user/message',
          seq: message.seq,
          data: { source: { kind: 'user' }, content: [{ type: 'text', text: message.text }] },
        })),
      )
      const generated = await generateCurrentTitle({
        llm,
        ...(this.slot ? { slot: this.slot } : {}),
        host: this.options.host ?? {},
        config: this.config,
        sessionId: request.session.id,
        messages: messages.length > 0 ? messages : [...request.messages],
        prompt: this.settings.prompt,
        route: request.route,
        localePreference: this.options.localePreference?.(),
        signal: combined,
        isCurrent: () => this.generation === generation && this.support.weOwn
          && (!session || this.options.sessions?.get(request.session.id) === session),
        now: this.options.now?.(),
        ...(this.options.logger ? { logger: this.options.logger } : {}),
      })
      this.options.logger?.info('title.generated', 'Generated session title.', {
        sessionId: request.session.id,
        provider: generated.model?.provider ?? null,
        model: generated.model?.model ?? null,
      })
      return { title: generated.title, messageSeqs: generated.messageSeqs, model: generated.model }
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String((error as { code?: string }).code) : undefined
      const cancelled = request.signal.aborted || controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')
      if (cancelled || code === 'superseded' || code === 'subagent-session') {
        this.options.logger?.debug('title.cancelled', 'Session title generation stopped before completion.', {
          sessionId: request.session.id,
          reason: code ?? 'aborted',
        })
      } else {
        this.options.logger?.warn('title.failed', 'Session title generation failed.', error, {
          sessionId: request.session.id,
        })
      }
      throw error
    } finally {
      if (this.inFlight.get(request.session.id) === controller) this.inFlight.delete(request.session.id)
    }
  }
}

export function hostLocalePreference(host: CurrentTitleHost): string | undefined {
  try {
    const settings = host.get('settings') as {
      get?(namespace: string): unknown
      describe?(): ReadonlyArray<{ ns?: string; value?: unknown }>
    } | undefined
    const direct = settings?.get?.('locale')
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      const preference = (direct as Record<string, unknown>).preference
      if (typeof preference === 'string') return preference
    }
    const described = settings?.describe?.()
    const row = Array.isArray(described) ? described.find(entry => entry?.ns === 'locale')?.value : undefined
    if (row && typeof row === 'object' && !Array.isArray(row)) {
      const preference = (row as Record<string, unknown>).preference
      if (typeof preference === 'string') return preference
    }
    return undefined
  } catch {
    return undefined
  }
}

export async function handleRpc(
  service: CurrentTitleService,
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
  logger?: PluginLogger,
): Promise<RpcResult> {
  signal.throwIfAborted()
  const body = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
  if (endpoint === 'status') {
    return { ok: true, value: service.status(typeof body.sessionId === 'string' ? body.sessionId : undefined) }
  }
  if (endpoint === 'settings') {
    if (typeof body.expectedRevision !== 'number') {
      return { ok: false, error: { code: 'bad-request', message: '标题设置无效。' } }
    }
    try {
      return {
        ok: true,
        value: await service.updateSettings({
          ...(body.prompt !== undefined ? { prompt: body.prompt } : {}),
          ...(body.cadence !== undefined ? { cadence: body.cadence } : {}),
          expectedRevision: body.expectedRevision,
        }),
      }
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String((error as { code?: string }).code) : 'failed'
      if (code === 'revision') return { ok: false, error: { code, message: '设置已更新，请刷新后重试。' } }
      logger?.error('rpc.settings-failed', 'Failed to persist session title settings.', error)
      return { ok: false, error: { code: 'failed', message: '无法保存标题设置。' } }
    }
  }
  if (endpoint === 'regenerate') {
    if (typeof body.sessionId !== 'string' || !body.sessionId) {
      return { ok: false, error: { code: 'bad-request', message: '缺少会话。' } }
    }
    try {
      const snapshot = await service.regenerate(body.sessionId, signal)
      return { ok: true, value: snapshot ?? null }
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String((error as { code?: string }).code) : 'failed'
      if (code === 'not-found') return { ok: false, error: { code, message: '找不到该会话。' } }
      if (code === 'unavailable') return { ok: false, error: { code, message: '标题服务未就绪。' } }
      if (signal.aborted) return { ok: false, error: { code: 'cancelled', message: '已取消。' } }
      logger?.warn('rpc.regenerate-failed', 'Manual session title regeneration failed.', error, { sessionId: body.sessionId })
      return { ok: false, error: { code: 'failed', message: '标题生成失败。' } }
    }
  }
  return { ok: false, error: { code: 'bad-request', message: '未知操作。' } }
}
