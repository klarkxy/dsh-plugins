import { Context } from '@deepseek-ai/cordis'
import { AuxiliaryModel, AuxiliaryModelError } from '@deepseek-ai/dsh-auxiliary-model'
import * as auxiliaryModelSlot from '@deepseek-ai/dsh-auxiliary-model/slot'
import { LlmError, type GenerateOptions, type LlmCallConfig, type LlmModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { bindSessionTitleModel } from '@deepseek-ai/dsh-session-title-llm'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@klarkxy/dsh-plugin-kit/host-rpc', () => ({ registerHostRpc: () => () => {} }))
import { apply } from './index.ts'
import type { SessionTitleProvider } from './native-slot.ts'

const DEFAULT_CANDIDATES = [
  { provider: 'deepseek-account', model: 'deepseek-flash' },
  { provider: 'deepseek-official', model: 'deepseek-flash' },
] as const

function modelInfo(provider: string, id: string, efforts?: readonly string[]): LlmModelInfo {
  return {
    provider,
    id,
    name: id,
    ...(efforts
      ? {
          reasoning: {
            efforts: efforts.map(effort => ({ id: effort as never, name: effort })),
            defaultEffort: efforts.at(-1) as never,
          },
        }
      : {}),
  }
}

async function setupRuntime(options: {
  withAuxiliaryModel?: boolean
  withSlotRow?: boolean
  catalog?: ReadonlyArray<{ provider: string; model: string }>
  sharedModel?: 'automatic' | { provider: string; model: string }
  sharedEffort?: string | undefined
  slotModel?: 'auxiliary' | 'primary' | { provider: string; model: string } | undefined
  slotEffort?: string | undefined
  modelEfforts?: Record<string, readonly string[] | undefined>
  defaultModel?: { provider: string; model: string }
  pendingModel?: { provider: string; model: string } | null
  recordedModel?: { provider: string; model: string }
  entryId?: string
} = {}) {
  const root = new Context()
  const provide = root.provide.bind(root) as (name: string, value: unknown) => void
  const catalog = new Set((options.catalog ?? []).map(item => `${item.provider}/${item.model}`))
  const seen: GenerateOptions[] = []
  const prepared: Array<{ config: LlmCallConfig }> = []

  const llm = {
    isModelInCatalog: vi.fn(async (provider: string, model: string) => catalog.has(`${provider}/${model}`)),
    prepareCall: vi.fn(async (config: LlmCallConfig, _signal?: AbortSignal, configure?: (controls: Record<string, unknown>, info: LlmModelInfo) => Record<string, unknown>) => {
      const key = `${config.provider}/${config.model}`
      const efforts = options.modelEfforts && key in options.modelEfforts
        ? options.modelEfforts[key]
        : ['low', 'medium', 'high']
      const info = modelInfo(config.provider, config.model, efforts)
      const controls = configure ? configure({ maxTokens: config.maxTokens }, info) : { maxTokens: config.maxTokens }
      const resolved = { ...config, ...controls } as LlmCallConfig
      prepared.push({ config: resolved })
      return {
        config: resolved,
        stream: async function* (generateOptions: GenerateOptions): AsyncIterable<StreamChunk> {
          seen.push(generateOptions)
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '0903 | Fix | Native slot' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    }),
    resolveCallConfig: vi.fn(async () => { throw new Error('unused') }),
  }

  let registeredProvider: SessionTitleProvider | undefined
  const session = {
    id: 's1',
    snapshotEvents: () => [],
    requestHeader: () => options.recordedModel ? { config: options.recordedModel } : undefined,
  }

  provide('llm', llm)
  provide('sessionTitle', {
    register(provider: SessionTitleProvider) {
      registeredProvider = provider
      return () => { if (registeredProvider === provider) registeredProvider = undefined }
    },
    get: () => undefined,
    refresh: async () => undefined,
  })
  provide('sessions', { get: (id: string) => id === 's1' ? session : undefined })
  provide('loader', { entries: () => [], update: async () => {} })
  provide('storageDomain', {
    open: async () => ({
      table: () => ({ get: () => undefined, put: async () => {} }),
      close: async () => {},
    }),
  })
  provide('connection', {})
  provide('webServer', {})
  provide('agents', { get: (id: string) => id === 's1' ? { session } : undefined })
  provide('sessionProjections', { stateOf: () => ({ pending: options.pendingModel }) })
  const currentSelection = vi.fn(() => options.defaultModel)
  provide('agentDefaultModel', { currentSelection })

  let auxConfig: {
    model: 'automatic' | { provider: string; model: string }
    reasoningEffort?: string
    candidates: ReadonlyArray<{ provider: string; model: string }>
  } = {
    model: options.sharedModel ?? 'automatic',
    ...(options.sharedEffort !== undefined ? { reasoningEffort: options.sharedEffort } : {}),
    candidates: DEFAULT_CANDIDATES,
  }
  let slotConfig: {
    model?: 'auxiliary' | 'primary' | { provider: string; model: string }
    reasoningEffort?: string
  } = {
    ...(options.slotModel !== undefined ? { model: options.slotModel } : {}),
    ...(options.slotEffort !== undefined ? { reasoningEffort: options.slotEffort } : {}),
  }

  let auxFork: ReturnType<Context['plugin']> | undefined
  if (options.withAuxiliaryModel !== false) {
    auxFork = root.plugin(AuxiliaryModel, auxConfig as never)
    await auxFork.await()
  }

  let slotFork: ReturnType<Context['plugin']> | undefined
  if (options.withAuxiliaryModel !== false && options.withSlotRow !== false) {
    slotFork = root.plugin({
      name: 'auxiliary-model-session-title-row',
      inject: ['auxiliaryModel'],
      Config: auxiliaryModelSlot.Config,
      apply(child: Context, config: auxiliaryModelSlot.Config) {
        Object.defineProperty(child.fiber, 'entry', {
          configurable: true,
          value: { options: { id: 'auxiliary-model-session-title' } },
        })
        auxiliaryModelSlot.apply(child, config)
      },
    }, slotConfig as never)
    await slotFork.await()
  }

  const pluginFork = root.plugin({
    name: 'current-title-bundle-test',
    async apply(child: Context) {
      if (options.entryId !== undefined) {
        Object.defineProperty(child.fiber, 'entry', {
          configurable: true,
          value: { options: { id: options.entryId } },
        })
      }
      await apply(child)
    },
  })
  await pluginFork.await()

  return {
    root,
    llm,
    seen,
    prepared,
    currentSelection,
    async updateShared(patch: Partial<Pick<typeof auxConfig, 'model' | 'reasoningEffort'>>) {
      auxConfig = { ...auxConfig, ...patch }
      if (auxConfig.reasoningEffort === undefined) delete auxConfig.reasoningEffort
      await auxFork?.update(auxConfig as never)
    },
    async updateSlot(patch: Partial<typeof slotConfig>) {
      slotConfig = { ...slotConfig, ...patch }
      if (slotConfig.model === undefined) delete slotConfig.model
      if (slotConfig.reasoningEffort === undefined) delete slotConfig.reasoningEffort
      await slotFork?.update(slotConfig as never)
    },
    pluginFork,
    generate(route?: { provider: string; model: string }) {
      if (!registeredProvider) throw new Error('provider was not registered')
      return registeredProvider.generate({
        session,
        messages: [{ seq: 1, text: 'Fix login regression' }],
        ...(route ? { route } : {}),
        signal: new AbortController().signal,
      })
    },
  }
}

describe('dsh-current-title native AuxiliaryModel integration', () => {
  it('uses automatic auxiliary candidate by default with lowest effort and skips primary lookup', async () => {
    const rt = await setupRuntime({
      entryId: 'current-title',
      catalog: [{ provider: 'deepseek-account', model: 'deepseek-flash' }],
      defaultModel: { provider: 'primary-p', model: 'primary-m' },
    })
    try {
      const result = await rt.generate()
      expect(result.model).toEqual({ provider: 'deepseek-account', model: 'deepseek-flash' })
      expect(rt.seen[0]?.provider).toBe('deepseek-account')
      expect(rt.seen[0]?.model).toBe('deepseek-flash')
      expect(rt.seen[0]?.reasoningEffort).toBe('low')
      expect(rt.currentSelection).not.toHaveBeenCalled()
      expect(rt.root.auxiliaryModel.list()).toEqual([
        expect.objectContaining({
          id: 'session-title',
          rowId: 'current-title',
          settingsNs: 'auxiliary-model-session-title',
          defaultModel: 'auxiliary',
          defaultEffort: 'lowest',
          notice: 'sessionLog',
        }),
      ])
    } finally {
      await rt.root.fiber.dispose()
    }
  })

  it('falls back to lazy conversation primary when automatic finds no candidate, and obeys pinned shared auxiliary', async () => {
    const rt = await setupRuntime({
      catalog: [],
      defaultModel: { provider: 'host-p', model: 'host-m' },
      recordedModel: { provider: 'rec-p', model: 'rec-m' },
      pendingModel: { provider: 'pend-p', model: 'pend-m' },
    })
    try {
      // Automatic with empty catalog falls back to lazy primary: request.route wins, then pending.
      const fromRequest = await rt.generate({ provider: 'req-p', model: 'req-m' })
      expect(fromRequest.model).toEqual({ provider: 'req-p', model: 'req-m' })
      expect(rt.seen[0]?.reasoningEffort).toBe('low')

      const fromPending = await rt.generate()
      expect(fromPending.model).toEqual({ provider: 'pend-p', model: 'pend-m' })

      // Pinning the shared auxiliary model applies immediately and keeps session-title's lowest effort
      // even when the shared auxiliary effort is set to 'high'.
      await rt.updateShared({ model: { provider: 'aux-p', model: 'aux-m' }, reasoningEffort: 'high' })
      const fromSharedAux = await rt.generate()
      expect(fromSharedAux.model).toEqual({ provider: 'aux-p', model: 'aux-m' })
      expect(rt.seen[2]?.reasoningEffort).toBe('low')
    } finally {
      await rt.root.fiber.dispose()
    }
  })

  it('honors live primary and explicit model overrides plus explicit reasoningEffort on auxiliary-model-session-title', async () => {
    const rt = await setupRuntime({
      sharedModel: { provider: 'aux-p', model: 'aux-m' },
      defaultModel: { provider: 'host-p', model: 'host-m' },
      modelEfforts: {
        'host-p/host-m': ['minimal', 'medium', 'high'],
        'explicit-p/explicit-m': ['low', 'high'],
        'no-effort-p/no-effort-m': undefined,
      },
    })
    try {
      // Switch task preference to 'primary' -> ignores shared auxiliary, resolves host default.
      await rt.updateSlot({ model: 'primary' })
      const primaryResult = await rt.generate()
      expect(primaryResult.model).toEqual({ provider: 'host-p', model: 'host-m' })
      expect(rt.seen[0]?.reasoningEffort).toBe('minimal')

      // Switch task preference to explicit { provider, model } with explicit reasoningEffort 'high'.
      await rt.updateSlot({ model: { provider: 'explicit-p', model: 'explicit-m' }, reasoningEffort: 'high' })
      const explicitResult = await rt.generate()
      expect(explicitResult.model).toEqual({ provider: 'explicit-p', model: 'explicit-m' })
      expect(rt.seen[1]?.reasoningEffort).toBe('high')

      // Explicit unsupported reasoningEffort rejects with UNSUPPORTED_REASONING_EFFORT.
      await rt.updateSlot({ reasoningEffort: 'ultra' })
      await expect(rt.generate()).rejects.toSatisfy(
        error => error instanceof LlmError && error.code === 'UNSUPPORTED_REASONING_EFFORT',
      )

      // Model without reasoning support with cleared effort omits reasoningEffort cleanly.
      await rt.updateSlot({ model: { provider: 'no-effort-p', model: 'no-effort-m' }, reasoningEffort: undefined })
      const plainResult = await rt.generate()
      expect(plainResult.model).toEqual({ provider: 'no-effort-p', model: 'no-effort-m' })
      expect(rt.seen[2]?.reasoningEffort).toBeUndefined()
    } finally {
      await rt.root.fiber.dispose()
    }
  })

  it('falls back cleanly to primary + lowest effort when ctx.auxiliaryModel is absent', async () => {
    const rt = await setupRuntime({
      withAuxiliaryModel: false,
      defaultModel: { provider: 'host-p', model: 'host-m' },
    })
    try {
      const result = await rt.generate()
      expect(result.model).toEqual({ provider: 'host-p', model: 'host-m' })
      expect(rt.seen[0]?.reasoningEffort).toBe('low')
    } finally {
      await rt.root.fiber.dispose()
    }

    const emptyRt = await setupRuntime({ withAuxiliaryModel: false })
    try {
      await expect(emptyRt.generate()).rejects.toSatisfy(
        error => error instanceof AuxiliaryModelError && error.code === 'AUXILIARY_MODEL_UNAVAILABLE',
      )
    } finally {
      await emptyRt.root.fiber.dispose()
    }
  })

  it('coexists with built-in bindSessionTitleModel without AUXILIARY_TASK_CONFLICT and transfers bundle rowId cleanly', async () => {
    const rt = await setupRuntime({ entryId: 'current-title', withSlotRow: true })
    const changed = vi.fn()
    rt.root.on('auxiliary-model/changed', changed)
    try {
      // Built-in session-title-llm binding shares the exact descriptor, so overlapping
      // startup/shutdown never triggers AUXILIARY_TASK_CONFLICT.
      const builtin = rt.root.plugin({
        name: 'builtin-session-title-sim',
        apply(child: Context) {
          bindSessionTitleModel(child, 'builtin')
        },
      })
      await builtin.await()
      expect(rt.root.auxiliaryModel.list()).toHaveLength(1)
      expect(rt.root.auxiliaryModel.list()[0]?.rowId).toBe('current-title')

      // Disposing current-title hands the slot back to the built-in owner (rowId undefined).
      await rt.pluginFork.dispose()
      expect(rt.root.auxiliaryModel.list()).toHaveLength(1)
      expect(rt.root.auxiliaryModel.list()[0]?.rowId).toBeUndefined()
      expect(changed).toHaveBeenCalled()

      // Disposing built-in removes the slot completely.
      await builtin.dispose()
      expect(rt.root.auxiliaryModel.list()).toEqual([])
    } finally {
      await rt.root.fiber.dispose()
    }
  })

  it('does not bind an auxiliary model slot when another title provider blocks ownership', async () => {
    const root = new Context()
    const provide = root.provide.bind(root) as (name: string, value: unknown) => void
    provide('llm', {
      isModelInCatalog: vi.fn(async () => false),
      prepareCall: vi.fn(),
      resolveCallConfig: vi.fn(),
    })
    provide('sessionTitle', {
      owner: () => 'third-party-provider',
      register() { throw new Error('slot already occupied by third-party-provider') },
      get: () => undefined,
      refresh: async () => undefined,
    })
    provide('sessions', { get: () => undefined })
    provide('loader', { entries: () => [], update: async () => {} })
    provide('storageDomain', {
      open: async () => ({
        table: () => ({ get: () => undefined, put: async () => {} }),
        close: async () => {},
      }),
    })
    provide('connection', {})
    provide('webServer', {})
    provide('agents', { get: () => undefined })
    provide('sessionProjections', { stateOf: () => undefined })
    provide('agentDefaultModel', { currentSelection: () => undefined })

    const auxFork = root.plugin(AuxiliaryModel, { model: 'automatic', candidates: DEFAULT_CANDIDATES } as never)
    await auxFork.await()

    const pluginFork = root.plugin({
      name: 'current-title-blocked-test',
      async apply(child: Context) {
        await apply(child)
      },
    })
    await pluginFork.await()
    try {
      expect(root.currentTitle.support.weOwn).toBe(false)
      expect(root.auxiliaryModel.list()).toEqual([])
    } finally {
      await root.fiber.dispose()
    }
  })
})
