import { mkdtemp, lstat, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { WorkspaceFiles } from '@deepseek-ai/dsh-api-workspace-files'
import { TYPERT_REMOTE } from '@deepseek-ai/dsh-api-workspace-files/remote'
import type { WorkspaceFiles as RealWorkspaceFiles } from '@deepseek-ai/dsh-api-workspace-files'
import type { ClientRemote } from '@deepseek-ai/dsh-api-gateway/client'
import { parseFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import {
  apply as applyClient,
  type CanvasRuntimeStore,
} from './client.tsx'
import {
  CANVAS_RENDERER_ID,
  type WorkspaceFilesRemoteClient,
} from './canvas/index.ts'
import {
  createRpc,
  createShowCanvasTool,
  type CanvasProbeWaiter,
  type CanvasServices,
  type WorkspaceFileScope,
} from './index.ts'
import { CANVAS_OWNER } from './contracts.ts'
import { resolveWorkspacePath, sessionFileOf, workspaceLocationOf } from './file-address.ts'
import { getWorkspaceImageReader, setWorkspaceImageReader } from './workspace-image.ts'

// Compile-time contract checks against real DSH 0.4.0-rc.1 host and remote-client types.
type AssertAssignable<To, _From extends To> = true
type _HostCompat = AssertAssignable<NonNullable<CanvasServices['workspaceFiles']>, Pick<RealWorkspaceFiles, 'scopeOf' | 'stat' | 'readBytes'>>
type _ClientCompat = AssertAssignable<WorkspaceFilesRemoteClient, Pick<ClientRemote['workspaceFiles'], 'readBytes'>>
const _typeContracts: [_HostCompat, _ClientCompat] = [true, true]
void _typeContracts

const tempDirs: string[] = []
afterEach(async () => {
  setWorkspaceImageReader(undefined)
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

/** Minimal real local FileSystem backed by node:fs/promises matching `@deepseek-ai/dsh-fs`. */
function createDiskFs() {
  return {
    async lstat(path: string, cwd?: string) {
      try {
        const full = cwd === undefined ? path : resolvePath(cwd, path)
        const s = await lstat(full)
        return {
          type: s.isSymbolicLink() ? 'symlink' : s.isDirectory() ? 'directory' : s.isFile() ? 'file' : 'other',
          size: s.size,
          version: `${s.mtimeMs}:${s.size}`,
        }
      } catch {
        return undefined
      }
    },
    async resolve(path: string, options?: { cwd?: string }) {
      const full = options?.cwd === undefined ? path : resolvePath(options.cwd, path)
      const canonical = await realpath(full)
      return { displayPath: full, canonicalPath: canonical }
    },
    processPath(target: { canonicalPath: string }) {
      return target.canonicalPath
    },
    async stat(target: { canonicalPath: string }) {
      try {
        const s = await stat(target.canonicalPath)
        return {
          type: s.isDirectory() ? 'directory' : s.isFile() ? 'file' : 'other',
          size: s.size,
          version: `${s.mtimeMs}:${s.size}`,
        }
      } catch {
        return undefined
      }
    },
    async readBytes(target: { canonicalPath: string }, signal: AbortSignal, limit?: number) {
      const buf = await readFile(target.canonicalPath, { signal })
      if (limit !== undefined && buf.byteLength > limit) {
        const err = Object.assign(new Error('too large'), { code: 'FS_TOO_LARGE' })
        throw err
      }
      return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
    },
    async readByteRange(target: { canonicalPath: string }, range: { offset: number; length: number }, signal: AbortSignal) {
      const buf = await readFile(target.canonicalPath, { signal })
      const slice = buf.subarray(range.offset, range.offset + range.length)
      return new Uint8Array(slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength))
    },
    async listDir() { return [] },
    async streamText() { return (async function* () {})() },
  }
}

async function createRealWorkspaceFilesHost(options: {
  sessionId: string
  workspaceRoot: string
  additionalWritableRoots?: string[]
  execHost?: { id: string; cwd: string }
}) {
  const ctx = new Context()
  const session = { id: options.sessionId, seq: 1, header: { cwd: options.workspaceRoot } }
  ctx.provide('fs', createDiskFs())
  ctx.provide('sandboxPolicy', {
    workspaceRoot: options.workspaceRoot,
    ...(options.additionalWritableRoots ? { additionalWritableRoots: options.additionalWritableRoots } : {}),
    resolve: () => ({
      workspaceRoot: options.workspaceRoot,
      ...(options.additionalWritableRoots ? { additionalWritableRoots: options.additionalWritableRoots } : {}),
    }),
  })
  ctx.provide('workingDirectory', {
    get: () => options.workspaceRoot,
    host: () => options.execHost,
  })
  ctx.provide('sessions', {
    get: (id: string) => id === options.sessionId ? session : undefined,
  })
  ctx.provide('typert', {
    lookups: { register: () => () => {} },
  })
  const workspaceFiles = new WorkspaceFiles(ctx, {
    nativeOpen: false,
    maxBytes: 2 * 1024 * 1024,
    maxFileBytes: 32 * 1024 * 1024,
    maxLines: 5000,
    maxEntries: 2000,
    search: { maxResults: 512, maxEntries: 100000, graceMs: 3000, timeoutMs: 30000, stderrMaxBytes: 65536 },
  })
  return { ctx, session, workspaceFiles }
}

function showCanvasHostFixture(sessionId: string, cwd: string) {
  const agent = {
    id: sessionId,
    session: { id: sessionId, seq: 1, header: { cwd } },
    followup() {},
  }
  const host = {
    agents: { get: (id: string) => id === agent.id ? agent : undefined, roots: () => [agent] },
    sessionController: { resolveAgent: async (id: string) => ({ agent: id === agent.id ? agent : undefined }) },
    sessions: { flush: async () => true },
    logger: { warn() {} },
    tools: { get: () => undefined, register: () => () => {} },
    systemPrompt: { context: () => () => {} },
    skills: { register: () => () => {} },
    webServer: { register: () => () => {} },
    connection: { rpc: { call: async () => ({ ok: true, value: null }) } },
  }
  const exec = { agent, callId: 'call-real-04', signal: new AbortController().signal, concludeTurn() {} }
  return { host: host as never, agent, exec }
}

type Tool = { execute(args: unknown, exec: unknown): Promise<Record<string, unknown>> }

/** Validate client readBytes wire parameters strictly against real DSH 0.4.0-rc.1 TYPERT_REMOTE schemas. */
function validateReadBytesWireArgs(sessionId: unknown, location: unknown, options: unknown) {
  const method = TYPERT_REMOTE.methods['workspaceFiles/readBytes']
  const params = method.parameters
  const parsedSession = params[0]!.strictCodec!.create().parse(sessionId)
  const parsedLocation = params[1]!.strictCodec!.create().parse(location)
  const parsedOptions = params[2]!.strictCodec!.create().parse(options)
  return { parsedSession, parsedLocation, parsedOptions }
}

describe('DSH 0.4.0-rc.1 real WorkspaceFiles host integration', () => {
  it('validates real WorkspaceFiles rejects old 0.3 scope/string calls while show_canvas succeeds end-to-end', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'dv-ws04-main-')))
    tempDirs.push(root)
    await mkdir(join(root, 'sub'), { recursive: true })
    const html = [
      '<!doctype html><html><head>',
      '<link rel="stylesheet" href="./missing.css">',
      '<script src="./app.js"></script>',
      '</head><body><img src="./hero.png" alt="hero"></body></html>',
    ].join('\n')
    await writeFile(join(root, 'sub', 'demo.html'), html, 'utf8')
    await writeFile(join(root, 'sub', 'app.js'), 'function broken( { return 1; }', 'utf8')
    await writeFile(join(root, 'sub', 'hero.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47]))

    const { workspaceFiles } = await createRealWorkspaceFilesHost({ sessionId: 'session-real', workspaceRoot: root })

    // Direct proof that the real 0.4.0-rc.1 service rejects legacy 0.3 scope/path arguments.
    await expect(
      (workspaceFiles.stat as unknown as (s: unknown, p: unknown, sig: AbortSignal) => Promise<unknown>)(
        { sessionId: 'session-real', workspaceRoot: root },
        'sub/demo.html',
        new AbortController().signal,
      ),
    ).rejects.toThrow()
    const realScope = await workspaceFiles.scopeOf('session-real' as never)
    expect(realScope).toEqual({
      sessionId: 'session-real',
      roots: [{ host: { kind: 'local' }, rootDir: root }],
    })
    await expect(
      workspaceFiles.stat(realScope!, { path: 'sub/demo.html' }, new AbortController().signal),
    ).rejects.toThrow(/absolute path/i)

    // Real show_canvas executes cleanly against real WorkspaceFiles, reports stat.bytes to probe, and runs static precheck.
    const { host, exec } = showCanvasHostFixture('session-real', root)
    const probes = new Map<string, CanvasProbeWaiter>()
    const rpc = createRpc(host, new Map(), new Map(), undefined, new Map(), new Map(), probes)
    const tool = createShowCanvasTool(host, {
      current: {
        workspaceFiles: workspaceFiles as unknown as CanvasServices['workspaceFiles'],
        sandboxPolicy: { workspaceRoot: root },
      },
    }, undefined, probes, { makeId: () => 'probe-real', probeTimeoutMs: 2000 }) as unknown as Tool

    const pending = tool.execute({ path: 'sub/demo.html', title: 'Real Demo' }, exec)
    await vi.waitFor(() => expect(probes.size).toBe(1), { interval: 10, timeout: 1500 })
    const probeQuery = await rpc('canvas.probe', { sessionId: 'session-real', callId: 'call-real-04' }, new AbortController().signal)
    expect(probeQuery).toMatchObject({
      ok: true,
      value: {
        probeId: 'probe-real',
        path: 'sub/demo.html',
        byteLength: Buffer.byteLength(html, 'utf8'),
      },
    })
    await rpc('canvas.report', {
      sessionId: 'session-real',
      probeId: 'probe-real',
      byteLength: Buffer.byteLength(html, 'utf8'),
      collapsed: false,
      errors: [],
    }, new AbortController().signal)

    const result = await pending
    expect(result).toMatchObject({ owner: CANVAS_OWNER, status: 'shown', path: 'sub/demo.html' })
    expect(String(result.summary)).toContain('missing.css')
    expect(String(result.summary)).toContain('app.js')
    expect(String(result.summary)).not.toContain('hero.png')

    // Emitted address parses with official 0.4.0-rc.1 parseFileAddress and is directly accepted by real WorkspaceFiles.stat.
    const parsed = parseFileAddress(String(result.address))
    expect(parsed?.scope).toBe('session')
    if (parsed?.scope === 'session') {
      const restat = await workspaceFiles.stat(
        realScope!,
        workspaceLocationOf(parsed.path, parsed.hostId),
        new AbortController().signal,
      )
      expect(restat.bytes).toBe(Buffer.byteLength(html, 'utf8'))
    }
  })

  it('supports multi-folder environment roots and fallback scope construction when scopeOf is absent', async () => {
    const mainRoot = await realpath(await mkdtemp(join(tmpdir(), 'dv-ws04-env-main-')))
    const extraRoot = await realpath(await mkdtemp(join(tmpdir(), 'dv-ws04-env-extra-')))
    tempDirs.push(mainRoot, extraRoot)
    const extraHtml = '<!doctype html><html><head><script src="./helper.js"></script></head><body>ok</body></html>'
    const extraHtmlPath = join(extraRoot, 'panel.html')
    await writeFile(extraHtmlPath, extraHtml, 'utf8')
    await writeFile(join(extraRoot, 'helper.js'), 'const bad = (;', 'utf8')

    const { workspaceFiles } = await createRealWorkspaceFilesHost({
      sessionId: 'session-env',
      workspaceRoot: mainRoot,
      additionalWritableRoots: [extraRoot],
    })
    // Wrap real WorkspaceFiles without exposing scopeOf to verify fallback scope + multi-folder roots.
    const seenScopes: WorkspaceFileScope[] = []
    const noScopeOf: NonNullable<CanvasServices['workspaceFiles']> = {
      stat: (scope, location, signal) => {
        seenScopes.push(scope)
        return workspaceFiles.stat(scope as never, location, signal)
      },
      readBytes: (scope, location, options, signal) =>
        workspaceFiles.readBytes(scope as never, location, options, signal),
    }
    const { host, exec } = showCanvasHostFixture('session-env', mainRoot)
    const tool = createShowCanvasTool(host, {
      current: {
        workspaceFiles: noScopeOf,
        sandboxPolicy: { workspaceRoot: mainRoot },
        workspaceRegistry: {
          resolveBySession: () => ({ defaultEnvironmentId: 'env-1' }),
          environments: {
            get: id => id === 'env-1'
              ? { resources: [{ kind: 'dir', path: mainRoot }, { kind: 'dir', path: extraRoot }] }
              : undefined,
          },
        },
      },
    }) as unknown as Tool

    const result = await tool.execute({ path: extraHtmlPath }, exec)
    expect(result).toMatchObject({ owner: CANVAS_OWNER, status: 'shown', path: extraHtmlPath })
    expect(String(result.summary)).toContain('helper.js')
    expect(seenScopes[0]).toEqual({
      sessionId: 'session-env',
      roots: [
        { host: { kind: 'local' }, rootDir: mainRoot },
        { host: { kind: 'local' }, rootDir: extraRoot },
      ],
    })
  })

  it('propagates remote exec-host hostId in location and address, and preserves legacy 0.3 scopeOf dual-compat', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'dv-ws04-remote-')))
    tempDirs.push(root)
    const { workspaceFiles } = await createRealWorkspaceFilesHost({
      sessionId: 'session-remote',
      workspaceRoot: root,
      execHost: { id: 'ssh-dev', cwd: '/srv/app' },
    })
    const scope = await workspaceFiles.scopeOf('session-remote' as never)
    expect(scope).toEqual({
      sessionId: 'session-remote',
      roots: [{ host: { kind: 'exec-host', id: 'ssh-dev' }, rootDir: '/srv/app' }],
    })

    // Without execHosts registry loaded, real WorkspaceFiles fails cleanly rather than touching local disk.
    const { host: remoteHost, exec: remoteExec } = showCanvasHostFixture('session-remote', root)
    const unavailTool = createShowCanvasTool(remoteHost, {
      current: { workspaceFiles: workspaceFiles as unknown as CanvasServices['workspaceFiles'] },
    }) as unknown as Tool
    expect(await unavailTool.execute({ path: 'demo.html' }, remoteExec)).toMatchObject({ status: 'missing' })

    // When a remote host is reachable, show_canvas passes hostId and emits `?host=ssh-dev`.
    const remoteLocations: unknown[] = []
    const reachableRemote: NonNullable<CanvasServices['workspaceFiles']> = {
      scopeOf: async () => scope as unknown as WorkspaceFileScope,
      stat: async (_scope, location) => {
        remoteLocations.push(location)
        return { absolutePath: '/srv/app/demo.html', bytes: 42 }
      },
    }
    const okRemoteTool = createShowCanvasTool(remoteHost, {
      current: { workspaceFiles: reachableRemote },
    }) as unknown as Tool
    const remoteResult = await okRemoteTool.execute({ path: 'demo.html' }, remoteExec)
    expect(remoteResult).toMatchObject({
      status: 'shown',
      address: 'dsh-resource://file/session/session-remote//srv/app/demo.html?host=ssh-dev',
    })
    expect(remoteLocations).toEqual([{ hostId: 'ssh-dev', path: '/srv/app/demo.html' }])

    // Legacy 0.3 dual-compat: when scopeOf returns `{ sessionId, workspaceRoot }` without `roots`,
    // call stat and readBytes with 3-arg `(legacyScope, path: string, signal)`.
    const legacyCalls: unknown[] = []
    const legacySignals: unknown[] = []
    const legacyWs = {
      scopeOf: async () => ({ sessionId: 'session-legacy', workspaceRoot: '/legacy' }),
      stat: async (s: unknown, p: unknown, sig: unknown) => {
        legacyCalls.push(['stat', s, p])
        legacySignals.push(sig)
        return { absolutePath: '/legacy/demo.html', size: 30 }
      },
      readBytes: async (s: unknown, p: unknown, sig: unknown) => {
        legacyCalls.push(['readBytes', s, p])
        legacySignals.push(sig)
        return { data: new TextEncoder().encode('<!doctype html><html><body>ok</body></html>') }
      },
    }
    const { host: legacyHost, exec: legacyExec } = showCanvasHostFixture('session-legacy', '/legacy')
    const legacyTool = createShowCanvasTool(legacyHost, {
      current: { workspaceFiles: legacyWs as unknown as CanvasServices['workspaceFiles'] },
    }) as unknown as Tool
    expect(await legacyTool.execute({ path: 'demo.html' }, legacyExec)).toMatchObject({ status: 'shown' })
    expect(legacyCalls).toEqual([
      ['stat', { sessionId: 'session-legacy', workspaceRoot: '/legacy' }, 'demo.html'],
      ['readBytes', { sessionId: 'session-legacy', workspaceRoot: '/legacy' }, 'demo.html'],
    ])
    expect(legacySignals.every(sig => sig instanceof AbortSignal)).toBe(true)

    // Legacy 0.2.2/0.3 host WITHOUT `scopeOf` and WITHOUT `workspaceRegistry.environments`:
    // falls back to v0.3 3-arg string-path contract so `show_canvas` succeeds with precheck + AbortSignal.
    const noScopeLegacyCalls: unknown[] = []
    const noScopeLegacySignals: unknown[] = []
    const noScopeLegacyWs = {
      stat: async (s: unknown, p: unknown, sig: unknown) => {
        if (typeof p !== 'string') throw new TypeError('path must be string on legacy host')
        noScopeLegacyCalls.push(['stat', s, p])
        noScopeLegacySignals.push(sig)
        return { absolutePath: '/legacy-noscope/demo.html', size: 64 }
      },
      readBytes: async (s: unknown, p: unknown, sig: unknown) => {
        if (typeof p !== 'string' || !(sig instanceof AbortSignal)) {
          throw new TypeError('expected 3-arg legacy readBytes(scope, path, signal)')
        }
        noScopeLegacyCalls.push(['readBytes', s, p])
        noScopeLegacySignals.push(sig)
        return { data: new TextEncoder().encode('<!doctype html><html><body><script>const bad = (;</script></body></html>') }
      },
    }
    const { host: noScopeHost, exec: noScopeExec } = showCanvasHostFixture('session-noscope', '/legacy-noscope')
    const noScopeTool = createShowCanvasTool(noScopeHost, {
      current: { workspaceFiles: noScopeLegacyWs as unknown as CanvasServices['workspaceFiles'] },
    }) as unknown as Tool
    const noScopeRes = await noScopeTool.execute({ path: 'demo.html' }, noScopeExec)
    expect(noScopeRes).toMatchObject({ status: 'shown' })
    expect(String(noScopeRes.summary)).toContain('SyntaxError')
    expect(noScopeLegacyCalls).toEqual([
      ['stat', { sessionId: 'session-noscope', workspaceRoot: '/legacy-noscope' }, 'demo.html'],
      ['readBytes', { sessionId: 'session-noscope', workspaceRoot: '/legacy-noscope' }, 'demo.html'],
    ])
    expect(noScopeLegacySignals.every(sig => sig instanceof AbortSignal)).toBe(true)
  })
})

