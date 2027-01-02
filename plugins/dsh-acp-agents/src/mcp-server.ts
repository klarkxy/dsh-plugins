import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { JSONRPC_VERSION } from '@modelcontextprotocol/server'
import type { ToolSchema } from '@deepseek-ai/dsh-llm'
import type { PluginLogger } from '@klarkxy/dsh-plugin-kit/logger'

export interface McpBridgeEndpoint {
  url: string
  token: string
}

export interface McpToolContent {
  type: 'text' | 'image'
  text?: string
  data?: string
  mimeType?: string
}

export interface McpToolResult {
  content: McpToolContent[]
  isError?: boolean
}

export type McpCallHandler = (sessionId: string, name: string, args: unknown, signal?: AbortSignal) => Promise<McpToolResult>

interface SessionRecord {
  sessionId: string
  token: string
  tools: ToolSchema[]
  signature: string
  mcpSessionId?: string
  pending: Map<unknown, AbortController>
  connected?: boolean
  sse: Set<ServerResponse>
}

const BODY_LIMIT = 4 * 1024 * 1024
const MCP_PATH = '/mcp'

function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  if (res.writableEnded) return
  const text = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, {
    'content-type': body === undefined ? 'text/plain' : 'application/json',
    'cache-control': 'no-store',
    ...headers,
  })
  res.end(text)
}

function jsonRpcError(id: unknown, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: JSONRPC_VERSION, id: id ?? null, error: { code, message } }
}

function jsonRpcResult(id: unknown, result: unknown): Record<string, unknown> {
  return { jsonrpc: JSONRPC_VERSION, id: id ?? null, result }
}

function bearerToken(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization
  if (!header) return undefined
  return /^Bearer\s+(.+)$/i.exec(header)?.[1]
}

function tokenEquals(actual: string | undefined, expected: string): boolean {
  if (!actual) return false
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const length = Number(req.headers['content-length'] ?? 0)
  if (length > BODY_LIMIT) throw Object.assign(new Error('request body too large'), { statusCode: 413 })
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > BODY_LIMIT) throw Object.assign(new Error('request body too large'), { statusCode: 413 })
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) return undefined
  try { return JSON.parse(text) }
  catch { throw Object.assign(new Error('invalid JSON request body'), { statusCode: 400 }) }
}

function stableToolSignature(tools: readonly ToolSchema[]): string {
  return JSON.stringify(tools.map(tool => [tool.name, tool.description, tool.parameters]))
}

/**
 * Minimal loopback MCP Streamable HTTP endpoint. The high-level SDK handler is
 * not used because its 2025-compatible fallback is stateless and cannot serve
 * per-session GET SSE streams used for tools/list_changed.
 */
export class DshMcpBridgeServer {
  private server?: Server
  private startPromise?: Promise<number>
  private readonly sessions = new Map<string, SessionRecord>()
  private readonly tokens = new Map<string, SessionRecord>()
  private port?: number
  private closed = false

  constructor(
    private readonly onCall: McpCallHandler,
    private readonly logger?: PluginLogger,
  ) {}

  async endpoint(sessionId: string): Promise<McpBridgeEndpoint> {
    if (this.closed) throw new Error('MCP bridge is closed.')
    const port = await this.start()
    if (this.closed) throw new Error('MCP bridge is closed.')
    let record = this.sessions.get(sessionId)
    if (!record) {
      const token = randomBytes(32).toString('base64url')
      record = { sessionId, token, tools: [], signature: '[]', sse: new Set(), pending: new Map() }
      this.sessions.set(sessionId, record)
      this.tokens.set(token, record)
    }
    return { url: `http://127.0.0.1:${port}${MCP_PATH}`, token: record.token }
  }

  release(sessionId: string, token: string): void {
    const record = this.sessions.get(sessionId)
    if (!record || record.token !== token) return
    this.sessions.delete(sessionId)
    this.tokens.delete(token)
    for (const controller of record.pending.values()) controller.abort()
    record.pending.clear()
    for (const res of record.sse) res.end()
    record.sse.clear()
  }

  updateTools(sessionId: string, tools: readonly ToolSchema[]): boolean {
    const record = this.sessions.get(sessionId)
    if (!record) return false
    const signature = stableToolSignature(tools)
    if (signature === record.signature) return false
    record.tools = [...tools]
    record.signature = signature
    this.notify(record, { jsonrpc: JSONRPC_VERSION, method: 'notifications/tools/list_changed' })
    return true
  }

  private notify(record: SessionRecord, message: Record<string, unknown>): void {
    const frame = `event: message\ndata: ${JSON.stringify(message)}\n\n`
    for (const res of [...record.sse]) {
      try { res.write(frame) }
      catch { record.sse.delete(res) }
    }
  }

