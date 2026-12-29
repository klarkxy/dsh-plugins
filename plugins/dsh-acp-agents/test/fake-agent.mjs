import { appendFileSync } from 'node:fs'
import { Readable, Writable } from 'node:stream'
import { agent, methods, ndJsonStream } from '@agentclientprotocol/sdk'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const argv = process.argv.slice(2)
const argValue = name => argv.find(item => item.startsWith(name + '='))?.slice(name.length + 1)
const logPath = process.env.FAKE_ACP_LOG ?? argValue('--log')
const supportsLoad = process.env.FAKE_ACP_LOAD !== '0' && !argv.includes('--no-load')
const wantsPermission = process.env.FAKE_ACP_PERMISSION === '1' || argv.includes('--permission')
const delayMs = Number(process.env.FAKE_ACP_DELAY_MS ?? argValue('--delay-ms') ?? 0)
const noReadOnlyMode = process.env.FAKE_ACP_NO_READ_MODE === '1' || argv.includes('--no-read-mode')
const setModeFails = process.env.FAKE_ACP_SET_MODE_FAIL === '1' || argv.includes('--set-mode-fail')
const mcpHttp = process.env.FAKE_ACP_MCP_HTTP !== '0' && !argv.includes('--mcp-stdio')
const ignoreCancel = process.env.FAKE_ACP_IGNORE_CANCEL === '1'
const delayOnce = process.env.FAKE_ACP_DELAY_ONCE === '1'
const failNew = process.env.FAKE_ACP_NEW_FAIL === '1'
const mcpCallSpec = process.env.FAKE_ACP_MCP_CALLS ?? argValue('--mcp-calls')
const mcpParallel = process.env.FAKE_ACP_MCP_PARALLEL === '1' || argv.includes('--mcp-parallel')
const mcpOnce = process.env.FAKE_ACP_MCP_ONCE === '1' || argv.includes('--mcp-once')
const mcpStaggered = process.env.FAKE_ACP_MCP_STAGGERED === '1' || argv.includes('--mcp-staggered')
const suspendedUpdate = process.env.FAKE_ACP_SUSPENDED_UPDATE === '1' || argv.includes('--suspended-update')
const postMcpDelayMs = Number(process.env.FAKE_ACP_POST_MCP_DELAY_MS ?? argValue('--post-mcp-delay-ms') ?? 0)
const stderrStreamError = process.env.FAKE_ACP_STDERR_STREAM_ERROR === '1' || argv.includes('--stderr-stream-error')
const initialMode = process.env.FAKE_ACP_CURRENT_MODE || 'default'
let mcpRuns = 0
let delayUsed = false
const sessions = new Map()
let nextId = 1
const cancelled = new Set()

function log(type, data = {}) {
  if (!logPath) return
  appendFileSync(logPath, JSON.stringify({ type, ...data }) + '\n')
}
function configOptions() {
  return [{
    type: 'select', id: 'model', name: 'Model', category: 'model', currentValue: 'fake-small',
    options: process.env.FAKE_ACP_DUPLICATE_MODELS === '1'
      ? [{ value: 'default', name: 'CLI-provided default' }, { value: 'fake-small', name: 'Fake Small' }, { value: 'fake-small', name: 'Duplicate Small' }, { value: 'fake-large', name: 'Fake Large' }]
      : [{ value: 'fake-small', name: 'Fake Small' }, { value: 'fake-large', name: 'Fake Large' }],
  }, {
    type: 'select', id: 'thinking', name: 'Thinking', category: 'thought_level', currentValue: 'low',
    options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }],
  }]
}
function modes() {
  const availableModes = [
    { id: 'plan', name: 'Plan read only' },
    { id: 'default', name: 'Default workspace' },
    { id: 'bypass', name: 'Bypass permissions' },
  ]
  return { currentModeId: initialMode, availableModes: noReadOnlyMode ? availableModes.filter(mode => mode.id !== 'plan') : availableModes }
}
function textOfPrompt(prompt) {
  return prompt.map(block => block.type === 'text' ? block.text : `[${block.type}]`).join('\n')
}
async function delay(ms, sessionId) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (!ignoreCancel && cancelled.has(sessionId)) return false
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  return true
}


