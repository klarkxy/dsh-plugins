import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDoroMcpArgs, DoroMcpClient } from './doro-mcp-client.ts'
import { DshLoopbackMcpBridge } from './loopback-bridge.ts'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('DshLoopbackMcpBridge', () => {
  it('enforces token authentication, serves tools/list & tools/call, and forwards cancellation', async () => {
    const bridge = new DshLoopbackMcpBridge()
    let aborted = false
    let releaseSlow: (() => void) | undefined

    const handle = await bridge.registerRoute({
      listTools: () => [
        {
          name: 'echo_tool',
          description: 'Echoes text',
          inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
        },
        {
          name: 'slow_tool',
          description: 'Waits for abort',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      callTool: async (name, args, signal) => {
        if (name === 'echo_tool') {
          return {
            content: [{ type: 'text', text: String(args.text) }],
            structuredContent: { echoed: args.text },
          }
        }
        if (name === 'slow_tool') {
          await new Promise<void>((resolve) => {
            releaseSlow = resolve
            signal.addEventListener('abort', () => {
              aborted = true
              resolve()
            }, { once: true })
          })
          return { isError: true, content: [{ type: 'text', text: 'aborted' }] }
        }
        return { isError: true, content: [{ type: 'text', text: `unknown ${name}` }] }
      },
    })

    try {
      // Wrong token -> 401
      const badTokenUrl = handle.url.replace(/token=[^&]+/, 'token=wrong')
      const unauth = await fetch(badTokenUrl, { method: 'POST', body: '{}' })
      expect(unauth.status).toBe(401)

      // GET -> 405
      const getRes = await fetch(handle.url, { method: 'GET' })
      expect(getRes.status).toBe(405)

      // initialize
      const initRes = await fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      })
      expect(initRes.status).toBe(200)
      const sessionId = initRes.headers.get('mcp-session-id')
      expect(sessionId).toBeTruthy()

      // notifications/initialized -> 202
      const notifRes = await fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId! },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      })
      expect(notifRes.status).toBe(202)

      // tools/list
      const listRes = await fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId! },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      })
      const listJson = await listRes.json() as { result: { tools: Array<{ name: string }> } }
      expect(listJson.result.tools.map(t => t.name)).toEqual(['echo_tool', 'slow_tool'])

      // tools/call
      const callRes = await fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId! },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'echo_tool', arguments: { text: 'hello' } },
        }),
      })
      const callJson = await callRes.json() as { result: { structuredContent: { echoed: string } } }
      expect(callJson.result.structuredContent).toEqual({ echoed: 'hello' })

      // notifications/cancelled aborts in-flight callTool
      const slowPromise = fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId! },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'slow_tool', arguments: {} },
        }),
      })
      await new Promise(resolve => setTimeout(resolve, 40))
      const cancelRes = await fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId! },
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'notifications/cancelled',
          params: { requestId: 4 },
        }),
      })
      expect(cancelRes.status).toBe(202)
      const slowDone = await slowPromise
      expect(slowDone.status).toBe(200)
      expect(aborted).toBe(true)
      releaseSlow?.()

      // DELETE -> 204, and subsequent requests with the deleted session id -> 404
      const delRes = await fetch(handle.url, {
        method: 'DELETE',
        headers: { 'mcp-session-id': sessionId! },
      })
      expect(delRes.status).toBe(204)

      const staleSessionRes = await fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId! },
        body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'ping', params: {} }),
      })
      expect(staleSessionRes.status).toBe(404)
    } finally {
      handle.dispose()
      await bridge.close()
    }
  })

  it('isolates cancellation across MCP sessions with identical request ids and closes cleanly during startup', async () => {
    // #14: closing before registerRoute finishes listening does not leave a live server
    const racingBridge = new DshLoopbackMcpBridge()
    const pendingReg = racingBridge.registerRoute({
      listTools: () => [],
      callTool: async () => ({ content: [] }),
    })
    await racingBridge.close()
    await expect(pendingReg).rejects.toThrow(/closed/i)

    // #16: two sessions sharing numeric id 4 cancel independently
    const bridge = new DshLoopbackMcpBridge()
    const abortedTags: string[] = []
    const releases: Array<() => void> = []
    const handle = await bridge.registerRoute({
      listTools: () => [],
      callTool: async (_name, args, signal) => {
        const tag = String(args.tag)
        await new Promise<void>((resolve) => {
          releases.push(resolve)
          signal.addEventListener('abort', () => {
            abortedTags.push(tag)
            resolve()
          }, { once: true })
        })
        return { content: [{ type: 'text', text: tag }] }
      },
    })

    try {
      const init = async () => {
        const res = await fetch(handle.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
        })
        return res.headers.get('mcp-session-id')!
      }
      const sessA = await init()
      const sessB = await init()

      const callA = fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessA },
        body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'wait', arguments: { tag: 'A' } } }),
      })
      const callB = fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessB },
        body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'wait', arguments: { tag: 'B' } } }),
      })
      await new Promise(resolve => setTimeout(resolve, 40))

      await fetch(handle.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'mcp-session-id': sessA },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 4 } }),
      })
      await callA
      expect(abortedTags).toEqual(['A'])

      // DELETE on session B aborts B's in-flight request too.
      await fetch(handle.url, { method: 'DELETE', headers: { 'mcp-session-id': sessB } })
      await callB
      expect(abortedTags).toEqual(['A', 'B'])
      for (const rel of releases) rel()
    } finally {
      handle.dispose()
      await bridge.close()
    }
  })

  it('rejects requests whose body is still streaming when route is disposed', async () => {
    const bridge = new DshLoopbackMcpBridge()
    let listCalled = 0
    const handle = await bridge.registerRoute({
      listTools: () => { listCalled += 1; return [] },
      callTool: async () => ({ content: [] }),
    })

    const { request: httpRequest } = await import('node:http')
    try {
      const url = new URL(handle.url)
      const statusOrErr = await new Promise<number | string>((resolve) => {
        const req = httpRequest({
          hostname: url.hostname,
          port: url.port,
          path: `${url.pathname}${url.search}`,
          method: 'POST',
          headers: { 'content-type': 'application/json' },
        }, (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        })
        req.on('error', (err) => resolve(err.message))
        req.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"')
        setTimeout(() => {
          handle.dispose()
          setTimeout(() => {
            if (!req.destroyed) req.end(',"params":{}}')
          }, 20)
        }, 30)
      })
      expect(listCalled).toBe(0)
      expect(statusOrErr === 404 || typeof statusOrErr === 'string').toBe(true)
    } finally {
      await bridge.close()
    }
  })
})

