import { describe, expect, it, vi } from 'vitest'
import { createWorkspaceImageResolver, disposeWorkspaceImageResolvers, isWorkspaceImagePath, setWorkspaceImageReader, subscribeWorkspaceImageReader } from './workspace-image.ts'

describe('workspace image paths', () => {
  it('accepts a non-ASCII workspace image path and refuses an escaping one', () => {
    expect(isWorkspaceImagePath('docs/架构图.png')).toBe(true)
    expect(isWorkspaceImagePath('../架构图.png')).toBe(false)
  })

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
  it('does not cache a failed read, so a later reader can resolve the path', async () => {
    const createObjectURL = vi.fn(() => 'blob:two')
    vi.stubGlobal('URL', { createObjectURL })
    let attempt = 0
    const read = vi.fn(async () => {
      attempt += 1
      return attempt === 1 ? { ok: false as const, error: { message: 'not yet' } } : { ok: true as const, value: { data: new Uint8Array([1]) } }
    })
    const resolve = createWorkspaceImageResolver(() => read, 's1')
    expect(await resolve('docs/shot.png')).toBeUndefined()
    expect(await resolve('docs/shot.png')).toBe('blob:two')
    expect(read).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })
  it('announces a reader change to a mounted card', () => {
    const seen: number[] = []
    const off = subscribeWorkspaceImageReader(() => { seen.push(1) })
    setWorkspaceImageReader(undefined)
    expect(seen).toHaveLength(1)
    off()
    setWorkspaceImageReader(undefined)
    expect(seen).toHaveLength(1)
  })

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
  it('revokes every object URL it handed out when the resolver is disposed', async () => {
    const createObjectURL = vi.fn(() => 'blob:one')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    const read = vi.fn(async () => ({ ok: true as const, value: { data: new Uint8Array([1]) } }))
    const resolve = createWorkspaceImageResolver(() => read, 's1')
    expect(await resolve('docs/shot.png')).toBe('blob:one')
    resolve.dispose()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:one')
    // A disposed resolver hands out nothing more, so no URL outlives the card.
    expect(await resolve('docs/shot.png')).toBeUndefined()
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('revokes what a still-mounted resolver holds when the plugin tears down', async () => {
    const createObjectURL = vi.fn(() => 'blob:two')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    const read = vi.fn(async () => ({ ok: true as const, value: { data: new Uint8Array([1]) } }))
    const resolve = createWorkspaceImageResolver(() => read, 's1')
    expect(await resolve('docs/shot.png')).toBe('blob:two')
    disposeWorkspaceImageResolvers()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:two')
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
