import { act, type ReactNode } from 'react'
import { change as changeValue } from '@dsh-test/react-events'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { describe, expect, it } from 'vitest'
import { OFFICIAL_THEME_TOKEN_NAMES } from '@klarkxy/dsh-plugin-kit/official-ui'
import type { SiteStateSnapshot } from '../protocol.ts'
import { defaultNonChatDefaults, encodeMediaCommandResult, type MediaResultValue } from '../media-protocol.ts'
import { mediaCardsCss, registerMediaViews } from './media-cards.tsx'
import { NonChatCatalogSection, NonChatDefaultsCard } from './non-chat-defaults.tsx'

function imageValue(): MediaResultValue {
  return {
    version: 1, service: 'image', action: 'generate', model: 'gpt-image-1', group: 'default', siteId: 'lab', siteName: '实验室',
    createdAt: 1730000000000, prompt: '一只猫',
    items: [{
      kind: 'image', path: 'newapi-media/a.png', name: 'a.png', mediaType: 'image/png', bytes: 2048,
      attachment: { type: 'image', attachment: { attachmentId: 'img-1', mediaType: 'image/png', bytes: 2048, width: 64, height: 64 } },
    }],
  }
}

function domFixture() {
  const dom = new JSDOM('<div id="root"></div>')
  const previous = new Map<string, unknown>()
  for (const [key, value] of Object.entries({
    window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, KeyboardEvent: dom.window.KeyboardEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    previous.set(key, (globalThis as Record<string, unknown>)[key])
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  return {
    dom, root,
    async render(node: ReactNode) { await act(async () => root.render(node)) },
    button(label: string) {
      const found = [...dom.window.document.querySelectorAll('button')].find(item => (item.textContent ?? '').includes(label))
      if (!found) throw new Error(`missing button ${label}`)
      return found as HTMLButtonElement
    },
    async cleanup() {
      await act(async () => root.unmount())
      dom.window.close()
      for (const [key, value] of previous) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    },
  }
}

describe('New API media transcript cards', () => {
  it('uses only official theme tokens with no literal var() fallbacks', () => {
    const tokens = [...mediaCardsCss.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map(match => match[1])
    expect(tokens.length).toBeGreaterThan(0)
    for (const token of tokens) expect(OFFICIAL_THEME_TOKEN_NAMES).toContain(token)
    expect(mediaCardsCss).not.toMatch(/var\(\s*--[a-z0-9-]+\s*,\s*(#|rgb|hsl|\d)/i)
  })

  it('registers all tool and command slot views and renders result/error/loading states', async () => {
    const slotsRegistered: Array<{ opts: any; comp: any }> = []
    const injectedSeats: string[] = []
    const client = {
      locale: { getSnapshot: () => ({ active: 'zh' }) },
      slots: {
        inject(name: string, cb: () => unknown) { injectedSeats.push(name); cb() },
        register(opts: unknown, comp: unknown) { slotsRegistered.push({ opts, comp }); return () => {} },
      },
      effect(cb: () => unknown) { cb() },
    }
    registerMediaViews(client as never)
    expect(injectedSeats.sort()).toEqual(['conversation.chat.commandview', 'tool.call.toolview'])
    expect(slotsRegistered).toHaveLength(11)

    const findComp = (seat: string, key: string) => slotsRegistered.find(row => row.opts.name === seat && row.opts.key === key)!.comp
    const f = domFixture()
    try {
      const ImageTool = findComp('tool.call.toolview', 'newapi_image_generate')
      await f.render(<ImageTool phase="result" block={{ kind: 'tool-result', content: [], isError: false, meta: imageValue() }} />)
      const img = f.dom.window.document.querySelector('[data-testid="newapi-media-images"] img') as HTMLImageElement
      expect(img).toBeTruthy()
      expect(img.getAttribute('src')).toContain('/dsh-newapi-media?ref=')
      expect(f.dom.window.document.body.textContent).toContain('gpt-image-1')
      // Open lightbox and close with Escape
      await act(async () => (f.dom.window.document.querySelector('.dsh-newapi-media-img-btn') as HTMLButtonElement).click())
      expect(f.dom.window.document.querySelector('[role="dialog"]')).toBeTruthy()
      await act(async () => { f.dom.window.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'Escape' })) })
      expect(f.dom.window.document.querySelector('[role="dialog"]')).toBeNull()

      const AudioTool = findComp('tool.call.toolview', 'newapi_speech_synthesize')
      const ttsVal: MediaResultValue = { ...imageValue(), service: 'tts', action: 'synthesize', voice: 'alloy', items: [{ ...imageValue().items[0]!, kind: 'audio', mediaType: 'audio/mpeg', name: 'speech.mp3' }] }
      await f.render(<AudioTool phase="result" block={{ meta: ttsVal, content: [] }} />)
      expect(f.dom.window.document.querySelector('audio[controls]')).toBeTruthy()

      const VideoTool = findComp('tool.call.toolview', 'newapi_video_generate')
      const vidVal: MediaResultValue = { ...imageValue(), service: 'video', action: 'video', items: [{ ...imageValue().items[0]!, kind: 'video', mediaType: 'video/mp4', name: 'clip.mp4' }] }
      await f.render(<VideoTool phase="result" block={{ meta: vidVal, content: [] }} />)
      expect(f.dom.window.document.querySelector('video[controls]')).toBeTruthy()

      await f.render(<VideoTool phase="result" block={{ isError: true, content: [{ type: 'text', text: 'HTTP 429 余额不足' }] }} />)
      expect(f.dom.window.document.querySelector('[role="alert"]')?.textContent).toContain('余额不足')

      const SttTool = findComp('tool.call.toolview', 'newapi_audio_transcribe')
      const sttVal: MediaResultValue = { ...imageValue(), service: 'stt', action: 'transcribe', text: '今天天气很好', transcriptPath: 'newapi-media/t.txt', items: [] }
      await f.render(<SttTool phase="result" block={{ meta: sttVal, content: [] }} />)
      expect(f.dom.window.document.querySelector('[data-testid="newapi-media-transcript"]')?.textContent).toBe('今天天气很好')

      const ImageCommand = findComp('conversation.chat.commandview', 'newapi-image')
      await f.render(<ImageCommand node={{ name: 'newapi-image', args: ' 一只猫', outcome: { kind: 'success', text: encodeMediaCommandResult(imageValue()) } }} />)
      expect(f.dom.window.document.querySelector('[data-testid="newapi-media-result"]')).toBeTruthy()

      await f.render(<ImageCommand node={{ name: 'newapi-image', args: ' 一只猫', outcome: null }} />)
      expect(f.dom.window.document.querySelector('[data-testid="newapi-media-running"]')?.textContent).toContain('一只猫')

      await f.render(<ImageCommand node={{ name: 'newapi-image', args: ' 一只猫', outcome: { kind: 'error', text: '尚未配置默认生图模型' } }} />)
      expect(f.dom.window.document.querySelector('[data-testid="newapi-media-error"]')?.textContent).toContain('尚未配置默认生图模型')
    } finally { await f.cleanup() }
  })
})

describe('Non-chat defaults settings and capability tags', () => {
  function testSite(): SiteStateSnapshot {
    return {
      siteId: 'lab', siteName: '实验室', providerId: 'newapi-lab', baseUrl: 'http://127.0.0.1:13300', userId: '7', enabled: true,
      groups: [{ name: 'default', description: '默认', ratio: 1, enabled: true, providerId: 'newapi-lab-default', tokenStatus: 'ready' }],
      catalog: {
        siteId: 'lab', providerId: 'newapi-lab', usableGroups: [{ name: 'default', ratio: 1, description: '默认' }], models: [],
        nonChatModels: [{
          siteId: 'lab', bareModel: 'gpt-image-1', displayName: 'gpt-image-1', capabilities: ['image'], supportedEndpointTypes: ['image-generation'],
          groups: [{ group: 'default', description: '默认', groupRatio: 1, quotaType: 1, perCallUsd: 0.08, badgeLabel: 'default · $0.08/次' }],
        }],
      },
      modelsDevCoverage: { totalChatModels: 0, matched: 0 }, syncStatus: 'idle', disabledModels: [], modelMeta: {},
    }
  }

  it('edits, validates, and saves non-chat defaults over RPC', async () => {
    const calls: Array<{ endpoint: string; payload: any }> = []
    const client = { connection: { rpc: { call: async (_ch: string, endpoint: string, payload: unknown) => { calls.push({ endpoint, payload }); return { ok: true, value: (payload as any).defaults } } } } }
    const run = async (fn: () => Promise<unknown>) => { await fn() }
    const defaults = defaultNonChatDefaults()
    const f = domFixture()
    try {
      await f.render(<NonChatDefaultsCard zh sites={[testSite()]} defaults={defaults} busy={false} client={client} run={run} />)
      const modelInput = f.dom.window.document.querySelector('input[list="newapi-nonchat-models-image"]') as HTMLInputElement
      await act(async () => changeValue(modelInput, { target: { value: 'gpt-image-1' } } as never))
      expect(f.dom.window.document.body.textContent).toContain('有未保存更改')
      await act(async () => f.button('保存非对话默认服务').click())
      expect(calls).toHaveLength(1)
      expect(calls[0]!.endpoint).toBe('newapi.defaults.set')
      expect(calls[0]!.payload.defaults.image.model).toBe('gpt-image-1')

      const nInput = [...f.dom.window.document.querySelectorAll('input[type="number"]')][0] as HTMLInputElement
      await act(async () => changeValue(nInput, { target: { value: '99' } } as never))
      expect(f.dom.window.document.body.textContent).toContain('需为 1-10 的整数')
      expect(f.button('保存非对话默认服务').disabled).toBe(true)
    } finally { await f.cleanup() }
  })

  it('toggles capability tags on non-chat models over setMeta RPC', async () => {
    const calls: Array<{ endpoint: string; payload: any }> = []
    const client = { connection: { rpc: { call: async (_ch: string, endpoint: string, payload: unknown) => { calls.push({ endpoint, payload }); return { ok: true, value: undefined } } } } }
    const run = async (fn: () => Promise<unknown>) => { await fn() }
    const f = domFixture()
    try {
      await f.render(<NonChatCatalogSection zh site={testSite()} busy={false} client={client} run={run} />)
      await act(async () => f.button('管理标签').click())
      const videoTag = f.dom.window.document.querySelector('[data-testid="newapi-cap-gpt-image-1-video"]') as HTMLButtonElement
      expect(videoTag.getAttribute('aria-pressed')).toBe('false')
      await act(async () => videoTag.click())
      expect(calls[0]!.endpoint).toBe('newapi.models.setMeta')
      expect(calls[0]!.payload).toMatchObject({ siteId: 'lab', model: 'gpt-image-1', meta: { nonChatCapabilities: ['image', 'video'] } })
    } finally { await f.cleanup() }
  })
})
