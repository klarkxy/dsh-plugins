/**
 * Zero-dependency loopback Streamable HTTP MCP server bridging DSH tools and
 * installed plugins into `doro mcp` via `--mcp-server dsh=http://127.0.0.1:<port>/mcp/<routeId>?token=...`.
 *
 * Security invariants:
 * - Binds strictly to `127.0.0.1` on an ephemeral port.
 * - Rejects non-loopback peer addresses and invalid per-route 256-bit tokens
 *   using constant-time comparison.
 * - Bounds inbound JSON-RPC request bodies and forwards client cancellation
 *   (`notifications/cancelled` and dropped HTTP connections) via `AbortSignal`.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface LoopbackMcpTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
}

export interface LoopbackMcpCallResult {
  readonly content: ReadonlyArray<{ readonly type: 'text'; readonly text: string }>
  readonly structuredContent?: Record<string, unknown>
  readonly isError?: boolean
}

export interface LoopbackBridgeRoute {
  readonly listTools: () => Promise<readonly LoopbackMcpTool[]> | readonly LoopbackMcpTool[]
  readonly callTool: (
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<LoopbackMcpCallResult>
}

export interface LoopbackRouteHandle {
  readonly routeId: string
  readonly url: string
  readonly dispose: () => void
}

interface RouteEntry {
  readonly tokenBuf: Buffer
  readonly route: LoopbackBridgeRoute
  readonly mcpSessions: Set<string>
  readonly inflight: Map<string, AbortController>
}

const MAX_BODY_BYTES = 16 * 1024 * 1024
const PROTOCOL_VERSION = '2025-03-26'

function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  return remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1'
}

function constantTimeTokenEquals(actual: string, expectedBuf: Buffer): boolean {
  const actualBuf = Buffer.from(actual, 'utf8')
  if (actualBuf.length !== expectedBuf.length) return false
  return timingSafeEqual(actualBuf, expectedBuf)
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): void {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    ...extraHeaders,
  })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw new BodyTooLargeError(`Request body exceeded ${maxBytes} bytes`)
    }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) throw new InvalidJsonError('Empty JSON-RPC body')
  try {
    return JSON.parse(text)
  } catch {
    throw new InvalidJsonError('Malformed JSON-RPC body')
  }
}

class BodyTooLargeError extends Error {}
class InvalidJsonError extends Error {}

export class DshLoopbackMcpBridge {
  private server: Server | null = null
  private port = 0
  private startPromise: Promise<void> | null = null
  private closed = false
  private readonly routes = new Map<string, RouteEntry>()

  async ensureStarted(): Promise<number> {
    if (this.closed) throw new Error('DshLoopbackMcpBridge is closed')
    if (this.port > 0) return this.port
    if (!this.startPromise) {
      this.startPromise = this.listen()
    }
    await this.startPromise
    return this.port
  }

  async registerRoute(route: LoopbackBridgeRoute): Promise<LoopbackRouteHandle> {
    const port = await this.ensureStarted()
    const routeId = randomBytes(12).toString('hex')
    const token = randomBytes(32).toString('hex')
    const entry: RouteEntry = {
      tokenBuf: Buffer.from(token, 'utf8'),
      route,
      mcpSessions: new Set(),
      inflight: new Map(),
    }
    this.routes.set(routeId, entry)
    return {
      routeId,
      url: `http://127.0.0.1:${port}/mcp/${routeId}?token=${token}`,
      dispose: () => {
        const current = this.routes.get(routeId)
        if (!current) return
        this.routes.delete(routeId)
        for (const controller of current.inflight.values()) {
          controller.abort(new Error('DSH loopback bridge route disposed'))
        }
        current.inflight.clear()
      },
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    for (const entry of this.routes.values()) {
      for (const controller of entry.inflight.values()) {
        controller.abort(new Error('DSH loopback bridge closed'))
      }
      entry.inflight.clear()
    }
    this.routes.clear()
    const server = this.server
    this.server = null
    this.port = 0
    if (!server) return
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections?.()
    })
  }

  private listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleRequest(req, res)
      })
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        const address = server.address() as AddressInfo | null
        if (!address || typeof address.port !== 'number') {
          reject(new Error('Failed to bind loopback MCP bridge'))
          return
        }
        this.server = server
        this.port = address.port
        resolve()
      })
    })
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.writeHead(403, { 'cache-control': 'no-store' })
      res.end()
      return
    }

    const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    const match = /^\/mcp\/([a-f0-9]+)$/.exec(parsedUrl.pathname)
    if (!match) {
      res.writeHead(404, { 'cache-control': 'no-store' })
      res.end()
      return
    }
    const routeId = match[1]!
    const entry = this.routes.get(routeId)
    if (!entry) {
      res.writeHead(404, { 'cache-control': 'no-store' })
      res.end()
      return
    }
    const token = parsedUrl.searchParams.get('token') ?? ''
    if (!constantTimeTokenEquals(token, entry.tokenBuf)) {
      res.writeHead(401, { 'cache-control': 'no-store' })
      res.end()
      return
    }

    if (req.method === 'DELETE') {
      const sessionId = req.headers['mcp-session-id']
      if (typeof sessionId === 'string') entry.mcpSessions.delete(sessionId)
      res.writeHead(204, { 'cache-control': 'no-store' })
      res.end()
      return
    }
    if (req.method === 'GET') {
      res.writeHead(405, { allow: 'POST, DELETE', 'cache-control': 'no-store' })
      res.end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST, DELETE', 'cache-control': 'no-store' })
      res.end()
      return
    }

    let body: unknown
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES)
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        res.writeHead(413, { connection: 'close' })
        res.end()
        return
      }
      sendJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: error instanceof Error ? error.message : 'Parse error' },
      })
      return
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request' },
      })
      return
    }

    const msg = body as Record<string, unknown>
    const method = typeof msg.method === 'string' ? msg.method : ''
    const hasId = 'id' in msg && msg.id !== undefined && msg.id !== null

    // Handle notifications (no id).
    if (!hasId) {
      if (method === 'notifications/cancelled' && msg.params && typeof msg.params === 'object') {
        const requestId = (msg.params as Record<string, unknown>).requestId
        if (requestId !== undefined && requestId !== null) {
          const inflight = entry.inflight.get(String(requestId))
          inflight?.abort(new Error('MCP request cancelled by doro'))
        }
      }
      res.writeHead(202, { 'cache-control': 'no-store' })
      res.end()
      return
    }

    const id = msg.id
    const params = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)
      ? (msg.params as Record<string, unknown>)
      : {}

    try {
      if (method === 'initialize') {
        const sessionId = randomBytes(16).toString('hex')
        entry.mcpSessions.add(sessionId)
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: 'dsh-tools-bridge', version: '0.1.0' },
          },
        }, { 'mcp-session-id': sessionId })
        return
      }

      if (method === 'ping') {
        sendJson(res, 200, { jsonrpc: '2.0', id, result: {} })
        return
      }

      if (method === 'tools/list') {
        const tools = await entry.route.listTools()
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            tools: tools.map(tool => ({
              name: tool.name,
              description: tool.description,
              inputSchema: tool.inputSchema,
            })),
          },
        })
        return
      }

      if (method === 'tools/call') {
        const toolName = typeof params.name === 'string' ? params.name.trim() : ''
        if (!toolName) {
          sendJson(res, 200, {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'tools/call requires a non-empty string "name"' },
          })
          return
        }
        const toolArgs = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {}
        const controller = new AbortController()
        const key = String(id)
        entry.inflight.set(key, controller)
        const onClose = () => {
          if (!res.writableEnded) controller.abort(new Error('HTTP connection closed'))
        }
        res.once('close', onClose)
        try {
          const outcome = await entry.route.callTool(toolName, toolArgs, controller.signal)
          const resultPayload: Record<string, unknown> = {
            content: outcome.content,
            ...(outcome.isError ? { isError: true } : {}),
            ...(outcome.structuredContent !== undefined ? { structuredContent: outcome.structuredContent } : {}),
          }
          sendJson(res, 200, { jsonrpc: '2.0', id, result: resultPayload })
        } finally {
          res.off('close', onClose)
          entry.inflight.delete(key)
        }
        return
      }

      sendJson(res, 200, {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      })
    } catch (error) {
      sendJson(res, 200, {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }
}
