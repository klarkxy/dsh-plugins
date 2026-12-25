import { describe, expect, it, vi } from 'vitest'
import { readPresenceConfig, sanitizeConfigPatch, writePresenceConfig, type ConfigEditorLike } from './config-editor.ts'
import { resolveConfig } from './contracts.ts'
import { PresenceError } from './welcome-back.ts'

const base = resolveConfig()

describe('presence config patches', () => {
  it('validates every key and rejects unknown, legacy model, or out-of-range values', () => {
    expect(sanitizeConfigPatch({ recapMinutes: 30, continueMode: 'auto' })).toEqual({ recapMinutes: 30, continueMode: 'auto' })
    expect(sanitizeConfigPatch({ continueText: '  接着做  ' })).toEqual({ continueText: '接着做' })
    expect(sanitizeConfigPatch({ allowSelfFork: true })).toEqual({ allowSelfFork: true })
    for (const patch of [
      { recapMinutes: -1 }, { compactMinutes: 10_081 }, { recapMinutes: 1.5 }, { recapMinutes: '15' },
      { continueText: 42 }, { continueText: '很'.repeat(201) }, { continueMode: 'sometimes' }, { theme: 'dark' },
      { model: null }, { ghostModel: null }, { judgeModel: null }, { handoffModel: null },
      null, [],
      { allowSelfFork: 'yes' }, { allowSendMessage: true }, { allowSelfFork: null },
    ]) {
      expect(() => sanitizeConfigPatch(patch)).toThrowError(PresenceError)
    }
  })

  it('reads the resolved view and writes through the host config editor', async () => {
    expect(readPresenceConfig(base)).toEqual({
      recapMinutes: 15, compactMinutes: 60, continueText: '', continueMode: 'fixed', autoContinueMode: 'off', autoContinueMax: 3,
      allowSelfFork: false,
    })
    const edit = vi.fn(async (_entry: unknown, change: (current: Record<string, unknown>) => Record<string, unknown>) => {
      expect(change({ pageChars: 4000 })).toEqual({ pageChars: 4000, continueMode: 'auto' })
    })
    const editor: ConfigEditorLike = {
      entries: () => [{ options: { name: '@klarkxy/dsh-session-manager' } }],
      edit,
    }
    const root = { get: (name: string) => name === 'configEditor' ? editor : undefined }
    const view = await writePresenceConfig(root as never, base, { continueMode: 'auto' })
    expect(edit).toHaveBeenCalledOnce()
    expect(view).toMatchObject({ continueMode: 'auto', recapMinutes: 15 })
  })

  it('aborts before editing when signal is already aborted', async () => {
    const abort = new AbortController()
    abort.abort()
    await expect(writePresenceConfig({ get: () => undefined } as never, base, { recapMinutes: 20 }, abort.signal))
      .rejects.toMatchObject({ name: 'AbortError' })
  })

  it('fails closed without the editor or the entry', async () => {
    const missingEditor = { get: () => undefined }
    await expect(writePresenceConfig(missingEditor as never, base, { recapMinutes: 20 }))
      .rejects.toMatchObject({ code: 'session-manager/unavailable' })
    const missingEntry = { get: () => ({ entries: () => [], edit: vi.fn() }) }
    await expect(writePresenceConfig(missingEntry as never, base, { recapMinutes: 20 }))
      .rejects.toMatchObject({ code: 'session-manager/unavailable' })
  })
})