describe('DSH 0.4.0-rc.1 real Cordis 4.3 client & TYPERT_REMOTE contract', () => {
  it('mounts on real Cordis 4.3 services, validates wire calls with TYPERT_REMOTE, and reads real disk files for sidebar, inline canvas, and workspace images', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'dv-ws04-client-')))
    tempDirs.push(root)
    await mkdir(join(root, 'sub'), { recursive: true })
    const html = '<!doctype html><html><head><script src="./app.js"></script></head><body>ok</body></html>'
    const js = 'window.__loaded = 42;'
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
    await writeFile(join(root, 'sub', 'demo.html'), html, 'utf8')
    await writeFile(join(root, 'sub', 'app.js'), js, 'utf8')
    await writeFile(join(root, 'sub', 'hero.png'), png)

    const { workspaceFiles } = await createRealWorkspaceFilesHost({ sessionId: 's-client', workspaceRoot: root })
    const realScope = (await workspaceFiles.scopeOf('s-client' as never))!

    const ctx = new Context()
    const previews: Record<string, unknown>[] = []
    const slots: Record<string, unknown>[] = []
    const resourceListeners = new Map<string, Set<() => void>>()
    const resourceSnapshots = new Map<string, { status: string; value?: { version: string }; failure?: { code: string } }>()

    class MockRemote extends Service {
      constructor(c: Context) { super(c, 'remote') }
    }
    class MockRemoteWorkspaceFiles extends Service {
      constructor(c: Context) { super(c, 'remote:workspaceFiles') }
      async readBytes(sessionId: string, location: unknown, options: unknown, signal?: AbortSignal) {
        const { parsedLocation, parsedOptions } = validateReadBytesWireArgs(sessionId, location, options)
        try {
          const value = await workspaceFiles.readBytes(
            realScope,
            parsedLocation as { path: string; hostId?: string },
            parsedOptions as { baseFile?: string },
            signal ?? new AbortController().signal,
          )
          return { ok: true as const, value }
        } catch (error) {
          return { ok: false as const, error: { message: error instanceof Error ? error.message : String(error) } }
        }
      }
    }

    ctx.provide('slots', {
      inject: (_key: string, fn: () => unknown) => {
        const dispose = fn()
        return typeof dispose === 'function' ? dispose : () => {}
      },
      register: (spec: Record<string, unknown>) => {
        slots.push(spec)
        return () => {
          const idx = slots.indexOf(spec)
          if (idx >= 0) slots.splice(idx, 1)
        }
      },
    })
    ctx.provide('connection', { rpc: { call: async () => ({ ok: true, value: null }) } })
    ctx.provide('locale', {
      register: () => () => {},
      bind: () => (key: string) => key,
      getSnapshot: () => ({ active: 'en' }),
      subscribe: () => () => {},
    })
    ctx.provide('documentPreviews', {
      register: (def: Record<string, unknown>) => {
        previews.push(def)
        return () => {
          const idx = previews.indexOf(def)
          if (idx >= 0) previews.splice(idx, 1)
        }
      },
    })
    ctx.provide('configForms', {
      developerTools: { enabled: { getSnapshot: () => true, subscribe: () => () => {} } },
    })
    ctx.provide('resources', {
      source: (address: string) => ({
        getSnapshot: () => resourceSnapshots.get(address) ?? { status: 'loading' },
        subscribe: (listener: () => void) => {
          let set = resourceListeners.get(address)
          if (!set) { set = new Set(); resourceListeners.set(address, set) }
          set.add(listener)
          return () => { set?.delete(listener) }
        },
      }),
    })
    ctx.provide('sessions', {
      list: { getSnapshot: () => ({ byId: { 's-client': { cwd: root } } }) },
      binding: (id: string) => id === 's-client' ? {
        session: {
          workingDirectory: () => root,
          executionWorkingDirectory: () => root,
          projections: { faceOf: () => ({ getSnapshot: () => null }) },
        },
      } : undefined,
    })
    ctx.provide('typert', {
      remotes: {
        get: (endpoint: string) => endpoint === 'workspaceFiles/readBytes'
          ? TYPERT_REMOTE.methods['workspaceFiles/readBytes']
          : undefined,
      },
    })

    new MockRemote(ctx)
    new MockRemoteWorkspaceFiles(ctx)

    // Mount as a real Cordis 4.3 plugin fiber so inject guards and Proxy traps are strictly enforced.
    const fiber = ctx.plugin({
      name: 'dsh-deep-view-client',
      inject: ['slots', 'connection', 'locale'],
      apply: applyClient,
    })
    await fiber

    // Verify sidebar canvas preview mounted on real Cordis 4.3 (proving no `{ ...scope }` spread bug or uninjected `scope.resources` crash).
    expect(previews.some(def => def.id === CANVAS_RENDERER_ID)).toBe(true)
    const docSlot = slots.find(spec => spec.name === 'sidebar.right.tab.document' && spec.key === CANVAS_RENDERER_ID)
    expect(docSlot).toBeDefined()

    // 1. Sidebar HTML preview `readRelated` -> real TYPERT_REMOTE schema -> real WorkspaceFiles.readBytes.
    const { host, exec } = showCanvasHostFixture('s-client', root)
    const tool = createShowCanvasTool(host, {
      current: { workspaceFiles: workspaceFiles as unknown as CanvasServices['workspaceFiles'] },
    }) as unknown as Tool
    const shown = await tool.execute({ path: 'sub/demo.html' }, exec)
    const rootAddress = String(shown.address)
    const { readRelated } = (docSlot!.inject as () => {
      readRelated(address: string, relativePath: string, signal: AbortSignal): Promise<{ ok: boolean; value?: { data: Uint8Array } }>
    })()
    const depResult = await readRelated(rootAddress, './app.js', new AbortController().signal)
    expect(depResult.ok).toBe(true)
    expect(new TextDecoder().decode(depResult.value!.data)).toBe(js)

    // 2. Inline canvas reader (`runtime.readCanvasBytes`) -> real TYPERT_REMOTE schema -> real WorkspaceFiles.readBytes.
    const canvasToolSlot = slots.find(spec => spec.name === 'tool.call.toolview' && spec.key === 'show_canvas')
    const { runtime } = (canvasToolSlot!.inject as () => { runtime: CanvasRuntimeStore })()
    const snap = runtime.getSnapshot()
    expect(snap.hasWorkspaceFiles).toBe(true)
    expect(snap.previewMounted).toBe(true)
    const rootFile = sessionFileOf(rootAddress)!
    const rootRead = await snap.readCanvasBytes!(rootFile.sessionId, workspaceLocationOf(rootFile.path, rootFile.hostId), {}, new AbortController().signal)
    expect(rootRead.ok).toBe(true)
    expect(new TextDecoder().decode(rootRead.value.data)).toBe(html)

    // Historic 0.3 relative path / baseFile also resolves via `sessions` cwd before hitting real 0.4 WorkspaceFiles.
    const legacyRootRead = await snap.readCanvasBytes!('s-client', { path: 'sub/demo.html' }, {}, new AbortController().signal)
    expect(legacyRootRead.ok).toBe(true)
    expect(new TextDecoder().decode(legacyRootRead.value.data)).toBe(html)
    const legacyDepRead = await snap.readCanvasBytes!('s-client', { path: './app.js' }, { baseFile: 'sub/demo.html' }, new AbortController().signal)
    expect(legacyDepRead.ok).toBe(true)
    expect(new TextDecoder().decode(legacyDepRead.value.data)).toBe(js)

    // 3. Workspace image reader resolves relative `sub/hero.png` via `sessions` -> real TYPERT_REMOTE -> real WorkspaceFiles.readBytes.
    const imageReader = getWorkspaceImageReader()
    expect(imageReader).toBeTypeOf('function')
    const imgResult = await imageReader!('s-client', 'sub/hero.png', {}, new AbortController().signal)
    expect(imgResult.ok).toBe(true)
    if (imgResult.ok) expect([...imgResult.value.data]).toEqual([...png])

    // 4. `resources.source(address)` skips non-absolute paths and notifies only when version changes after initial baseline.
    const unsubRel = snap.subscribeResource!('dsh-resource://file/session/s-client/sub/demo.html', () => {})
    expect(resourceListeners.has('dsh-resource://file/session/s-client/sub/demo.html')).toBe(false)
    unsubRel()
    let watchCount = 0
    resourceSnapshots.set(rootAddress, { status: 'live', value: { version: 'v1' } })
    const unsubscribe = snap.subscribeResource!(rootAddress, () => { watchCount += 1 })
    expect(watchCount).toBe(0)
    resourceSnapshots.set(rootAddress, { status: 'live', value: { version: 'v1' } })
    for (const fn of resourceListeners.get(rootAddress) ?? []) fn()
    expect(watchCount).toBe(0)
    resourceSnapshots.set(rootAddress, { status: 'live', value: { version: 'v2' } })
    for (const fn of resourceListeners.get(rootAddress) ?? []) fn()
    expect(watchCount).toBe(1)
    unsubscribe()

    await fiber.dispose()
  })

  it('falls back to legacy 0.3 string-path client calls when Typert reports parameter 1 named "path"', async () => {
    const ctx = new Context()
    const calls: unknown[] = []
    class MockRemote extends Service { constructor(c: Context) { super(c, 'remote') } }
    class MockLegacyWorkspaceFiles extends Service {
      constructor(c: Context) { super(c, 'remote:workspaceFiles') }
      async readBytes(sessionId: string, path: unknown, options: unknown) {
        calls.push([sessionId, path, options])
        return { ok: true as const, value: { data: new Uint8Array([1, 2]) } }
      }
    }
    ctx.provide('slots', { inject: () => () => {}, register: () => () => {} })
    ctx.provide('connection', { rpc: { call: async () => ({ ok: true, value: null }) } })
    ctx.provide('locale', { register: () => () => {}, bind: () => (k: string) => k })
    ctx.provide('typert', {
      remotes: {
        get: (endpoint: string) => endpoint === 'workspaceFiles/readBytes'
          ? { parameters: [{ name: 'workspaceFileScope' }, { name: 'path' }, { name: 'options' }] }
          : undefined,
      },
    })
    new MockRemote(ctx)
    new MockLegacyWorkspaceFiles(ctx)

    const fiber = ctx.plugin({
      name: 'dsh-deep-view-client-legacy',
      inject: ['slots', 'connection', 'locale'],
      apply: applyClient,
    })
    await fiber

    const imageReader = getWorkspaceImageReader()
    expect(imageReader).toBeTypeOf('function')
    await imageReader!('s1', 'docs/shot.png', {}, new AbortController().signal)
    expect(calls).toEqual([['s1', 'docs/shot.png', {}]])

    await fiber.dispose()
  })

  it('normalizes dot segments and mixed separators in resolveWorkspacePath across POSIX, Windows, and UNC paths', () => {
    expect(resolveWorkspacePath('/repo', '.')).toBe('/repo')
    expect(resolveWorkspacePath('/repo', './')).toBe('/repo')
    expect(resolveWorkspacePath('/repo/sub', '../other/./a.html')).toBe('/repo/other/a.html')
    expect(resolveWorkspacePath('/repo', '/abs/sub/../other/a.html')).toBe('/abs/other/a.html')
    expect(resolveWorkspacePath('C:\\repo\\sub', 'dir/a.html')).toBe('C:\\repo\\sub\\dir\\a.html')
    expect(resolveWorkspacePath('C:\\repo\\sub', '../other/a.html')).toBe('C:\\repo\\other\\a.html')
    expect(resolveWorkspacePath('C:/repo/sub', '../other\\a.html')).toBe('C:/repo/other/a.html')
    expect(resolveWorkspacePath('C:\\repo', '.')).toBe('C:\\repo')
    expect(resolveWorkspacePath('\\\\server\\share\\proj', '../other/a.html')).toBe('\\\\server\\share\\other\\a.html')
    expect(resolveWorkspacePath(undefined, 'sub/demo.html')).toBe('sub/demo.html')
  })
})
