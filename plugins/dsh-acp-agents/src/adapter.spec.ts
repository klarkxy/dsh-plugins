import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { markAgentLoopRequest, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { AcpLlmAdapter, acpLlmError, bridgeableTools, type AcpAdapterHost, type StoredAcpSession } from './adapter.ts'
import { AcpEngine, rejectPermission } from './engine.ts'
import { DshMcpBridgeServer } from './mcp-server.ts'
import { launchSpec, validateCommand } from './spawn.ts'

const fixture = join(import.meta.dirname, '../test/fake-agent.mjs')
const route = 'acp-custom-fake'

function textMessage(role: 'user' | 'assistant', id: string, text: string) {
  const source = role === 'user' ? { kind: 'user' } : { kind: 'model', provider: route, model: 'default' }
  return { id, role, source, content: [{ type: 'text', text }] } as never
}

function toolSchema(name: string) {
  return { name, description: `${name} description`, parameters: { type: 'object', properties: { value: { type: 'string' } } } } as never
}

function toolResultMessage(id: string, callId: string, text: string, isError = false) {
  return {
    id,
    role: 'tool',
    source: { kind: 'tool', callId },
    toolCallId: callId,
    content: [{ type: 'text', text }],
    isError,
  } as never
}

function emittedToolCalls(chunks: StreamChunk[]): Array<{ id: string; name: string; arguments: string }> {
  return chunks.flatMap(chunk => chunk.type === 'block-end' && chunk.block.type === 'tool-call'
    ? [{ id: String(chunk.block.id), name: chunk.block.name, arguments: chunk.block.arguments }]
    : [])
}

function toolFinishCount(chunks: StreamChunk[]): number {
  return chunks.filter(chunk => chunk.type === 'finish' && chunk.reason.kind === 'tool-calls').length
}

function contextMessage(id: string, text: string) {
  return { id, role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text }] } as never
}

function imageMessage(id: string) {
  const attachment = { attachmentId: 'image-1', mediaType: 'image/png', bytes: 3, width: 1, height: 1, name: 'pixel.png' }
  return { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'image', attachment }] } as never
}

function options(input: Partial<GenerateOptions> & { messages: never[] }): GenerateOptions {
  return markAgentLoopRequest({ provider: route, model: 'default', messages: input.messages, ...input } as GenerateOptions)
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

async function mcpPost(endpoint: { url: string; token: string }, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: unknown }> {
  const response = await fetch(endpoint.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, json: text ? JSON.parse(text) : undefined }
}

function rawHttpPost(url: string, headers: Record<string, string>, body: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'POST', headers }, res => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    req.on('error', reject)
    req.end(body)
  })
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  return predicate()
}

function readLog(path: string): Array<Record<string, unknown>> {
  try { return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>) }
  catch { return [] }
}

interface Harness {
  engine: AcpEngine
  adapter: AcpLlmAdapter
  host: AcpAdapterHost
  store: Map<string, StoredAcpSession>
  approval: ReturnType<typeof vi.fn>
  log: string
  dir: string
  mcp: DshMcpBridgeServer
}

function harness(env: Record<string, string> = {}, existingDir?: string, idleMs = 30_000): Harness {
  const dir = existingDir ?? mkdtempSync(join(tmpdir(), 'dsh-acp-test-'))
  const log = join(dir, 'events.jsonl')
  const engine = new AcpEngine({
    idleMs,
    launch: command => ({
      command: process.execPath,
      args: [fixture],
      env: { ...process.env, FAKE_ACP_LOG: log, ...env },
      displayPath: command,
    }),
  })
  engine.updateRoutes([{ route, name: 'Fake', command: 'fake', args: [] }])
  const store = new Map<string, StoredAcpSession>()
  const approval = vi.fn(async () => 'allowed-once')
  const agent = { id: 'session-1', cwd: dir }
  const host: AcpAdapterHost = {
    approval: { request: approval },
    agents: { get: id => id === 'session-1' ? agent : undefined },
    workingDirectory: { get: () => dir, defaultDirectory: dir },
    permissionPresets: { current: () => 'default', resolve: () => ({ sandbox: 'workspace-write' }) },
  }
  let adapter!: AcpLlmAdapter
  const mcp = new DshMcpBridgeServer((sessionId, name, args, signal) => adapter.handleMcpCall(sessionId, name, args, signal))
  adapter = new AcpLlmAdapter(engine, host, {
    get: key => store.get(key),
    put: (key, value) => { store.set(key, value) },
  }, undefined, mcp)
  mcpInstances.push(mcp)
  return { engine, adapter, host, store, approval, log, dir, mcp }
}

const cleanups: Array<() => Promise<void>> = []
const mcpInstances: DshMcpBridgeServer[] = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
  while (mcpInstances.length) await mcpInstances.pop()!.close()
})

