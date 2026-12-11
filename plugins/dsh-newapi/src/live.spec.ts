import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmPlugin from '@deepseek-ai/dsh-llm'
import { Config } from '@deepseek-ai/dsh-llm-pi-ai'
import { resolveProfiles } from '@deepseek-ai/dsh-llm-pi-ai/src/config.ts'
import { NewApiRuntime } from './index.js'

const credsPath = process.env.NEWAPI_LIVE_CREDS
const live = credsPath ? it : it.skip
const options = { syncIntervalMinutes: 60, defaultContextWindow: 128000, defaultMaxOutputTokens: 8192 }

function memorySettings() {
  const state = { revision: 1, user: { providers: {} as Record<string, unknown> } }
  return {
    state,
    describe: () => [{ ns: 'llm-pi-ai', revision: state.revision, user: state.user, value: state.user }],
    async mutate(ns: string, ops: Array<{ op: string; path: string[]; value?: unknown }>, expectedRevision: number) {
      expect(ns).toBe('llm-pi-ai')
      if (expectedRevision !== state.revision) throw Object.assign(new Error('conflict'), { code: 'SETTINGS_CONFLICT' })
      for (const op of ops) {
        const id = op.path[1]
        if (op.op === 'set') state.user.providers[id] = op.value
        if (op.op === 'unset') delete state.user.providers[id]
      }
      state.revision += 1
    },
  }
}
function memoryCredentials() {
  const records = new Map<string, unknown>()
  const refs = new Map<string, string>()
  return {
    refs,
    async readRecord(key: string) { return records.get(String(key)) as never },
    async modifyRecord(key: string, mutate: (current: unknown) => Promise<unknown>) { const next = await mutate(records.get(String(key))); if (next) records.set(String(key), next); return next as never },
    async deleteRecord(key: string) { records.delete(String(key)) },
    async listRecords() { return [...records.keys()].map(key => ({ key, kind: 'grant' })) as never },
    async resolve(ref: string) { const value = refs.get(String(ref)); return value ? { value, source: 'test' } : undefined },
    async set(ref: string, value: string) { refs.set(String(ref), value) },
    async unset(ref: string) { refs.delete(String(ref)) },
  }
}
async function chat(baseUrl: string, key: string, model: string) {
  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hello' }] }),
  })
  expect(res.status).toBe(200)
  return (await res.json() as { choices: Array<{ message: { content: string } }> }).choices[0].message.content
}

describe('live pi-ai profile generation', () => {
  live('ticks vip/cheap, stores working keys, registers live pi-ai routes, and unticks live', async () => {
    const parsed = JSON.parse(await readFile(credsPath!, 'utf8')) as { sites: Array<{ baseUrl: string; pat: string; userId: string; label: string }> }
    const settings = memorySettings()
    const credentials = memoryCredentials()
    const root = new Context()
    root.provide('settings', undefined, true)
    root.provide('credentials', undefined, true)
    ;(root as unknown as Record<string, unknown>).settings = settings
    ;(root as unknown as Record<string, unknown>).credentials = credentials
    root.plugin(LlmPlugin)
    await new Promise(resolve => setTimeout(resolve, 30))
    const runtime = new NewApiRuntime(root as never, options, await mkdtemp(join(tmpdir(), 'newapi-live-')))
    await runtime.load()
    for (const row of parsed.sites) await runtime.addSite(row)
    for (const row of runtime.state.sites) await runtime.syncSite(row.id)
    const [siteA, siteB] = runtime.state.sites
    expect(runtime.getStateSnapshot().piAiAvailable).toBe(true)
    await runtime.setGroupEnabled(siteA.id, 'vip', true)
    await runtime.setGroupEnabled(siteB.id, 'cheap', true)
    const viewA = runtime.getStateSnapshot().sites.find(row => row.siteId === siteA.id)!
    const viewB = runtime.getStateSnapshot().sites.find(row => row.siteId === siteB.id)!
    const vip = viewA.groups.find(row => row.name === 'vip')!
    const cheap = viewB.groups.find(row => row.name === 'cheap')!
    expect(vip.tokenStatus).toBe('ready')
    expect(cheap.tokenStatus).toBe('ready')
    expect(credentials.refs.get(vip.credentialRef!)).toMatch(/^sk-/)
    expect(credentials.refs.get(cheap.credentialRef!)).toMatch(/^sk-/)
    expect(await chat(parsed.sites[0].baseUrl, credentials.refs.get(vip.credentialRef!)!, 'mock-reasoner')).toContain('via site-a')
    expect(await chat(parsed.sites[1].baseUrl, credentials.refs.get(cheap.credentialRef!)!, 'mock-gpt')).toContain('via site-b')

    const registered = runtime.bridge.registeredProfiles()
    ;(Config as never as (value: unknown) => { providers: Record<string, never> })({ providers: registered })
    expect(() => resolveProfiles(registered as never, 'strict')).not.toThrow()
    const vipProfile = registered[vip.providerId!] as unknown as Record<string, unknown>
    const cheapProfile = registered[cheap.providerId!] as unknown as Record<string, unknown>
    expect(vipProfile).toMatchObject({ api: 'openai-completions', baseURL: `${parsed.sites[0].baseUrl}/v1`, apiKeyEnv: vip.credentialRef })
    expect(cheapProfile).toMatchObject({ api: 'openai-completions', baseURL: `${parsed.sites[1].baseUrl}/v1`, apiKeyEnv: cheap.credentialRef })
    expect(JSON.stringify(vipProfile)).toContain('mock-reasoner ·')
    expect(JSON.stringify(cheapProfile)).toContain('mock-gpt ·')
    expect(settings.state.user.providers).toEqual({})

    await runtime.setGroupEnabled(siteB.id, 'cheap', false)
    expect(runtime.bridge.registeredProfiles()[cheap.providerId!]).toBeUndefined()
    expect(credentials.refs.get(cheap.credentialRef!)).toBeUndefined()
    runtime.dispose()
  }, 180_000)
})
