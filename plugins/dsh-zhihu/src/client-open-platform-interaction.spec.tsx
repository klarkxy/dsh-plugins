// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { change as changeValue } from '@dsh-test/react-events'
import { describe, expect, it, vi } from 'vitest'
import { ZhihuLocaleContext } from './client-locale.ts'
import { ZhihuOpenPlatformSection } from './client-open-platform.tsx'

// The inspector must receive the original response, including decimal strings
// beyond Number's precision, while keeping returned markup inert.
describe('open platform response inspector', () => {
  it('retains exact data and paging when rendered with the official inspector', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const data = { Offset: '9007199254740993', Body: '<img src=x onerror="alert(1)">', Missing: null }
    const call = vi.fn(async (_channel: string, _operation: string, _params: unknown, _signal?: AbortSignal) => ({ ok: true, value: {
      version: 1, operation: 'question.answers', data,
      paging: { canContinue: true, nextOffset: '9007199254740993' },
    } }))
    const button = (label: string) => [...container.querySelectorAll('button')].find(node => node.textContent === label)!
    try {
      await act(async () => root.render(<ZhihuLocaleContext.Provider value="en">
        <ZhihuOpenPlatformSection rpc={{ call }} selectedOperation="question.answers" />
      </ZhihuLocaleContext.Provider>))
      expect(call).not.toHaveBeenCalled()
      const input = container.querySelector<HTMLInputElement>('input[aria-label="Zhihu question link"]')!
      await act(async () => {
        changeValue(input, { target: { value: 'https://www.zhihu.com/question/123' } } as never)
      })
      await act(async () => button('Run request').click())
      const inspector = container.querySelector('[role="tree"][aria-label="Response data"]')
      expect(inspector?.textContent).toContain('9007199254740993')
      expect(JSON.parse(inspector?.textContent ?? '{}')).toEqual(data)
      expect(container.querySelector('img,script')).toBeNull()
      await act(async () => button('Next page').click())
      expect(call).toHaveBeenCalledTimes(2)
      expect(call.mock.calls[1]?.[2]).toMatchObject({ offset: '9007199254740993' })
    } finally {
      await act(async () => root.unmount())
      container.remove()
      vi.unstubAllGlobals()
    }
  })

  it('exposes role="status" on stale/paging banners and role="alert" on missing-body banner', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const call = vi.fn(async (_channel: string, _operation: string, _params: unknown, _signal?: AbortSignal) => ({
      ok: true,
      value: {
        version: 1,
        operation: 'content.detail',
        data: { Title: 'No body' },
        paging: { canContinue: true, warning: 'Paging warning' },
      },
    }))
    const button = (label: string) => [...container.querySelectorAll('button')].find(node => node.textContent === label)!
    try {
      await act(async () => root.render(<ZhihuLocaleContext.Provider value="en">
        <ZhihuOpenPlatformSection rpc={{ call }} selectedOperation="content.detail" />
      </ZhihuLocaleContext.Provider>))
      const input = container.querySelector<HTMLInputElement>('input[aria-label="Link to your content"]')!
      await act(async () => {
        changeValue(input, { target: { value: 'https://zhuanlan.zhihu.com/p/123' } } as never)
      })
      await act(async () => button('Run request').click())

      const warningBanners = [...container.querySelectorAll('.dsh-ui-banner:not(.dsh-ui-banner--danger)')]
      expect(warningBanners.some(el => el.textContent?.includes('Paging warning') && el.getAttribute('role') === 'status')).toBe(true)

      const missingBodyBanner = container.querySelector('.dsh-ui-banner--danger')
      expect(missingBodyBanner?.textContent).toContain('no body')
      expect(missingBodyBanner?.getAttribute('role')).toBe('alert')
      expect(missingBodyBanner?.getAttribute('aria-live')).toBeNull()

      // Mutating the input marks the result stale with a role="status" banner.
      await act(async () => {
        changeValue(input, { target: { value: 'https://zhuanlan.zhihu.com/p/456' } } as never)
      })
      const staleBanner = [...container.querySelectorAll('.dsh-ui-banner')]
        .find(el => el.textContent?.includes('Parameters changed'))
      expect(staleBanner?.getAttribute('role')).toBe('status')
    } finally {
      await act(async () => root.unmount())
      container.remove()
      vi.unstubAllGlobals()
    }
  })
})