function parseMcpCalls() {
  if (!mcpCallSpec) return []
  try {
    const parsed = JSON.parse(mcpCallSpec)
    return (Array.isArray(parsed) ? parsed : [parsed]).map(item => typeof item === 'string' ? { name: item, arguments: {} } : item)
  } catch {
    return [{ name: mcpCallSpec, arguments: {} }]
  }
}
function headerValue(headers, name) {
  return (headers ?? []).find(header => String(header.name).toLowerCase() === name.toLowerCase())?.value
}
async function connectMcp(session) {
  if (session.mcpClient) return session.mcpClient
  const server = session.mcpServers?.[0]
  if (!server) throw new Error('no MCP server configured')
  let transport
  let kind
  if (server.type === 'http') {
    kind = 'http'
    transport = new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: { headers: { authorization: headerValue(server.headers, 'authorization') ?? '' } },
    })
  } else {
    kind = 'stdio'
    const env = Object.fromEntries((server.env ?? []).map(item => [item.name, item.value]))
    transport = new StdioClientTransport({ command: server.command, args: server.args ?? [], env, stderr: 'pipe' })
  }
  const client = new Client({ name: 'fake-acp-agent', version: '1.0.0' }, { capabilities: {}, versionNegotiation: { mode: 'legacy' } })
  await client.connect(transport)
  session.mcpClient = client
  log('mcp-connected', { transport: kind })
  return client
}
function resultText(result) {
  return (result.content ?? []).map(item => item.type === 'text' ? item.text : `[${item.type}]`).join('\n')
}
async function runMcpCalls(session, send) {
  const calls = parseMcpCalls()
  if (!calls.length || (mcpOnce && mcpRuns > 0)) return ''
  mcpRuns += 1
  const client = await connectMcp(session)
  const invoke = async call => {
    log('mcp-call', { name: call.name })
    if (suspendedUpdate && !session.suspendedUpdateSent) {
      session.suspendedUpdateSent = true
      setTimeout(() => {
        void send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'suspended text' } })
      }, 25)
    }
    try {
      const result = await client.callTool({ name: call.name, arguments: call.arguments ?? {} })
      log('mcp-result', { name: call.name, isError: result.isError === true, text: resultText(result) })
      return `${call.name}:${resultText(result)}`
    } catch (error) {
      log('mcp-error', { name: call.name, error: error instanceof Error ? error.message : String(error) })
      return `${call.name}:ERROR:${error instanceof Error ? error.message : String(error)}`
    }
  }
  if (mcpStaggered && calls.length > 1) {
    const first = invoke(calls[0])
    const rest = calls.slice(1).map(async call => {
      await new Promise(resolve => setTimeout(resolve, 50))
      return invoke(call)
    })
    const staggeredResults = await Promise.all([first, ...rest])
    return `
MCP results: ${staggeredResults.join(' | ')}`
  }
  const results = mcpParallel ? await Promise.all(calls.map(invoke)) : []
  if (!mcpParallel) for (const call of calls) results.push(await invoke(call))
  return `\nMCP results: ${results.join(' | ')}`
}

