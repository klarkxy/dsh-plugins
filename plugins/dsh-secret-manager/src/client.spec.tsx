import { describe, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PLUGIN_PAGE_SETTINGS_SLOT } from '@klarkxy/dsh-plugin-kit/client-utils'
import { apply, inject } from './client.tsx'

describe('client registration contract', () => {
  it('registers the request_secret toolview and one plugin-page settings entry', () => {
    const slots: string[] = []
    const registrations: { spec: Record<string, unknown>; render: unknown }[] = []
    const ctx = {
      effect(run: () => unknown) { run() },
      slots: {
        inject(key: string, callback: () => unknown) {
          slots.push(key)
          return callback() as () => void
        },
        register(spec: Record<string, unknown>, render: unknown) {
          registrations.push({ spec, render })
          return () => {}
        },
      },
      connection: { rpc: { call: async () => ({ ok: true, value: null }) } },
      locale: {
        register: () => () => {},
        getSnapshot: () => ({ active: 'zh' }),
        subscribe: () => () => {},
      },
    }
    apply(ctx as never)
    expect([...inject]).toEqual(['slots', 'connection', 'locale', 'uiWorkspace', 'uiSession'])
    expect(slots).toEqual(['tool.call.toolview', PLUGIN_PAGE_SETTINGS_SLOT])
    expect(registrations[0].spec).toMatchObject({
      name: 'tool.call.toolview', key: 'request_secret', locale: 'secret-manager',
    })
    // The page entry goes through the kit helper, which owns the seat and the
    // bundle check; nothing is left in the host Settings list.
    expect(registrations).toHaveLength(2)
    expect(registrations[1].spec).toEqual({ name: PLUGIN_PAGE_SETTINGS_SLOT, id: '@klarkxy/dsh-secret-manager' })
    expect(registrations.some(entry => entry.spec.name === 'settings.section' || entry.spec.name === 'settings.section.icon')).toBe(false)
  })

  it('renders the settings entry only on the page of its own bundle', () => {
    const registrations: { spec: Record<string, unknown>; render: unknown }[] = []
    const ctx = {
      effect(run: () => unknown) { run() },
      slots: {
        inject(_key: string, callback: () => unknown) { callback(); return () => {} },
        register(spec: Record<string, unknown>, render: unknown) { registrations.push({ spec, render }); return () => {} },
      },
      connection: { rpc: { call: async () => ({ ok: true, value: null }) } },
      locale: {
        register: () => () => {},
        getSnapshot: () => ({ active: 'zh' }),
        subscribe: () => () => {},
      },
    }
    apply(ctx as never)
    const render = registrations[1].render as (props: unknown) => ReactNode
    const own = { subject: { kind: 'bundle', pkg: { name: '@klarkxy/dsh-secret-manager', enabled: true } } }
    expect(renderToStaticMarkup(render(own) as ReactElement)).toContain('data-testid="sm-settings"')
    // Another plugin's page, a row page, a switched-off bundle and props it cannot read show nothing.
    expect(render({ subject: { kind: 'bundle', pkg: { name: '@klarkxy/dsh-zhihu', enabled: true } } })).toBeNull()
    expect(render({ subject: { kind: 'row', pkg: { name: '@klarkxy/dsh-secret-manager' } } })).toBeNull()
    expect(render({ subject: { kind: 'bundle', pkg: { name: '@klarkxy/dsh-secret-manager', enabled: false } } })).toBeNull()
    expect(render({})).toBeNull()
  })

  it('never logs a transport error body — only endpoint and error kind', async () => {
    const registrations: { spec: Record<string, unknown> }[] = []
    const warnings: unknown[][] = []
    const secret = 'sk-xxxx-9f4e1c2b-synthetic'
    const ctx = {
      effect(run: () => unknown) { run() },
      slots: {
        inject(_key: string, callback: () => unknown) { callback(); return () => {} },
        register(spec: Record<string, unknown>) { registrations.push({ spec }); return () => {} },
      },
      connection: { rpc: { call: async () => { throw new Error(`transport failure for /dsh-secret-manager: body { "value": "${secret}" }`) } } },
      logger: { warn: (...args: unknown[]) => { warnings.push(args) } },
    }
    apply(ctx as never)
    const spec = registrations[0].spec as { inject: (sessionId: string) => { call: (e: string, p: unknown) => Promise<unknown> } }
    const face = spec.inject('session-1')
    await expect(face.call('submit', { id: 'r', sessionId: 's', callId: 'c', value: secret, grantEnv: true, grantHttp: false })).rejects.toThrow()
    // The client logger forwards one summary string to ctx.logger.warn; the
    // secret must not appear anywhere in it or in any captured argument.
    expect(warnings).toHaveLength(1)
    expect(String(warnings[0][0])).toContain('rpc.call-failed')
    expect(JSON.stringify(warnings)).not.toContain(secret)
  })

  it('injects a session-bound RPC caller into the toolview', () => {
    const registrations: { spec: Record<string, unknown> }[] = []
    const calls: [string, string, unknown][] = []
    const ctx = {
      effect(run: () => unknown) { run() },
      slots: {
        inject(_key: string, callback: () => unknown) { callback(); return () => {} },
        register(spec: Record<string, unknown>) { registrations.push({ spec }); return () => {} },
      },
      connection: { rpc: { call: async (channel: string, endpoint: string, payload: unknown) => { calls.push([channel, endpoint, payload]); return { ok: true } } } },
    }
    apply(ctx as never)
    const spec = registrations[0].spec as { inject: (sessionId: string) => { call: (e: string, p: unknown) => Promise<unknown>; sessionId: string } }
    const face = spec.inject('session-9')
    expect(face.sessionId).toBe('session-9')
    void face.call('pending', { sessionId: 'session-9', callId: 'c' })
    expect(calls).toEqual([['/dsh-secret-manager', 'pending', { sessionId: 'session-9', callId: 'c' }]])
  })
})
