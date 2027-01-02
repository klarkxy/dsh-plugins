// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { change as changeValue } from '@dsh-test/react-events'
import { describe, expect, it, vi } from 'vitest'
import { looksLikeZhihuPublisherGrant, parseZhihuPublisherGrant, ZHIHU_APP_KEY_REF, ZHIHU_APP_SECRET_REF, ZhihuSyncCredentials } from './client-sync-credentials.tsx'

const GRANT = '帮我配置 zhihu-publisher Skill 授权\nZHIHU_OPENAPI_APP_KEY:"klarkxy";\nZHIHU_OPENAPI_APP_SECRET:"quoted-secret"'

type Credentials = {
  key: { configured: boolean; writable: boolean }
  secret: { configured: boolean; writable: boolean }
}

/** 挂载凭据表单，返回容器与被 spy 的凭据 API。 */
async function mount(credentials: Credentials) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const set = vi.fn(async () => ({ ok: true as const, value: {} }))
  const unset = vi.fn(async () => ({ ok: true as const, value: {} }))
  const describe = vi.fn(async () => ({
    ok: true as const,
    value: {
      credentials: {
        [ZHIHU_APP_KEY_REF]: credentials.key,
        [ZHIHU_APP_SECRET_REF]: credentials.secret,
      },
    },
  }))
  await act(async () => root.render(<ZhihuSyncCredentials credentials={{ describe, set, unset }} />))
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  // Fields are named by their visible label span (aria-labelledby), never a duplicate aria-label.
  const input = (label: string) => {
    const id = [...container.querySelectorAll<HTMLElement>('.dsh-ui-label')].find(node => node.textContent === label)!.id
    return [...container.querySelectorAll<HTMLInputElement>('input')].find(node => node.getAttribute('aria-labelledby') === id)!
  }
  const save = async (label: string) => {
    const field = input(label).closest('.dsh-ui-field')!
    await act(async () => [...field.querySelectorAll('button')].find(node => node.textContent === '保存')!.click())
  }
  const saveBoth = async () => {
    const button = [...container.querySelectorAll('button')].find(node => node.textContent === '保存两项')
    expect(button).toBeTruthy()
    await act(async () => button!.click())
  }
  const type = async (label: string, value: string) => {
    await act(async () => changeValue(input(label), { target: { value } }))
  }
  return {
    container, set, unset,
    input, save, saveBoth, type,
    async unmount() {
      await act(async () => root.unmount())
      container.remove()
      vi.unstubAllGlobals()
    },
  }
}

