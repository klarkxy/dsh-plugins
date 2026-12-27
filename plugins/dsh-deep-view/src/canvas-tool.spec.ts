import { describe, expect, it } from 'vitest'
import { assertObjectJsonSchema, projectToolSchema, validateJsonSchemaValue, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { createRpc, createShowCanvasTool, handoffPendingSession, apply, type CanvasProbeWaiter, type CanvasServices, type WorkspaceFileScope } from './index.ts'
import { precheckCanvasHtml, scanCanvasSecrets } from './canvas/precheck.ts'
import { fileAddressFor, resolveWorkspacePath, sessionFileAddress, sessionFileOf, isAbsoluteWorkspacePath, type WorkspaceLocation } from './file-address.ts'
import { CANVAS_OWNER, clampCanvasPreferredWidth } from './contracts.ts'

function hostFixture(options: { cwd?: string; roots?: boolean; existing?: string[] } = {}) {
  const agent = {
    id: 'session-test',
    session: { id: 'session-test', header: options.cwd === undefined ? {} : { cwd: options.cwd } },
    followup() {},
  }
  const warnings: string[] = []
  const registered = new Map<string, unknown>((options.existing ?? []).map(name => [name, { foreign: true }]))
  const host = {
    agents: { get: (id: string) => id === agent.id ? agent : undefined, roots: () => options.roots === false ? [] : [agent] },
    sessionController: { resolveAgent: async (id: string) => ({ agent: id === agent.id ? agent : undefined }) },
    sessions: { flush: async () => true },
    logger: { warn(message: string) { warnings.push(message) } },
    tools: { get: (name: string) => registered.get(name), register: (definition: { name?: string }) => { const name = definition.name ?? 'tool'; if (registered.has(name)) throw new Error('duplicate tool ' + name); registered.set(name, definition); return () => {} } },
    systemPrompt: { context: () => () => {} },
    skills: { register: () => () => {} },
    webServer: { register: () => () => {} },
    connection: { rpc: { call: async () => ({ ok: true, value: null }) } },
  }
  const exec = { agent, callId: 'call-canvas', signal: new AbortController().signal, concludeTurn() {} }
  return { host: host as never, agent, warnings, registered, exec }
}
const services = (current: CanvasServices): { current: CanvasServices } => ({ current })
const statOk = (absolutePath = '/work/demo.html'): CanvasServices['workspaceFiles'] => ({ stat: async () => ({ absolutePath }) })
const statFail = (): CanvasServices['workspaceFiles'] => ({ stat: async () => { throw new Error('no entry') } })
type Tool = { execute(args: unknown, exec: unknown): Promise<Record<string, unknown>>; output: { presentationMeta(args: unknown, value: unknown): unknown } }

describe('show_canvas Host boundary', () => {
  it('exports a valid model-facing schema', () => {
    const { host } = hostFixture()
    const tool = createShowCanvasTool(host, services({})) as unknown as ToolDefinition
    const { parameters } = JSON.parse(JSON.stringify(projectToolSchema(tool, true)))
    assertObjectJsonSchema(parameters)
    expect(parameters.required).toEqual(['path'])
    expect(validateJsonSchemaValue(parameters, { path: 'demo.html', title: 'Demo' })).toEqual([])
    for (const invalid of [{}, { title: 'x' }, { path: 3 }, { path: 'a.html', title: {} }]) {
      expect(validateJsonSchemaValue(parameters, invalid).length).toBeGreaterThan(0)
    }
  })
  it('rejects a missing or over-long path, a non-html extension, and a bad title', async () => {
    const { host, exec } = hostFixture()
    const tool = createShowCanvasTool(host, services({ workspaceFiles: statOk() })) as unknown as Tool
    for (const args of [{}, { path: '' }, { path: 'x'.repeat(1025) }, { path: 'a.txt' }, { path: 'a.HTML5' }, { path: 'a.html', title: 4 }, { path: 'a.html', title: 't'.repeat(121) }]) {
      expect(await tool.execute(args, exec)).toMatchObject({ owner: CANVAS_OWNER, status: 'invalid' })
    }
    for (const args of [{ path: 'a.htm' }, { path: 'a.HTML' }, { path: 'dir/a.html', title: 'T' }]) {
      expect(await tool.execute(args, exec)).toMatchObject({ owner: CANVAS_OWNER, status: 'shown' })
    }
  })
  it('refuses sessions that are not a live root', async () => {
    const { host, agent, exec } = hostFixture({ roots: false })
    const tool = createShowCanvasTool(host, services({})) as unknown as Tool
    expect(await tool.execute({ path: 'a.html' }, { ...exec, agent })).toMatchObject({ status: 'invalid' })
    expect(await tool.execute({ path: 'a.html' }, { ...exec, agent: undefined })).toMatchObject({ status: 'invalid' })
    const value = await tool.execute({ path: 'a.html' }, exec)
    expect(String(value.summary)).toContain('file path')
  })
  it('proceeds without the workspaceFiles service and reports missing on stat failure', async () => {
    const { host, exec } = hostFixture({ cwd: '/work' })
    const noService = createShowCanvasTool(host, services({})) as unknown as Tool
    expect(await noService.execute({ path: 'demo.html' }, exec)).toMatchObject({ status: 'shown', path: 'demo.html', address: 'dsh-resource://file/session/session-test//work/demo.html' })
    const missing = createShowCanvasTool(host, services({ workspaceFiles: statFail() })) as unknown as Tool
    const value = await missing.execute({ path: 'demo.html' }, exec)
    expect(value).toMatchObject({ status: 'missing' })
    expect(String(value.summary)).toContain('write')
  })
  it('addresses the stat absolute path using DSH 0.4 session address grammar', async () => {
    const { host, exec } = hostFixture({ cwd: '/work' })
    const tool = createShowCanvasTool(host, services({ workspaceFiles: statOk('/work/sub/demo.html') })) as unknown as Tool
    const value = await tool.execute({ path: 'sub/demo.html', title: 'Demo' }, exec)
    expect(value).toMatchObject({ status: 'shown', path: 'sub/demo.html', address: 'dsh-resource://file/session/session-test//work/sub/demo.html', title: 'Demo' })
    const meta = tool.output.presentationMeta({ path: 'sub/demo.html' }, value)
    expect(meta).toEqual({ owner: CANVAS_OWNER, path: 'sub/demo.html', address: 'dsh-resource://file/session/session-test//work/sub/demo.html', title: 'Demo' })
    expect(tool.output.presentationMeta({}, { owner: CANVAS_OWNER, status: 'missing' })).toBeNull()
  })
  it('uses the sandbox policy root when the session header has no cwd', async () => {
    const { host, exec } = hostFixture()
    const statCalls: { scope: WorkspaceFileScope; location: WorkspaceLocation }[] = []
    const tool = createShowCanvasTool(host, services({
      workspaceFiles: {
        stat: async (scope: WorkspaceFileScope, location: WorkspaceLocation) => {
          statCalls.push({ scope, location })
          return { absolutePath: '/fallback/root/a.html' }
        },
      },
      sandboxPolicy: { workspaceRoot: '/fallback/root' },
      workspaceRegistry: { environments: {} },
    })) as unknown as Tool
    const value = await tool.execute({ path: 'a.html' }, exec)
    expect(value).toMatchObject({ status: 'shown', address: 'dsh-resource://file/session/session-test//fallback/root/a.html' })
    expect(statCalls).toEqual([{
      scope: { sessionId: 'session-test', roots: [{ host: { kind: 'local' }, rootDir: '/fallback/root' }] },
      location: { path: '/fallback/root/a.html' },
    }])
  })
  it('skips registration but keeps show_view when show_canvas is already registered', async () => {
    const { host, registered, warnings } = hostFixture({ existing: ['show_canvas'] })
    const ctx = host as never as { effect(setup: () => () => void): void; provide(): void; on(): () => void; inject?: undefined }
    ctx.effect = setup => { setup() }
    ctx.provide = () => {}
    ctx.on = () => () => {}
    ctx.inject = undefined
    await apply(ctx as never)
    expect(registered.has('show_view')).toBe(true)
    expect(registered.get('show_canvas')).toEqual({ foreign: true })
    expect(warnings.some(message => message.includes('show_canvas'))).toBe(true)
  })
})
describe('file address grammar', () => {
  it('isAbsoluteWorkspacePath recognises POSIX, drive and UNC spellings', () => {
    expect(isAbsoluteWorkspacePath('/a/b')).toBe(true)
    expect(isAbsoluteWorkspacePath('C:/a/b')).toBe(true)
    expect(isAbsoluteWorkspacePath('c:\\a')).toBe(true)
    expect(isAbsoluteWorkspacePath('\\\\server\\share')).toBe(true)
    for (const path of ['a/b', './a', 'C:a', 'a.html', '']) expect(isAbsoluteWorkspacePath(path)).toBe(false)
  })
  it('sessionFileAddress encodes segments, keeps drive colons and drops ./ prefixes', () => {
    expect(sessionFileAddress('s1', 'demo.html')).toBe('dsh-resource://file/session/s1/demo.html')
    expect(sessionFileAddress('s 1', 'dir/my file.html')).toBe('dsh-resource://file/session/s%201/dir/my%20file.html')
    expect(sessionFileAddress('s1', '中文/页面.html')).toBe(`dsh-resource://file/session/s1/${encodeURIComponent('中文')}/${encodeURIComponent('页面.html')}`)
    // Only leading ./ prefixes are stripped; inner . segments are encoded literally, matching the host grammar.
    expect(sessionFileAddress('s1', './a/./b.html')).toBe('dsh-resource://file/session/s1/a/./b.html')
    expect(sessionFileAddress('s1', 'dir\\sub\\a.html')).toBe('dsh-resource://file/session/s1/dir/sub/a.html')
    expect(sessionFileAddress('s1', 'C:/work/a.html')).toBe('dsh-resource://file/session/s1/C:/work/a.html')
    expect(sessionFileAddress('s:id', 'a.html')).toBe('dsh-resource://file/session/s:id/a.html')
  })
  it('fileAddressFor preserves absolute paths and resolves relative paths against cwd (with optional hostId)', () => {
    expect(resolveWorkspacePath('/work', 'sub/a.html')).toBe('/work/sub/a.html')
    expect(resolveWorkspacePath('C:\\work', './a.html')).toBe('C:\\work\\a.html')
    expect(fileAddressFor('s1', '/work', '/work/demo.html')).toBe('dsh-resource://file/session/s1//work/demo.html')
    expect(fileAddressFor('s1', '/work/', '/work')).toBe('dsh-resource://file/session/s1//work')
    expect(fileAddressFor('s1', '/work', '/other/demo.html')).toBe('dsh-resource://file/session/s1//other/demo.html')
    expect(fileAddressFor('s1', 'C:\\work', 'C:\\work\\a.html')).toBe('dsh-resource://file/session/s1/C:/work/a.html')
    expect(fileAddressFor('s1', 'C:\\work', 'a.html')).toBe('dsh-resource://file/session/s1/C:/work/a.html')
    expect(fileAddressFor('s1', undefined, 'a.html')).toBe('dsh-resource://file/session/s1/a.html')
    expect(fileAddressFor('s1', '/work', 'sub/a.html')).toBe('dsh-resource://file/session/s1//work/sub/a.html')
    expect(fileAddressFor('s1', '/srv/app', 'sub/a.html', 'ssh-1')).toBe('dsh-resource://file/session/s1//srv/app/sub/a.html?host=ssh-1')
  })
  it('sessionFileOf decodes what sessionFileAddress wrote (including hostId) and rejects foreign addresses', () => {
    expect(sessionFileOf('dsh-resource://file/session/s%201/dir/my%20file.html')).toEqual({ sessionId: 's 1', path: 'dir/my file.html' })
    expect(sessionFileOf('dsh-resource://file/session/s1/a.html?x=1')).toEqual({ sessionId: 's1', path: 'a.html' })
    expect(sessionFileOf('dsh-resource://file/session/s1//srv/app/a.html?host=ssh%201#frag')).toEqual({ sessionId: 's1', path: '/srv/app/a.html', hostId: 'ssh 1' })
    expect(sessionFileOf('dsh-resource://file/absolute/C:/a.html')).toBeUndefined()
    expect(sessionFileOf('dsh-resource://file/session/')).toBeUndefined()
    expect(sessionFileOf('not-an-address')).toBeUndefined()
  })
})

describe('show_canvas static precheck and first-paint health probe', () => {
  const utf8 = (value: string) => new TextEncoder().encode(value)

  it('flags JS syntax errors, local module src, base href, missing relative assets, open SVG paths, and redacts all 5 secret patterns', async () => {
    const aws = 'AKIA' + 'IOSFODNN7EXAMPLE'
    const sk = 'sk-' + 'abcdefghijklmnopqrstuvwxyz123456'
    const ghp = 'ghp_' + '1234567890abcdefghijklmnopqrstuvwxyz'
    const pem = '-----BEGIN RSA ' + 'PRIVATE KEY-----'
    const bearer = 'Bearer ' + 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload'
    const secretHits = scanCanvasSecrets([aws, sk, ghp, pem, bearer].join('\n'), 'demo.html')
    expect(secretHits).toHaveLength(5)
    for (const raw of [aws, sk, ghp, 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9']) {
      expect(JSON.stringify(secretHits)).not.toContain(raw)
    }

    const html = [
      '<!doctype html><html><head>',
      '<script type="module" src="./mod.js"></script>',
      '<link rel="stylesheet" href="./missing.css">',
      '<script src="./bad.js"></script>',
      '</head><body>',
      '<svg width="100" height="40"><path d="M 0 10 L 50 30 L 90 10" stroke="red" /><polyline points="0,0 10,10 20,5" /></svg>',
      '<script>const broken = (;</script>',
      `<!-- ${sk} -->`,
      '</body></html>',
    ].join('\n')
    const findings = await precheckCanvasHtml(html, 'demo.html', async rel => {
      if (rel === 'bad.js') return { exists: true, text: 'function oops( { return 1; }' }
      return { exists: false }
    })
    const codes = findings.map(item => item.code)
    expect(codes).toContain('local-module-script')
    expect(codes).toContain('missing-asset')
    expect(codes).toContain('svg-open-path-fill')
    expect(codes).toContain('secret-pattern')
    expect(findings.filter(item => item.code === 'js-syntax')).toHaveLength(2)
    expect(JSON.stringify(findings)).not.toContain(sk)

    const baseHtml = '<!doctype html><html><head><base href="https://example.com/"></head><body>ok</body></html>'
    const baseFindings = await precheckCanvasHtml(baseHtml, 'base.html')
    expect(baseFindings.some(item => item.code === 'base-href')).toBe(true)
  })

  it('settles the bounded first-paint probe on first canvas.report, ignores multi-tab duplicates, falls back on timeout, and cleans up on abort', async () => {
    const { host, exec } = hostFixture({ cwd: '/work' })
    const probes = new Map<string, CanvasProbeWaiter>()
    const rpc = createRpc(host, new Map(), new Map(), undefined, new Map(), new Map(), probes)
    const files: Record<string, string> = {
      '/work/app.html': '<!doctype html><html><body><script src="broken.js"></script></body></html>',
      '/work/broken.js': 'const ok = 1;',
    }
    const ws: CanvasServices['workspaceFiles'] = {
      scopeOf: async id => ({ sessionId: id, roots: [{ host: { kind: 'local' }, rootDir: '/work' }] }),
      stat: async (_scope, loc) => {
        if (!(loc.path in files)) throw new Error('ENOENT')
        return { absolutePath: loc.path }
      },
      readBytes: async (_scope, loc) => ({ data: utf8(files[loc.path]!) }),
    }
    const tool = createShowCanvasTool(host, services({ workspaceFiles: ws }), undefined, probes, {
      makeId: () => 'probe-1',
      probeTimeoutMs: 500,
    }) as unknown as Tool

    const pendingExec = tool.execute({ path: 'app.html', title: 'App' }, exec)
    await new Promise<void>(r => setTimeout(r, 15))

    const queried = await rpc('canvas.probe', { sessionId: 'session-test', callId: 'call-canvas' }, new AbortController().signal)
    expect(queried).toEqual({
      ok: true,
      value: { probeId: 'probe-1', path: 'app.html', address: 'dsh-resource://file/session/session-test//work/app.html', title: 'App' },
    })

    const firstReport = await rpc('canvas.report', {
      sessionId: 'session-test',
      probeId: 'probe-1',
      collapsed: true,
      errors: ['TypeError: cannot read x (broken.js:3:2)'],
    }, new AbortController().signal)
    expect(firstReport).toEqual({ ok: true, value: { accepted: true } })

    // Second report from a duplicate browser tab must be a safe no-op.
    const duplicateReport = await rpc('canvas.report', {
      sessionId: 'session-test',
      probeId: 'probe-1',
      collapsed: false,
      errors: ['Should be ignored'],
    }, new AbortController().signal)
    expect(duplicateReport).toEqual({ ok: true, value: { accepted: false } })

    const settled = await pendingExec
    expect(settled).toMatchObject({ owner: CANVAS_OWNER, status: 'shown', path: 'app.html' })
    expect(String(settled.summary)).toContain('First-paint runtime diagnostics:')
    expect(String(settled.summary)).toContain('TypeError: cannot read x (broken.js:3:2)')
    expect(String(settled.summary)).toContain('document.body.scrollHeight === 0')
    expect(String(settled.summary)).not.toContain('Should be ignored')

    // Headless / no-client timeout falls back cleanly without failing the tool call.
    const fastTimeoutTool = createShowCanvasTool(host, services({ workspaceFiles: ws }), undefined, probes, {
      makeId: () => 'probe-timeout',
      probeTimeoutMs: 25,
    }) as unknown as Tool
    const timedOut = await fastTimeoutTool.execute({ path: 'app.html' }, exec)
    expect(timedOut).toMatchObject({ owner: CANVAS_OWNER, status: 'shown' })
    expect(probes.size).toBe(0)

    // Aborting exec.signal while waiting cancels and cleans up the probe waiter immediately.
    const abortController = new AbortController()
    const slowTool = createShowCanvasTool(host, services({ workspaceFiles: ws }), undefined, probes, {
      makeId: () => 'probe-abort',
      probeTimeoutMs: 5000,
    }) as unknown as Tool
    const abortPromise = slowTool.execute({ path: 'app.html' }, { ...exec, signal: abortController.signal })
    await new Promise<void>(r => setTimeout(r, 15))
    expect(probes.has('probe-abort')).toBe(true)
    abortController.abort()
    const cancelled = await abortPromise
    expect(cancelled).toMatchObject({ owner: CANVAS_OWNER, status: 'cancelled' })
    expect(probes.has('probe-abort')).toBe(false)
  })
  it('resolves relative dependencies for absolute workspace paths, registers probes before slow prechecks, and updates probe addresses on session handoff', async () => {
    const { host, exec } = hostFixture({ cwd: '/work' })
    const probes = new Map<string, CanvasProbeWaiter>()
    const rpc = createRpc(host, new Map(), new Map(), undefined, new Map(), new Map(), probes)
    let releaseRead!: () => void
    const slowGate = new Promise<void>(resolve => { releaseRead = resolve })
    const ws: CanvasServices['workspaceFiles'] = {
      scopeOf: async id => ({ sessionId: id, roots: [{ host: { kind: 'local' }, rootDir: '/work' }] }),
      stat: async (_scope, loc) => {
        if (loc.path === '/work/sub/demo.html') return { absolutePath: '/work/sub/demo.html' }
        if (loc.path === '/work/sub/app.js') return { absolutePath: '/work/sub/app.js' }
        throw new Error(`unexpected stat: ${loc.path}`)
      },
      readBytes: async (_scope, loc) => {
        if (loc.path === '/work/sub/demo.html') {
          await slowGate
          return { data: utf8('<!doctype html><html><head><script src="./app.js"></script></head><body>ok</body></html>') }
        }
        return { data: utf8('const valid = 42;') }
      },
    }
    const tool = createShowCanvasTool(host, services({ workspaceFiles: ws }), undefined, probes, {
      makeId: () => 'probe-abs',
      probeTimeoutMs: 500,
    }) as unknown as Tool

    const running = tool.execute({ path: '  /work/sub/demo.html  ' }, exec)
    await new Promise<void>(r => setTimeout(r, 10))
    // Probe is already discoverable while precheck I/O is still in flight.
    expect(probes.has('probe-abs')).toBe(true)
    const redirects = new Map<string, string>()
    handoffPendingSession(new Map(), redirects, 'session-test', 'session-next', undefined, probes)
    expect(probes.get('probe-abs')?.sessionId).toBe('session-next')
    expect(probes.get('probe-abs')?.address).toBe('dsh-resource://file/session/session-next//work/sub/demo.html')

    await rpc('canvas.report', {
      sessionId: 'session-next',
      probeId: 'probe-abs',
      collapsed: false,
      errors: [],
    }, new AbortController().signal)
    releaseRead()
    const result = await running
    expect(result).toMatchObject({ owner: CANVAS_OWNER, status: 'shown', path: '/work/sub/demo.html' })
    expect(String(result.summary)).not.toContain('missing-asset')

    // Base href suppresses local-module-script false alarms.
    const baseModFindings = await precheckCanvasHtml(
      '<!doctype html><html><head><base href="https://cdn.example.com/"><script type="module" src="./mod.js"></script></head><body></body></html>',
      'base-mod.html',
    )
    expect(baseModFindings.some(item => item.code === 'local-module-script')).toBe(false)
    expect(baseModFindings.some(item => item.code === 'base-href')).toBe(true)
  })
})

describe('show_canvas inline surface, preferred_width clamping, and 100vh precheck warning', () => {
  it('validates surface, clamps preferred_width to 240..1200 px, and warns on ungated 100vh in inline cards', async () => {
    expect(clampCanvasPreferredWidth(120)).toBe(240)
    expect(clampCanvasPreferredWidth(640)).toBe(640)
    expect(clampCanvasPreferredWidth(2400)).toBe(1200)
    expect(clampCanvasPreferredWidth(0)).toBeUndefined()
    expect(clampCanvasPreferredWidth(-50)).toBeUndefined()
    expect(clampCanvasPreferredWidth(Number.NaN)).toBeUndefined()

    const inlineVhFindings = await precheckCanvasHtml(
      '<!doctype html><html><head><style>.wrap { min-height: 100vh; }</style></head><body>hi</body></html>',
      '.dsh/deep-view/vh.html',
      undefined,
      { surface: 'inline' },
    )
    expect(inlineVhFindings.some(item => item.code === 'inline-viewport-unit')).toBe(true)

    const gatedVhFindings = await precheckCanvasHtml(
      '<!doctype html><html><head><style>html[data-card-sizing="viewport"] .wrap { height: 100vh; }</style></head><body>hi</body></html>',
      '.dsh/deep-view/gated.html',
      undefined,
      { surface: 'inline' },
    )
    expect(gatedVhFindings.some(item => item.code === 'inline-viewport-unit')).toBe(false)

    const mixedVhFindings = await precheckCanvasHtml(
      '<!doctype html><html><head><style>html[data-card-sizing="viewport"] .wrap { height: 100vh; } .ungated { min-height: 100dvh; }</style></head><body>hi</body></html>',
      '.dsh/deep-view/mixed.html',
      undefined,
      { surface: 'inline' },
    )
    expect(mixedVhFindings.some(item => item.code === 'inline-viewport-unit')).toBe(true)

    const { host, exec } = hostFixture({ cwd: '/work' })
    const tool = createShowCanvasTool(host, services({ workspaceFiles: statOk('/work/.dsh/deep-view/fsm.html') })) as unknown as Tool
    expect(await tool.execute({ path: '.dsh/deep-view/fsm.html', surface: 'modal' }, exec)).toMatchObject({ status: 'invalid' })
    expect(await tool.execute({ path: '.dsh/deep-view/fsm.html', preferred_width: 'wide' }, exec)).toMatchObject({ status: 'invalid' })

    const inlineRes = await tool.execute({
      path: '.dsh/deep-view/fsm.html',
      title: 'FSM Stepper',
      surface: 'inline',
      preferred_width: 180,
    }, exec)
    expect(inlineRes).toMatchObject({
      owner: CANVAS_OWNER,
      status: 'shown',
      path: '.dsh/deep-view/fsm.html',
      surface: 'inline',
      preferredWidth: 240,
    })
    expect(String(inlineRes.summary)).toContain('Inline sandboxed canvas card')
    expect(tool.output.presentationMeta({}, inlineRes)).toEqual({
      owner: CANVAS_OWNER,
      path: '.dsh/deep-view/fsm.html',
      address: 'dsh-resource://file/session/session-test//work/.dsh/deep-view/fsm.html',
      title: 'FSM Stepper',
      surface: 'inline',
      preferredWidth: 240,
    })
  })

  it('flags external CDN resources in inline surface, relative imports in inline module scripts, missing local images, byteLength mismatches, and coding-view-disabled skips', async () => {
    const inlineExternal = await precheckCanvasHtml(
      '<!doctype html><html><head><script src="https://cdn.example.com/chart.js"></script><script type="module">import { run } from "./mod.js"; run();</script></head><body><img src="./missing.png" alt="plot"></body></html>',
      'inline.html',
      async () => ({ exists: false }),
      { surface: 'inline' },
    )
    const codes = inlineExternal.map(f => f.code)
    expect(codes).toContain('inline-external-resource')
    expect(codes).toContain('local-module-script')
    expect(codes).toContain('missing-asset')

    const { host, exec } = hostFixture({ cwd: '/work' })
    const probes = new Map<string, CanvasProbeWaiter>()
    const rpc = createRpc(host, new Map(), new Map(), undefined, new Map(), new Map(), probes)
    const htmlBytes = new TextEncoder().encode('<!doctype html><html><body>hello</body></html>')
    const ws: CanvasServices['workspaceFiles'] = {
      scopeOf: async id => ({ sessionId: id, roots: [{ host: { kind: 'local' }, rootDir: '/work' }] }),
      stat: async () => ({ absolutePath: '/work/demo.html', bytes: htmlBytes.byteLength }),
      readBytes: async () => ({ data: htmlBytes }),
    }
    const tool = createShowCanvasTool(host, services({ workspaceFiles: ws }), undefined, probes, {
      makeId: () => 'probe-bytes',
      probeTimeoutMs: 400,
    }) as unknown as Tool

    const pending = tool.execute({ path: 'demo.html' }, exec)
    await new Promise<void>(r => setTimeout(r, 15))
    // Stale report from an older byteLength must not settle the active probe.
    const stale = await rpc('canvas.report', {
      sessionId: 'session-test',
      probeId: 'probe-bytes',
      byteLength: htmlBytes.byteLength - 5,
      collapsed: true,
      errors: ['stale error'],
    }, new AbortController().signal)
    expect(stale).toEqual({ ok: true, value: { accepted: false } })

    const skipped = await rpc('canvas.report', {
      sessionId: 'session-test',
      probeId: 'probe-bytes',
      skipped: 'coding-view-disabled',
      collapsed: false,
      errors: [],
    }, new AbortController().signal)
    expect(skipped).toEqual({ ok: true, value: { accepted: true } })
    const settled = await pending
    expect(String(settled.summary)).toContain('Show coding view')
    expect(String(settled.summary)).not.toContain('stale error')
  })

  it('fetches precheck assets with bounded concurrency (cap 8) and preserves deterministic document-order findings and single inline-viewport-unit warning', async () => {
    const html = [
      '<!doctype html><html><head>',
      '<link rel="stylesheet" href="./s0.css">',
      '<link rel="stylesheet" href="./s1.css">',
      '<link rel="stylesheet" href="./s2.css">',
      '<link rel="stylesheet" href="./s3.css">',
      '<script src="./a0.js"></script>',
      '<script src="./a1.js"></script>',
      '<script src="./a2.js"></script>',
      '<script src="./a3.js"></script>',
      '<script src="./a4.js"></script>',
      '<script src="./a5.js"></script>',
      '<script src="./a6.js"></script>',
      '<script src="./a7.js"></script>',
      '</head><body>ok</body></html>',
    ].join('\n')

    const delays: Record<string, number> = {
      's0.css': 24,
      's1.css': 20,
      's2.css': 16,
      's3.css': 12,
      'a0.js': 22,
      'a1.js': 18,
      'a2.js': 14,
      'a3.js': 10,
      'a4.js': 8,
      'a5.js': 6,
      'a6.js': 4,
      'a7.js': 2,
    }
    const files: Record<string, { exists: boolean; text?: string }> = {
      's0.css': { exists: true, text: 'body { height: 100vh; }' },
      's1.css': { exists: true, text: 'main { min-height: 100dvh; }' },
      's2.css': { exists: false },
      's3.css': { exists: true, text: '.ok { color: red; }' },
      'a0.js': { exists: true, text: 'function broken0( {' },
      'a1.js': { exists: false },
      'a2.js': { exists: true, text: 'const ok2 = 2;' },
      'a3.js': { exists: true, text: 'function broken3( {' },
      'a4.js': { exists: true, text: 'const ok4 = 4;' },
      'a5.js': { exists: true, text: 'const ok5 = 5;' },
      'a6.js': { exists: true, text: 'const ok6 = 6;' },
      'a7.js': { exists: true, text: 'function broken7( {' },
    }

    let inFlight = 0
    let maxInFlight = 0
    const findings = await precheckCanvasHtml(
      html,
      'app.html',
      async (rel) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await new Promise<void>(resolve => setTimeout(resolve, delays[rel] ?? 5))
        inFlight -= 1
        return files[rel] ?? { exists: false }
      },
      { surface: 'inline' },
    )

    expect(maxInFlight).toBe(8)
    // Inline viewport-unit warning must only fire once, attributed to the first stylesheet in document order (s0.css).
    const vhWarnings = findings.filter(f => f.code === 'inline-viewport-unit')
    expect(vhWarnings).toHaveLength(1)
    expect(vhWarnings[0]?.file).toBe('s0.css')

    // All findings must appear in exact document order regardless of reversed read completion times.
    expect(findings.map(f => `${f.code}:${f.file}:${f.line ?? ''}`)).toEqual([
      'inline-viewport-unit:s0.css:',
      'missing-asset:app.html:4',
      'js-syntax:a0.js:1',
      'missing-asset:app.html:7',
      'js-syntax:a3.js:1',
      'js-syntax:a7.js:1',
    ])
  })

  it('skips reading image bytes during show_canvas precheck while still reporting missing images via stat', async () => {
    const html = [
      '<!doctype html><html><head><script src="./app.js"></script></head>',
      '<body><img src="./hero.png" alt="hero"><img src="./missing.png" alt="missing"></body></html>',
    ].join('\n')
    const htmlBytes = new TextEncoder().encode(html)
    const jsBytes = new TextEncoder().encode('const ok = true;')
    const statCalls: string[] = []
    const readCalls: string[] = []
    const { host, exec } = hostFixture({ cwd: '/work' })
    const ws: CanvasServices['workspaceFiles'] = {
      scopeOf: async id => ({ sessionId: id, roots: [{ host: { kind: 'local' }, rootDir: '/work' }] }),
      stat: async (_scope, loc) => {
        statCalls.push(loc.path)
        if (loc.path === '/work/missing.png') throw new Error('ENOENT')
        return { absolutePath: loc.path, bytes: 16 }
      },
      readBytes: async (_scope, loc) => {
        readCalls.push(loc.path)
        if (loc.path === '/work/demo.html') return { data: htmlBytes }
        if (loc.path === '/work/app.js') return { data: jsBytes }
        throw new Error(`unexpected readBytes for ${loc.path}`)
      },
    }
    const tool = createShowCanvasTool(host, services({ workspaceFiles: ws })) as unknown as Tool
    const res = await tool.execute({ path: 'demo.html' }, exec)
    expect(res).toMatchObject({ owner: CANVAS_OWNER, status: 'shown', path: 'demo.html' })
    expect(statCalls).toContain('/work/hero.png')
    expect(statCalls).toContain('/work/missing.png')
    expect(readCalls).toEqual(['/work/demo.html', '/work/app.js'])
    expect(String(res.summary)).toContain('missing.png')
    expect(String(res.summary)).not.toContain('hero.png')
  })
})
