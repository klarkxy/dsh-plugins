import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { registerHostRpc, type HostRpcContext } from '@klarkxy/dsh-plugin-kit/host-rpc'
import { installPluginLogger } from '@klarkxy/dsh-plugin-kit/logger'
import { AcpLlmAdapter, type AcpAdapterHost, type StoredAcpSession } from './adapter.ts'
import { AcpAccountManager, type StoredAcpAccount, type StoredCustomAgent } from './accounts.ts'
import { Config, normalizeCustomAgents, type PluginConfig } from './config.ts'
import { AcpEngine, type AcpAgentDefinition } from './engine.ts'
import { DshMcpBridgeServer } from './mcp-server.ts'
import { validateCommand } from './spawn.ts'

export const name = '@klarkxy/dsh-acp-agents'
export const inject = ['llm', 'agents', 'workingDirectory', 'permissionPresets', 'approval', 'storageDomain', 'attachments', 'webServer', 'connection'] as const
export const CHANNEL = '/dsh-acp-agents'
export { Config }
export { AcpEngine } from './engine.ts'
export { AcpLlmAdapter, parseAcpRoute, acpLlmError } from './adapter.ts'
export { permissionHandler, selectMode, readOnlyMustRefuse } from './permissions.ts'
export { launchSpec, validateCommand } from './spawn.ts'
export { DshMcpBridgeServer } from './mcp-server.ts'
export { bridgeableTools, ACP_MCP_EXCLUDED_TOOLS } from './adapter.ts'
export { BUILTIN_CLIS, accountEnvironment, supportsAccounts, copyableLoginCommand } from './catalog.ts'
export { AcpAccountManager, extractLoginDetails } from './accounts.ts'

const storedSessionSchema = z.object({
  version: z.literal(1),
  route: z.string().min(1).max(160),
  acpSessionId: z.string().min(1).max(300).optional(),
  cwd: z.string().min(1).max(4096),
  deliveredMessageIds: z.array(z.string().min(1).max(300)).max(100),
}).strict()

const storedAccountSchema = z.object({
  version: z.literal(1),
  cli: z.string().min(1).max(48),
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),
  name: z.string().min(1).max(80),
  createdAt: z.number().int().nonnegative(),
}).strict()

const storedCustomAgentSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,48}$/),
  name: z.string().min(1).max(80),
  command: z.string().min(1).max(4096),
  args: z.array(z.string().max(1000)).max(32),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
}).strict()

export const acpAgentsDomain = defineDomain({
  name: 'dsh_acp_agents',
  version: 2,
  compatibleVersions: [1],
  tables: {
    sessions: domainTable<string, StoredAcpSession>(storedSessionSchema),
    accounts: domainTable<string, StoredAcpAccount>(storedAccountSchema),
    custom_agents: domainTable<string, StoredCustomAgent>(storedCustomAgentSchema),
  },
})

export function routeDefinitions(config: PluginConfig): AcpAgentDefinition[] {
  return normalizeCustomAgents(config.customAgents).map(agent => {
    validateCommand(agent.command)
    return {
      route: `acp-custom-${agent.id}`,
      name: agent.name,
      command: agent.command,
      args: agent.args,
    }
  })
}

type Host = Context & AcpAdapterHost & {
  llm: Context['llm']
  storageDomain: { open(spec: typeof acpAgentsDomain): Promise<{
    table(name: 'sessions'): {
      get(key: string): StoredAcpSession | undefined
      put(key: string, value: StoredAcpSession): Promise<void>
    }
    table(name: 'accounts'): {
      get(key: string): StoredAcpAccount | undefined
      put(key: string, value: StoredAcpAccount): Promise<void>
      delete(key: string): Promise<boolean>
      entries(): IterableIterator<[string, StoredAcpAccount]>
    }
    table(name: 'custom_agents'): {
      get(key: string): StoredCustomAgent | undefined
      put(key: string, value: StoredCustomAgent): Promise<void>
      delete(key: string): Promise<boolean>
      entries(): IterableIterator<[string, StoredCustomAgent]>
    }
    close(): Promise<void>
  }> }
}

