import { describe, expect, it } from 'vitest'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { historyDigest, inputsAfter, localTitle } from './history.ts'
import { DshMcpBridgeServer } from './mcp-server.ts'

function user(id: string, text: string, kind = 'user') {
  return { id, role: 'user', source: { kind }, content: [{ type: 'text', text }] } as never
}

describe('ACP request boundaries', () => {
  it('invalidates changed, deleted, and reordered historical inputs while accepting new ones', () => {
    const ids = ['a', 'b']
    const a = user('a', 'original'), b = user('b', 'followup')
    const expected = historyDigest([a, b], ids)
    expect(historyDigest([a, b, user('c', 'fresh')], ids)).toBe(expected)
    expect(historyDigest([user('a', 'edited'), b], ids)).not.toBe(expected)
    expect(historyDigest([b], ids)).not.toBe(expected)
    expect(historyDigest([b, a], ids)).not.toBe(expected)
  })

  it('delivers a queued correction while ignoring runtime context', () => {
    const messages = [user('a', 'old'), user('b', 'correction', 'plugin:example'), user('c', 'time', 'runtime-context')]
    expect(inputsAfter(messages, ['a']).map(entry => entry.id)).toEqual(['b'])
  })

  it('keeps title truncation on a Unicode boundary', () => {
    const messages = [user('a', 'a'.repeat(58) + '🙂 more')]
    expect(localTitle({ messages } as GenerateOptions)).toBe('a'.repeat(58) + '…')
  })

  it('propagates cancellation only to the matching pending MCP request', async () => {
    let started!: () => void
    const ready = new Promise<void>(resolve => { started = resolve })
    const server = new DshMcpBridgeServer((_session, _tool, _args, signal) =>
      new Promise(resolve => {
        signal!.addEventListener('abort', () => resolve({ content: [], isError: true }))
        started()
      }))
    try {
      const endpoint = await server.endpoint('session')
      server.updateTools('session', [{ name: 'demo', description: 'demo', parameters: { type: 'object' } } as never])
      const post = (message: object) => fetch(endpoint.url, {
        method: 'POST', headers: { authorization: 'Bearer ' + endpoint.token, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      })
      const pending = post({ method: 'tools/call', id: 42, params: { name: 'demo', arguments: {} } })
      await ready
      expect((await post({ method: 'notifications/cancelled', params: { requestId: 42 } })).status).toBe(202)
      expect(await (await pending).json()).toMatchObject({ id: 42, result: { isError: true } })
    } finally { await server.close() }
  })
})
