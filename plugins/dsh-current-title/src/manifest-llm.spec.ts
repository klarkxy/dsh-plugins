import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import semver from 'semver'
import type { LlmRuntime } from '@deepseek-ai/dsh-llm'
import { callLlmText, type LlmTextCaller } from '@klarkxy/dsh-plugin-kit'
import { defaultGenerateConfig } from './contracts.ts'
import { generateCurrentTitle } from './generate.ts'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const llmPackage = '@deepseek-ai/dsh-llm'
const require = createRequire(import.meta.url)
const llmRoot = dirname(require.resolve(`${llmPackage}/package.json`))
const installed = JSON.parse(readFileSync(join(llmRoot, 'package.json'), 'utf8')).version as string

describe('current title host compatibility', () => {
  it('requires the oldest LLM version that accepts configure', () => {
    // The floor is 0.2.1: `configure` shipped there. `LlmRequestPurposeMap`
    // (0.2.2) is type-only — runtime carries `purpose` as model-hidden
    // transport metadata and accepts unfamiliar values, so the floor stays.
    const target = manifest.devDependencies[llmPackage]
    expect(semver.gte(target, '0.2.1-rc.1', { includePrerelease: true })).toBe(true)
    expect(manifest.engines.dsh).toBe('>=0.4.0-rc.1')
    expect(manifest.peerDependencies[llmPackage]).toBe('>=0.2.1-rc.1')
    expect(manifest.peerDependenciesMeta[llmPackage].optional).toBe(true)
    for (const pkg of ['@deepseek-ai/dsh-auxiliary-model', '@deepseek-ai/dsh-session-title-llm']) {
      expect(manifest.peerDependencies[pkg]).toBe('>=0.4.0-rc.1')
      expect(manifest.peerDependenciesMeta[pkg]?.optional).toBe(true)
    }
    expect(semver.satisfies(installed, manifest.peerDependencies[llmPackage], { includePrerelease: true })).toBe(true)
  })

  it('reaches native prepareCall with the title configure callback', async () => {
    let seen: Parameters<LlmRuntime['prepareCall']>[2]
    const llm: LlmTextCaller = {
      async prepareCall(_config, _signal, configure) {
        seen = configure
        return {
          config: { provider: 'p', model: 'm', maxTokens: 80 },
          stream: async function* () {
            yield { type: 'block-end', index: 0, block: { type: 'text', text: '0903 | Fix | login' } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
      async resolveCallConfig() { throw new Error('unused') },
    }
    const title = await generateCurrentTitle({
      llm, host: {}, route: { provider: 'p', model: 'm' }, config: defaultGenerateConfig('auto'),
      sessionId: 's', messages: [{ seq: 1, text: 'Fix login' }], signal: new AbortController().signal, isCurrent: () => true,
    })
    expect(title.title).toContain('login')
    expect(seen).toEqual(expect.any(Function))
    const request = { plugin: 'title', route: { provider: 'p', model: 'm' }, system: 's', text: 't', maxTokens: 80, signal: new AbortController().signal, configure: seen }
    let forwarded: unknown
    await callLlmText({
      async prepareCall(_config, _signal, configure) {
        forwarded = configure
        return { config: { provider: 'p', model: 'm' }, stream: async function* () {
          yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        } }
      },
      async resolveCallConfig() { throw new Error('unused') },
    }, request)
    expect(forwarded).toBe(seen)
  })
})
