import { describe, expect, it, vi } from 'vitest'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { callLlmText, resolveFeatureModel, type LlmTextCaller, type LlmTextRequest } from './llm-call.ts'

const request = (signal = new AbortController().signal): LlmTextRequest => ({
  plugin: 'test', route: { provider: 'p', model: 'm' }, system: 'system', text: 'input', maxTokens: 100, signal,
})
async function* output(): AsyncIterable<StreamChunk> {
  yield { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

describe('native text call ownership', () => {
  it.each([
    { requested: undefined, resolved: undefined, expected: undefined },
    { requested: undefined, resolved: 8192, expected: 8192 },
    { requested: 100, resolved: undefined, expected: 100 },
    { requested: 100, resolved: 8192, expected: 100 },
    { requested: 100, resolved: 64, expected: 64 },
  ])('uses output settings requested=$requested resolved=$resolved', async ({ requested, resolved, expected }) => {
    const seen: GenerateOptions[] = []
    const prepareCall = vi.fn(async (config: Parameters<LlmTextCaller['prepareCall']>[0]) => ({
      config: { ...config, maxTokens: resolved },
      stream: (options: GenerateOptions) => { seen.push(options); return output() },
    }))
    const llm = { prepareCall, resolveCallConfig: vi.fn() } as unknown as LlmTextCaller
    const { maxTokens: _maxTokens, ...base } = request()
    await callLlmText(llm, { ...base, ...(requested !== undefined ? { maxTokens: requested } : {}) })
    if (requested === undefined) expect(prepareCall.mock.calls[0]?.[0]).not.toHaveProperty('maxTokens')
    else expect(prepareCall.mock.calls[0]?.[0].maxTokens).toBe(requested)
    if (expected === undefined) expect(seen[0]).not.toHaveProperty('maxTokens')
    else expect(seen[0]?.maxTokens).toBe(expected)
  })

  it('passes configure into preparation and preserves ordinary adapter defaults', async () => {
    const seen: GenerateOptions[] = []
    const prepareCall = vi.fn(async (config: Parameters<LlmTextCaller['prepareCall']>[0], _signal?: AbortSignal, configure?: Parameters<LlmTextCaller['prepareCall']>[2]) => {
      const selected = configure?.({ maxTokens: config.maxTokens }, { provider: 'p', id: 'm', name: 'm', reasoning: {
        efforts: [{ id: 'opaque-min' as never, name: 'Minimum' }, { id: 'opaque-max' as never, name: 'Maximum' }], defaultEffort: 'opaque-max' as never,
      } })
      return { config: { ...config, reasoningEffort: 'opaque-max', ...selected }, stream: (options: GenerateOptions) => { seen.push(options); return output() } }
    })
    const llm = { prepareCall, resolveCallConfig: vi.fn() } as unknown as LlmTextCaller
    await callLlmText(llm, request())
    expect(seen[0]?.reasoningEffort).toBe('opaque-max')
    expect(prepareCall.mock.calls[0]?.[2]).toBeUndefined()
    await callLlmText(llm, { ...request(), configure: (controls, model) => ({ ...controls, reasoningEffort: model.reasoning!.efforts[0]!.id }) })
    expect(seen[1]?.reasoningEffort).toBe('opaque-min')
  })

  it('waits for asynchronous iterator cleanup after cancellation', async () => {
    const controller = new AbortController()
    const entered = Promise.withResolvers<void>()
    const closing = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const llm = { resolveCallConfig: vi.fn(), prepareCall: async (config: unknown) => ({ config,
      stream: () => ({ [Symbol.asyncIterator]: () => ({
        async next() {
          entered.resolve()
          await new Promise<void>(resolve => controller.signal.addEventListener('abort', () => resolve(), { once: true }))
          return { done: false, value: { type: 'finish', reason: { kind: 'stop' } } }
        },
        async return() { closing.resolve(); await release.promise; return { done: true } },
      }) }),
    }) } as unknown as LlmTextCaller
    const pending = callLlmText(llm, request(controller.signal))
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    let settled = false
    void pending.then(() => { settled = true }, () => { settled = true })
    await entered.promise
    controller.abort()
    await closing.promise
    expect(settled).toBe(false)
    release.resolve()
    await rejected
    expect(settled).toBe(true)
  })

  it('packs stable context before the live text and leaves plain calls untouched', async () => {
    const seen: GenerateOptions[] = []
    const llm = { resolveCallConfig: vi.fn(), prepareCall: async (config: unknown) => ({ config,
      stream: (options: GenerateOptions) => { seen.push(options); return output() } }) } as unknown as LlmTextCaller
    await callLlmText(llm, request())
    const plain = seen[0]?.messages[0]
    expect(plain?.content).toEqual([{ type: 'text', text: 'input' }])
    await callLlmText(llm, { ...request(), feature: 'review', context: ['facts', 'facts2'] })
    const enriched = seen[1]?.messages[0]
    expect(enriched?.content).toEqual([{ type: 'text',
      text: '<auxiliary-context feature="review">\nfacts\nfacts2\n</auxiliary-context>\n<request>\ninput\n</request>' }])
    // One user message with one text block: no model-visible history is forged.
    expect(seen[1]?.messages).toHaveLength(1)
  })

  it('passes every usable host usage field through without inventing missing ones', async () => {
    async function* full(): AsyncIterable<StreamChunk> {
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 20, cacheWriteTokens: 3, totalTokens: 38, reasoningTokens: 2 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const llm = { resolveCallConfig: vi.fn(), prepareCall: async (config: unknown) => ({ config,
      stream: () => full() }) } as unknown as LlmTextCaller
    const result = await callLlmText(llm, request())
    expect(result).toEqual({ text: 'done', provider: 'p', model: 'm',
      inputTokens: 10, outputTokens: 5, cacheReadTokens: 20, cacheWriteTokens: 3, totalTokens: 38, reasoningTokens: 2 })
    // reasoningTokens is reported, not folded into outputTokens.
    expect(result.outputTokens).toBe(5)

    async function* partial(): AsyncIterable<StreamChunk> {
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } }
      yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 2 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    const sparse = { resolveCallConfig: vi.fn(), prepareCall: async (config: unknown) => ({ config,
      stream: () => partial() }) } as unknown as LlmTextCaller
    const trimmed = await callLlmText(sparse, request())
    expect(trimmed).toEqual({ text: 'done', provider: 'p', model: 'm', inputTokens: 7, outputTokens: 2 })
    expect('totalTokens' in trimmed).toBe(false)
    expect('cacheReadTokens' in trimmed).toBe(false)
    expect('reasoningTokens' in trimmed).toBe(false)

    const bare = { resolveCallConfig: vi.fn(), prepareCall: async (config: unknown) => ({ config,
      stream: () => output() }) } as unknown as LlmTextCaller
    const none = await callLlmText(bare, request())
    expect(none).toEqual({ text: 'done', provider: 'p', model: 'm' })
    expect('inputTokens' in none).toBe(false)
  })
})

describe('resolveFeatureModel', () => {
  const sessionHost = (options: {
    pending?: { provider: string; model: string; reasoningEffort?: string } | null
    recorded?: { provider: string; model: string; reasoningEffort?: string }
    adapterDefaultEffort?: boolean
    hostDefault?: { provider: string; model: string; reasoningEffort?: string }
  }) => ({
    agents: {
      get: (id: string) => id === 's'
        ? {
            session: {
              requestHeader: () => options.recorded
                ? {
                    config: options.recorded,
                    ...(options.adapterDefaultEffort ? { adapterDefaults: { reasoningEffort: true } } : {}),
                  }
                : undefined,
            },
          }
        : undefined,
    },
    sessionProjections: {
      stateOf: () => ({ pending: options.pending }),
    },
    agentDefaultModel: {
      currentSelection: () => options.hostDefault,
    },
  })

  it('prefers explicit saved route, then pending session, then recorded session, then host default', () => {
    const saved = { provider: 'f-p', model: 'f-m', reasoningEffort: 'low' }
    const pending = { provider: 'pend-p', model: 'pend-m', reasoningEffort: 'high' }
    const recorded = { provider: 'rec-p', model: 'rec-m', reasoningEffort: 'medium' }
    const hostDefault = { provider: 'host-p', model: 'host-m' }

    const full = sessionHost({ pending, recorded, hostDefault })
    expect(resolveFeatureModel(full, saved, 's')).toEqual(saved)
    expect(resolveFeatureModel(full, undefined, 's')).toEqual(pending)
    expect(resolveFeatureModel(sessionHost({ pending: null, recorded, hostDefault }), undefined, 's')).toEqual(recorded)
    expect(resolveFeatureModel(sessionHost({ pending: null, recorded, adapterDefaultEffort: true, hostDefault }), undefined, 's'))
      .toEqual({ provider: 'rec-p', model: 'rec-m' })
    expect(resolveFeatureModel(sessionHost({ hostDefault }), undefined, 's')).toEqual(hostDefault)
    expect(resolveFeatureModel(full, undefined, 'other')).toEqual(hostDefault)
    expect(resolveFeatureModel({}, undefined, 's')).toBeUndefined()
  })
})
