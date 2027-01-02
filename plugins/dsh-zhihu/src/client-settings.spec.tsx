import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PLUGIN_PAGE_SETTINGS_SLOT } from '@klarkxy/dsh-plugin-kit/client-utils'
import { SETTINGS_TABS, TEST_OPTIONS, ZhihuTestSelector, apply } from './client.tsx'
import type { Context } from '@deepseek-ai/cordis'
import type { ReactNode } from 'react'

const BUNDLE = '@klarkxy/dsh-zhihu'
const ownSubject = { kind: 'bundle', pkg: { name: BUNDLE, enabled: true } }

describe('Zhihu configuration capability navigation', () => {
  it('merges statistics and official quota into one usage tab', () => {
    expect(SETTINGS_TABS).toEqual(['settings', 'usage', 'knowledge', 'test'])
  })
  it('offers all eleven business query operations through exactly one function selector', () => {
    expect(TEST_OPTIONS.map(option => option.value)).toEqual([
      'search', 'global', 'hot', 'knowledge', 'ask',
      'question.recommendations', 'question.answers', 'content.detail', 'content.comments',
      'creator.account.stats', 'creator.content.stats',
    ])
    const html = renderToStaticMarkup(<ZhihuTestSelector value="content.comments" onChange={() => {}} />)
    expect(html.match(/<select\b/g)).toHaveLength(1)
    expect(html.match(/<option\b/g)).toHaveLength(11)
    expect(html).toContain('aria-label="测试功能"')
    // The primitives ship no select, so the platform control carries the
    // contract's own settings-field class rather than a plugin recipe.
    expect(html).toContain('dsh-ui-select')
    expect(html).toContain('value="content.comments" selected=""')
  })
  it('filters the test operations down to the four search modes below the full scope', () => {
    for (const toolScope of ['search', 'research'] as const) {
      const html = renderToStaticMarkup(<ZhihuTestSelector value="search" onChange={() => {}} toolScope={toolScope} />)
      expect(html.match(/<option\b/g)).toHaveLength(4)
      expect(html).toContain('站内搜索')
      expect(html).toContain('直答')
      expect(html).not.toContain('知识库检索')
      expect(html).not.toContain('问题推荐')
    }
  })
  it('registers the settings on its own Plugins page', () => {
    const seats: string[] = []
    const registrations: Array<Record<string, unknown>> = []
    let render: ((props: unknown) => ReactNode) | undefined
    const context = {
      connection: { rpc: { call: async () => { throw new Error('unexpected RPC') } } },
      remote: { credentials: {} },
      effect(callback: () => unknown) { callback() },
      slots: {
        inject(key: string, callback: () => unknown) { seats.push(key); callback(); return () => {} },
        register(spec: unknown, callback: (props: unknown) => ReactNode) {
          registrations.push(spec as Record<string, unknown>)
          render = callback
          return () => {}
        },
      },
    }
    apply(context as unknown as Context)
    // The kit helper owns the seat name and keys the entry by the bundle package;
    // nothing of the plugin goes into the host Settings list.
    expect(seats).toEqual([PLUGIN_PAGE_SETTINGS_SLOT])
    expect(registrations).toEqual([{ name: PLUGIN_PAGE_SETTINGS_SLOT, id: BUNDLE }])
    // Another plugin's page, a row page and a switched-off bundle render nothing.
    expect(render!({ subject: { kind: 'bundle', pkg: { name: '@klarkxy/dsh-font', enabled: true } } })).toBeNull()
    expect(render!({ subject: { kind: 'row', pkg: { name: BUNDLE } } })).toBeNull()
    expect(render!({ subject: { kind: 'bundle', pkg: { name: BUNDLE, enabled: false } } })).toBeNull()
    expect(render!({})).toBeNull()
    const html = renderToStaticMarkup(render!({ subject: ownSubject }) as ReactNode)
    // The entry is a plain column inside the host's Settings tab: no page cap,
    // no plugin-name label, and no second 设置 tab inside the host's own one.
    expect(html).toContain('class="zhihu-panel zhihu-settings-embed dsh-ui-panel"')
    expect(html).not.toContain('dsh-ui-page')
    expect(html).not.toContain('aria-label="知乎"')
    // SSR runs no effects, so the scope is unread and the panel behaves as the
    // narrowest one: knowledge stays hidden until the full scope is confirmed.
    expect(html.match(/role="tab"/g)).toHaveLength(3)
    expect(html.match(/role="tablist"/g)).toHaveLength(1)
    expect(html).toContain('>凭证</button>')
    expect(html).toContain('>测试</button>')
    expect(html).toContain('>用量</button>')
    expect(html).not.toContain('>设置</button>')
    // Every tab names a panel that exists, and each panel names its tab back.
    // The knowledge panel is lazy: it mounts on the first click at that tab.
    const controls = [...html.matchAll(/aria-controls="([^"]+)"/g)].map(match => match[1])
    expect(controls).toHaveLength(3)
    const prefix = controls[0].replace(/-tabpanel-settings$/, '')
    expect(controls.map(id => id.replace(`${prefix}-tabpanel-`, ''))).toEqual(['settings', 'usage', 'test'])
    for (const id of controls) expect(html).toContain(`aria-controls="${id}"`)
    expect(html).toContain(`id="${prefix}-tabpanel-settings"`)
    expect(html).toContain(`aria-labelledby="${prefix}-tab-settings"`)
    expect(html).not.toContain(`${prefix}-tabpanel-knowledge`)
    // Ids come from useId, so one mounted copy never repeats an id.
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1])
    expect(new Set(ids).size).toBe(ids.length)
  })
})