describe('buildDoroMcpArgs & DoroMcpClient', () => {
  it('omits --preset when preset is none and passes expected flags', () => {
    const noneArgs = buildDoroMcpArgs({
      binaryPath: 'doro',
      bridgeUrl: 'http://127.0.0.1:9999/mcp/abc?token=tok',
      workdir: '/work',
      preset: 'none',
      confineWorkdir: false,
      archiveEnabled: true,
      timeoutMs: 120_000,
      maxResultBytes: 65_536,
      maxLogBytes: 32_768,
      idleTtlMs: 1_800_000,
    })
    expect(noneArgs).not.toContain('--preset')
    expect(noneArgs).not.toContain('--confine-workdir')
    expect(noneArgs).toContain('--mcp-server')
    expect(noneArgs).toContain('dsh=http://127.0.0.1:9999/mcp/abc?token=tok')

    const codingArgs = buildDoroMcpArgs({
      binaryPath: 'doro',
      bridgeUrl: 'http://127.0.0.1:9999/mcp/abc?token=tok',
      preset: 'coding',
      confineWorkdir: true,
      archiveEnabled: false,
      modulesDir: '/mods',
      timeoutMs: 0,
      maxResultBytes: 8192,
      maxLogBytes: 4096,
      idleTtlMs: 0,
    })
    expect(codingArgs).toContain('--preset')
    expect(codingArgs).toContain('coding')
    expect(codingArgs).toContain('--confine-workdir')
    expect(codingArgs).toContain('--no-archive')
    expect(codingArgs).toContain('--modules-dir')
    expect(codingArgs).toContain('0s')

    // #25: Preserve trailing whitespace in valid workdir paths.
    const trailingSpaceArgs = buildDoroMcpArgs({
      binaryPath: 'doro',
      bridgeUrl: 'http://127.0.0.1:9999/mcp/abc?token=tok',
      workdir: '/tmp/project ',
      preset: 'readonly',
      confineWorkdir: true,
      archiveEnabled: false,
      timeoutMs: 10_000,
      maxResultBytes: 8192,
      maxLogBytes: 4096,
      idleTtlMs: 0,
    })
    const wdIdx = trailingSpaceArgs.indexOf('--workdir')
    expect(trailingSpaceArgs[wdIdx + 1]).toBe('/tmp/project ')
  })

  it('handshakes, calls run_code, forwards notifications/cancelled, and exits cleanly on stdin EOF', async () => {
    const dir = makeTempDir('doro-fake-stdio-')
    const stubScript = join(dir, 'fake-doro-mcp.mjs')
    writeFileSync(stubScript, `
      import readline from 'node:readline'
      const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
      const inflight = new Map()
      const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
      rl.on('line', (line) => {
        if (!line.trim()) return
        const msg = JSON.parse(line)
        if (msg.method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-03-26', instructions: 'stub instructions' } })
          return
        }
        if (msg.method === 'tools/list') {
          send({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'run_code', description: 'stub run_code' }] } })
          return
        }
        if (msg.method === 'notifications/cancelled') {
          const reqId = msg.params?.requestId
          const entry = inflight.get(reqId)
          if (entry) {
            clearTimeout(entry.timer)
            inflight.delete(reqId)
            send({
              jsonrpc: '2.0',
              id: reqId,
              result: {
                isError: true,
                structuredContent: {
                  status: 'interrupted',
                  session: entry.session,
                  state_partial: true,
                  notice: 'soft-interrupted cleanly',
                },
              },
            })
          }
          return
        }
        if (msg.method === 'tools/call') {
          const args = msg.params?.arguments ?? {}
          if (args.code === 'WAIT_CANCEL') {
            const timer = setTimeout(() => {}, 10000)
            inflight.set(msg.id, { timer, session: args.session })
            return
          }
          send({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              structuredContent: {
                status: 'completed',
                session: args.session,
                turn_seq: 1,
                has_result: true,
                result: { echoedCode: args.code, inputs: args.inputs ?? null },
              },
            },
          })
        }
      })
      rl.on('close', () => process.exit(0))
    `, 'utf8')

    const client = new DoroMcpClient({
      binaryPath: process.execPath,
      prefixArgs: [stubScript],
      bridgeUrl: 'http://127.0.0.1:1/mcp/stub?token=x',
      preset: 'none',
      confineWorkdir: false,
      archiveEnabled: false,
      timeoutMs: 10_000,
      maxResultBytes: 65_536,
      maxLogBytes: 32_768,
      idleTtlMs: 0,
    })

    await client.start()
    expect(client.alive).toBe(true)
    expect(client.serverInstructions).toBe('stub instructions')
    expect(client.toolDescription).toBe('stub run_code')

    const res = await client.callRunCode({ code: '1 + 1', session: 'sess_a', inputs: { n: 2 } })
    expect(res.status).toBe('completed')
    expect(res.result).toEqual({ echoedCode: '1 + 1', inputs: { n: 2 } })

    const ac = new AbortController()
    const cancelPromise = client.callRunCode({ code: 'WAIT_CANCEL', session: 'sess_a' }, ac.signal)
    await new Promise(resolve => setTimeout(resolve, 40))
    ac.abort(new Error('user stopped'))
    const interrupted = await cancelPromise
    expect(interrupted.status).toBe('interrupted')
    expect(interrupted.state_partial).toBe(true)
    expect(interrupted.notice).toBe('soft-interrupted cleanly')

    await client.close()
    expect(client.alive).toBe(false)
  })

  it('handles colliding server JSON-RPC ping, soft-interrupt grace expiry, and premature stdout EOF', async () => {
    const dir = makeTempDir('doro-edge-stdio-')
    const stubScript = join(dir, 'edge-doro-mcp.mjs')
    writeFileSync(stubScript, `
      import fs from 'node:fs'
      import readline from 'node:readline'
      const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
      const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')
      let sawPong = false
      rl.on('line', (line) => {
        if (!line.trim()) return
        const msg = JSON.parse(line)
        if (msg.method === 'initialize') {
          send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-03-26' } })
          return
        }
        if (msg.method === 'tools/list') {
          send({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'run_code' }] } })
          return
        }
        if (!msg.method && msg.id === 3 && msg.result) {
          sawPong = true
          send({
            jsonrpc: '2.0',
            id: 3,
            result: { structuredContent: { status: 'completed', has_result: true, result: { sawPong } } },
          })
          return
        }
        if (msg.method === 'tools/call') {
          const code = msg.params?.arguments?.code
          if (code === 'PING_COLLISION') {
            // Send server-initiated request with the exact same numeric id as the pending tools/call (id=3).
            send({ jsonrpc: '2.0', id: msg.id, method: 'ping' })
            return
          }
          if (code === 'IGNORE_CANCEL') {
            return
          }
          if (code === 'MALFORMED_FRAME') {
            process.stdout.write('{broken-json\\n')
            return
          }
          if (code === 'TRUNCATED_EOF') {
            process.stdout.write('{"jsonrpc":"2.0","id":' + msg.id, () => {
              process.exit(0)
            })
            return
          }
          if (code === 'HANG_SILENT') {
            return
          }
        }
      })
      rl.on('close', () => process.exit(0))
    `, 'utf8')

    // 1. Server ping with colliding numeric id=3 (#13)
    const c1 = new DoroMcpClient({
      binaryPath: process.execPath,
      prefixArgs: [stubScript],
      bridgeUrl: 'http://127.0.0.1:1/mcp/stub?token=x',
      preset: 'none',
      confineWorkdir: false,
      archiveEnabled: false,
      timeoutMs: 10_000,
      maxResultBytes: 65_536,
      maxLogBytes: 32_768,
      idleTtlMs: 0,
      cancelGraceMs: 80,
    })
    await c1.start()
    const pingRes = await c1.callRunCode({ code: 'PING_COLLISION' })
    expect(pingRes.status).toBe('completed')
    expect(pingRes.result).toEqual({ sawPong: true })

    // 2. Soft-interrupt grace expiry retires client so it is never reused (#11)
    const ac = new AbortController()
    const hungPromise = c1.callRunCode({ code: 'IGNORE_CANCEL' }, ac.signal)
    setTimeout(() => ac.abort(new Error('stop')), 20)
    await expect(hungPromise).rejects.toThrow(/grace expired/)
    expect(c1.alive).toBe(false)
    await c1.close()

    // 3. Malformed JSON-RPC frame fails pending call instead of hanging (#12)
    const c2 = new DoroMcpClient({
      binaryPath: process.execPath,
      prefixArgs: [stubScript],
      bridgeUrl: 'http://127.0.0.1:1/mcp/stub?token=x',
      preset: 'none',
      confineWorkdir: false,
      archiveEnabled: false,
      timeoutMs: 10_000,
      maxResultBytes: 65_536,
      maxLogBytes: 32_768,
      idleTtlMs: 0,
    })
    await c2.start()
    await expect(c2.callRunCode({ code: 'MALFORMED_FRAME' })).rejects.toThrow(/malformed/i)
    expect(c2.alive).toBe(false)
    await c2.close()

    // 4. Premature stdout EOF / truncated frame fails pending call instead of hanging (#12)
    const c3 = new DoroMcpClient({
      binaryPath: process.execPath,
      prefixArgs: [stubScript],
      bridgeUrl: 'http://127.0.0.1:1/mcp/stub?token=x',
      preset: 'none',
      confineWorkdir: false,
      archiveEnabled: false,
      timeoutMs: 10_000,
      maxResultBytes: 65_536,
      maxLogBytes: 32_768,
      idleTtlMs: 0,
    })
    await c3.start()
    await expect(c3.callRunCode({ code: 'TRUNCATED_EOF' })).rejects.toThrow(/malformed|stdout closed|exited unexpectedly/i)
    expect(c3.alive).toBe(false)
    await c3.close()

    // 5. Host-side response deadline retires an unresponsive child when timeoutMs > 0 (#12)
    const c4 = new DoroMcpClient({
      binaryPath: process.execPath,
      prefixArgs: [stubScript],
      bridgeUrl: 'http://127.0.0.1:1/mcp/stub?token=x',
      preset: 'none',
      confineWorkdir: false,
      archiveEnabled: false,
      timeoutMs: 60,
      maxResultBytes: 65_536,
      maxLogBytes: 32_768,
      idleTtlMs: 0,
      cancelGraceMs: 40,
    })
    await c4.start()
    await expect(c4.callRunCode({ code: 'HANG_SILENT' })).rejects.toThrow(/timed out/i)
    expect(c4.alive).toBe(false)
    await c4.close()
  }, 15_000)
})