describe('AcpLlmAdapter', () => {
  it('streams text, reasoning, compact tool lines and a paired finish without billing context size', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const chunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      messages: [textMessage('user', 'u1', 'hello')],
    })))
    const texts = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
    const reasoning = chunks.filter(chunk => chunk.type === 'reasoning-delta').map(chunk => chunk.text).join('')
    expect(texts).toContain('fake answer')
    expect(reasoning).toContain('thinking about the task')
    expect(reasoning).toContain('[tool] Read files')
    expect(chunks.some(chunk => chunk.type === 'usage')).toBe(false)
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    const starts = chunks.filter(chunk => chunk.type === 'block-start').map(chunk => chunk.index)
    const ends = chunks.filter(chunk => chunk.type === 'block-end').map(chunk => chunk.index)
    expect(ends.sort()).toEqual(starts.sort())
    const events = readLog(h.log)
    const prompt = events.find(event => event.type === 'prompt')
    expect(String(prompt?.text)).toContain('DeepSeek Harness bridge')
    expect(String(prompt?.text)).toContain('hello')
    expect(String(prompt?.text)).not.toContain('DSH system prompt')
  })

  it('never starts a cancelled prompt and rejects concurrent generation during setup', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const request = options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'hello')] })
    const cancelled = await collect(h.adapter.stream(markAgentLoopRequest({ ...request, signal: AbortSignal.abort() })))
    expect(cancelled.at(-1)).toMatchObject({ reason: { kind: 'aborted' } })
    expect(h.engine.liveProcessCount()).toBe(0)
    const active = collect(h.adapter.stream(request))
    await expect(collect(h.adapter.stream(request))).rejects.toThrow(/in progress/)
    await active
    expect(readLog(h.log).filter(event => event.type === 'prompt')).toHaveLength(1)
  })

  it('starts fresh with CLI defaults and replays only history before multiple new inputs', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const sessionId = 'session-1' as never
    const first = textMessage('user', 'u1', 'old question')
    await collect(h.adapter.stream(options({ sessionId, model: 'fake-large', reasoningEffort: 'high' as never, messages: [first] })))
    const more = ['auto-continue', 'agent-message'].map(kind => ({
      role: 'user', id: kind, source: { kind }, content: [{ type: 'text', text: kind + ' input' }],
    } as never))
    await collect(h.adapter.stream(options({ sessionId, messages: [first, ...more] })))
    const events = readLog(h.log)
    const prompts = events.filter(event => event.type === 'prompt')
    expect(prompts[0]?.sessionId).not.toBe(prompts[1]?.sessionId)
    expect(String(prompts[1]?.text)).toContain('User: old question')
    expect(String(prompts[1]?.text)).toMatch(/auto-continue input[\s\S]*agent-message input/)
    expect(String(prompts[1]?.text)).not.toContain('User: auto-continue')
    expect(events.filter(e => e.type === 'set-config').map(e => e.value)).toEqual(['fake-large', 'high'])
  })

  it('rejects explicit configuration errors on auxiliary and normal prompts', async () => {
    const h = harness({ FAKE_ACP_REJECT_CONFIG: '1' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    for (const sessionId of [undefined, 'session-1']) {
      const request = options({ sessionId: sessionId as never, model: 'fake-large', messages: [textMessage('user', 'u1', 'hello')] })
      await expect(collect(h.adapter.stream(request))).rejects.toThrow(/set ACP configuration/)
    }
    expect(readLog(h.log).some(event => event.type === 'prompt')).toBe(false)
  })

  it('keeps sessions with identical native IDs on their owning workers', async () => {
    const h = harness({ FAKE_ACP_FIXED_ID: 'same' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    h.host.agents.get = id => ({ id })
    h.engine.updateRoutes([{ route, name: 'Fake', command: 'fake', args: [], sessionPerProcess: true }])
    for (const id of ['session-1', 'session-2']) {
      const chunks = await collect(h.adapter.stream(options({ sessionId: id as never, messages: [textMessage('user', id, id)] })))
      expect(chunks.at(-1)).toMatchObject({ reason: { kind: 'stop' } })
      expect(h.store.get(id)?.acpSessionId).toBe('same')
    }
    await expect(h.engine.liveSession(route, 'same')).rejects.toThrow(/Ambiguous/)
    const old = await h.mcp.endpoint('session-1')
    await h.engine.disposeRoute(route)
    expect((await mcpPost(old, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401)
  }, 15_000)

  it('refreshes the model catalog and retires old processes on route changes', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await h.adapter.listModels(route)
    h.engine.updateRoutes([{ route, name: 'New', command: 'changed', args: [] }])
    await h.adapter.listModels(route)
    expect(readLog(h.log).filter(e => e.type === 'initialize')).toHaveLength(2)
    expect(acpLlmError(new Error('Unable to start ACP agent auth-demo'), 'failed').code).toBe('ACP_PROCESS')
  })

  it('isolates plugin requests with a session ID and starts fresh on editing the last input', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const sessionId = 'session-1' as never
    const run = (text: string) => collect(h.adapter.stream(options({ sessionId, messages: [textMessage('user', 'u1', text)] })))
    await run('original')
    const previous = h.store.get(sessionId)
    const plugin = { role: 'user', source: { kind: 'plugin:test' }, content: [{ type: 'text', text: 'handoff' }] }
    await collect(h.adapter.stream({ provider: route, model: 'default', sessionId, system: 'auxiliary instruction', messages: [plugin as never] } as GenerateOptions))
    expect(h.store.get(sessionId)).toBe(previous)
    await collect(h.adapter.stream({ provider: route, model: 'default', sessionId, system: 'standalone',
      messages: [textMessage('user', 'helper', 'ordinary independent call')] } as GenerateOptions))
    expect(h.store.get(sessionId)).toBe(previous)
    await collect(h.adapter.stream(options({ sessionId,
      messages: [textMessage('user', 'u1', 'edited'), contextMessage('c', 'injected')] })))
    const prompts = readLog(h.log).filter(e => e.type === 'prompt')
    expect(prompts[1]?.text).toContain('auxiliary instruction')
    expect(prompts[1]?.text).toContain('handoff')
    expect(prompts[2]?.text).toContain('standalone')
    expect(prompts[3]?.sessionId).not.toBe(prompts[0]?.sessionId)
    expect(prompts[3]?.text).toContain('edited')
    expect(prompts[3]?.text).not.toContain('original')
  }, 15_000)

  it('stops before sending when the CLI refuses to leave bypass mode', async () => {
    const h = harness({ FAKE_ACP_CURRENT_MODE: 'bypass', FAKE_ACP_SET_MODE_FAIL: '1' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const request = options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'hello')] })
    await expect(collect(h.adapter.stream(request))).rejects.toThrow(/bypass mode/)
    expect(readLog(h.log).some(e => e.type === 'prompt')).toBe(false)
  })

  it('delivers only newly arrived user messages on a later turn', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'first')] })))
    await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      messages: [textMessage('user', 'u1', 'first'), textMessage('assistant', 'a1', 'answer'), textMessage('user', 'u2', 'second')],
    })))
    const events = readLog(h.log)
    const prompts = events.filter(event => event.type === 'prompt').map(event => String(event.text))
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('second')
    expect(prompts[1]).not.toContain('first')
    expect(events.filter(event => event.type === 'new')).toHaveLength(1)
    expect(events.some(event => event.type === 'load')).toBe(false)
    expect(events.filter(event => event.type === 'prompt').map(event => event.sessionId)).toHaveLength(2)
    expect(new Set(events.filter(event => event.type === 'prompt').map(event => event.sessionId)).size).toBe(1)
  })

  it('handles session titles locally without reaching the CLI', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const chunks = await collect(h.adapter.stream(options({
      purpose: 'session-title' as never,
      messages: [textMessage('user', 'u1', '\n  Fix the Windows shim\nsecond line')],
    })))
    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')).toBe('Fix the Windows shim')
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    expect(readLog(h.log)).toHaveLength(0)
  })

  it('derives local titles from the framed human-message JSON used by session-title providers', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const input = `Generate the session title from this JSON array of human messages:\n${JSON.stringify([{ seq: 1, text: '\n  ACP smoke permission bridge\nmore detail' }])}`
    const chunks = await collect(h.adapter.stream(options({
      purpose: 'session-title' as never,
      messages: [textMessage('user', 'u1', input)],
    })))
    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')).toBe('ACP smoke permission bridge')
    expect(readLog(h.log)).toHaveLength(0)
    const framed = '<auxiliary-context feature="title">instructions</auxiliary-context>\n<request>\n[{"text":"task"}]\n</request>'
    const title = await collect(h.adapter.stream(options({ purpose: 'session-title' as never, messages: [textMessage('user', 'u2', framed)] })))
    expect(title.filter(c => c.type === 'text-delta').map(c => c.text).join('')).toBe('task')
  })

  it('excludes injected user-role context from delivery and replay', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      messages: [
        contextMessage('c1', 'injected runtime context before'),
        textMessage('user', 'u1', 'real human prompt'),
        contextMessage('c2', 'injected time context after'),
      ],
    })))
    const prompt = String(readLog(h.log).find(event => event.type === 'prompt')?.text)
    expect(prompt).toContain('real human prompt')
    expect(prompt).not.toContain('injected runtime context before')
    expect(prompt).not.toContain('injected time context after')
    expect(prompt).not.toContain('Earlier DeepSeek Harness conversation')
  })

  it('sends stored images as ACP image blocks when the agent supports them', async () => {
    const h = harness()
    const attachment = { attachmentId: 'image-1', mediaType: 'image/png', bytes: 3, width: 1, height: 1, name: 'pixel.png' }
    h.host.attachments = { readImage: async () => ({ data: new Uint8Array([1, 2, 3]), ref: attachment }) as never }
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [imageMessage('u1')] })))
    const prompt = String(readLog(h.log).find(event => event.type === 'prompt')?.text)
    expect(prompt).toContain('[image]')
    expect(prompt).not.toContain('[Image attached:')
  })

  it('bridges permission to approval and never chooses allow_always', async () => {
    const h = harness({ FAKE_ACP_PERMISSION: '1' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'write')] })))
    expect(h.approval).toHaveBeenCalledTimes(1)
    expect(h.approval.mock.calls[0][0]).toMatchObject({ toolName: 'acp:edit' })
    const outcome = readLog(h.log).find(event => event.type === 'permission-outcome')
    expect(outcome?.outcome).toMatchObject({ outcome: 'selected', optionId: 'allow' })
    expect(outcome?.outcome).not.toMatchObject({ optionId: 'always' })
  })

  it('denies permission fail-closed when approval throws', async () => {
    const h = harness({ FAKE_ACP_PERMISSION: '1' })
    h.approval.mockRejectedValue(new Error('approval broken'))
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'write')] })))
    const outcome = readLog(h.log).find(event => event.type === 'permission-outcome')
    expect(outcome?.outcome).toMatchObject({ outcome: 'selected', optionId: 'reject' })
  })

  it('refuses mutating permission without asking when read-only has no matching mode', async () => {
    const h = harness({ FAKE_ACP_PERMISSION: '1', FAKE_ACP_NO_READ_MODE: '1' })
    h.host.permissionPresets.resolve = () => ({ sandbox: 'read-only' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'write')] })))
    expect(h.approval).not.toHaveBeenCalled()
    const outcome = readLog(h.log).find(event => event.type === 'permission-outcome')
    expect(outcome?.outcome).toMatchObject({ outcome: 'selected', optionId: 'reject' })
  })

  it('stays fail-closed when read-only mode selection fails', async () => {
    const h = harness({ FAKE_ACP_PERMISSION: '1', FAKE_ACP_SET_MODE_FAIL: '1' })
    h.host.permissionPresets.resolve = () => ({ sandbox: 'read-only' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'write')] })))
    expect(h.approval).not.toHaveBeenCalled()
    const outcome = readLog(h.log).find(event => event.type === 'permission-outcome')
    expect(outcome?.outcome).toMatchObject({ outcome: 'selected', optionId: 'reject' })
  })

  it('fails an agent-reported stream error instead of waiting forever and discards the stuck session', async () => {
    const h = harness({ FAKE_ACP_STDERR_STREAM_ERROR: '1' })
    h.engine.updateRoutes([{ route, name: 'Fake', command: 'fake', args: [], stderrErrorMarker: 'stream error' }])
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await expect(collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      messages: [textMessage('user', 'u1', 'hello')],
    })))).rejects.toThrow(/stream error/i)
    expect(h.store.get('session-1')?.acpSessionId).toBeUndefined()
  })

  it('cancels the ACP prompt when the harness signal aborts', async () => {
    const h = harness({ FAKE_ACP_DELAY_MS: '5000' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const controller = new AbortController()
    const stream = h.adapter.stream(options({ sessionId: 'session-1' as never, signal: controller.signal, messages: [textMessage('user', 'u1', 'slow')] }))
    const collecting = collect(stream)
    for (let attempt = 0; attempt < 300 && !readLog(h.log).some(event => event.type === 'prompt'); attempt++) await new Promise(resolve => setTimeout(resolve, 20))
    controller.abort()
    const chunks = await collecting
    expect(chunks.at(-1)?.type).toBe('finish')
    expect((chunks.at(-1) as { reason: { kind: string } }).reason.kind).toBe('aborted')
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(readLog(h.log).some(event => event.type === 'cancel')).toBe(true)
  })

  it('restores a saved ACP session with session/load after process restart', async () => {
    const first = harness()
    await collect(first.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'first')] })))
    const stored = first.store.get('session-1')!
    await first.engine.dispose()
    const second = harness({}, first.dir)
    second.store.set('session-1', stored)
    cleanups.push(async () => { await second.engine.dispose(); rmSync(first.dir, { recursive: true, force: true }) })
    const restartChunks = await collect(second.adapter.stream(options({
      sessionId: 'session-1' as never,
      messages: [textMessage('user', 'u1', 'first'), textMessage('assistant', 'a1', 'answer'), textMessage('user', 'u2', 'second')],
    })))
    expect(restartChunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    const events = [...readLog(first.log), ...readLog(second.log)]
    expect(events.some(event => event.type === 'load' && event.sessionId === stored.acpSessionId)).toBe(true)
    const lastPrompt = String(readLog(second.log).filter(event => event.type === 'prompt').at(-1)?.text)
    expect(lastPrompt).toContain('second')
    expect(lastPrompt).not.toContain('replayed because')
  }, 15_000)

  it('adds a bounded replay header when native load is unavailable', async () => {
    const h = harness({ FAKE_ACP_LOAD: '0' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const previous = harness({ FAKE_ACP_LOAD: '0' }, h.dir)
    try {
      await collect(previous.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'old question')] })))
      h.store.set('session-1', previous.store.get('session-1')!)
    } finally { await previous.engine.dispose() }
    await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      messages: [textMessage('user', 'u1', 'old question'), textMessage('assistant', 'a1', 'old answer'), textMessage('user', 'u2', 'new question')],
    })))
    const events = readLog(h.log)
    expect(events.some(event => event.type === 'load')).toBe(false)
    const prompt = String(events.filter(event => event.type === 'prompt').at(-1)?.text)
    expect(prompt).toContain('replayed because')
    expect(prompt).toContain('old answer')
    expect(prompt).toContain('new question')
  }, 15_000)

  it('uses one bounded ephemeral ACP session for auxiliary calls', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const chunks = await collect(h.adapter.stream(options({
      purpose: 'context-summary' as never,
      system: 'Summarize the conversation.',
      messages: [textMessage('user', 'u1', 'first'), textMessage('assistant', 'a1', 'answer'), textMessage('user', 'u2', 'second')],
    })))
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    const events = readLog(h.log)
    const prompt = String(events.find(event => event.type === 'prompt')?.text)
    expect(prompt).toContain('System:')
    expect(prompt).toContain('Assistant:')
    expect(events.some(event => event.type === 'close')).toBe(true)
  })

  it('lists CLI default plus agent-reported models and thought levels from cache', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const first = await h.adapter.listModels(route)
    const second = await h.adapter.listModels(route)
    expect(first.map(model => model.id)).toEqual(['default', 'fake-small', 'fake-large'])
    expect(second).toHaveLength(3)
    const resolved = await h.adapter.resolveModel(route, 'fake-large')
    expect(resolved.name).toBe('Fake Large')
    expect(resolved.reasoning?.efforts.map(effort => effort.id)).toEqual(['low', 'high'])
    expect(readLog(h.log).filter(event => event.type === 'initialize')).toHaveLength(1)
  })

  it('removes duplicate and CLI-provided default model ids from metadata', async () => {
    const h = harness({ FAKE_ACP_DUPLICATE_MODELS: '1' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const models = await h.adapter.listModels(route)
    expect(models.map(model => model.id)).toEqual(['default', 'fake-small', 'fake-large'])
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'hello')] })))
    expect(readLog(h.log).some(event => event.type === 'set-config' && event.configId === 'model' && event.value === 'default')).toBe(true)
  })

  it('reclaims idle workers and dispose leaves no live processes', async () => {
    const h = harness({}, undefined, 40)
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'first')] })))
    expect(h.engine.liveProcessCount()).toBe(1)
    expect(await waitFor(() => h.engine.liveProcessCount() === 0)).toBe(true)
    await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      messages: [textMessage('user', 'u1', 'first'), textMessage('assistant', 'a1', 'answer'), textMessage('user', 'u2', 'second')],
    })))
    expect(h.engine.liveProcessCount()).toBe(1)
    await h.engine.dispose()
    expect(h.engine.liveProcessCount()).toBe(0)
    expect(readLog(h.log).filter(event => event.type === 'initialize')).toHaveLength(2)
  })

  it('maps authentication, quota, and process failures to stable codes', () => {
    expect(acpLlmError(new Error('authentication required'), 'fallback').failure.code).toBe('ACCOUNT_SIGN_IN_REQUIRED')
    expect(acpLlmError(new Error('account quota exhausted'), 'fallback').failure.code).toBe('QUOTA')
    expect(acpLlmError(new Error('boom'), 'fallback').failure.code).toBe('ACP_PROCESS')
  })

  it('accepts absolute command paths containing spaces but rejects relative or shell-like commands', () => {
    expect(() => validateCommand('C:\\Program Files\\ACP Tools\\agent.exe')).not.toThrow()
    expect(() => validateCommand('node')).not.toThrow()
    expect(() => validateCommand('node --acp')).toThrow()
    expect(() => validateCommand('tools/agent.exe')).toThrow()
  })

  it('resolves executable targets and delegated versioned PowerShell shims on Windows-style shims', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-acp-shim-'))
    cleanups.push(async () => { rmSync(dir, { recursive: true, force: true }) })
    const exe = join(dir, 'tool.exe')
    writeFileSync(exe, 'exe', { mode: 0o755 })
    const directCmd = join(dir, 'direct.cmd')
    writeFileSync(directCmd, '@ECHO off\n"%dp0%/tool.exe" %*\n')
    const direct = launchSpec(directCmd, ['--version'])
    expect(direct.command).toBe(exe)
    expect(direct.args).toEqual(['--version'])

    const versionDir = join(dir, 'versions', '2026.01.01-abcd1234')
    mkdirSync(versionDir, { recursive: true })
    writeFileSync(join(versionDir, 'index.js'), '// cli')
    const ps1 = join(dir, 'delegated.ps1')
    writeFileSync(ps1, '$scriptPath = Split-Path -parent $MyInvocation.MyCommand.Definition\n& "$nodePath" "$scriptPath/versions/$versionName/index.js" $args\n')
    const delegatedCmd = join(dir, 'delegated.cmd')
    writeFileSync(delegatedCmd, 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%/delegated.ps1" %*\n')
    const delegated = launchSpec(delegatedCmd, ['acp'])
    expect(delegated.command).toBe(process.execPath)
    expect(delegated.args).toEqual([join(versionDir, 'index.js'), 'acp'])
    mkdirSync(join(dir, 'versions', '2026.02.01-abcd1234'))
    expect(() => launchSpec(delegatedCmd, [])).toThrow(/resolve/)
    writeFileSync(ps1, '$versionName = "2026.01.01-abcd1234"\n& "$nodePath" "$scriptPath/versions/$versionName/index.js" $args\n')
    expect(launchSpec(ps1, []).args[0]).toBe(join(versionDir, 'index.js'))
    writeFileSync(join(dir, 'cli.cjs'), '// local CLI')
    writeFileSync(ps1, '& "$nodePath" "$basedir/cli.cjs" $args')
    expect(launchSpec(ps1, []).args[0]).toBe(join(dir, 'cli.cjs'))
    writeFileSync(directCmd, '"%~dp0node.exe" "%~dp0cli.cjs" %*')
    expect(launchSpec(directCmd, []).args[0]).toBe(join(dir, 'cli.cjs'))
    writeFileSync(directCmd, 'rem "%~dp0tool.exe" %*\n"%_prog%" "%~dp0cli.cjs" --acp "two words" %*')
    expect(launchSpec(directCmd, ['tail']).args).toEqual([join(dir, 'cli.cjs'), '--acp', 'two words', 'tail'])
    writeFileSync(ps1, '& "$basedir/node$exe" "$basedir/cli.cjs" --acp $args')
    expect(launchSpec(ps1, ['tail']).args).toEqual([join(dir, 'cli.cjs'), '--acp', 'tail'])
  })

  it('stays fail-closed in read-only even when mode selection succeeds', async () => {
    const h = harness({ FAKE_ACP_PERMISSION: '1' })
    h.host.permissionPresets.resolve = () => ({ sandbox: 'read-only', approval: 'ask' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'write')] })))
    expect(readLog(h.log).some(event => event.type === 'set-mode' && event.modeId === 'plan')).toBe(true)
    expect(h.approval).not.toHaveBeenCalled()
    expect(readLog(h.log).find(event => event.type === 'permission-outcome')?.outcome).toMatchObject({ outcome: 'selected', optionId: 'reject' })
  })

  it('maps danger-full-access with approval ask to the workspace-write mode', async () => {
    const h = harness({ FAKE_ACP_CURRENT_MODE: 'bypass' })
    h.host.permissionPresets.resolve = () => ({ sandbox: 'danger-full-access', approval: 'ask' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'hello')] })))
    expect(readLog(h.log).some(event => event.type === 'set-mode' && event.modeId === 'default')).toBe(true)
    expect(readLog(h.log).some(event => event.type === 'set-mode' && event.modeId === 'bypass')).toBe(false)
  })

  it('maps danger-full-access with approval never to the bypass mode', async () => {
    const h = harness()
    h.host.permissionPresets.resolve = () => ({ sandbox: 'danger-full-access', approval: 'never' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'hello')] })))
    expect(readLog(h.log).some(event => event.type === 'set-mode' && event.modeId === 'bypass')).toBe(true)
  })

  it('throws adapter failures as coded LlmError values instead of terminal error chunks', async () => {
    const h = harness({ FAKE_ACP_NEW_FAIL: '1' })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await expect(collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'hello')] }))))
      .rejects.toMatchObject({ failure: { code: 'ACP_PROCESS' } })
  })

  it('does not classify insufficient permissions as quota exhaustion', () => {
    expect(acpLlmError(new Error('insufficient permissions for workspace'), 'fallback').failure.code).toBe('ACP_PROCESS')
    expect(acpLlmError(new Error('insufficient quota'), 'fallback').failure.code).toBe('QUOTA')
    expect(acpLlmError(new Error('out of credits'), 'fallback').failure.code).toBe('QUOTA')
  })

  it('never falls back to reject_always and reports the package version in initialize', async () => {
    expect(rejectPermission({ toolCall: {}, options: [{ optionId: 'always-reject', kind: 'reject_always', name: 'Always reject' }] } as never))
      .toEqual({ outcome: { outcome: 'cancelled' } })
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'hello')] })))
    const initialize = readLog(h.log).find(event => event.type === 'initialize')
    expect((initialize?.clientInfo as { version?: string })?.version).toBe('0.0.0')
  })

  it('completes one MCP tool call over HTTP through suspend, tool result, resume, and final answer', async () => {
    const h = harness({ FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'demo_tool', arguments: { value: 'x' } }]) })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'use the tool')],
    })))
    expect(toolFinishCount(firstChunks)).toBe(1)
    const calls = emittedToolCalls(firstChunks)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ name: 'demo_tool', arguments: JSON.stringify({ value: 'x' }) })
    const secondChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'use the tool'), toolResultMessage('t1', calls[0].id, 'ok')],
    })))
    expect(secondChunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    expect(secondChunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')).toContain('demo_tool:ok')
    const events = readLog(h.log)
    expect(events.find(event => event.type === 'new')?.mcpServers).toBe(1)
    expect(events.some(event => event.type === 'mcp-connected' && event.transport === 'http')).toBe(true)
    expect(events.some(event => event.type === 'mcp-result' && event.name === 'demo_tool' && event.text === 'ok')).toBe(true)
  })

  it('completes one MCP tool call over the stdio forwarder', async () => {
    const h = harness({
      FAKE_ACP_MCP_HTTP: '0',
      FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'demo_tool', arguments: {} }]),
    })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'use the tool')],
    })))
    const call = emittedToolCalls(firstChunks)[0]
    expect(call).toBeTruthy()
    const secondChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'use the tool'), toolResultMessage('t1', call.id, 'stdio ok')],
    })))
    expect(secondChunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    expect(secondChunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')).toContain('demo_tool:stdio ok')
    expect(readLog(h.log).some(event => event.type === 'mcp-connected' && event.transport === 'stdio')).toBe(true)
  })

  it('batches concurrent MCP calls into one tool-calls finish and matches results by callId', async () => {
    const h = harness({
      FAKE_ACP_MCP_PARALLEL: '1',
      FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'tool_one', arguments: { value: '1' } }, { name: 'tool_two', arguments: { value: '2' } }]),
    })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const tools = [toolSchema('tool_one'), toolSchema('tool_two')]
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools,
      messages: [textMessage('user', 'u1', 'use tools')],
    })))
    expect(toolFinishCount(firstChunks)).toBe(1)
    const calls = emittedToolCalls(firstChunks)
    expect(calls).toHaveLength(2)
    const results = calls.map((call, index) => toolResultMessage(`t${index}`, call.id, `result-${call.name}`))
    const secondChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools,
      messages: [textMessage('user', 'u1', 'use tools'), ...results],
    })))
    const answer = secondChunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
    expect(answer).toContain('tool_one:result-tool_one')
    expect(answer).toContain('tool_two:result-tool_two')
  })

  it('maps tool error results to MCP isError results', async () => {
    const h = harness({ FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'demo_tool', arguments: {} }]) })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'use tool')],
    })))
    const call = emittedToolCalls(firstChunks)[0]
    await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'use tool'), toolResultMessage('t1', call.id, 'bad input', true)],
    })))
    expect(readLog(h.log).some(event => event.type === 'mcp-result' && event.isError === true && event.text === 'bad input')).toBe(true)
  })

  it('returns an MCP error result for an individually missing tool result', async () => {
    const h = harness({
      FAKE_ACP_MCP_PARALLEL: '1',
      FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'tool_one', arguments: {} }, { name: 'tool_two', arguments: {} }]),
    })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const tools = [toolSchema('tool_one'), toolSchema('tool_two')]
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools,
      messages: [textMessage('user', 'u1', 'use tools')],
    })))
    const calls = emittedToolCalls(firstChunks)
    await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools,
      messages: [textMessage('user', 'u1', 'use tools'), toolResultMessage('t1', calls.find(call => call.name === 'tool_one')!.id, 'present')],
    })))
    expect(readLog(h.log).some(event => event.type === 'mcp-result' && event.name === 'tool_two' && event.isError === true && String(event.text).includes('tool result unavailable'))).toBe(true)
  })

  it('cleans up a dangling suspended turn when a new turn arrives without tool results', async () => {
    const h = harness({
      FAKE_ACP_MCP_ONCE: '1',
      FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'demo_tool', arguments: {} }]),
    })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'first')],
    })))
    expect(toolFinishCount(firstChunks)).toBe(1)
    const secondChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'first'), textMessage('user', 'u2', 'new turn')],
    })))
    expect(secondChunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    const events = readLog(h.log)
    expect(events.some(event => event.type === 'cancel')).toBe(true)
    expect(String(events.filter(event => event.type === 'prompt').at(-1)?.text)).toContain('new turn')
  })

  it('aborts a suspended MCP turn while its continuation stream is waiting', async () => {
    const h = harness({
      FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'demo_tool', arguments: {} }]),
      FAKE_ACP_POST_MCP_DELAY_MS: '1000',
    })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'first')],
    })))
    const call = emittedToolCalls(firstChunks)[0]
    const controller = new AbortController()
    const continued = collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      signal: controller.signal,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'first'), toolResultMessage('t1', call.id, 'result')],
    })))
    expect(await waitFor(() => readLog(h.log).some(event => event.type === 'mcp-result'))).toBe(true)
    controller.abort()
    const chunks = await continued
    expect((chunks.at(-1) as { reason: { kind: string } }).reason.kind).toBe('aborted')
    expect(await waitFor(() => readLog(h.log).some(event => event.type === 'cancel'))).toBe(true)
  })

  it('aborts a resumed suspended turn when the continuation stream signal is already aborted', async () => {
    const h = harness({ FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'demo_tool', arguments: {} }]) })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'first')],
    })))
    const call = emittedToolCalls(firstChunks)[0]
    const controller = new AbortController()
    controller.abort()
    const chunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      signal: controller.signal,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'first'), toolResultMessage('t1', call.id, 'late')],
    })))
    expect((chunks.at(-1) as { reason: { kind: string } }).reason.kind).toBe('aborted')
    expect(await waitFor(() => readLog(h.log).some(event => event.type === 'cancel'))).toBe(true)
  })

  it('rejects MCP calls after the turn has ended', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({ sessionId: 'session-1' as never, messages: [textMessage('user', 'u1', 'hello')] })))
    await expect(h.adapter.handleMcpCall('session-1', 'demo_tool', {})).rejects.toThrow('No active')
  })

  it('filters built-in execution tools and exposes the remaining tools over MCP', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    expect(bridgeableTools([toolSchema('run_code')])).toEqual([])
    const filtered = bridgeableTools([toolSchema('read'), toolSchema('bash'), toolSchema('demo_tool'), toolSchema('ask_user_question')])
    expect(filtered.map(tool => tool.name)).toEqual(['demo_tool', 'ask_user_question'])
    const endpoint = await h.mcp.endpoint('session-1')
    h.mcp.updateTools('session-1', filtered)
    const listed = await mcpPost(endpoint, { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    expect(listed.status).toBe(200)
    expect((listed.json as { result: { tools: Array<{ name: string }> } }).result.tools.map(tool => tool.name)).toEqual(['demo_tool', 'ask_user_question'])
  })

  it('emits tools/list_changed on the GET SSE stream when the tool signature changes', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const endpoint = await h.mcp.endpoint('session-1')
    const response = await fetch(endpoint.url, { headers: { authorization: `Bearer ${endpoint.token}`, accept: 'text/event-stream' } })
    expect(response.status).toBe(200)
    const reader = response.body!.getReader()
    h.mcp.updateTools('session-1', [toolSchema('demo_tool')])
    let sseText = ''
    const deadline = Date.now() + 1500
    while (!sseText.includes('notifications/tools/list_changed') && Date.now() < deadline) {
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('SSE timeout')), 1000)),
      ])
      if (done) break
      sseText += new TextDecoder().decode(value)
    }
    expect(sseText).toContain('notifications/tools/list_changed')
    await reader.cancel()
  })

  it('rejects wrong tokens, wrong Host headers, Origin headers, and oversized bodies', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const endpoint = await h.mcp.endpoint('security-session')
    const wrongToken = await fetch(endpoint.url, { method: 'POST', headers: { authorization: 'Bearer wrong', 'content-type': 'application/json' }, body: '{}' })
    expect(wrongToken.status).toBe(401)
    const url = new URL(endpoint.url)
    const wrongHost = await rawHttpPost(endpoint.url, { host: `evil.example:${url.port}`, authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json' }, '{}')
    expect(wrongHost).toBe(403)
    const withOrigin = await mcpPost(endpoint, {}, { origin: 'http://evil.example' })
    expect(withOrigin.status).toBe(403)
    const oversized = await fetch(endpoint.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${endpoint.token}`, 'content-type': 'application/json' },
      body: ' '.repeat(4 * 1024 * 1024 + 1),
    })
    expect(oversized.status).toBe(413)
    expect(endpoint.url.startsWith('http://127.0.0.1:')).toBe(true)
  })

  it('does not attach MCP servers to one-shot auxiliary sessions', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    await collect(h.adapter.stream(options({
      purpose: 'context-summary' as never,
      messages: [textMessage('user', 'u1', 'first')],
    })))
    expect(readLog(h.log).find(event => event.type === 'new')?.mcpServers).toBe(0)
  })


  it('discards an ACP session that is still busy after cancellation and starts a fresh replayed session', async () => {
    const h = harness({ FAKE_ACP_DELAY_MS: '10000', FAKE_ACP_IGNORE_CANCEL: '1', FAKE_ACP_DELAY_ONCE: '1' }, undefined, 60_000)
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const controller = new AbortController()
    const first = collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      signal: controller.signal,
      messages: [textMessage('user', 'u1', 'slow first')],
    })))
    expect(await waitFor(() => readLog(h.log).some(event => event.type === 'prompt'))).toBe(true)
    controller.abort()
    const firstChunks = await first
    expect((firstChunks.at(-1) as { reason: { kind: string } }).reason.kind).toBe('aborted')
    const secondChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      messages: [textMessage('user', 'u1', 'slow first'), textMessage('user', 'u2', 'replacement turn')],
    })))
    expect(secondChunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    const events = readLog(h.log)
    const persistentNews = events.filter(event => event.type === 'new' && event.mcpServers === 1)
    expect(persistentNews).toHaveLength(2)
    expect(await waitFor(() => readLog(h.log).some(event => event.type === 'close' && event.sessionId === persistentNews[0]?.sessionId))).toBe(true)
    const lastPrompt = String(events.filter(event => event.type === 'prompt').at(-1)?.text)
    expect(lastPrompt).toContain('replacement turn')
    expect(lastPrompt).toContain('replayed because')
  }, 15_000)


  it('queues late MCP calls during suspension and emits them immediately after resume', async () => {
    const h = harness({
      FAKE_ACP_MCP_STAGGERED: '1',
      FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'tool_one', arguments: {} }, { name: 'tool_two', arguments: {} }]),
    })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const tools = [toolSchema('tool_one'), toolSchema('tool_two')]
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools,
      messages: [textMessage('user', 'u1', 'use tools')],
    })))
    const first = emittedToolCalls(firstChunks)
    expect(first).toHaveLength(1)
    expect(first[0].name).toBe('tool_one')
    expect(await waitFor(() => readLog(h.log).some(event => event.type === 'mcp-call' && event.name === 'tool_two'))).toBe(true)
    const secondChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools,
      messages: [textMessage('user', 'u1', 'use tools'), toolResultMessage('t1', first[0].id, 'first result')],
    })))
    const second = emittedToolCalls(secondChunks)
    expect(second).toHaveLength(1)
    expect(second[0].name).toBe('tool_two')
    expect(toolFinishCount(secondChunks)).toBe(1)
    const thirdChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools,
      messages: [
        textMessage('user', 'u1', 'use tools'),
        toolResultMessage('t1', first[0].id, 'first result'),
        toolResultMessage('t2', second[0].id, 'second result'),
      ],
    })))
    expect(thirdChunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    const answer = thirdChunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
    expect(answer).toContain('tool_one:first result')
    expect(answer).toContain('tool_two:second result')
  }, 10_000)

  it('replays session updates received while the turn was suspended into the resumed stream', async () => {
    const h = harness({
      FAKE_ACP_SUSPENDED_UPDATE: '1',
      FAKE_ACP_MCP_CALLS: JSON.stringify([{ name: 'demo_tool', arguments: {} }]),
    })
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    const firstChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'use tool')],
    })))
    const call = emittedToolCalls(firstChunks)[0]
    await new Promise(resolve => setTimeout(resolve, 70))
    const secondChunks = await collect(h.adapter.stream(options({
      sessionId: 'session-1' as never,
      tools: [toolSchema('demo_tool')],
      messages: [textMessage('user', 'u1', 'use tool'), toolResultMessage('t1', call.id, 'ok')],
    })))
    const text = secondChunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
    expect(text).toContain('suspended text')
    expect(secondChunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('dispatches one JSON-RPC batch concurrently while preserving response order', async () => {
    const started: string[] = []
    const finishers: Array<(value: { content: Array<{ type: 'text'; text: string }> }) => void> = []
    const server = new DshMcpBridgeServer(async (_session, name) => {
      started.push(name)
      return await new Promise(resolve => finishers.push(resolve))
    })
    mcpInstances.push(server)
    const endpoint = await server.endpoint('batch-session')
    server.updateTools('batch-session', [toolSchema('tool_one'), toolSchema('tool_two')])
    const pending = mcpPost(endpoint, [
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tool_one', arguments: {} } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'tool_two', arguments: {} } },
    ])
    expect(await waitFor(() => started.length === 2, 500)).toBe(true)
    finishers[1]({ content: [{ type: 'text', text: 'two' }] })
    finishers[0]({ content: [{ type: 'text', text: 'one' }] })
    const response = await pending
    const rows = response.json as Array<{ id: number; result: { content: Array<{ text: string }> } }>
    expect(rows.map(row => row.id)).toEqual([1, 2])
    expect(rows.map(row => row.result.content[0].text)).toEqual(['one', 'two'])
  })

  it('uses one worker per DSH session for session-per-process CLI definitions', async () => {
    const h = harness()
    cleanups.push(async () => { await h.engine.dispose(); rmSync(h.dir, { recursive: true, force: true }) })
    h.engine.updateRoutes([{ route, name: 'Fake', command: 'fake', args: [], sessionPerProcess: true }])
    const first = await h.engine.openPersistent(route, h.dir, undefined, {}, () => [], 0, 'dsh-one')
    const second = await h.engine.openPersistent(route, h.dir, undefined, {}, () => [], 0, 'dsh-two')
    try {
      expect(first.acpSessionId).not.toBe(second.acpSessionId)
      expect(h.engine.liveProcessCount()).toBe(2)
    } finally {
      first.releaseSetup?.()
      second.releaseSetup?.()
    }
  })


})
