import { describe, expect, it, vi } from 'vitest'
import { modelSettingsChangesIdentity } from '@klarkxy/dsh-plugin-kit/contracts'
import { CAST_WATCH_NAMESPACES, type CastApi } from './client-cast.tsx'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { apply, BUNDLE, SubagentModelsPage } from './client.tsx'
import { subagentCatalogCopy } from './client-subagent-catalog.tsx'

const catalog = { groups: [{ id: 'p', name: 'Provider', models: [{ id: 'one', name: 'One' }] }] }
const cast = { enabled: false, revision: 0, tendencyRevision: 0, routes: [] }
const bundleSubject = (name: string, enabled = true) => ({ kind: 'bundle', pkg: { name, enabled, rows: [] } })

describe('subagent model settings', () => {
  it('contains only the subagent model editor, without a second page heading', () => {
    const html = renderToStaticMarkup(createElement(SubagentModelsPage, {
      locale: 'zh-CN',
      api: { getCast: async () => cast, modelCatalog: async () => catalog },
    }))
    // The root is an unlabelled panel that fills the host column.
    expect(html.startsWith('<div class="dsh-model-hub dsh-ui-panel" data-testid="model-hub-settings">')).toBe(true)
    expect(html).not.toContain('aria-label="子代理"')
    expect(html).toContain('添加模型')
    expect(html).not.toContain('字段总览')
    expect(html).not.toContain('运行中的子代理')
  })

  it('registers one plugin-page settings entry under the bundle name and nothing in the Settings list', async () => {
    const waiting: Array<() => void> = []
    const injected: string[] = []
    const registered: Array<{ options: { name: string; id?: string; inject?: () => { api: CastApi; locale: unknown } }; render: (props: never) => unknown }> = []
    const cleanup: Array<() => void | Promise<void>> = []
    await apply({
      slots: {
        inject: (name: string, fn: () => void) => { injected.push(name); waiting.push(fn); return () => {} },
        register: (options: { name: string; id?: string; inject?: () => { api: CastApi; locale: unknown } }, render: (props: never) => unknown) => { registered.push({ options, render }); return () => {} },
      },
      connection: { rpc: { call: async () => ({ ok: true, value: [] }) } },
      remote: { session: { modelCatalog: async () => ({ ok: true, value: catalog }) }, $mount: async () => async () => {} },
      effect: (callback: () => () => void | Promise<void>) => { cleanup.push(callback()) },
      inject: () => ({ dispose() {} }), locale: 'en',
      sessions: { refreshProjections: async () => {} }, uiWorkspace: { openSession: () => {} }, sidebarRight: { openResource: () => {} },
    })
    // No Settings-list seat is ever waited for.
    expect(injected).not.toContain('settings.section')
    waiting.forEach(fn => fn())
    const settings = registered.filter(entry => entry.options.name === 'plugins.bundle.settings')
    expect(settings).toHaveLength(1)
    expect(settings[0]!.options.id).toBe(BUNDLE)
    // The host composes the business face into the entry's props.
    expect(Object.keys(settings[0]!.options.inject!()).sort()).toEqual(['api', 'locale'])
    const render = settings[0]!.render
    const own = renderToStaticMarkup(createElement(render as never, { subject: bundleSubject(BUNDLE), ...settings[0]!.options.inject!() } as never))
    expect(own).toContain('data-testid="model-hub-settings"')
    // Another bundle's page, a row page, an item page and a switched-off
    // bundle show nothing at all.
    for (const subject of [bundleSubject('@klarkxy/dsh-other'), { kind: 'row', pkg: { name: BUNDLE }, row: { rowId: 'row' } }, { kind: 'item', id: 'item' }, bundleSubject(BUNDLE, false)]) {
      expect(renderToStaticMarkup(createElement(render as never, { subject, ...settings[0]!.options.inject!() } as never))).toBe('')
    }
    for (const dispose of cleanup.reverse()) await dispose()
  })

  it('refreshes subscribers for its cast stores but ignores unrelated settings traffic', async () => {
    const frames: unknown[] = [{ kind: 'ready' }]
    let wake: (() => void) | undefined
    const controller = new AbortController()
    const remote = {
      $mount: async () => async () => {},
      [modelSettingsChangesIdentity('@klarkxy/dsh-model-hub').namespace]: { watch() {} },
      $stream: () => ({
        async *[Symbol.asyncIterator]() {
          while (!controller.signal.aborted) {
            if (frames.length) {
              yield { generation: 1, value: frames.shift(), signal: controller.signal, accept() {} }
            } else await new Promise<void>(resolve => { wake = resolve })
          }
        },
        async dispose() { controller.abort(); wake?.() },
      }),
    }
    let api!: CastApi
    apply({
      slots: {
        inject(name: string, run: () => void) { if (name === 'plugins.bundle.settings') run() },
        register(options: { inject?: () => { api: CastApi } }) { if (options.inject) api = options.inject().api },
      },
      effect: (run: () => unknown) => { void run() },
      connection: { rpc: { call: async () => ({ ok: true, value: cast }) } },
      locale: 'en',
      inject(_deps: string[], run: (scope: unknown) => void) {
        const cleanup: Array<() => unknown> = []
        run({ remote, effect: (fn: () => () => unknown) => cleanup.push(fn()) })
        return { dispose() { for (const off of cleanup.reverse()) off() } }
      },
    })
    const changed = vi.fn(), failed = vi.fn()
    const off = api.subscribeChanges!(changed, failed)
    const send = async (ns: string) => {
      frames.push({ kind: 'changed', ns, revision: 1 }); wake?.()
      await new Promise<void>(resolve => setImmediate(resolve))
    }
    try {
      await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
      await send('@klarkxy/dsh-current-title')
      await send('@klarkxy/dsh-model-hub/running-subagents')
      expect(changed).toHaveBeenCalledTimes(1)
      await send(CAST_WATCH_NAMESPACES[0])
      await send(CAST_WATCH_NAMESPACES[1])
      expect(changed).toHaveBeenCalledTimes(3)
      expect(failed).not.toHaveBeenCalled()
    } finally { off() }
    expect(controller.signal.aborted).toBe(true)
  })

  it('keeps route copy bilingual', () => {
    expect(Object.keys(subagentCatalogCopy.zh)).toEqual(Object.keys(subagentCatalogCopy.en))
  })
})