  private async start(): Promise<number> {
    if (this.port) return this.port
    return this.startPromise ??= new Promise((resolve, reject) => {
      const server = createServer((req, res) => { void this.handle(req, res) })
      server.once('error', error => {
        this.startPromise = undefined
        reject(error)
      })
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') {
          reject(new Error('MCP bridge did not receive a loopback TCP port'))
          return
        }
        this.server = server
        this.port = address.port
        this.logger?.debug('acp.mcp.start', 'Loopback MCP bridge started.', { port: address.port })
        resolve(address.port)
      })
    })
  }

  private authorized(req: IncomingMessage, res: ServerResponse): SessionRecord | undefined {
    const port = this.port
    if (!port) {
      send(res, 503, jsonRpcError(null, -32603, 'MCP bridge is not listening'))
      return undefined
    }
    const host = String(req.headers.host ?? '').toLowerCase()
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      send(res, 403, jsonRpcError(null, -32600, 'unexpected Host header'))
      return undefined
    }
    if (req.headers.origin !== undefined) {
      send(res, 403, jsonRpcError(null, -32600, 'Origin header is not allowed'))
      return undefined
    }
    const token = bearerToken(req)
    const record = this.tokens.get(token ?? '')
    if (!record || !tokenEquals(token, record.token)) {
      send(res, 401, jsonRpcError(null, -32600, 'invalid bearer token'))
      return undefined
    }
    return record
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== MCP_PATH) {
        send(res, 404, jsonRpcError(null, -32600, 'not found'))
        return
      }
      const record = this.authorized(req, res)
      if (!record) return
      if (req.method === 'GET') return this.handleSse(req, res, record)
      if (req.method !== 'POST') {
        send(res, 405, jsonRpcError(null, -32600, 'method not allowed'))
        return
      }
      const body = await readBody(req)
      const messages = Array.isArray(body) ? body : [body]
      if (!messages.length) {
        send(res, 400, jsonRpcError(null, -32600, 'empty request batch'))
        return
      }
      const responses = (await Promise.all(messages.map(message => this.dispatch(record, message))))
        .filter(response => response !== undefined)
      if (!responses.length) {
        send(res, 202)
        return
      }
      send(res, 200, Array.isArray(body) ? responses : responses[0], record.mcpSessionId ? { 'mcp-session-id': record.mcpSessionId } : {})
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode ?? 500
      send(res, status, jsonRpcError(null, status === 413 ? -32600 : -32603, error instanceof Error ? error.message : String(error)))
    }
  }

  private handleSse(req: IncomingMessage, res: ServerResponse, record: SessionRecord): void {
    const sessionHeader = req.headers['mcp-session-id']
    if (sessionHeader && record.mcpSessionId && sessionHeader !== record.mcpSessionId) {
      send(res, 404, jsonRpcError(null, -32600, 'unknown MCP session'))
      return
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      ...record.mcpSessionId ? { 'mcp-session-id': record.mcpSessionId } : {},
    })
    res.write(': connected\n\n')
    if (record.connected) res.write('data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n')
    record.connected = true
    record.sse.add(res)
    const keepalive = setInterval(() => {
      try { res.write(': keepalive\n\n') } catch { /* closed */ }
    }, 15000)
    keepalive.unref?.()
    req.on('close', () => {
      clearInterval(keepalive)
      record.sse.delete(res)
    })
  }

  private async dispatch(record: SessionRecord, input: unknown): Promise<Record<string, unknown> | undefined> {
    const message = input as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Record<string, unknown> }
    if (!message || message.jsonrpc !== JSONRPC_VERSION || typeof message.method !== 'string') {
      return jsonRpcError(message?.id, -32600, 'invalid JSON-RPC request')
    }
    const id = message.id
    if (id === undefined) {
      if (message.method === 'notifications/cancelled') record.pending.get(message.params?.requestId)?.abort()
      return undefined
    }
    const method = message.method
    try {
      if (method === 'initialize') {
        record.mcpSessionId ??= randomUUID()
        const params = message.params ?? {}
        return jsonRpcResult(id, {
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'dsh-acp-agents', title: 'DeepSeek Harness tools', version: '0' },
        })
      }
      if (method === 'ping') return jsonRpcResult(id, {})
      if (method === 'tools/list') {
        return jsonRpcResult(id, {
          tools: record.tools.map(tool => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.parameters,
          })),
        })
      }
      if (method === 'tools/call') {
        const params = message.params ?? {}
        const name = typeof params.name === 'string' ? params.name : ''
        if (!record.tools.some(tool => tool.name === name)) return jsonRpcError(id, -32602, `unknown tool "${name}"`)
        if (this.sessions.get(record.sessionId) !== record) throw new Error('MCP session closed.')
        if (record.pending.has(id)) return jsonRpcError(id, -32600, 'duplicate request id')
        const controller = new AbortController()
        record.pending.set(id, controller)
        try { return jsonRpcResult(id, await this.onCall(record.sessionId, name, params.arguments, controller.signal)) }
        finally { record.pending.delete(id) }
      }
      return jsonRpcError(id, -32601, `method not found: ${method}`)
    } catch (error) {
      return jsonRpcError(id, -32603, error instanceof Error ? error.message : String(error))
    }
  }

  async close(): Promise<void> {
    for (const record of this.sessions.values()) this.release(record.sessionId, record.token)
    this.closed = true
    await this.startPromise?.catch(() => {})
    const server = this.server
    this.server = undefined
    this.port = undefined
    this.startPromise = undefined
    if (!server) return
    await new Promise<void>(resolve => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }
}
