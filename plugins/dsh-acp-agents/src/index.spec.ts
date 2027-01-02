import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'

type RpcHandler = (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<{ ok: boolean; value?: unknown; error?: { message?: string } }>
let rpcHandler: RpcHandler | undefined
vi.mock('@klarkxy/dsh-plugin-kit/host-rpc', () => ({
  registerHostRpc: (_ctx: unknown, _channel: string, handler: RpcHandler) => { rpcHandler = handler; return () => {} },
}))

import { apply } from './index.ts'

const contexts: Context[] = []
const profiles: string[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const dir of profiles.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

function memoryTable() {
  const map = new Map<string, unknown>()
  return {
    get: (key: string) => map.get(key),
    put: async (key: string, value: unknown) => { map.set(key, value) },
    delete: async (key: string) => map.delete(key),
    entries: () => map.entries(),
    map,
  }
}

async function mounted() {
  const ctx = new Context()
  contexts.push(ctx)
  const tables = { sessions: memoryTable(), accounts: memoryTable(), custom_agents: memoryTable() }
  const registrations: string[][] = []
  const replaces: string[][] = []
  const dir = await mkdtemp(join(tmpdir(), 'acp-index-test-'))
  profiles.push(dir)
  ctx.provide('profileContext', { dir } as never)
  ctx.provide('storageDomain', { open: async () => ({ table: (name: keyof typeof tables) => tables[name], close: async () => {} }) } as never)
  ctx.provide('webServer', {} as never)
  ctx.provide('connection', {} as never)
  ctx.provide('agents', { get: () => undefined } as never)
  ctx.provide('workingDirectory', { get: () => undefined, defaultDirectory: dir } as never)
  ctx.provide('permissionPresets', { resolve: () => undefined } as never)
  ctx.provide('approval', { request: async () => { throw new Error('not in test') } } as never)
  ctx.provide('attachments', { get: async () => undefined } as never)
  ctx.provide('llm', {
    registerAdapter: (routes: string[]) => {
      registrations.push([...routes])
      const dispose = (() => {}) as (() => void) & { replace(routes: string[]): void }
      dispose.replace = routes => replaces.push([...routes])
      return dispose
    },
  } as never)
  const oldPathEntries = Object.keys(process.env).filter(key => key.toUpperCase() === 'PATH').map(key => [key, process.env[key]] as const)
  for (const [key] of oldPathEntries) delete process.env[key]
  try { await apply(ctx as never) } finally {
    for (const [key, value] of oldPathEntries) if (value !== undefined) process.env[key] = value
  }
  return { registrations, replaces, tables }
}

describe('plugin route refresh wiring', () => {
  it('defers adapter registration while no routes exist, then registers and replaces routes', async () => {
    const { registrations, replaces, tables } = await mounted()
    expect(registrations).toEqual([])
    expect(rpcHandler).toBeTypeOf('function')

    const added = await rpcHandler!('acp.custom.upsert', { name: 'x', command: process.execPath, args: ['--version'] }, new AbortController().signal)
    expect(added.ok).toBe(true)
    expect(registrations).toEqual([['acp-custom-x']])
    expect(tables.custom_agents.map.has('x')).toBe(true)

    const removed = await rpcHandler!('acp.custom.delete', { id: 'x' }, new AbortController().signal)
    expect(removed.ok).toBe(true)
    expect(replaces.at(-1)).toEqual([])
  })

  it('returns structured validation errors instead of throwing through RPC', async () => {
    await mounted()
    const result = await rpcHandler!('acp.account.add', { cli: 'claude', id: '../bad', name: 'Bad' }, new AbortController().signal)
    expect(result.ok).toBe(false)
    expect(result.error?.message).toMatch(/Account id/)
    const unknown = await rpcHandler!('acp.unknown', {}, new AbortController().signal)
    expect(unknown.ok).toBe(false)
    expect(unknown.error?.message).toMatch(/Unknown endpoint/)
  })
})