function row(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
}

export async function apply(ctx: Context, config: PluginConfig = {}): Promise<void> {
  const logger = installPluginLogger(ctx, name)
  const host = ctx as Host
  const profile = ctx.get('profileContext') as { dir?: string } | undefined
  if (!profile?.dir) throw new Error('dsh-acp-agents requires the launcher profile directory.')
  const engine = new AcpEngine({ logger })
  const domain = await host.storageDomain.open(acpAgentsDomain)
  const table = domain.table('sessions')
  const manager = new AcpAccountManager({
    engine,
    profileDir: profile.dir,
    accounts: domain.table('accounts'),
    customAgents: domain.table('custom_agents'),
    configCustomAgents: normalizeCustomAgents(config.customAgents),
    logger,
  })
  let adapter!: AcpLlmAdapter
  const mcp = new DshMcpBridgeServer((sessionId, name, args) => adapter.handleMcpCall(sessionId, name, args), logger)
  adapter = new AcpLlmAdapter(engine, host, {
    get: key => table.get(key),
    put: async (key, value) => { await table.put(key, value) },
  }, logger, mcp, {
    authError: route => manager.markRouteAuth(route, 'signed-out'),
    success: route => manager.markRouteSuccess(route),
  })

  let registration: (() => void) & { replace?(providers: string[]): void } | undefined
  const syncRoutes = (routes: string[]): void => {
    if (registration) registration.replace?.(routes)
    else if (routes.length) registration = host.llm.registerAdapter(routes, adapter) as (() => void) & { replace?(providers: string[]): void }
  }
  syncRoutes(await manager.refresh())

  const refreshRoutes = async (probeVersions = false, signal?: AbortSignal, rescan = false): Promise<string[]> => {
    const routes = await manager.refresh({ probeVersions, signal, rescan })
    syncRoutes(routes)
    return routes
  }

  ctx.effect(() => registerHostRpc(ctx as unknown as HostRpcContext, CHANNEL, async (endpoint, payload, signal) => {
    try {
      const input = row(payload)
      if (endpoint === 'acp.state.get') {
        if (input.probeVersions === true) await refreshRoutes(true, signal)
        return { ok: true, value: manager.state() }
      }
      if (endpoint === 'acp.refresh') {
        await refreshRoutes(true, signal, true)
        return { ok: true, value: manager.state() }
      }
      if (endpoint === 'acp.account.add') {
        await manager.addAccount(input)
        await refreshRoutes(false, signal)
        return { ok: true, value: manager.state() }
      }
      if (endpoint === 'acp.account.delete') {
        await manager.deleteAccount(input)
        await refreshRoutes(false, signal)
        return { ok: true, value: manager.state() }
      }
      if (endpoint === 'acp.account.check') {
        await manager.checkStatus(input)
        return { ok: true, value: manager.state() }
      }
      if (endpoint === 'acp.login.start') return { ok: true, value: await manager.startLogin(input) }
      if (endpoint === 'acp.login.cancel') return { ok: true, value: manager.cancelLogin(input) }
      if (endpoint === 'acp.custom.upsert') {
        await manager.upsertCustomAgent(input)
        await refreshRoutes(false, signal)
        return { ok: true, value: manager.state() }
      }
      if (endpoint === 'acp.custom.delete') {
        await manager.deleteCustomAgent(input)
        await refreshRoutes(false, signal)
        return { ok: true, value: manager.state() }
      }
      throw new Error(`Unknown endpoint: ${endpoint}`)
    } catch (error) {
      logger.warn('rpc.rejected', 'ACP agents RPC request failed.', error, { endpoint })
      return { ok: false, error: { code: 'acp-agents/rejected', message: error instanceof Error ? error.message : String(error) } }
    }
  }, { isEndpoint: endpoint => /^acp\.[a-z][a-zA-Z.]*$/.test(endpoint), logger }), 'acp-agents.rpc')

  ctx.effect(() => async () => {
    registration?.()
    await adapter.dispose()
    await mcp.close()
    await engine.dispose()
    await domain.close()
  }, 'acp-agents.lifecycle')
}
