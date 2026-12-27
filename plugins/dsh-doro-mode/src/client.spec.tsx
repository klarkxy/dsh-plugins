// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, DoroModeSettingsPage, watchPresetLocalization, type DoroModeApi } from './client.tsx'
import { DEFAULT_DORO_CONFIG, PRESET_COPY, PRESET_ID, SETTINGS_SECTION_ID } from './contracts.ts'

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
  it('swaps preset name and description between Chinese and English', () => {
    const card = document.createElement('div')
    card.setAttribute('data-agent-preset-id', PRESET_ID)
    const nameEl = document.createElement('span')
    nameEl.textContent = PRESET_COPY.zh.name
    const descEl = document.createElement('span')
    descEl.textContent = PRESET_COPY.zh.description
    descEl.setAttribute('title', PRESET_COPY.zh.description)
    card.append(nameEl, descEl)
    document.body.append(card)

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

    watch.stop()
    raf.mockRestore()
  })
})

describe('DoroModeSettingsPage & client apply()', () => {
  it('renders binary status, runs probe/install/save actions, and registers settings.section', async () => {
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

    expect(container.textContent).toContain('Doro 模式')
    expect(container.textContent).toContain('未检测到')

    // Click Install from GitHub Releases
    const installBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('从 GitHub Releases 安装'))
    expect(installBtn).toBeTruthy()
    await act(async () => { installBtn!.click() })
    expect(api.installFromReleases).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('已安装 doro v0.1.0')
    expect(container.textContent).toContain('已就绪')

    // Click Save settings
    const saveBtn = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('保存设置'))
    expect(saveBtn).toBeTruthy()
    await act(async () => { saveBtn!.click() })
    expect(api.updateConfig).toHaveBeenCalledTimes(1)
    expect(container.textContent).toContain('设置已保存')

    // Verify apply() registers settings.section and icon without touching forbidden plugin seats.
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

    expect(registered.some(s => s.name === 'settings.section' && s.id === SETTINGS_SECTION_ID)).toBe(true)
    expect(registered.some(s => s.name === 'settings.section.icon' && s.id === SETTINGS_SECTION_ID)).toBe(true)
  })
})
