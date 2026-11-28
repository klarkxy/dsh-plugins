import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { WebError } from '@deepseek-ai/dsh-web'
import { WEB_PROVIDER_AVAILABILITY_EVENT } from '@klarkxy/dsh-plugin-kit/contracts'
import { installPluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import { WEB_SEARCH_RPC_CHANNEL, type RpcResult } from './contracts.ts'
import { registerBuiltins } from './builtins.ts'
import { registerHostRpc, type HostRpcContext } from './host-rpc.ts'
import { WebSearchManager } from './manager.ts'
import { updateSchema, webSettingsDomain } from './storage.ts'
import { DEEP_RESEARCH_SKILL, DEEP_RESEARCH_SKILL_DESCRIPTION, DEEP_RESEARCH_SKILL_NAME, DEEP_RESEARCH_SKILL_WHEN_TO_USE } from './skill.ts'
export { WebSearchManager } from './manager.ts'
export type { ProviderDescriptor, ProviderOptions, SearchProviderFactory, FetchProviderFactory } from './contracts.ts'
export const name = '@klarkxy/dsh-web-search-manager'
export const inject = ['web', 'credentials', 'storageDomain', 'connection', 'webServer'] as const

declare module '@deepseek-ai/cordis' { interface Context { webSearchManager: WebSearchManager } }
type Host = Context & HostRpcContext & {
  credentials: { resolve(ref: ReturnType<typeof credentialRef>): Promise<{ value: string } | undefined> }
}
type SkillsHost = Context & {
  skills: {
    register(skill: {
      name: string
      description: string
      whenToUse: string
      content: string
      source: string
      invocation: { modelInvocable: boolean; userInvocable: boolean }
    }): () => void
  }
}
export async function apply(ctx: Context): Promise<void> {
  const logger = installPluginLogger(ctx, name)
  ctx.inject(['skills'], inner => {
    inner.effect(() => (inner as SkillsHost).skills.register({
      name: DEEP_RESEARCH_SKILL_NAME,
      description: DEEP_RESEARCH_SKILL_DESCRIPTION,
      whenToUse: DEEP_RESEARCH_SKILL_WHEN_TO_USE,
      content: DEEP_RESEARCH_SKILL,
      source: 'runtime',
      invocation: { modelInvocable: true, userInvocable: true },
    }), 'web-search-manager.skill')
  })
  const host = ctx as Host
  const domain = await ctx.storageDomain.open(webSettingsDomain).catch(error => {
    logger.fault('storage.open-failed', 'Failed to open web search settings domain.', error)
    throw error
  })
  // Own storage before a compatibility check can throw during startup.
  let managed: WebSearchManager | undefined
  let unregisterBuiltins: (() => void) | undefined
  // Keep explicit teardown ordered; Cordis starts separate async effects concurrently.
  ctx.effect(() => async () => {
    await managed?.dispose()
    unregisterBuiltins?.()
    await domain.close()
  }, 'web-search-manager.dispose')
  const table = domain.table('settings')
  const manager = managed = new WebSearchManager({
    web: ctx.web, initial: table.get('global'),
    resolveCredential: async ref => (await host.credentials.resolve(credentialRef(ref)))?.value,
    save: settings => table.put('global', settings),
    logger,
  })
  ctx.provide('webSearchManager', manager)
  ctx.on('credentials/reference-updated', () => { void manager.refresh() })
  ctx.on(WEB_PROVIDER_AVAILABILITY_EVENT, () => { void manager.refresh() })
  unregisterBuiltins = registerBuiltins(ctx.web, {
    settings: () => manager.status().settings,
    resolveCredential: async ref => (await host.credentials.resolve(credentialRef(ref)))?.value,
  })
  ctx.effect(() => registerHostRpc(host, WEB_SEARCH_RPC_CHANNEL, async (endpoint, payload, signal): Promise<RpcResult> => {
    try {
      signal.throwIfAborted()
      if (endpoint === 'status') return { ok: true, value: await manager.refresh() }
      if (endpoint === 'update') {
        const parsed = updateSchema.safeParse(payload)
        if (!parsed.success) return { ok: false, error: { code: 'WEB_INVALID_CONFIG', message: '网络搜索设置格式无效。', details: {} } }
        return { ok: true, value: await manager.update(parsed.data.settings, parsed.data.expectedRevision) }
      }
      if (endpoint === 'test') {
        // Testing is explicit, uses the same authorized registry, and sends no manuscript text.
        const result = await ctx.web.search({ query: 'IANA example domains', maxResults: 1 }, signal)
        logger.info('search.tested', 'Completed explicit web search connectivity test.', { sources: result.sources.length })
        return { ok: true, value: { sources: result.sources.length } }
      }
      return { ok: false, error: { code: 'WEB_INVALID_REQUEST', message: '未知操作。', details: {} } }
    } catch (error) {
      if (error instanceof WebError) {
        logger.debug('rpc.domain-error', error.message, { endpoint, code: error.code })
      } else {
        logger.error('rpc.internal-error', 'Unexpected web search manager RPC failure.', error, { endpoint })
      }
      return { ok: false, error: {
        code: error instanceof WebError ? error.code : 'WEB_REQUEST_FAILED',
        message: error instanceof WebError ? error.message : '网络设置操作失败，请刷新后重试。', details: {},
      } }
    }
  }, logger), 'web-search-manager.rpc')
}
declare module '@deepseek-ai/cordis' {
  interface Events {
    /** Repository extension: native providers announce a local availability change. */
    [WEB_PROVIDER_AVAILABILITY_EVENT](kind: 'search' | 'fetch', id: string): void
  }
}
