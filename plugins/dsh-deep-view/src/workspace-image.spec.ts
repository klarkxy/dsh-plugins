import { describe, expect, it, vi } from 'vitest'
import { createWorkspaceImageResolver, isWorkspaceImagePath } from './workspace-image.ts'

describe('workspace image paths', () => {
  it('accepts a relative image path and refuses everything else', () => {
    for (const ok of ['docs/shot.png', '.dsh/deep-view/a.webp', 'a.jpg', 'dir/sub/photo.avif', 'x.JPEG']) {
      expect(isWorkspaceImagePath(ok), ok).toBe(true)
    }
    for (const bad of ['../secret.png', '/etc/shot.png', 'docs\\shot.png', 'notes.txt', 'https://example.com/a.png', 'data:image/png;base64,AAA', 'docs/shot.png?x=1', '', 'a b.png', 42]) {
      expect(isWorkspaceImagePath(bad), String(bad)).toBe(false)
    }
  })
})

describe('workspace image resolver', () => {
  it('reads a path once and answers an object URL', async () => {
    const createObjectURL = vi.fn(() => 'blob:one')
    vi.stubGlobal('URL', { createObjectURL })
    const read = vi.fn(async () => ({ ok: true as const, value: { data: new Uint8Array([1, 2, 3]) } }))
    const resolve = createWorkspaceImageResolver(() => read, 's1')
    expect(await resolve('docs/shot.png')).toBe('blob:one')
    expect(await resolve('docs/shot.png')).toBe('blob:one')
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith('s1', 'docs/shot.png', undefined, expect.any(AbortSignal))
    vi.unstubAllGlobals()
  })
  it('answers undefined for a missing reader, a refused read, a thrown read and a non-path', async () => {
    expect(await createWorkspaceImageResolver(() => undefined, 's1')('docs/shot.png')).toBeUndefined()
    expect(await createWorkspaceImageResolver(() => async () => ({ ok: false as const, error: { message: 'no' } }), 's1')('docs/shot.png')).toBeUndefined()
    expect(await createWorkspaceImageResolver(() => async () => { throw new Error('boom') }, 's1')('docs/shot.png')).toBeUndefined()
    const read = vi.fn(async () => ({ ok: true as const, value: { data: new Uint8Array() } }))
    expect(await createWorkspaceImageResolver(() => read, 's1')('https://example.com/a.png')).toBeUndefined()
    expect(read).not.toHaveBeenCalled()
  })
})
