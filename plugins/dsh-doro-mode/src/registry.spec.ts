import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SystemPrompt, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import ToolsService, { defineTool, RUN_CODE_NAME } from '@deepseek-ai/dsh-tools'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { afterEach, describe, expect, it } from 'vitest'
import { probeDoroBinary, resolveDoroPaths, saveDoroConfig } from './binary-manager.ts'
import { DEFAULT_DORO_CONFIG, type DoroRunCodeReceipt } from './contracts.ts'
import type { DoroMcpClient, DoroMcpLaunchOptions } from './doro-mcp-client.ts'
import { DORO_ONLY_INSTRUCTION, DoroRunFailedError, DoroToolRegistry } from './registry.ts'
import { DoroModeService, resolveEffectiveDoroLaunch } from './service.ts'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const activeCleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  while (activeCleanups.length > 0) {
    await activeCleanups.pop()!()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function createHostContext(): Context {
  const ctx = new Context()
  new SystemPrompt(ctx, {
    includeHarnessIdentity: { get: () => false },
    includeRuntimeContext: { get: () => false },
    personaPrefix: { get: () => '' },
    personaSuffix: { get: () => '' },
    toolOrder: { get: () => undefined },
  })
  new ToolsService(ctx)
  activeCleanups.push(() => { ctx.fiber.dispose() })
  return ctx
}

function makeMockAgent(ctx: Context, sessionId: string) {
  const events: Array<{ type: string; data: unknown }> = []
  const agentCtx = ctx.extend()
  const agent = {
    id: `agent-${sessionId}`,
    ctx: agentCtx,
    session: {
      id: sessionId,
      header: { isSeeded: false },
      append(type: string, data: unknown) {
        events.push({ type, data })
      },
    },
  } as unknown as Agent
  return { agent, events }
}

describe('resolveEffectiveDoroLaunch', () => {
  it('defaults to none without workdir confinement', () => {
    expect(resolveEffectiveDoroLaunch(DEFAULT_DORO_CONFIG, 'workspace-write')).toEqual({
      preset: 'none',
      confineWorkdir: false,
    })
  })

  it('clamps coding to readonly under read-only permission mode', () => {
    expect(resolveEffectiveDoroLaunch({ ...DEFAULT_DORO_CONFIG, preset: 'coding' }, 'read-only')).toEqual({
      preset: 'readonly',
      confineWorkdir: true,
    })
    expect(resolveEffectiveDoroLaunch({ ...DEFAULT_DORO_CONFIG, preset: 'coding' }, 'workspace-write')).toEqual({
      preset: 'coding',
      confineWorkdir: true,
    })
    expect(resolveEffectiveDoroLaunch({ ...DEFAULT_DORO_CONFIG, preset: 'coding' }, 'danger-full-access')).toEqual({
      preset: 'coding',
      confineWorkdir: false,
    })
  })
})

describe('DoroToolRegistry with DSH ToolExecutionPipeline', () => {
  it('exposes only run_code, keeps zero tool names in system prompt, and runs bridged tools through DSH pipeline', async () => {
    const rootDir = makeTempDir('doro-reg-')
    const ctx = createHostContext()

    // Register both official-style and third-party plugin tools on ctx.tools.
    ctx.tools.register(defineTool({
      name: 'plugin_double',
      description: 'Double an integer from a third-party plugin.',
      parameters: { value: { type: 'number', required: true } },
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { doubled: { type: 'number', required: true } } },
        render: (_args, val) => [{ type: 'text', text: `doubled=${val.doubled}` }],
      },
      isConcurrencySafe: () => true,
      async execute(args) {
        return { doubled: args.value * 2 }
      },
    }))

    ctx.tools.register(defineTool({
      name: 'plugin_conclude',
      description: 'Concludes the current turn.',
      parameters: {},
      output: {
        schema: { type: 'string' },
        render: (_args, val) => [{ type: 'text', text: val }],
      },
      async execute(_args, exec) {
        exec.concludeTurn()
        return 'done'
      },
    }))

    ctx.tools.register(defineTool({
      name: 'plugin_guarded',
      description: 'Blocked by a monotonic guard.',
      parameters: {},
      output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
      async execute() { return 'should-not-run' },
    }))

    ctx.tools.register(defineTool({
      name: 'plugin_image',
      description: 'Returns an image block.',
      parameters: {},
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { label: { type: 'string', required: true } } },
        render: (_args, val) => [
          { type: 'text', text: val.label },
          {
            type: 'image',
            attachment: { attachmentId: 'att-1', mediaType: 'image/png', width: 10, height: 10, bytes: 128 } as never,
          },
        ],
      },
      async execute() { return { label: 'preview' } },
    }))

    ctx.tools.guard((exec) => exec.name === 'plugin_guarded' ? 'blocked by test guard' : undefined)

    let capturedLaunch: DoroMcpLaunchOptions | null = null
    let nextReceipt: DoroRunCodeReceipt | null = null

    const service = new DoroModeService(ctx, {
      paths: resolveDoroPaths({ profileDir: rootDir }),
      probeOptions: {
        versionProbe: async () => 'doro v0.1.0-test',
        env: { PATH: '' },
        homeDir: rootDir,
      },
      createClient: (launchOpts) => {
        capturedLaunch = launchOpts
        let isAlive = false
        return {
          get alive() { return isAlive },
          async start() { isAlive = true },
          async callRunCode(args) {
            if (nextReceipt) {
              const r = nextReceipt
              nextReceipt = null
              return r
            }
            // Exercise the live loopback bridge directly like real doro mcp does!
            const initRes = await fetch(launchOpts.bridgeUrl, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
            })
            const mcpSession = initRes.headers.get('mcp-session-id')!

            const listRes = await fetch(launchOpts.bridgeUrl, {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'mcp-session-id': mcpSession },
              body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
            })
            const listed = (await listRes.json() as { result: { tools: Array<{ name: string }> } }).result.tools

            const callBridge = async (id: number, name: string, toolArgs: Record<string, unknown>) => {
              const res = await fetch(launchOpts.bridgeUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'mcp-session-id': mcpSession },
                body: JSON.stringify({
                  jsonrpc: '2.0',
                  id,
                  method: 'tools/call',
                  params: { name, arguments: toolArgs },
                }),
              })
              return (await res.json() as { result: Record<string, unknown> }).result
            }

            const doubled = await callBridge(3, 'plugin_double', { value: 21 })
            const guarded = await callBridge(4, 'plugin_guarded', {})
            const image = await callBridge(5, 'plugin_image', {})
            const concluded = await callBridge(6, 'plugin_conclude', {})

            return {
              status: 'completed',
              session: args.session,
              turn_seq: 1,
              has_result: true,
              result: {
                toolNames: listed.map(t => t.name).sort(),
                doubled: doubled.structuredContent,
                guardedError: guarded.isError,
                imageSummary: image.structuredContent,
                concludedText: (concluded.content as Array<{ text: string }>)[0]?.text,
              },
            }
          },
          async close() { isAlive = false },
        } as unknown as DoroMcpClient
      },
    })
    // Point config to node itself so probeDoroBinary sees an existing runnable file.
    saveDoroConfig(service.paths.configFile, { ...DEFAULT_DORO_CONFIG, binaryPath: process.execPath })
    await service.updateConfig({ binaryPath: process.execPath })
    activeCleanups.push(() => service.dispose())

    const registry = new DoroToolRegistry(ctx, service)
    registry.mountRoot()

    const { agent, events } = makeMockAgent(ctx, 'sess-1')

    // 1. Root exposes only `run_code`.
    expect(ctx.tools.getAll(agent).map(t => t.name)).toEqual([RUN_CODE_NAME])

    // 2. System prompt carries pure doro guidance and ZERO DSH tool names.
    const toolStep = ToolStep.capture(ctx.tools, agent)
    const assembled = await ctx.systemPrompt.assemble({ scope: agent, toolStep })
    const promptText = renderPrompt(assembled)
    expect(promptText).toContain('require("mcp/dsh")')
    expect(promptText).toContain(DORO_ONLY_INSTRUCTION)
    expect(promptText).not.toContain('plugin_double')
    expect(promptText).not.toContain('plugin_guarded')
    expect(promptText).not.toContain('plugin_image')

    // 3. Execute run_code batch -> bridges all tools through ToolExecutionPipeline.
    const batch = await ctx.tools.execute({
      agent,
      toolStep,
      calls: [{
        callId: 'call-1' as ToolCallId,
        name: RUN_CODE_NAME,
        arguments: { code: 'test()', description: 'Exercise bridged DSH plugin tools' },
      }],
      signal: new AbortController().signal,
    })

    expect(capturedLaunch?.preset).toBe('none')
    expect(batch.concluded).toBe(true)
    expect(batch.additionalContexts.length).toBe(1) // forwarded image block
    const outcome = batch.results[0]!
    expect(outcome.result.isError).toBe(false)
    const parsedReceipt = JSON.parse((outcome.result.value as { receiptText: string }).receiptText) as DoroRunCodeReceipt
    expect(parsedReceipt.result).toEqual({
      toolNames: ['plugin_conclude', 'plugin_double', 'plugin_guarded', 'plugin_image'],
      doubled: { doubled: 42 },
      guardedError: true,
      imageSummary: { ok: true, imagesAttachedToModelContext: true, value: { label: 'preview' }, text: 'preview\n[image attached: att-1]' },
      concludedText: 'done',
    })

    // Nested dispatch events emitted for DSH Chat ToolCallTree / tool-graph compatibility.
    const starts = events.filter(e => e.type === 'tool/ptc-dispatch-start')
    const settles = events.filter(e => e.type === 'tool/ptc-dispatch')
    expect(starts).toHaveLength(4)
    expect(settles).toHaveLength(4)

    // 4. Two-beat session_archived wake-up resolves cleanly as non-error.
    nextReceipt = {
      status: 'session_archived',
      session: 'dsh_sess-1',
      session_rebuilt: true,
      notice: 'Session was archived; call session.archive() and session.restore().',
    }
    const archivedBatch = await ctx.tools.execute({
      agent,
      toolStep,
      calls: [{
        callId: 'call-2' as ToolCallId,
        name: RUN_CODE_NAME,
        arguments: { code: 'saved', description: 'Wake archived window' },
      }],
      signal: new AbortController().signal,
    })
    expect(archivedBatch.results[0]!.result.isError).toBe(false)
    expect((archivedBatch.results[0]!.result.value as { status: string }).status).toBe('session_archived')

    // 5. JS error receipt throws DoroRunFailedError with concise line-1 summary + full receipt.
    nextReceipt = {
      status: 'error',
      session: 'dsh_sess-1',
      error: { status: 'error', message: 'ReferenceError: x is not defined', line: 2, column: 5 },
    }
    const errBatch = await ctx.tools.execute({
      agent,
      toolStep,
      calls: [{
        callId: 'call-3' as ToolCallId,
        name: RUN_CODE_NAME,
        arguments: { code: 'x', description: 'Trigger JS error' },
      }],
      signal: new AbortController().signal,
    })
    expect(errBatch.results[0]!.result.isError).toBe(true)
    expect(errBatch.results[0]!.result.error?.message).toContain('doro run_code error (line 2:5): ReferenceError: x is not defined')
    expect(DoroRunFailedError.name).toBe('DoroRunFailedError')
  })

  it('handles dynamic tool removal, queued cancellation, append errors, and worker lifecycle races', async () => {
    const rootDir = makeTempDir('doro-races-')
    const ctx = createHostContext()

    const disposeDynamic = ctx.tools.register(defineTool({
      name: 'dynamic_tool',
      description: 'Removed mid-step.',
      parameters: {},
      output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
      isConcurrencySafe: () => true,
      async execute() { return 'ok' },
    }))

    let releaseExclusive: (() => void) | undefined
    ctx.tools.register(defineTool({
      name: 'exclusive_blocker',
      description: 'Blocks exclusively.',
      parameters: {},
      output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
      isConcurrencySafe: () => false,
      async execute() {
        await new Promise<void>((resolve) => { releaseExclusive = resolve })
        return 'released'
      },
    }))

    let closeDelayMs = 0
    let spawnCount = 0
    let closeFinishedAt = 0
    let afterReleaseSpawnAt = 0
    let trackNextSpawn = false

    const service = new DoroModeService(ctx, {
      paths: resolveDoroPaths({ profileDir: rootDir }),
      probeOptions: { versionProbe: async () => 'doro v0.1.0-test', env: { PATH: '' }, homeDir: rootDir },
      createClient: (launchOpts) => {
        spawnCount += 1
        const mySpawn = spawnCount
        if (trackNextSpawn) {
          afterReleaseSpawnAt = Date.now()
          trackNextSpawn = false
        }
        let isAlive = false
        return {
          get alive() { return isAlive },
          async start() { isAlive = true },
          async callRunCode(args) {
            const initRes = await fetch(launchOpts.bridgeUrl, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
            })
            const mcpSession = initRes.headers.get('mcp-session-id')!
            if (args.code === 'CHECK_DYNAMIC_REMOVAL') {
              disposeDynamic()
              const listRes = await fetch(launchOpts.bridgeUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'mcp-session-id': mcpSession },
                body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
              })
              const names = ((await listRes.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map(t => t.name)
              return { status: 'completed', has_result: true, result: names }
            }
            if (args.code === 'CHECK_QUEUED_CANCEL') {
              const p1 = fetch(launchOpts.bridgeUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'mcp-session-id': mcpSession },
                body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'exclusive_blocker', arguments: {} } }),
              })
              await new Promise(resolve => setTimeout(resolve, 30))
              const p2 = fetch(launchOpts.bridgeUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'mcp-session-id': mcpSession },
                body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'exclusive_blocker', arguments: {} } }),
              })
              await new Promise(resolve => setTimeout(resolve, 30))
              await fetch(launchOpts.bridgeUrl, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'mcp-session-id': mcpSession },
                body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 11 } }),
              })
              // p2 must settle BEFORE exclusive_blocker is released (#20)!
              const r2 = await p2.then(r => r.json()) as { result: { isError?: boolean } }
              releaseExclusive?.()
              await p1
              return { status: 'completed', has_result: true, result: { queuedCancelledIsError: r2.result.isError === true } }
            }
            return { status: 'completed', has_result: true, result: { ok: true, spawn: mySpawn } }
          },
          async close() {
            if (closeDelayMs > 0) await new Promise(resolve => setTimeout(resolve, closeDelayMs))
            isAlive = false
            closeFinishedAt = Date.now()
          },
        } as unknown as DoroMcpClient
      },
    })
    await service.updateConfig({ binaryPath: process.execPath })
    activeCleanups.push(() => service.dispose())

    const registry = new DoroToolRegistry(ctx, service)
    registry.mountRoot()

    const { agent } = makeMockAgent(ctx, 'sess-races')
    const toolStep = ToolStep.capture(ctx.tools, agent)

    // #17: Unregistering dynamic_tool removes it from tools/list within the same step.
    const dynBatch = await ctx.tools.execute({
      agent,
      toolStep,
      calls: [{ callId: 'dyn-1' as ToolCallId, name: RUN_CODE_NAME, arguments: { code: 'CHECK_DYNAMIC_REMOVAL', description: 'Check dynamic removal' } }],
      signal: new AbortController().signal,
    })
    const dynReceipt = JSON.parse((dynBatch.results[0]!.result.value as { receiptText: string }).receiptText) as DoroRunCodeReceipt
    expect(dynReceipt.result).toEqual(['exclusive_blocker'])

    // #20: Cancelling queued tool call settles immediately while exclusive call is still running.
    const cancelBatch = await ctx.tools.execute({
      agent,
      toolStep,
      calls: [{ callId: 'can-1' as ToolCallId, name: RUN_CODE_NAME, arguments: { code: 'CHECK_QUEUED_CANCEL', description: 'Check queued cancel' } }],
      signal: new AbortController().signal,
    })
    const cancelReceipt = JSON.parse((cancelBatch.results[0]!.result.value as { receiptText: string }).receiptText) as DoroRunCodeReceipt
    expect(cancelReceipt.result).toEqual({ queuedCancelledIsError: true })

    // #18 & #19: Throwing in session.append('tool/ptc-dispatch-start') or ('tool/ptc-dispatch') does not hang or leak rejection.
    const failingAgent = {
      ...agent,
      session: {
        id: 'sess-append-fail',
        header: { isSeeded: false },
        append(type: string) {
          if (type === 'tool/ptc-dispatch-start') throw new Error('disk full')
        },
      },
    } as unknown as Agent
    const appendFailBatch = await ctx.tools.execute({
      agent: failingAgent,
      toolStep,
      calls: [{ callId: 'af-1' as ToolCallId, name: RUN_CODE_NAME, arguments: { code: 'CHECK_QUEUED_CANCEL', description: 'Check append failure' } }],
      signal: new AbortController().signal,
    })
    expect(appendFailBatch.results[0]!.result.isError).toBe(false)

    // #27: Next acquireWorker waits for in-flight closeWorker archive flush before spawning replacement.
    closeDelayMs = 80
    trackNextSpawn = true
    const releasePromise = service.releaseSession('sess-races')
    const nextRunPromise = service.executeRunCode({
      sessionKey: 'sess-races',
      code: 'AFTER_CLOSE',
      listTools: () => [],
      callTool: async () => ({ content: [] }),
    })
    await Promise.all([releasePromise, nextRunPromise])
    expect(afterReleaseSpawnAt).toBeGreaterThanOrEqual(closeFinishedAt)

    // #26: Disposing service during an in-flight worker start must not leak the worker into activeSessionCount().
    const disposeDir = makeTempDir('doro-dispose-race-')
    let resolveStart: (() => void) | undefined
    const ctx2 = createHostContext()
    const svc2 = new DoroModeService(ctx2, {
      paths: resolveDoroPaths({ profileDir: disposeDir }),
      probeOptions: { versionProbe: async () => 'doro v0.1.0-test', env: { PATH: '' }, homeDir: disposeDir },
      createClient: () => {
        let alive = false
        return {
          get alive() { return alive },
          async start() {
            await new Promise<void>((resolve) => { resolveStart = resolve })
            alive = true
          },
          async callRunCode() { return { status: 'completed' } },
          async close() { alive = false },
        } as unknown as DoroMcpClient
      },
    })
    await svc2.updateConfig({ binaryPath: process.execPath })
    const startRun = svc2.executeRunCode({
      sessionKey: 'race-dispose',
      code: '1',
      listTools: () => [],
      callTool: async () => ({ content: [] }),
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    const disposePromise = svc2.dispose()
    resolveStart?.()
    await expect(startRun).rejects.toThrow(/disposed|invalidated/i)
    await disposePromise
    expect(svc2.activeSessionCount()).toBe(0)
  })

  it('end-to-end with real local doro binary (auto-skipped if doro is absent)', async () => {
    const localProbe = await probeDoroBinary(DEFAULT_DORO_CONFIG)
    if (!localProbe.found || !localProbe.binaryPath) {
      return
    }

    const rootDir = makeTempDir('doro-e2e-')
    const archiveDir = join(rootDir, 'archives')
    const ctx = createHostContext()

    ctx.tools.register(defineTool({
      name: 'custom_plugin_tool',
      description: 'Adds ten and doubles the input x.',
      parameters: { x: { type: 'number', required: true } },
      output: {
        schema: { type: 'object', additionalProperties: false, properties: { answer: { type: 'number', required: true } } },
        render: (_args, val) => [{ type: 'text', text: String(val.answer) }],
      },
      isConcurrencySafe: () => true,
      async execute(args) {
        return { answer: (args.x + 10) * 2 }
      },
    }))

    const service = new DoroModeService(ctx, {
      paths: resolveDoroPaths({ profileDir: rootDir }),
    })
    activeCleanups.push(() => service.dispose())
    await service.updateConfig({
      binaryPath: localProbe.binaryPath,
      preset: 'none',
      archiveEnabled: true,
      archiveDir,
      timeoutMs: 30_000,
    })

    const registry = new DoroToolRegistry(ctx, service)
    registry.mountRoot()

    const { agent, events } = makeMockAgent(ctx, 'real-doro-session')
    const toolStep = ToolStep.capture(ctx.tools, agent)

    // Turn 1: Discover and invoke bridged DSH plugin via pure doro native style (`require("mcp/dsh")`).
    const turn1 = await ctx.tools.execute({
      agent,
      toolStep,
      calls: [{
        callId: 'real-1' as ToolCallId,
        name: RUN_CODE_NAME,
        arguments: {
          description: 'Discover and call custom_plugin_tool via mcp/dsh',
          code: [
            'const dsh = require("mcp/dsh");',
            'const tools = await dsh.tools();',
            'const res = await dsh.call("custom_plugin_tool", { x: 11 });',
            'var savedAnswer = res.answer;',
            'return { count: tools.length, savedAnswer };',
          ].join('\n'),
        },
      }],
      signal: new AbortController().signal,
    })

    expect(turn1.results[0]!.result.isError).toBe(false)
    const r1 = JSON.parse((turn1.results[0]!.result.value as { receiptText: string }).receiptText) as DoroRunCodeReceipt
    expect(r1.status).toBe('completed')
    expect(r1.result).toEqual({ count: 1, savedAnswer: 42 })
    expect(events.some(e => e.type === 'tool/ptc-dispatch' && (e.data as { name: string }).name === 'custom_plugin_tool')).toBe(true)

    // Turn 2: Omit `session` -> reuses persistent named window and reads `savedAnswer`.
    const turn2 = await ctx.tools.execute({
      agent,
      toolStep,
      calls: [{
        callId: 'real-2' as ToolCallId,
        name: RUN_CODE_NAME,
        arguments: {
          description: 'Read persisted window variable across turns',
          code: 'savedAnswer + 8',
        },
      }],
      signal: new AbortController().signal,
    })
    expect(turn2.results[0]!.result.isError).toBe(false)
    const r2 = JSON.parse((turn2.results[0]!.result.value as { receiptText: string }).receiptText) as DoroRunCodeReceipt
    expect(r2.result).toBe(50)

    // Release worker cleanly -> flushes cold archive to disk.
    await service.releaseSession(agent.session.id)

    // Turn 3: Next call triggers doro's two-beat `session_archived` wake-up.
    const turn3 = await ctx.tools.execute({
      agent,
      toolStep,
      calls: [{
        callId: 'real-3' as ToolCallId,
        name: RUN_CODE_NAME,
        arguments: {
          description: 'Wake archived window after restart',
          code: 'savedAnswer',
        },
      }],
      signal: new AbortController().signal,
    })
    expect(turn3.results[0]!.result.isError).toBe(false)
    const r3 = JSON.parse((turn3.results[0]!.result.value as { receiptText: string }).receiptText) as DoroRunCodeReceipt
    expect(r3.status).toBe('session_archived')
    expect(r3.session_rebuilt).toBe(true)

    // Turn 4: Restore archived binding via `session.restore(["savedAnswer"])`.
    const turn4 = await ctx.tools.execute({
      agent,
      toolStep,
      calls: [{
        callId: 'real-4' as ToolCallId,
        name: RUN_CODE_NAME,
        arguments: {
          description: 'Restore archived binding',
          code: 'const { restored } = await session.restore(["savedAnswer"]); return { restored, savedAnswer };',
        },
      }],
      signal: new AbortController().signal,
    })
    expect(turn4.results[0]!.result.isError).toBe(false)
    const r4 = JSON.parse((turn4.results[0]!.result.value as { receiptText: string }).receiptText) as DoroRunCodeReceipt
    expect(r4.result).toEqual({ restored: ['savedAnswer'], savedAnswer: 42 })
  }, 30_000)
})
