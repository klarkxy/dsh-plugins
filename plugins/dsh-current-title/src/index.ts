import type { Context } from '@deepseek-ai/cordis'
import { bindSessionTitleModel } from '@deepseek-ai/dsh-session-title-llm'
import type { LlmTextCaller } from '@klarkxy/dsh-plugin-kit'
import { registerHostRpc, type HostRpcContext } from '@klarkxy/dsh-plugin-kit/host-rpc'
import { installPluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import { modelSettingsChangesIdentity } from '@klarkxy/dsh-plugin-kit/contracts'
import { createModelSettingsChanges } from '@klarkxy/dsh-plugin-kit/model-settings-changes'
import { notifyModelSettingsChanged } from '@klarkxy/dsh-plugin-kit/model-settings'
import { isTitleLocaleMode, PLUGIN_NAME, RPC_CHANNEL, SETTINGS_KEY, type TitleLocaleMode } from './contracts.ts'
import { CurrentTitleService, handleRpc, hostLocalePreference } from './service.ts'
import type { LoaderFace, SessionTitleServiceLike } from './native-slot.ts'
import type { SessionLike } from './messages.ts'
import { parseTitleSettings, titleDomain } from './storage.ts'

export const name = PLUGIN_NAME
export const inject = ['sessionTitle', 'llm', 'sessions', 'loader', 'storageDomain', 'connection', 'webServer', 'agents', 'sessionProjections', 'agentDefaultModel'] as const
export { CurrentTitleService }
export { selectRecentMessages, frameMessages } from './input.ts'
export { parseModelTitle, formatTitle, resolveTitleLocale, sanitizeModelTitle } from './output.ts'
export { renderTitlePrompt, resolveConversationModel } from './generate.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { currentTitle: CurrentTitleService }
}

type DomainHandle = {
  table(name: 'settings'): {
    get(key: string): unknown
    put(key: string, value: unknown): Promise<void>
  }
  close(): Promise<void>
}

type Host = Context & HostRpcContext & {
  sessionTitle: SessionTitleServiceLike
  llm: LlmTextCaller
  sessions: { get(id: string): SessionLike | undefined }
  loader: LoaderFace
  storageDomain: { open: (spec: typeof titleDomain) => Promise<DomainHandle> }
}

export async function apply(ctx: Context, config: { locale?: TitleLocaleMode } = {}): Promise<void> {
  const logger = installPluginLogger(ctx, PLUGIN_NAME, { forwardHostWarnError: false })
  createModelSettingsChanges(ctx, modelSettingsChangesIdentity(PLUGIN_NAME), PLUGIN_NAME)
  const host = ctx as Host
  const domain = await host.storageDomain.open(titleDomain)
  let service: CurrentTitleService | undefined
  try {
    const table = domain.table('settings')
    const locale = isTitleLocaleMode(config.locale) ? config.locale : 'auto'
    service = new CurrentTitleService({
      plugin: PLUGIN_NAME,
      logger,
      onSettingsChanged: revision => notifyModelSettingsChanged(ctx, PLUGIN_NAME, revision),
      llm: host.llm,
      host,
      sessionTitle: host.sessionTitle,
      loader: host.loader,
      sessions: host.sessions,
      store: {
        load: () => parseTitleSettings(table.get(SETTINGS_KEY)),
        save: settings => table.put(SETTINGS_KEY, settings),
      },
      initialLocale: locale,
      localePreference: () => hostLocalePreference(host),
    })
    await service.start()
    if (service.support.weOwn) {
      service.setSlot(bindSessionTitleModel(ctx, 'bundle'))
    }
    const ownedService = service
    ctx.provide('currentTitle', ownedService)
    ctx.effect(() => async () => { await ownedService.dispose(); await domain.close() }, 'current-title.lifecycle')
    ctx.effect(() => registerHostRpc(
      host,
      RPC_CHANNEL,
      (endpoint, payload, signal) => handleRpc(ownedService, endpoint, payload, signal, logger),
      { logger },
    ), 'current-title.rpc')
  } catch (error) {
    await service?.dispose()
    await domain.close()
    throw error
  }
}
