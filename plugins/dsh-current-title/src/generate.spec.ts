import { describe, expect, it, vi } from 'vitest'
import type { AuxiliarySlot } from '@deepseek-ai/dsh-auxiliary-model'
import type { LlmTextCaller, LlmTextRequest, LlmTextResult } from '@klarkxy/dsh-plugin-kit'
import { defaultGenerateConfig, DEFAULT_TITLE_PROMPTS, TITLE_CALL_FEATURE } from './contracts.ts'
import { generateCurrentTitle, renderTitlePrompt, resolveConversationModel, systemPrompt, titleModelRoute } from './generate.ts'
import { FRAME_PREFIX } from './input.ts'

const llm: LlmTextCaller = {
  prepareCall: async () => { throw new Error('unused') },
  resolveCallConfig: async () => { throw new Error('unused') },
}

async function generateWith(
  call: (request: LlmTextRequest) => Promise<LlmTextResult>,
  options: {
    host: unknown
    slot?: AuxiliarySlot
    sessionId: string
    messages: Array<{ seq: number; text: string }>
    prompt?: string
    route?: { provider: string; model: string }
    localePreference?: string
    isCurrent?: () => boolean
    now?: Date
  },
) {
  const kit = await import('@klarkxy/dsh-plugin-kit')
  const spy = vi.spyOn(kit, 'callLlmText').mockImplementation(async (_llm, request) => call(request))
  try {
    return await generateCurrentTitle({
      llm,
      ...(options.slot ? { slot: options.slot } : {}),
      host: options.host,
      config: defaultGenerateConfig('auto'),
      sessionId: options.sessionId,
      messages: options.messages,
      prompt: options.prompt,
      route: options.route,
      localePreference: options.localePreference,
      signal: new AbortController().signal,
      isCurrent: options.isCurrent ?? (() => true),
      now: options.now,
    })
  } finally {
    spy.mockRestore()
  }
}

