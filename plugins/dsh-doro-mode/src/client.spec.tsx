// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, DoroModeSettingsPage, watchPresetLocalization, type DoroModeApi } from './client.tsx'
import { DEFAULT_DORO_CONFIG, PLUGIN_NAME, PRESET_COPY, PRESET_ID, SETTINGS_SECTION_ID } from './contracts.ts'

let root: Root | null = null
let container: HTMLDivElement | null = null

afterEach(() => {
  if (root) {
    act(() => { root!.unmount() })
    root = null
  }
  container?.remove()
  container = null
  document.body.innerHTML = ''
})

function makeLocale(initial = 'zh-CN') {
  let active = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => ({ active }),
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    set(next: string) {
      active = next
      for (const fn of listeners) fn()
    },
  }
}

describe('watchPresetLocalization', () => {
  it('swaps preset name and description without rewriting unrelated plugin tooltips', () => {
    const card = document.createElement('div')
    card.setAttribute('data-agent-preset-id', PRESET_ID)
    const nameEl = document.createElement('span')
    nameEl.textContent = PRESET_COPY.zh.name
    const descEl = document.createElement('span')
    descEl.textContent = PRESET_COPY.zh.description
    descEl.setAttribute('title', PRESET_COPY.zh.description)
    card.append(nameEl, descEl)

    // #5: Unrelated plugin tooltip (e.g. Deep View numbered source preview) with matching title must NOT be rewritten.
    const unrelatedTooltip = document.createElement('div')
    unrelatedTooltip.setAttribute('role', 'tooltip')
    const sourceTitle = document.createElement('b')
    sourceTitle.textContent = PRESET_COPY.en.name
    unrelatedTooltip.append(sourceTitle)

    document.body.append(card, unrelatedTooltip)

    let current = PRESET_COPY.en
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0)
      return 1
    })

    const watch = watchPresetLocalization(() => current)
    watch.rescan()
    expect(nameEl.textContent).toBe(PRESET_COPY.en.name)
    expect(descEl.textContent).toBe(PRESET_COPY.en.description)
    expect(descEl.getAttribute('title')).toBe(PRESET_COPY.en.description)

    current = PRESET_COPY.zh
    watch.rescan()
    expect(nameEl.textContent).toBe(PRESET_COPY.zh.name)
    expect(descEl.textContent).toBe(PRESET_COPY.zh.description)
    expect(sourceTitle.textContent).toBe(PRESET_COPY.en.name)

    watch.stop()
    raf.mockRestore()
  })
})

