import { describe, expect, it } from 'vitest'
import { DEFAULT_TITLE_PROMPTS, TITLE_CLIENT_SERVICE, type RpcResult, type TitleStatus } from './contracts.ts'
import { inject } from './client.tsx'
import { applyMarkerFromStatus, createTitleClientMarker, disposeTitleClientMarker } from './marker.ts'
import {
  createTitleClientWork, isPromptCustomized, promptFieldValue, promptToSave, runTitleRegenerateFlow, runTitleSettingsSave, runTitleStatusLoad,
  titleCopy, shouldSkipTitleRefresh,
} from './client-work.ts'

describe('title prompt draft', () => {
  it('displays the built-in native default prompt when savedPrompt is empty', () => {
    expect(promptFieldValue(undefined, '', 'zh')).toBe(DEFAULT_TITLE_PROMPTS.zh)
    expect(promptFieldValue(undefined, '', 'en')).toBe(DEFAULT_TITLE_PROMPTS.en)
    expect(promptFieldValue(undefined, 'custom', 'zh')).toBe('custom')
    expect(promptFieldValue('', 'custom', 'zh')).toBe('')
  })

  it('tracks customization and saves empty string when reset or edited back to default', () => {
    expect(isPromptCustomized(undefined, '', 'zh')).toBe(false)
    expect(isPromptCustomized(DEFAULT_TITLE_PROMPTS.zh, '', 'zh')).toBe(false)
    expect(isPromptCustomized('custom draft', '', 'zh')).toBe(true)
    expect(isPromptCustomized(undefined, 'custom', 'zh')).toBe(true)

    expect(promptToSave(undefined, 'custom', 'zh')).toBeUndefined()
    expect(promptToSave(' custom ', 'custom', 'zh')).toBeUndefined()
    expect(promptToSave(DEFAULT_TITLE_PROMPTS.zh, '', 'zh')).toBeUndefined()
    expect(promptToSave(DEFAULT_TITLE_PROMPTS.zh, 'custom', 'zh')).toBe('')
    expect(promptToSave(DEFAULT_TITLE_PROMPTS.en, 'custom', 'en')).toBe('')
    expect(promptToSave(DEFAULT_TITLE_PROMPTS.en, '', 'zh')).toBe(DEFAULT_TITLE_PROMPTS.en)
    expect(promptToSave('', 'custom', 'zh')).toBe('')
    expect(promptToSave('  ', 'custom', 'zh')).toBe('')
    expect(promptToSave('next', 'custom', 'zh')).toBe('next')
  })

  it('keeps loading copy in the locale table', () => {
    expect(titleCopy.en.loading).toBe('Loading title settings…')
    expect(titleCopy.zh.loading).toBe('正在读取标题设置…')
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((next, fail) => { resolve = next; reject = fail })
  return { promise, resolve, reject }
}

function ok<T>(value: T): RpcResult<T> {
  return { ok: true, value }
}

function titleStatus(sessionId: string, title: string): TitleStatus {
  return {
    settings: { revision: 1, locale: 'zh', prompt: '', model: { provider: '', model: '' }, cadence: 'all-prompts' },
    support: { weOwn: true, nativeOwner: '@klarkxy/dsh-current-title' },
    session: { sessionId, title, generating: false, pinned: false },
  }
}

describe('current title UI', () => {
  it('declares its inject list, localized copy and refresh gating', () => {
    expect(inject).toEqual(['slots', 'connection', 'sessions', 'locale', 'uiWorkspace', 'uiSession', 'remote'])
    expect(titleCopy.zh.regenerate).toBe('重新生成')
    expect(titleCopy.en.regenerate).toBe('Regenerate')
    expect(titleCopy.zh.label).toBe('自动标题')
    expect(titleCopy.zh.cadence).toBe('更新时机')
    expect(titleCopy.en.cadence).toBe('Update timing')
    expect(titleCopy.zh.cadenceAll).toBe('每次对话更新')
    expect(titleCopy.zh.cadenceFirst).toBe('仅首条消息')
    expect(titleCopy.zh.resetPrompt).toBe('恢复默认')
    expect(titleCopy.en.resetPrompt).toBe('Reset to default')
    expect(shouldSkipTitleRefresh({ busy: true })).toBe(true)
    expect(shouldSkipTitleRefresh({ busy: false })).toBe(false)
  })

  it('keeps an in-flight request current across a captured status refresh', () => {
    const work = createTitleClientWork()
    work.beginLoad()
    const token = work.beginRequest()
    const captured = work.captureLoad()
    expect(work.isRequest(token)).toBe(true)
    expect(work.isLoad(captured)).toBe(true)
  })

  it('activates the shell marker only after status proves ownership and clears it on dispose', () => {
    expect(TITLE_CLIENT_SERVICE).toBe('dshCurrentTitleClient')
    const marker = createTitleClientMarker()
    expect(marker.active).toBe(false)
    applyMarkerFromStatus(marker, { support: { weOwn: true, nativeOwner: '@klarkxy/dsh-current-title' } }, true)
    expect(marker.active).toBe(true)
    disposeTitleClientMarker(marker)
    expect(marker.active).toBe(false)
  })

  it('drops an earlier status load after a later session generation starts', async () => {
    const work = createTitleClientWork()
    const first = deferred<RpcResult<TitleStatus>>()
    const second = deferred<RpcResult<TitleStatus>>()
    const applied: string[] = []
    const errors: string[] = []
    const markers: Array<string | undefined> = []
    const load1 = work.beginLoad()
    const pending1 = runTitleStatusLoad({
      call: async () => first.promise,
      sessionId: 's1',
      isCurrent: () => work.isLoad(load1),
      failedMessage: 'failed',
      onStatus: status => { applied.push(status.session?.sessionId ?? '') },
      onError: message => { errors.push(message) },
      onMarker: status => { markers.push(status?.session?.sessionId) },
    })
    const load2 = work.beginLoad()
    const pending2 = runTitleStatusLoad({
      call: async () => second.promise,
      sessionId: 's2',
      isCurrent: () => work.isLoad(load2),
      failedMessage: 'failed',
      onStatus: status => { applied.push(status.session?.sessionId ?? '') },
      onError: message => { errors.push(message) },
      onMarker: status => { markers.push(status?.session?.sessionId) },
    })
    first.resolve(ok(titleStatus('s1', '旧会话')))
    await pending1
    expect(applied).toEqual([])
    expect(errors).toEqual([])
    expect(markers).toEqual([])
    second.resolve(ok(titleStatus('s2', '新会话')))
    await pending2
    expect(applied).toEqual(['s2'])
    expect(markers).toEqual(['s2'])
  })

  it('does not issue a status follow-up after regenerate if the work was disposed', async () => {
    const work = createTitleClientWork()
    work.beginLoad()
    const token = work.beginRequest()
    const regen = deferred<RpcResult<null>>()
    const endpoints: string[] = []
    const applied: string[] = []
    const busy: boolean[] = []
    const errors: string[] = []
    const pending = runTitleRegenerateFlow({
      call: async (endpoint, payload) => {
        endpoints.push(endpoint)
        if (endpoint === 'regenerate') {
          expect(payload).toEqual({ sessionId: 's1' })
          return regen.promise
        }
        throw new Error(`unexpected ${endpoint}`)
      },
      sessionId: 's1',
      isCurrent: () => work.isRequest(token),
      failedMessage: 'failed',
      onBusy: value => { busy.push(value) },
      onStatus: status => { applied.push(status.session?.sessionId ?? '') },
      onError: message => { errors.push(message) },
      onMarker: () => { applied.push('marker') },
    })
    work.dispose()
    regen.resolve(ok(null))
    await pending
    expect(endpoints).toEqual(['regenerate'])
    expect(applied).toEqual([])
    expect(errors).toEqual([])
    expect(busy).toEqual([true])
  })

  it('ignores a late regenerate after the session load generation advances', async () => {
    const work = createTitleClientWork()
    work.beginLoad()
    const token = work.beginRequest()
    const regen = deferred<RpcResult<null>>()
    const statusCall = deferred<RpcResult<TitleStatus>>()
    const endpoints: string[] = []
    const applied: string[] = []
    const busy: boolean[] = []
    const errors: string[] = []
    const pending = runTitleRegenerateFlow({
      call: async (endpoint) => {
        endpoints.push(endpoint)
        if (endpoint === 'regenerate') return regen.promise
        return statusCall.promise
      },
      sessionId: 's1',
      isCurrent: () => work.isRequest(token),
      failedMessage: 'failed',
      onBusy: value => { busy.push(value) },
      onStatus: status => { applied.push(status.session?.title ?? '') },
      onError: message => { errors.push(message) },
      onMarker: () => { applied.push('marker') },
    })
    work.beginLoad()
    regen.resolve(ok(null))
    await pending
    expect(endpoints).toEqual(['regenerate'])
    expect(statusCall.promise).toBeInstanceOf(Promise)
    expect(applied).toEqual([])
    expect(errors).toEqual([])
    expect(busy).toEqual([true])
  })

  it('does not let a stale regenerate error or busy reset clobber a newer request', async () => {
    const work = createTitleClientWork()
    work.beginLoad()
    const firstToken = work.beginRequest()
    const firstRegen = deferred<RpcResult<null>>()
    const secondRegen = deferred<RpcResult<null>>()
    const secondStatus = deferred<RpcResult<TitleStatus>>()
    const busy: boolean[] = []
    const errors: string[] = []
    const applied: string[] = []
    const first = runTitleRegenerateFlow({
      call: async (endpoint) => {
        if (endpoint === 'regenerate') return firstRegen.promise
        throw new Error('stale status')
      },
      sessionId: 's1',
      isCurrent: () => work.isRequest(firstToken),
      failedMessage: 'failed',
      onBusy: value => { busy.push(value) },
      onStatus: () => { applied.push('stale') },
      onError: message => { errors.push(message) },
      onMarker: () => { applied.push('stale-marker') },
    })
    const secondToken = work.beginRequest()
    const second = runTitleRegenerateFlow({
      call: async (endpoint) => {
        if (endpoint === 'regenerate') return secondRegen.promise
        return secondStatus.promise
      },
      sessionId: 's2',
      isCurrent: () => work.isRequest(secondToken),
      failedMessage: 'failed',
      onBusy: value => { busy.push(value) },
      onStatus: status => { applied.push(status.session?.sessionId ?? '') },
      onError: message => { errors.push(`new:${message}`) },
      onMarker: status => { applied.push(status?.session?.sessionId ?? 'marker') },
    })
    firstRegen.reject(new Error('旧会话失败'))
    await first
    expect(errors).toEqual([])
    expect(applied).toEqual([])
    expect(busy).toEqual([true, true])
    secondRegen.resolve(ok(null))
    secondStatus.resolve(ok(titleStatus('s2', '新会话')))
    await second
    expect(applied).toEqual(['s2', 's2'])
    expect(errors).toEqual([])
    expect(busy.at(-1)).toBe(false)
  })

  it('does not apply a stale settings save after a newer request', async () => {
    const work = createTitleClientWork()
    work.beginLoad()
    const firstToken = work.beginRequest()
    const firstSave = deferred<RpcResult<TitleStatus['settings']>>()
    const notes: string[] = []
    const errors: string[] = []
    const locales: string[] = []
    const busy: boolean[] = []
    const pending = runTitleSettingsSave({
      call: async () => firstSave.promise,
      prompt: 'custom',
      expectedRevision: 0,
      isCurrent: () => work.isRequest(firstToken),
      savedMessage: '已保存。',
      failedMessage: 'failed',
      onBusy: value => { busy.push(value) },
      onSettings: settings => { locales.push(settings.locale) },
      onNote: note => { notes.push(note) },
      onError: message => { errors.push(message) },
    })
    work.beginRequest()
    firstSave.resolve(ok({ revision: 1, locale: 'auto', prompt: 'custom', model: { provider: '', model: '' } }))
    await pending
    expect(locales).toEqual([])
    expect(notes).toEqual([])
    expect(errors).toEqual([])
    expect(busy).toEqual([true])
  })
})