describe('publisher credentials', () => {
  it('splits Zhihu’s authorization text and leaves a single credential unchanged', () => {
    const grant = [
      '帮我配置 zhihu-publisher Skill 授权',
      'ZHIHU_OPENAPI_APP_KEY:"klarkxy";',
      'ZHIHU_OPENAPI_APP_SECRET:"quoted-secret"',
    ].join('\n')
    expect(parseZhihuPublisherGrant(grant)).toEqual({ appKey: 'klarkxy', appSecret: 'quoted-secret' })
    expect(parseZhihuPublisherGrant('plain-secret')).toBeNull()
    expect(parseZhihuPublisherGrant('ZHIHU_OPENAPI_APP_KEY:"only-key"')).toBeNull()
  })

  it('flags authorization text it cannot read as a credential', () => {
    expect(looksLikeZhihuPublisherGrant(GRANT)).toBe(true)
    expect(looksLikeZhihuPublisherGrant('ZHIHU_OPENAPI_APP_KEY=klarkxy')).toBe(true)
    expect(looksLikeZhihuPublisherGrant('plain-secret')).toBe(false)
  })

  it('saves both credentials when either field receives the authorization text', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const set = vi.fn(async () => ({ ok: true as const, value: {} }))
    const describe = vi.fn(async () => ({
      ok: true as const,
      value: { credentials: { [ZHIHU_APP_KEY_REF]: { configured: false, writable: true }, [ZHIHU_APP_SECRET_REF]: { configured: false, writable: true } } },
    }))
    try {
      await act(async () => root.render(<ZhihuSyncCredentials credentials={{ describe, set, unset: vi.fn() }} />))
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
      const labels = [...container.querySelectorAll('.dsh-ui-label')].map(node => node.textContent)
      expect(labels).toEqual(['App Secret', 'App Key'])
      const input = (label: string) => {
        const id = [...container.querySelectorAll<HTMLElement>('.dsh-ui-label')].find(node => node.textContent === label)!.id
        return [...container.querySelectorAll<HTMLInputElement>('input')].find(node => node.getAttribute('aria-labelledby') === id)!
      }
      await act(async () => changeValue(input('App Secret'), { target: { value: '说明 ZHIHU_OPENAPI_APP_KEY:"klarkxy"; ZHIHU_OPENAPI_APP_SECRET:"quoted-secret"' } }))
      expect(input('App Key').value).toBe('klarkxy')
      expect(input('App Secret').value).toBe('quoted-secret')
      // 写两项的按钮单独标出来。
      const both = [...container.querySelectorAll('button')].find(node => node.textContent === '保存两项')!
      expect(both).toBeTruthy()
      await act(async () => both.click())
      expect(set.mock.calls).toEqual([
        [{ ref: ZHIHU_APP_KEY_REF, value: 'klarkxy' }],
        [{ ref: ZHIHU_APP_SECRET_REF, value: 'quoted-secret' }],
      ])
      // 单个「保存」只写自己那一项。
      await act(async () => changeValue(input('App Secret'), { target: { value: 'another-secret' } }))
      const field = input('App Secret').closest('.dsh-ui-field')!
      await act(async () => [...field.querySelectorAll('button')].find(node => node.textContent === '保存')!.click())
      expect(set.mock.calls.slice(2)).toEqual([
        [{ ref: ZHIHU_APP_SECRET_REF, value: 'another-secret' }],
      ])
    } finally {
      await act(async () => root.unmount())
      container.remove()
      vi.unstubAllGlobals()
    }
  })

  it('saves a credential and clears it again, but never offers to clear an env-provided one', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const set = vi.fn(async () => ({ ok: true as const, value: {} }))
    const unset = vi.fn(async () => ({ ok: true as const, value: {} }))
    const describe = vi.fn(async () => ({
      ok: true as const,
      value: {
        credentials: {
          [ZHIHU_APP_KEY_REF]: { configured: true, writable: true },
          [ZHIHU_APP_SECRET_REF]: { configured: true, writable: false },
        },
      },
    }))
    try {
      await act(async () => root.render(<ZhihuSyncCredentials credentials={{ describe, set, unset }} />))
      // 凭据状态是异步读回来的：等一次宏任务，字段才渲染出来。
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
      const input = (label: string) => {
        const id = [...container.querySelectorAll<HTMLElement>('.dsh-ui-label')].find(node => node.textContent === label)!.id
        return [...container.querySelectorAll<HTMLInputElement>('input')].find(node => node.getAttribute('aria-labelledby') === id)
      }
      expect(input('App Key')).toBeTruthy()
      expect(input('App Key')!.type).toBe('text')
      expect(input('App Secret')!.type).toBe('password')
      // The visible label names the field; no duplicate aria-label rides along.
      expect(input('App Key')!.hasAttribute('aria-label')).toBe(false)
      await act(async () => changeValue(input('App Key')!, { target: { value: 'my-token' } }))
      const field = input('App Key')!.closest('.dsh-ui-field')!
      await act(async () => [...field.querySelectorAll('button')].find(node => node.textContent === '保存')!.click())
      expect(set).toHaveBeenCalledWith({ ref: ZHIHU_APP_KEY_REF, value: 'my-token' })

      // 只有可写的凭据有清除按钮；只读的那份来自环境变量。
      const clears = [...container.querySelectorAll('button')].filter(node => node.textContent === '清除')
      expect(clears).toHaveLength(1)
      await act(async () => clears[0].click())
      expect(document.body.textContent).toContain('草稿配图上传将不可用')
      expect(document.body.textContent).not.toContain('发布与预览会失败')
      const confirmed = [...document.querySelectorAll('button')].filter(node => node.textContent === '清除').at(-1)!
      await act(async () => confirmed.click())
      expect(unset).toHaveBeenCalledWith({ ref: ZHIHU_APP_KEY_REF })
    } finally {
      await act(async () => root.unmount())
      container.remove()
      vi.unstubAllGlobals()
    }
  })

  it('never writes an env-provided credential when the authorization text is pasted', async () => {
    const ui = await mount({
      key: { configured: true, writable: false },
      secret: { configured: false, writable: true },
    })
    try {
      await ui.type('App Secret', GRANT)
      // 只读的 App Key 不接受粘贴出来的用户名，界面也说明它是只读的。
      expect(ui.input('App Key').value).toBe('')
      expect(ui.container.querySelector('.dsh-ui-notice')?.textContent).toContain('只读')
      // 两项凑不齐，就没有「保存两项」可点。
      expect([...ui.container.querySelectorAll('button')].some(node => node.textContent === '保存两项')).toBe(false)
      await ui.save('App Secret')
      expect(ui.set.mock.calls).toEqual([
        [{ ref: ZHIHU_APP_SECRET_REF, value: 'quoted-secret' }],
      ])
    } finally {
      await ui.unmount()
    }
  })

  it('keeps the pair after the other field is edited', async () => {
    const ui = await mount({
      key: { configured: false, writable: true },
      secret: { configured: false, writable: true },
    })
    try {
      await ui.type('App Secret', GRANT)
      // 编辑其中一项不再拆散这一对：「保存两项」仍在，两项一起保存。
      await ui.type('App Key', 'edited-name')
      await ui.saveBoth()
      expect(ui.set.mock.calls).toEqual([
        [{ ref: ZHIHU_APP_KEY_REF, value: 'edited-name' }],
        [{ ref: ZHIHU_APP_SECRET_REF, value: 'quoted-secret' }],
      ])
    } finally {
      await ui.unmount()
    }
  })

  it('stops pairing the two fields once one of them is cleared', async () => {
    const ui = await mount({
      key: { configured: false, writable: true },
      secret: { configured: false, writable: true },
    })
    try {
      await ui.type('App Secret', GRANT)
      await ui.type('App Key', '')
      expect([...ui.container.querySelectorAll('button')].some(node => node.textContent === '保存两项')).toBe(false)
      await ui.save('App Secret')
      expect(ui.set.mock.calls).toEqual([
        [{ ref: ZHIHU_APP_SECRET_REF, value: 'quoted-secret' }],
      ])
    } finally {
      await ui.unmount()
    }
  })

  it('keeps authorization text it cannot parse in the field, says so, and refuses to store it', async () => {
    const ui = await mount({
      key: { configured: false, writable: true },
      secret: { configured: false, writable: true },
    })
    try {
      // 有凭据标记但格式不受支持：原文留在输入框里（不悄悄吞掉），但绝不会被当成凭据写进去。
      await ui.type('App Secret', 'ZHIHU_OPENAPI_APP_KEY=klarkxy')
      expect(ui.input('App Secret').value).toBe('ZHIHU_OPENAPI_APP_KEY=klarkxy')
      expect(ui.input('App Key').value).toBe('')
      const message = ui.container.querySelector('.dsh-ui-error')?.textContent
      expect(message).toContain('ZHIHU_OPENAPI_APP_KEY')
      expect(message).toContain('不会保存')
      const saveButton = [...ui.input('App Secret').closest('.dsh-ui-field')!.querySelectorAll('button')]
        .find(node => node.textContent === '保存') as HTMLButtonElement
      expect(saveButton.disabled).toBe(true)
      await ui.save('App Secret')
      expect(ui.set).not.toHaveBeenCalled()
      // 改掉这段文字后，字段恢复正常：可以保存，错误也消失。
      await ui.type('App Secret', 'plain-secret')
      expect(ui.container.querySelector('.dsh-ui-error')).toBeNull()
      await ui.save('App Secret')
      expect(ui.set).toHaveBeenCalledWith({ ref: ZHIHU_APP_SECRET_REF, value: 'plain-secret' })
      // 明文 App Key 框绝不保留带凭据标记的未解析原文，避免密钥以明文暴露。
      await ui.type('App Key', 'ZHIHU_OPENAPI_APP_SECRET:"leaked-secret"')
      expect(ui.input('App Key').value).toBe('')
      expect(ui.container.querySelector('.dsh-ui-error')).not.toBeNull()
    } finally {
      await ui.unmount()
    }
  })

  it('clears the saved draft and says only one was saved when the second write fails', async () => {
    const ui = await mount({
      key: { configured: false, writable: true },
      secret: { configured: false, writable: true },
    })
    try {
      await ui.type('App Secret', GRANT)
      ui.set.mockImplementationOnce(async () => ({ ok: true as const, value: {} }))
      ui.set.mockImplementationOnce(async () => ({ ok: false as const, error: { code: 'internal', message: '写入失败', details: {} } }))
      await ui.saveBoth()
      expect(ui.set.mock.calls).toEqual([
        [{ ref: ZHIHU_APP_KEY_REF, value: 'klarkxy' }],
        [{ ref: ZHIHU_APP_SECRET_REF, value: 'quoted-secret' }],
      ])
      // 第一项已落库：它的草稿离开输入框；失败的那项留在原处。
      expect(ui.input('App Key').value).toBe('')
      expect(ui.input('App Secret').value).toBe('quoted-secret')
      expect(ui.container.querySelector('.dsh-ui-notice')?.textContent).toContain('只保存了其中一项')
      expect(ui.container.querySelector('.dsh-ui-error')?.textContent).toContain('写入失败')
      // 配对已结束：再点只重试失败的那一项。
      expect([...ui.container.querySelectorAll('button')].some(node => node.textContent === '保存两项')).toBe(false)
      await ui.save('App Secret')
      expect(ui.set.mock.calls.at(-1)).toEqual([{ ref: ZHIHU_APP_SECRET_REF, value: 'quoted-secret' }])
    } finally {
      await ui.unmount()
    }
  })

  it('keeps a field id unique per mount so two mounted copies never share one', async () => {
    const first = await mount({ key: { configured: false, writable: true }, secret: { configured: false, writable: true } })
    const second = await mount({ key: { configured: false, writable: true }, secret: { configured: false, writable: true } })
    try {
      const ids = [...first.container.querySelectorAll('[id]'), ...second.container.querySelectorAll('[id]')].map(node => node.id)
      expect(ids.length).toBeGreaterThan(0)
      expect(new Set(ids).size).toBe(ids.length)
    } finally {
      await second.unmount()
      await first.unmount()
    }
  })

  it('ends the pair after a successful save', async () => {
    const ui = await mount({
      key: { configured: false, writable: true },
      secret: { configured: false, writable: true },
    })
    try {
      await ui.type('App Secret', GRANT)
      await ui.saveBoth()
      expect(ui.input('App Secret').value).toBe('')
      expect(ui.input('App Key').value).toBe('')
      // 配对已结束：再改一项只写这一项。
      await ui.type('App Key', 'later-name')
      expect([...ui.container.querySelectorAll('button')].some(node => node.textContent === '保存两项')).toBe(false)
      await ui.save('App Key')
      expect(ui.set.mock.calls.slice(-1)).toEqual([
        [{ ref: ZHIHU_APP_KEY_REF, value: 'later-name' }],
      ])
    } finally {
      await ui.unmount()
    }
  })

  it('points aria-describedby to the hint paragraph instead of the label span', async () => {
    const ui = await mount({
      key: { configured: false, writable: true },
      secret: { configured: false, writable: true },
    })
    try {
      for (const label of ['App Key', 'App Secret']) {
        const input = ui.input(label)
        const describedBy = input.getAttribute('aria-describedby')
        expect(describedBy).toBeTruthy()
        const target = ui.container.querySelector(`[id="${describedBy}"]`)
        expect(target?.tagName).toBe('P')
        expect(target?.className).toContain('dsh-ui-hint')
      }
    } finally {
      await ui.unmount()
    }
  })
})