describe('DoroModeSettingsPage & client apply()', () => {
  it('renders binary status, preserves dirty edits across locale switch & install, validates integers, and registers plugin-page settings', async () => {
    const locale = makeLocale('zh-CN')
    const baseSnapshot = {
      config: { ...DEFAULT_DORO_CONFIG },
      status: {
        found: false,
        source: 'missing' as const,
        binaryPath: null,
        managedPath: '/dsh/doro-mode/bin/doro',
        version: null,
        error: 'doro binary not found',
        platformAsset: 'doro-linux-amd64',
      },
      activeSessions: 0,
    }
    const installedSnapshot = {
      ...baseSnapshot,
      status: {
        ...baseSnapshot.status,
        found: true,
        source: 'managed' as const,
        binaryPath: '/dsh/doro-mode/bin/doro',
        version: 'doro v0.1.0',
        error: null,
      },
    }

    const api: DoroModeApi = {
      getSnapshot: vi.fn().mockResolvedValueOnce(baseSnapshot).mockResolvedValue(installedSnapshot),
      probeBinary: vi.fn().mockResolvedValue(installedSnapshot.status),
      updateConfig: vi.fn().mockImplementation(async (patch) => ({
        ...installedSnapshot,
        config: { ...installedSnapshot.config, ...patch },
      })),
      installFromReleases: vi.fn().mockResolvedValue({
        version: 'doro v0.1.0',
        tag: 'v0.1.0',
        assetName: 'doro-linux-amd64',
        sha256: 'a'.repeat(64),
        binaryPath: '/dsh/doro-mode/bin/doro',
        status: installedSnapshot.status,
      }),
    }

    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(<DoroModeSettingsPage api={api} locale={locale} />)
    })

    expect(container.textContent).toContain('doro 可执行文件')
    expect(container.textContent).toContain('未检测到')

    // #6: Edit timeout, switch locale, and click Install -> dirty timeout must survive!
    const timeoutInput = container.querySelector<HTMLInputElement>('input[id$="-timeout"]')!
    const setInputValue = (input: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    await act(async () => { setInputValue(timeoutInput, '30000') })
    await act(async () => { locale.set('en-US') })
    expect(api.getSnapshot).toHaveBeenCalledTimes(1)
    expect(timeoutInput.value).toBe('30000')

    // Switch back to zh-CN and click Install from GitHub Releases
    await act(async () => { locale.set('zh-CN') })
    const installBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('从 GitHub Releases 安装'))
    expect(installBtn).toBeTruthy()
    await act(async () => { installBtn!.click() })
    expect(api.installFromReleases).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('已安装 doro v0.1.0')
    expect(container.textContent).toContain('已就绪')
    expect(timeoutInput.value).toBe('30000')

    // #8: Fractional numeric input is rejected client-side instead of truncated to 0.
    await act(async () => { setInputValue(timeoutInput, '0.5') })
    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('保存设置'))
    expect(saveBtn).toBeTruthy()
    await act(async () => { saveBtn!.click() })
    expect(api.updateConfig).not.toHaveBeenCalled()
    expect(container.textContent).toContain('整数')

    // Fix timeout to integer and save -> submits only changed field(s)
    await act(async () => { setInputValue(timeoutInput, '30000') })
    await act(async () => { saveBtn!.click() })
    expect(api.updateConfig).toHaveBeenCalledTimes(1)
    expect(api.updateConfig).toHaveBeenCalledWith({ timeoutMs: 30000 })
    expect(container.textContent).toContain('设置已保存')

    // #162: Verify apply() registers plugins.bundle.settings and NOT settings.section / settings.section.icon.
    const registered: Array<Record<string, unknown>> = []
    apply({
      locale,
      connection: { rpc: { call: vi.fn() } },
      effect: (fn: () => (() => void) | void) => { fn(); return () => {} },
      slots: {
        inject: (_key: string, cb: () => unknown) => { cb(); return () => {} },
        register: (spec: Record<string, unknown>) => { registered.push(spec); return () => {} },
      },
    } as never)

    expect(registered.some(s => s.name === 'plugins.bundle.settings' && s.id === SETTINGS_SECTION_ID)).toBe(true)
    expect(registered.some(s => s.name === 'settings.section' || s.name === 'settings.section.icon')).toBe(false)
    expect(PLUGIN_NAME).toBe('@klarkxy/dsh-doro-mode')
  })

  it('blocks saving defaults when initial load fails and recovers on Retry (#7)', async () => {
    const locale = makeLocale('en-US')
    const savedSnapshot = {
      config: { ...DEFAULT_DORO_CONFIG, preset: 'readonly' as const, archiveEnabled: false },
      status: {
        found: true,
        source: 'managed' as const,
        binaryPath: '/dsh/doro-mode/bin/doro',
        managedPath: '/dsh/doro-mode/bin/doro',
        version: 'doro v0.1.0',
        error: null,
        platformAsset: 'doro-linux-amd64',
      },
      activeSessions: 0,
    }
    const api: DoroModeApi = {
      getSnapshot: vi.fn().mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce(savedSnapshot),
      probeBinary: vi.fn(),
      updateConfig: vi.fn(),
      installFromReleases: vi.fn(),
    }

    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(<DoroModeSettingsPage api={api} locale={locale} />)
    })

    // Save button must NOT be present while initial snapshot is missing.
    expect([...container.querySelectorAll('button')].some(b => b.textContent?.includes('Save settings'))).toBe(false)
    const retryBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('Retry'))
    expect(retryBtn).toBeTruthy()

    await act(async () => { retryBtn!.click() })
    expect(api.getSnapshot).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain('Ready')
    expect([...container.querySelectorAll('button')].some(b => b.textContent?.includes('Save settings'))).toBe(true)
  })
})