describe('generateCurrentTitle', () => {
  it('renders the built-in default prompt with {{date}} and preserves plain-text output', async () => {
    const now = new Date(2026, 8, 3, 12)
    const seen: LlmTextRequest[] = []
    const result = await generateWith(async request => {
      seen.push(request)
      return { text: '0903 | 修复 | 登录回调失败', provider: 'host', model: 'chat' }
    }, {
      host: { agentDefaultModel: { currentSelection: () => ({ provider: 'host', model: 'chat' }) } },
      sessionId: 's1',
      messages: [
        { seq: 1, text: '旧任务已经完成' },
        { seq: 2, text: '现在修复登录回调失败' },
      ],
      now,
    })
    expect(result.title).toBe('0903 | 修复 | 登录回调失败')
    expect(result.messageSeqs).toEqual([1, 2])
    expect(result.model).toEqual({ provider: 'host', model: 'chat' })
    expect(seen[0]?.route).toEqual({ provider: 'host', model: 'chat' })
    expect(seen[0]?.system).toBe(DEFAULT_TITLE_PROMPTS.zh.replaceAll('{{date}}', '0903'))
    expect(seen[0]?.system).not.toContain('{"type"')
    expect(seen[0]?.feature).toBe(TITLE_CALL_FEATURE)
    expect(seen[0]?.context).toBe(FRAME_PREFIX)
    expect(seen[0]?.text).toBe(JSON.stringify([{ seq: 1, text: '旧任务已经完成' }, { seq: 2, text: '现在修复登录回调失败' }]))
  })

  it('lets custom prompts directly control output format without appending JSON rules or wrapping', async () => {
    const now = new Date(2026, 11, 25, 12)
    const seen: LlmTextRequest[] = []
    const result = await generateWith(async request => {
      seen.push(request)
      return { text: '🚀 1225 Auth refactor', provider: 'deepseek', model: 'chat' }
    }, {
      host: {},
      sessionId: 's1',
      messages: [{ seq: 1, text: 'Refactor auth flow' }],
      prompt: 'Prefix with an emoji and {{date}}, then 3 words.',
      route: { provider: 'deepseek', model: 'chat' },
      now,
    })
    expect(seen[0]?.system).toBe('Prefix with an emoji and 1225, then 3 words.')
    expect(seen[0]?.route).toEqual({ provider: 'deepseek', model: 'chat' })
    expect(result.title).toBe('🚀 1225 Auth refactor')
    expect(renderTitlePrompt('', 'en', now)).toBe(DEFAULT_TITLE_PROMPTS.en.replaceAll('{{date}}', '1225'))
    expect(systemPrompt(defaultGenerateConfig(), '', 'en', now)).toBe(DEFAULT_TITLE_PROMPTS.en.replaceAll('{{date}}', '1225'))
    expect(titleModelRoute({ provider: '', model: '' })).toBeUndefined()
  })

  it('resolves request.route -> pending session -> recorded session -> host default', async () => {
    const host = {
      agents: {
        get: (id: string) => id === 's1'
          ? { session: { requestHeader: () => ({ config: { provider: 'recorded', model: 'rec-m' } }) } }
          : undefined,
      },
      sessionProjections: {
        stateOf: () => ({ pending: { provider: 'pending', model: 'pend-m' } }),
      },
      agentDefaultModel: {
        currentSelection: () => ({ provider: 'default', model: 'def-m' }),
      },
    }
    expect(resolveConversationModel(host, 's1', { provider: 'req', model: 'req-m' })).toEqual({ provider: 'req', model: 'req-m' })
    expect(resolveConversationModel(host, 's1')).toEqual({ provider: 'pending', model: 'pend-m' })
    expect(resolveConversationModel({ ...host, sessionProjections: { stateOf: () => ({ pending: null }) } }, 's1'))
      .toEqual({ provider: 'recorded', model: 'rec-m' })
    expect(resolveConversationModel(host, 'other')).toEqual({ provider: 'default', model: 'def-m' })
    expect(resolveConversationModel({}, 's1')).toBeUndefined()
  })

  it('delegates route and configure directly to the auxiliary slot with a lazy primary reader', async () => {
    const seen: LlmTextRequest[] = []
    const defaultSpy = vi.fn(() => ({ provider: 'primary', model: 'chat' }))
    const customConfigure: NonNullable<LlmTextRequest['configure']> = controls => ({ ...controls, reasoningEffort: 'high' as never })
    let primaryInvoked = false
    const slot: AuxiliarySlot = {
      resolve: vi.fn(async (primary) => {
        expect(typeof primary).toBe('function')
        return { route: { provider: 'aux', model: 'flash' }, requestedEffort: 'high', configure: customConfigure }
      }),
    }
    const result = await generateWith(async request => {
      seen.push(request)
      return { text: '0903 | Fix | Slot route', provider: request.route.provider, model: request.route.model }
    }, {
      host: { agentDefaultModel: { currentSelection: () => { primaryInvoked = true; return defaultSpy() } } },
      slot,
      sessionId: 's1',
      messages: [{ seq: 1, text: 'Fix slot routing' }],
    })
    expect(primaryInvoked).toBe(false)
    expect(defaultSpy).not.toHaveBeenCalled()
    expect(seen[0]?.route).toEqual({ provider: 'aux', model: 'flash' })
    expect(seen[0]?.configure).toBe(customConfigure)
    expect(result.model).toEqual({ provider: 'aux', model: 'flash' })
  })

  it('aborts cleanly if superseded while the auxiliary slot is resolving', async () => {
    let current = true
    const slot: AuxiliarySlot = {
      resolve: vi.fn(async () => {
        current = false
        return { route: { provider: 'aux', model: 'flash' }, configure: controls => controls }
      }),
    }
    const call = vi.fn(async () => ({ text: 'unused', provider: 'aux', model: 'flash' }))
    await expect(generateWith(call, {
      host: {},
      slot,
      sessionId: 's1',
      messages: [{ seq: 1, text: 'Superseded during resolve' }],
      isCurrent: () => current,
    })).rejects.toMatchObject({ code: 'superseded' })
    expect(call).not.toHaveBeenCalled()
  })

  it('never forwards reasoning effort and marks the call as a session title', async () => {
    const seen: LlmTextRequest[] = []
    const host = { agentDefaultModel: { currentSelection: () => ({ provider: 'g', model: 'm', reasoningEffort: 'high' }) } }
    await generateWith(async request => {
      seen.push(request)
      return { text: '0903 | 修复 | 登录修复', provider: 'g', model: 'm' }
    }, {
      host,
      sessionId: 's1',
      messages: [{ seq: 1, text: '修复登录' }],
    })
    expect(seen[0]?.route).toEqual({ provider: 'g', model: 'm' })
    expect(seen[0]?.purpose).toBe('session-title')
    const configure = seen[0]!.configure!
    const controls = { maxTokens: 200 }
    expect(configure(controls, { provider: 'g', id: 'm', name: 'm', reasoning: {
      efforts: [{ id: 'z-min' as never, name: 'Minimum' }, { id: 'a-max' as never, name: 'Maximum' }], defaultEffort: 'a-max' as never,
    } })).toEqual({ maxTokens: 200, reasoningEffort: 'z-min' })
    expect(configure(controls, { provider: 'g', id: 'm', name: 'm' })).toEqual(controls)
  })

  it('uses the DSH locale preference when rendering the built-in default prompt', async () => {
    const now = new Date(2026, 8, 3, 12)
    const seen: LlmTextRequest[] = []
    const result = await generateWith(async request => {
      seen.push(request)
      return { text: '0903 | Fix | login callback', provider: 'p', model: 'm' }
    }, {
      host: { agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } },
      sessionId: 's1',
      messages: [{ seq: 1, text: '现在修复登录回调失败' }],
      localePreference: 'en-US',
      now,
    })
    expect(seen[0]?.system).toBe(DEFAULT_TITLE_PROMPTS.en.replaceAll('{{date}}', '0903'))
    expect(result.title).toBe('0903 | Fix | login callback')
  })

  it('rejects stale work before calling the model', async () => {
    await expect(generateWith(async () => ({ text: '0903 | Fix | x', provider: 'p', model: 'm' }), {
      host: { agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) } },
      sessionId: 's1',
      messages: [{ seq: 1, text: '修复登录' }],
      isCurrent: () => false,
    })).rejects.toThrow(/no longer current/)
  })

  it('fails when neither request, session, nor host has a conversation model', async () => {
    await expect(generateWith(async () => ({ text: 'unused', provider: 'p', model: 'm' }), {
      host: {},
      sessionId: 's1',
      messages: [{ seq: 1, text: '修复登录' }],
    })).rejects.toThrow(/对话模型/)
  })
})