const app = agent()
  .onRequest(methods.agent.initialize, async ({ params }) => {
    log('initialize', { clientInfo: params.clientInfo })
    return {
      protocolVersion: params.protocolVersion,
      agentCapabilities: { loadSession: supportsLoad, promptCapabilities: { image: true }, mcpCapabilities: { http: mcpHttp }, sessionCapabilities: { close: {} } },
      authMethods: [],
      agentInfo: { name: 'fake-acp-agent', title: 'Fake ACP Agent', version: '1.0.0' },
    }
  })
  .onRequest(methods.agent.session.new, async ({ params }) => {
    if (failNew) throw new Error('insufficient permissions for workspace')
    const sessionId = process.env.FAKE_ACP_FIXED_ID || `fake-${process.pid}-${nextId++}`
    sessions.set(sessionId, { cwd: params.cwd, prompts: [], mcpServers: params.mcpServers })
    log('new', { sessionId, cwd: params.cwd, mcpServers: params.mcpServers.length })
    return { sessionId, modes: modes(), configOptions: configOptions() }
  })
  .onRequest(methods.agent.session.load, async ({ params }) => {
    log('load', { sessionId: params.sessionId, cwd: params.cwd })
    if (!supportsLoad) throw new Error('load unsupported')
    sessions.set(params.sessionId, { cwd: params.cwd, prompts: [], mcpServers: params.mcpServers })
    return { modes: modes(), configOptions: configOptions() }
  })
  .onRequest(methods.agent.session.close, async ({ params }) => {
    log('close', { sessionId: params.sessionId })
    const existing = sessions.get(params.sessionId)
    if (existing?.mcpClient) await existing.mcpClient.close().catch(() => {})
    sessions.delete(params.sessionId)
    return {}
  })
  .onRequest(methods.agent.session.setMode, async ({ params }) => {
    log('set-mode', params)
    if (setModeFails) throw new Error('set mode failed')
    return {}
  })
  .onRequest(methods.agent.session.setConfigOption, async ({ params }) => {
    log('set-config', params)
    if (process.env.FAKE_ACP_REJECT_CONFIG === '1') throw new Error('config rejected')
    const session = sessions.get(params.sessionId)
    const options = session.config ??= configOptions()
    const selected = options.find(option => option.id === params.configId)
    if (selected) selected.currentValue = params.value
    return { configOptions: options }
  })
  .onNotification(methods.agent.session.cancel, ({ params }) => {
    cancelled.add(params.sessionId)
    log('cancel', params)
  })
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    const session = sessions.get(params.sessionId) ?? { prompts: [] }
    sessions.set(params.sessionId, session)
    const text = textOfPrompt(params.prompt)
    session.prompts.push(text)
    log('prompt', { sessionId: params.sessionId, text })
    const send = update => client.notify(methods.client.session.update, { sessionId: params.sessionId, update })
    if (stderrStreamError) {
      process.stderr.write('timestamp=2026-01-01T00:00:00.000Z level=ERROR message="stream error" error.error="AI_APICallError: Free usage limit reached"\n')
      return await new Promise(() => {})
    }
    if (wantsPermission) {
      const outcome = await client.request(methods.client.session.requestPermission, {
        sessionId: params.sessionId,
        toolCall: { toolCallId: 'tool-permission', title: 'Write demo file', kind: 'edit', status: 'pending', locations: [{ path: `${params.sessionId}/demo.txt` }] },
        options: [
          { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
          { optionId: 'always', kind: 'allow_always', name: 'Always allow' },
          { optionId: 'reject', kind: 'reject_once', name: 'Reject once' },
        ],
      })
      log('permission-outcome', outcome)
    }
    const effectiveDelay = delayOnce && delayUsed ? 0 : delayMs
    if (effectiveDelay) delayUsed = true
    if (effectiveDelay && !await delay(effectiveDelay, params.sessionId)) {
      log('prompt-cancelled', { sessionId: params.sessionId })
      return { stopReason: 'cancelled' }
    }
    const mcpText = await runMcpCalls(session, send)
    if (mcpText) log('mcp-finished', { sessionId: params.sessionId })
    if (mcpText && postMcpDelayMs && !await delay(postMcpDelayMs, params.sessionId)) {
      log('prompt-cancelled', { sessionId: params.sessionId })
      return { stopReason: 'cancelled' }
    }
    await send({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking about the task' } })
    await send({ sessionUpdate: 'tool_call', toolCallId: 'tool-1', title: 'Read files', kind: 'read', status: 'completed' })
    await send({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `fake answer${mcpText}` } })
    await send({ sessionUpdate: 'usage_update', used: 123, size: 1000 })
    return { stopReason: 'end_turn' }
  })

const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin))
app.connect(stream)
