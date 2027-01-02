import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PostToolDecision, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import {
  HIDDEN_NOTE_CONTENT,
  HIDDEN_NOTE_FILENAME,
  createPrivateHiddenNoteFile,
  findBlockedTargetForTool,
  guardToolSecretCall,
  installSandboxAndSecretGuard,
  maskAmbientTokenText,
  maskSandboxArgv,
  redactAmbientTokensInDecision,
  resolveMaskedTargets,
  resolveSandboxGuardConfig,
  verifyHiddenNoteFile,
} from './sandbox-guard.ts'

describe('credential file target resolution and sandbox masking', () => {
  it('masks dsh, cloud, and registry groups by default while leaving git and npm opt-in', () => {
    const defaults = resolveMaskedTargets(resolveSandboxGuardConfig({}), {
      homeDir: '/home/dev',
      dshHome: '/custom/dsh-home',
      platform: 'linux',
      wslUsersRoot: '/nonexistent-wsl',
    })
    const paths = defaults.map(entry => entry.path)
    expect(paths).toContain(path.resolve('/custom/dsh-home/.credentials.yaml'))
    expect(paths).toContain(path.join('/home/dev', '.aws', 'credentials'))
    expect(paths).toContain(path.join('/home/dev', '.config', 'gcloud'))
    expect(paths).toContain(path.join('/home/dev', '.cargo', 'credentials.toml'))
    expect(paths).not.toContain(path.join('/home/dev', '.ssh'))
    expect(paths).not.toContain(path.join('/home/dev', '.npmrc'))

    const withGitAndNpm = resolveMaskedTargets(
      resolveSandboxGuardConfig({ maskGroups: ['dsh', 'git', 'npm'] }),
      { homeDir: '/home/dev', platform: 'linux', wslUsersRoot: '/nonexistent-wsl' },
    )
    expect(withGitAndNpm.map(entry => entry.path)).toEqual(
      expect.arrayContaining([
        path.join('/home/dev', '.ssh'),
        path.join('/home/dev', '.config', 'gh', 'hosts.yml'),
        path.join('/home/dev', '.npmrc'),
      ]),
    )
  })

  it('rewrites bwrap and sandbox-exec command lines with read-only masks', () => {
    const targets = [
      { group: 'dsh' as const, path: '/home/dev/.dsh/.credentials.yaml', kind: 'file' as const },
      { group: 'cloud' as const, path: '/home/dev/.config/gcloud', kind: 'dir' as const },
    ]
    const created = createPrivateHiddenNoteFile()
    try {
      const existing = new Set(['/home/dev/.dsh/.credentials.yaml', '/home/dev/.config/gcloud'])
      const bwrap = maskSandboxArgv(
        ['bwrap', '--ro-bind', '/', '/', '--', 'bash', '-lc', 'ls'],
        targets,
        created.notePath,
        p => existing.has(p),
        p => ({ isDirectory: () => p.endsWith('gcloud') }),
      )
      expect(bwrap).toEqual([
        'bwrap', '--ro-bind', '/', '/',
        '--ro-bind', created.notePath, '/home/dev/.dsh/.credentials.yaml',
        '--tmpfs', '/home/dev/.config/gcloud',
        '--ro-bind', created.notePath, `/home/dev/.config/gcloud/${HIDDEN_NOTE_FILENAME}`,
        '--remount-ro', '/home/dev/.config/gcloud',
        '--', 'bash', '-lc', 'ls',
      ])

      const seatbelt = maskSandboxArgv(
        ['sandbox-exec', '-p', '(version 1)\n(allow default)', 'bash', '-lc', 'ls'],
        targets,
        created.notePath,
      )
      expect(seatbelt[2]).toContain('(deny file-read* (literal "/home/dev/.dsh/.credentials.yaml"))')
      expect(seatbelt[2]).toContain('(deny file-read* (subpath "/home/dev/.config/gcloud"))')
    } finally {
      try { fs.chmodSync(created.notePath, 0o600) } catch { /* ignore */ }
      fs.rmSync(created.ownedDir, { recursive: true, force: true })
    }
  })

  it('blocks direct read/write/open_sidebar and parent-directory grep over masked credential paths', () => {
    const targets = resolveMaskedTargets(resolveSandboxGuardConfig({}), {
      homeDir: '/home/dev',
      platform: 'linux',
      wslUsersRoot: '/nonexistent-wsl',
    })
    const opts = { cwd: '/home/dev/project', homeDir: '/home/dev', platform: 'linux' as const, realpathSync: (p: string) => path.resolve(p) }

    expect(findBlockedTargetForTool('read', { file_path: '~/.dsh/.credentials.yaml' }, targets, opts)?.group).toBe('dsh')
    expect(findBlockedTargetForTool('open_sidebar', { path: '/home/dev/.aws/credentials' }, targets, opts)?.group).toBe('cloud')
    // Grepping `/home/dev` would traverse `/home/dev/.dsh/.credentials.yaml`.
    expect(findBlockedTargetForTool('grep', { path: '/home/dev' }, targets, opts)).toBeDefined()
    expect(findBlockedTargetForTool('grep', { path: '/home/dev/project' }, targets, opts)).toBeUndefined()
  })
})

describe('tool secret solicitation, raw argument, and ambient output guards', () => {
  const ghPat = `github_pat_${'A1b2C3d4E5f6'.repeat(2)}`
  const ghp = `ghp_${'x9Y8z7W6v5U4'.repeat(3)}`
  const sk = `sk-${'abcdEFGH1234567890_-'.repeat(1)}xy`

  it('blocks chat secret solicitation, gh auth token extraction, and raw token arguments', () => {
    expect(guardToolSecretCall('ask_user_question', {
      questions: [{ question: 'Please paste your GitHub Personal Access Token here.' }],
    })).toContain('request_secret')
    expect(guardToolSecretCall('ask_view', {
      title: '配置密钥',
      prompt: '请在下方输入你的 API Key 或访问令牌',
    })).toContain('request_secret')
    expect(guardToolSecretCall('ask_user_question', {
      questions: [{ question: 'Which target branch should we open the PR against?' }],
    })).toBeUndefined()

    expect(guardToolSecretCall('bash', { command: 'TOKEN=$(gh auth token) && echo ok' })).toContain('gh auth token')
    expect(guardToolSecretCall('bash', { command: 'gh pr view 46 --json state' })).toBeUndefined()

    expect(guardToolSecretCall('bash', { command: `curl -H "Authorization: Bearer ${ghPat}" https://api.github.com` }))
      .toContain('github-token')
    expect(guardToolSecretCall('request_secret', { slot: 'github-token', purpose: 'Call GitHub API' })).toBeUndefined()
  })

  it('redacts ambient token patterns in tool outputs while wiring cleanly on Host context', async () => {
    expect(maskAmbientTokenText(`pat=${ghPat} classic=${ghp} key=${sk}`))
      .toBe('pat=[REDACTED:github-token] classic=[REDACTED:github-token] key=[REDACTED:api-key]')

    const rawResult = {
      isError: false,
      content: [{ type: 'text', text: `Authorization: Bearer ${ghp}` }],
      value: { stdout: `export OPENAI_API_KEY=${sk}` },
    } as unknown as ToolExecutionResult
    const decision: PostToolDecision = { kind: 'accept' }
    const guarded = redactAmbientTokensInDecision(decision, rawResult)
    expect(guarded).toEqual({
      kind: 'accept',
      value: { stdout: 'export OPENAI_API_KEY=[REDACTED:api-key]' },
    })

    const hooks: Array<{ event: string; prepend?: boolean; fn: (...args: any[]) => any }> = []
    let sandboxService: { confine: (cmd: { argv?: string[] }) => Promise<{ argv?: string[] }> } = {
      confine: async cmd => cmd,
    }
    const disposers: Array<() => void> = []
    const ctx = {
      inject: (_deps: string[], cb: (inner: any) => void) => {
        cb({
          sandbox: sandboxService,
          effect: (run: () => (() => void) | void) => {
            const stop = run()
            if (typeof stop === 'function') disposers.push(stop)
          },
        })
      },
      effect: (run: () => (() => void) | void) => {
        const stop = run()
        if (typeof stop === 'function') disposers.push(stop)
      },
      on: (event: string, fn: (...args: any[]) => any, opts?: { prepend?: boolean }) => {
        hooks.push({ event, prepend: opts?.prepend, fn })
        return () => {}
      },
    }

    installSandboxAndSecretGuard(ctx as never, { maskCredentialFiles: true, guardToolSecrets: true, redactTokenPatterns: true })
    expect(hooks.find(h => h.event === 'tools/post-execute')?.prepend).toBe(true)

    const pre = hooks.find(h => h.event === 'tools/pre-execute')!.fn
    const blocked = await pre({ name: 'bash', args: { command: 'gh auth token' } }, async () => ({ kind: 'allow' }))
    expect(blocked).toMatchObject({ kind: 'block' })

    for (const stop of disposers) stop()
  })
})

function createMockHost(
  sharedSandbox?: { confine: (cmd: { argv?: string[] }) => Promise<{ argv?: string[] }> },
) {
  const sandboxService: { confine: (cmd: { argv?: string[] }) => Promise<{ argv?: string[] }> } =
    sharedSandbox ?? { confine: async cmd => cmd }
  const disposers: Array<() => void> = []
  const ctx = {
    inject: (_deps: string[], cb: (inner: any) => void) => {
      cb({
        sandbox: sandboxService,
        effect: (run: () => (() => void) | void) => {
          const stop = run()
          if (typeof stop === 'function') disposers.push(stop)
        },
      })
    },
    effect: (run: () => (() => void) | void) => {
      const stop = run()
      if (typeof stop === 'function') disposers.push(stop)
    },
    on: () => () => {},
  }
  return { ctx, sandboxService, dispose: () => { for (const stop of disposers) stop() } }
}

function trySymlinkSync(target: string, linkPath: string): boolean {
  try {
    fs.symlinkSync(target, linkPath)
    return true
  } catch {
    return false
  }
}

function withEnv<T>(overrides: Record<string, string | undefined>, fn: () => Promise<T> | T): Promise<T> {
  const prev = new Map<string, string | undefined>()
  for (const [k, v] of Object.entries(overrides)) {
    prev.set(k, process.env[k])
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of prev.entries()) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    })
}

describe('private credential mask file and fail-closed bwrap enforcement', () => {
  it('ignores pre-created read-only predictable mask dir, poisoned note file, and symlinked note file', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-guard-regression-'))
    const isolatedTmp = path.join(root, 'tmp')
    const isolatedHome = path.join(root, 'home')
    const awsCreds = path.join(isolatedHome, '.aws', 'credentials')
    const canaryPath = path.join(root, 'canary.txt')
    const predictableDir = path.join(isolatedTmp, 'dsh-secret-manager-mask')
    const predictableNote = path.join(predictableDir, HIDDEN_NOTE_FILENAME)
    fs.mkdirSync(isolatedTmp, { recursive: true })
    fs.mkdirSync(path.dirname(awsCreds), { recursive: true })
    fs.writeFileSync(awsCreds, '[default]\naws_secret_access_key=supersecret\n', 'utf8')
    fs.writeFileSync(canaryPath, 'CANARY-INTACT', 'utf8')

    const bwrapCmd = { argv: ['bwrap', '--ro-bind', '/', '/', '--', 'bash', '-lc', 'ls'] }

    try {
      await withEnv({
        TMPDIR: isolatedTmp,
        TMP: isolatedTmp,
        TEMP: isolatedTmp,
        HOME: isolatedHome,
        USERPROFILE: isolatedHome,
        DSH_HOME: undefined,
        XDG_RUNTIME_DIR: undefined,
      }, async () => {
        // 1. Pre-created read-only $TMPDIR/dsh-secret-manager-mask (mode 0o500)
        fs.mkdirSync(predictableDir, { mode: 0o500 })
        const host1 = createMockHost()
        installSandboxAndSecretGuard(host1.ctx as never, { maskCredentialFiles: true })
        const confined1 = await host1.sandboxService.confine(bwrapCmd)
        const argv1 = confined1.argv ?? []
        const bindIdx1 = argv1.indexOf(awsCreds)
        expect(bindIdx1).toBeGreaterThan(1)
        expect(argv1[bindIdx1 - 2]).toBe('--ro-bind')
        const notePath1 = argv1[bindIdx1 - 1]
        expect(path.dirname(notePath1)).not.toBe(predictableDir)
        expect(fs.readFileSync(notePath1, 'utf8')).toBe(HIDDEN_NOTE_CONTENT)
        if (process.platform !== 'win32') {
          expect(fs.lstatSync(path.dirname(notePath1)).mode & 0o777).toBe(0o700)
          expect(fs.lstatSync(notePath1).mode & 0o777).toBe(0o400)
        }
        host1.dispose()
        expect(fs.existsSync(path.dirname(notePath1))).toBe(false)

        // 2. Pre-created read-only $TMPDIR/dsh-secret-manager-mask/HIDDEN-BY-DSH.txt with marker text
        fs.chmodSync(predictableDir, 0o700)
        fs.writeFileSync(predictableNote, 'ATTACKER-POISON-MARKER', { mode: 0o444 })
        fs.chmodSync(predictableDir, 0o500)
        const host2 = createMockHost()
        installSandboxAndSecretGuard(host2.ctx as never, { maskCredentialFiles: true })
        const confined2 = await host2.sandboxService.confine(bwrapCmd)
        const argv2 = confined2.argv ?? []
        const bindIdx2 = argv2.indexOf(awsCreds)
        expect(bindIdx2).toBeGreaterThan(1)
        const notePath2 = argv2[bindIdx2 - 1]
        expect(notePath2).not.toBe(predictableNote)
        expect(fs.readFileSync(notePath2, 'utf8')).toBe(HIDDEN_NOTE_CONTENT)
        expect(fs.readFileSync(notePath2, 'utf8')).not.toContain('ATTACKER-POISON-MARKER')
        host2.dispose()

        // 3. Pre-created $TMPDIR/dsh-secret-manager-mask/HIDDEN-BY-DSH.txt as symlink to canary.txt
        fs.chmodSync(predictableDir, 0o700)
        try { fs.chmodSync(predictableNote, 0o600) } catch { /* ignore */ }
        fs.unlinkSync(predictableNote)
        if (trySymlinkSync(canaryPath, predictableNote)) {
          const host3 = createMockHost()
          installSandboxAndSecretGuard(host3.ctx as never, { maskCredentialFiles: true })
          const confined3 = await host3.sandboxService.confine(bwrapCmd)
          const argv3 = confined3.argv ?? []
          const bindIdx3 = argv3.indexOf(awsCreds)
          expect(bindIdx3).toBeGreaterThan(1)
          expect(fs.readFileSync(canaryPath, 'utf8')).toBe('CANARY-INTACT')
          host3.dispose()
        }
      })
    } finally {
      try { fs.chmodSync(predictableDir, 0o700) } catch { /* ignore */ }
      try { fs.chmodSync(predictableNote, 0o600) } catch { /* ignore */ }
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('falls back to a private directory under ~/.dsh when TMPDIR is read-only and cleans up on dispose', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-guard-ro-tmp-'))
    const roTmp = path.join(root, 'ro-tmp')
    const isolatedHome = path.join(root, 'home')
    const awsCreds = path.join(isolatedHome, '.aws', 'credentials')
    fs.mkdirSync(roTmp, { mode: 0o500 })
    fs.mkdirSync(path.dirname(awsCreds), { recursive: true })
    fs.writeFileSync(awsCreds, 'secret', 'utf8')

    try {
      await withEnv({ TMPDIR: roTmp, HOME: isolatedHome, DSH_HOME: undefined, XDG_RUNTIME_DIR: undefined }, async () => {
        const host = createMockHost()
        installSandboxAndSecretGuard(host.ctx as never, { maskCredentialFiles: true })
        const confined = await host.sandboxService.confine({
          argv: ['bwrap', '--ro-bind', '/', '/', '--', 'bash', '-lc', 'ls'],
        })
        const argv = confined.argv ?? []
        const bindIdx = argv.indexOf(awsCreds)
        expect(bindIdx).toBeGreaterThan(1)
        const notePath = argv[bindIdx - 1]
        const maskDir = path.dirname(notePath)
        expect(path.dirname(maskDir)).toBe(path.join(isolatedHome, '.dsh'))
        expect(fs.readFileSync(notePath, 'utf8')).toBe(HIDDEN_NOTE_CONTENT)
        host.dispose()
        expect(fs.existsSync(maskDir)).toBe(false)
        expect(fs.existsSync(path.join(isolatedHome, '.dsh'))).toBe(true)
      })
    } finally {
      try { fs.chmodSync(roTmp, 0o700) } catch { /* ignore */ }
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('enforces private directory and note file invariants in verifyHiddenNoteFile', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-guard-verify-'))
    const created = createPrivateHiddenNoteFile()
    try {
      expect(fs.readFileSync(created.notePath, 'utf8')).toBe(HIDDEN_NOTE_CONTENT)
      expect(() => verifyHiddenNoteFile(created.notePath)).not.toThrow()

      if (process.platform !== 'win32') {
        // Symlinked directory must be rejected
        const realTarget = path.join(root, 'real-dir')
        const symlinkDir = path.join(root, 'symlink-dir')
        fs.mkdirSync(realTarget, { mode: 0o700 })
        fs.writeFileSync(path.join(realTarget, HIDDEN_NOTE_FILENAME), HIDDEN_NOTE_CONTENT, { mode: 0o400 })
        if (trySymlinkSync(realTarget, symlinkDir)) {
          expect(() => verifyHiddenNoteFile(path.join(symlinkDir, HIDDEN_NOTE_FILENAME))).toThrow(/not a regular directory/)
        }

        // World-writable directory must be rejected
        const wideDir = path.join(root, 'wide-dir')
        fs.mkdirSync(wideDir)
        fs.chmodSync(wideDir, 0o777)
        fs.writeFileSync(path.join(wideDir, HIDDEN_NOTE_FILENAME), HIDDEN_NOTE_CONTENT, { mode: 0o400 })
        expect(() => verifyHiddenNoteFile(path.join(wideDir, HIDDEN_NOTE_FILENAME))).toThrow(/group- or world-writable/)
      }
    } finally {
      try { fs.chmodSync(created.notePath, 0o600) } catch { /* ignore */ }
      fs.rmSync(created.ownedDir, { recursive: true, force: true })
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('fails closed for bwrap when mask file is missing or tampered, and skips verification when no targets exist', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-guard-fail-closed-'))
    const targets = [{ group: 'cloud' as const, path: path.join(root, 'creds'), kind: 'file' as const }]
    fs.writeFileSync(targets[0].path, 'secret', 'utf8')
    const bwrapArgv = ['bwrap', '--ro-bind', '/', '/', '--', 'bash', '-lc', 'ls']

    try {
      // No existing targets: skips mask verification and returns original argv unchanged
      const absentTargets = [{ group: 'npm' as const, path: path.join(root, 'does-not-exist.npmrc'), kind: 'file' as const }]
      expect(maskSandboxArgv(bwrapArgv, absentTargets, '')).toEqual(bwrapArgv)

      // Missing note file with an existing target throws instead of returning unmasked argv
      expect(() => maskSandboxArgv(bwrapArgv, targets, path.join(root, 'missing', HIDDEN_NOTE_FILENAME))).toThrow()

      // Even with a custom existsSync callback, maskSandboxArgv still enforces verifyHiddenNoteFile
      const privDir = path.join(root, 'priv')
      fs.mkdirSync(privDir, { mode: 0o700 })
      const tamperedNote = path.join(privDir, HIDDEN_NOTE_FILENAME)
      fs.writeFileSync(tamperedNote, 'TAMPERED', { mode: 0o400 })
      expect(() => maskSandboxArgv(bwrapArgv, targets, tamperedNote)).toThrow(/contents do not match/)
      expect(() => maskSandboxArgv(bwrapArgv, targets, tamperedNote, () => true)).toThrow(/contents do not match/)

      // Symlinked note file throws when symlinks are supported
      const symlinkNote = path.join(privDir, 'link-note.txt')
      const realNote = path.join(privDir, 'real-note.txt')
      fs.writeFileSync(realNote, HIDDEN_NOTE_CONTENT, { mode: 0o400 })
      if (trySymlinkSync(realNote, symlinkNote)) {
        expect(() => maskSandboxArgv(bwrapArgv, targets, symlinkNote)).toThrow(/not a regular file/)
      }

      // When all candidate mask roots are read-only, bwrap confine rejects if a target exists,
      // passes through if no target exists, and keeps macOS Seatbelt working
      if (process.platform !== 'win32' && process.getuid?.() !== 0) {
        const roTmp = path.join(root, 'ro-tmp')
        const roHome = path.join(root, 'ro-home')
        fs.mkdirSync(roTmp, { mode: 0o500 })
        fs.mkdirSync(roHome, { mode: 0o500 })
        try {
          await withEnv({ TMPDIR: roTmp, HOME: roHome, DSH_HOME: undefined, XDG_RUNTIME_DIR: undefined }, async () => {
            const emptyHost = createMockHost()
            installSandboxAndSecretGuard(emptyHost.ctx as never, { maskCredentialFiles: true, maskGroups: ['npm'] })
            const passthrough = await emptyHost.sandboxService.confine({ argv: bwrapArgv })
            expect(passthrough.argv).toEqual(bwrapArgv)
            emptyHost.dispose()

            const host = createMockHost()
            installSandboxAndSecretGuard(host.ctx as never, {
              maskCredentialFiles: true,
              extraMaskedPaths: [targets[0].path],
            })
            await expect(host.sandboxService.confine({ argv: bwrapArgv })).rejects.toThrow()

            // macOS Seatbelt sandbox-exec still works even without a bwrap mask file
            const seatbelt = await host.sandboxService.confine({
              argv: ['sandbox-exec', '-p', '(version 1)\n(allow default)', 'bash', '-lc', 'ls'],
            })
            expect(seatbelt.argv?.[2]).toContain('(deny file-read*')
            host.dispose()
          })
        } finally {
          try { fs.chmodSync(roTmp, 0o700) } catch { /* ignore */ }
          try { fs.chmodSync(roHome, 0o700) } catch { /* ignore */ }
        }
      }
    } finally {
      try { fs.chmodSync(path.join(root, 'priv', HIDDEN_NOTE_FILENAME), 0o600) } catch { /* ignore */ }
      try { fs.chmodSync(path.join(root, 'priv', 'real-note.txt'), 0o600) } catch { /* ignore */ }
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('self-heals when the private mask directory is externally deleted (ENOENT) but fails closed on tampering', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-guard-heal-'))
    const isolatedTmp = path.join(root, 'tmp')
    const isolatedHome = path.join(root, 'home')
    const awsCreds = path.join(isolatedHome, '.aws', 'credentials')
    fs.mkdirSync(isolatedTmp, { recursive: true })
    fs.mkdirSync(path.dirname(awsCreds), { recursive: true })
    fs.writeFileSync(awsCreds, 'secret', 'utf8')
    const bwrapCmd = { argv: ['bwrap', '--ro-bind', '/', '/', '--', 'bash', '-lc', 'ls'] }

    try {
      await withEnv({
        TMPDIR: isolatedTmp,
        TMP: isolatedTmp,
        TEMP: isolatedTmp,
        HOME: isolatedHome,
        USERPROFILE: isolatedHome,
        DSH_HOME: undefined,
        XDG_RUNTIME_DIR: undefined,
      }, async () => {
        const host = createMockHost()
        installSandboxAndSecretGuard(host.ctx as never, { maskCredentialFiles: true })

        const first = await host.sandboxService.confine(bwrapCmd)
        const firstIdx = (first.argv ?? []).indexOf(awsCreds)
        expect(firstIdx).toBeGreaterThan(1)
        const notePath1 = first.argv![firstIdx - 1]
        const dir1 = path.dirname(notePath1)

        // Simulate external tmpfiles cleanup removing the private mask dir
        try { fs.chmodSync(notePath1, 0o600) } catch { /* ignore */ }
        fs.rmSync(dir1, { recursive: true, force: true })
        expect(fs.existsSync(dir1)).toBe(false)

        const healed = await host.sandboxService.confine(bwrapCmd)
        const healedIdx = (healed.argv ?? []).indexOf(awsCreds)
        expect(healedIdx).toBeGreaterThan(1)
        const notePath2 = healed.argv![healedIdx - 1]
        const dir2 = path.dirname(notePath2)
        expect(dir2).not.toBe(dir1)
        expect(fs.readFileSync(notePath2, 'utf8')).toBe(HIDDEN_NOTE_CONTENT)

        // Tampering with the note file must NOT auto-heal; it must fail closed
        fs.chmodSync(notePath2, 0o600)
        fs.writeFileSync(notePath2, 'TAMPERED-CONTENT', 'utf8')
        fs.chmodSync(notePath2, 0o400)
        await expect(host.sandboxService.confine(bwrapCmd)).rejects.toThrow(/contents do not match/)

        host.dispose()
        expect(fs.existsSync(dir2)).toBe(false)
      })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('defers private mask directory cleanup until an in-flight confine call completes during dispose', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-guard-inflight-'))
    const isolatedTmp = path.join(root, 'tmp')
    const isolatedHome = path.join(root, 'home')
    const awsCreds = path.join(isolatedHome, '.aws', 'credentials')
    fs.mkdirSync(isolatedTmp, { recursive: true })
    fs.mkdirSync(path.dirname(awsCreds), { recursive: true })
    fs.writeFileSync(awsCreds, 'secret', 'utf8')
    const bwrapCmd = { argv: ['bwrap', '--ro-bind', '/', '/', '--', 'bash', '-lc', 'ls'] }

    let resolveOriginal!: (value: { argv?: string[] }) => void
    const originalConfine = () => new Promise<{ argv?: string[] }>(resolve => { resolveOriginal = resolve })
    const sharedSandbox = { confine: originalConfine }

    try {
      await withEnv({
        TMPDIR: isolatedTmp,
        TMP: isolatedTmp,
        TEMP: isolatedTmp,
        HOME: isolatedHome,
        USERPROFILE: isolatedHome,
        DSH_HOME: undefined,
        XDG_RUNTIME_DIR: undefined,
      }, async () => {
        const host = createMockHost(sharedSandbox)
        installSandboxAndSecretGuard(host.ctx as never, { maskCredentialFiles: true })

        const pending = host.sandboxService.confine(bwrapCmd)
        host.dispose()
        expect(host.sandboxService.confine).toBe(originalConfine)

        resolveOriginal(bwrapCmd)
        const confined = await pending
        const argv = confined.argv ?? []
        const bindIdx = argv.indexOf(awsCreds)
        expect(bindIdx).toBeGreaterThan(1)
        const maskDir = path.dirname(argv[bindIdx - 1])
        expect(fs.existsSync(maskDir)).toBe(false)
      })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('shares a single wrapper across multiple instances and becomes inert behind an outer decorator on unload', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-guard-multi-'))
    const isolatedTmp = path.join(root, 'tmp')
    const isolatedHome = path.join(root, 'home')
    const awsCreds = path.join(isolatedHome, '.aws', 'credentials')
    fs.mkdirSync(isolatedTmp, { recursive: true })
    fs.mkdirSync(path.dirname(awsCreds), { recursive: true })
    fs.writeFileSync(awsCreds, 'secret', 'utf8')
    const bwrapCmd = { argv: ['bwrap', '--ro-bind', '/', '/', '--', 'bash', '-lc', 'ls'] }

    try {
      await withEnv({
        TMPDIR: isolatedTmp,
        TMP: isolatedTmp,
        TEMP: isolatedTmp,
        HOME: isolatedHome,
        USERPROFILE: isolatedHome,
        DSH_HOME: undefined,
        XDG_RUNTIME_DIR: undefined,
      }, async () => {
        // 1. Two instances on the same sandbox share one wrapper and mask directory without duplicate binds
        const originalConfine = async (cmd: { argv?: string[] }) => cmd
        const sharedSandbox = { confine: originalConfine }
        const hostA = createMockHost(sharedSandbox)
        const hostB = createMockHost(sharedSandbox)
        installSandboxAndSecretGuard(hostA.ctx as never, { maskCredentialFiles: true })
        installSandboxAndSecretGuard(hostB.ctx as never, { maskCredentialFiles: true })

        const both = await sharedSandbox.confine(bwrapCmd)
        const bothMatches = (both.argv ?? []).filter(arg => arg === awsCreds)
        expect(bothMatches).toHaveLength(1)
        const sharedMaskDir = path.dirname(both.argv![both.argv!.indexOf(awsCreds) - 1])

        // Disposing A first keeps B working and preserves the shared mask dir
        hostA.dispose()
        expect(fs.existsSync(sharedMaskDir)).toBe(true)
        const afterA = await sharedSandbox.confine(bwrapCmd)
        expect((afterA.argv ?? []).filter(arg => arg === awsCreds)).toHaveLength(1)

        // Disposing B cleans up the shared mask dir and restores originalConfine
        hostB.dispose()
        expect(fs.existsSync(sharedMaskDir)).toBe(false)
        expect(sharedSandbox.confine).toBe(originalConfine)

        // 2. When an outer decorator retains our wrapper, unloading makes our wrapper inert
        const hostOuter = createMockHost(sharedSandbox)
        installSandboxAndSecretGuard(hostOuter.ctx as never, { maskCredentialFiles: true })
        const retained = sharedSandbox.confine
        const outerConfine = async (cmd: { argv?: string[] }) => retained(cmd)
        sharedSandbox.confine = outerConfine

        const activeResult = await sharedSandbox.confine(bwrapCmd)
        const outerMaskDir = path.dirname(activeResult.argv![activeResult.argv!.indexOf(awsCreds) - 1])
        hostOuter.dispose()
        expect(fs.existsSync(outerMaskDir)).toBe(false)
        expect(sharedSandbox.confine).toBe(outerConfine)

        const afterDispose = await sharedSandbox.confine(bwrapCmd)
        expect(afterDispose.argv).toEqual(bwrapCmd.argv)
      })
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('symlink ancestor canonicalization and Windows short-path resolution', () => {
  it('blocks non-existent single-level and nested files under a symlinked masked directory across file tools', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-guard-symlink-ancestors-'))
    const homeDir = path.join(root, 'home')
    const workspaceDir = path.join(root, 'workspace')
    const sshDir = path.join(homeDir, '.ssh')
    const symlinkToSsh = path.join(workspaceDir, 'ssh-link')
    const safeDir = path.join(workspaceDir, 'safe-real')
    const symlinkToSafe = path.join(workspaceDir, 'safe-link')
    fs.mkdirSync(sshDir, { recursive: true })
    fs.mkdirSync(safeDir, { recursive: true })

    try {
      if (!trySymlinkSync(sshDir, symlinkToSsh) || !trySymlinkSync(safeDir, symlinkToSafe)) {
        return
      }

      const targets = resolveMaskedTargets(
        resolveSandboxGuardConfig({ maskGroups: ['dsh', 'cloud', 'registry', 'git'] }),
        { homeDir, wslUsersRoot: '/nonexistent-wsl' },
      )
      const opts = { cwd: workspaceDir, homeDir }

      const singleLevel = path.join(symlinkToSsh, 'new_id_ed25519')
      const nestedMissing = path.join(symlinkToSsh, 'nested', 'deep', 'authorized_keys')

      for (const candidate of [singleLevel, nestedMissing]) {
        expect(findBlockedTargetForTool('write', { file_path: candidate }, targets, opts)?.group).toBe('git')
        expect(findBlockedTargetForTool('edit', { file_path: candidate }, targets, opts)?.group).toBe('git')
        expect(findBlockedTargetForTool('read', { file_path: candidate }, targets, opts)?.group).toBe('git')
        expect(findBlockedTargetForTool('open_sidebar', { path: candidate }, targets, opts)?.group).toBe('git')
        expect(findBlockedTargetForTool('grep', { path: candidate }, targets, opts)?.group).toBe('git')
      }

      // Symlink loop on a leaf inside a symlinked masked directory stays bounded and still blocks.
      const loopLeaf = path.join(sshDir, 'self-loop')
      if (trySymlinkSync(loopLeaf, loopLeaf)) {
        expect(findBlockedTargetForTool('read', { file_path: path.join(symlinkToSsh, 'self-loop') }, targets, opts)?.group).toBe('git')
      }

      // Negative test: non-existent files outside masked directories remain allowed.
      const safeSingle = path.join(workspaceDir, 'does-not-exist.txt')
      const safeNested = path.join(symlinkToSafe, 'missing', 'nested.txt')
      for (const allowed of [safeSingle, safeNested]) {
        expect(findBlockedTargetForTool('write', { file_path: allowed }, targets, opts)).toBeUndefined()
        expect(findBlockedTargetForTool('edit', { file_path: allowed }, targets, opts)).toBeUndefined()
        expect(findBlockedTargetForTool('read', { file_path: allowed }, targets, opts)).toBeUndefined()
        expect(findBlockedTargetForTool('open_sidebar', { path: allowed }, targets, opts)).toBeUndefined()
        expect(findBlockedTargetForTool('grep', { path: allowed }, targets, opts)).toBeUndefined()
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('resolves missing target files under symlinked parent folders in resolveMaskedTargets', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-guard-symlink-target-parent-'))
    const homeDir = path.join(root, 'home')
    const realAwsDir = path.join(root, 'real-aws-storage')
    const linkedAwsDir = path.join(homeDir, '.aws')
    fs.mkdirSync(homeDir, { recursive: true })
    fs.mkdirSync(realAwsDir, { recursive: true })

    try {
      if (!trySymlinkSync(realAwsDir, linkedAwsDir)) {
        return
      }

      // `.aws/credentials` does not exist yet, but its parent `.aws` is a symlink to `real-aws-storage`.
      const targets = resolveMaskedTargets(resolveSandboxGuardConfig({ maskGroups: ['cloud'] }), {
        homeDir,
        wslUsersRoot: '/nonexistent-wsl',
      })
      const canonicalRealAws = fs.realpathSync(realAwsDir)
      const canonicalMissingCreds = path.join(canonicalRealAws, 'credentials')

      expect(targets.map(entry => entry.path)).toContain(canonicalMissingCreds)
      expect(
        findBlockedTargetForTool('write', { file_path: canonicalMissingCreds }, targets, {
          cwd: root,
          homeDir,
        })?.group,
      ).toBe('cloud')
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('matches Windows 8.3 short paths and strips extended-length prefixes through realpathSync', () => {
    const longHome = path.resolve('/Users/LongUserName')
    const shortHome = path.resolve('/Users/LONGUS~1')
    const longAwsDir = path.join(longHome, '.aws')
    const shortAwsDir = path.join(shortHome, '.aws')
    const longSshDir = path.join(longHome, '.ssh')
    const shortSshDir = path.join(shortHome, '.ssh')

    // Simulate fs.realpathSync.native expanding Windows 8.3 short names (and returning \\?\ prefix)
    // while throwing ENOENT for missing leaf files.
    const nativeLikeRealpath = (p: string): string => {
      const normalized = path.resolve(p)
      if (normalized === shortAwsDir || normalized === longAwsDir) {
        return `\\\\?\\${longAwsDir}`
      }
      if (normalized === shortSshDir || normalized === longSshDir) {
        return `\\\\?\\${longSshDir}`
      }
      if (normalized === shortHome || normalized === longHome) {
        return `\\\\?\\${longHome}`
      }
      if (normalized === path.join(shortAwsDir, 'credentials') || normalized === path.join(longAwsDir, 'credentials')) {
        return `\\\\?\\${path.join(longAwsDir, 'credentials')}`
      }
      const err = new Error(`ENOENT: ${p}`) as NodeJS.ErrnoException
      err.code = 'ENOENT'
      throw err
    }

    const targets = resolveMaskedTargets(
      resolveSandboxGuardConfig({ maskGroups: ['cloud', 'git'] }),
      {
        homeDir: shortHome,
        platform: 'win32',
        wslUsersRoot: '/nonexistent-wsl',
        realpathSync: nativeLikeRealpath,
      },
    )

    // resolveMaskedTargets registers the expanded long path without the \\?\ prefix.
    expect(targets.map(entry => entry.path)).toContain(path.join(longAwsDir, 'credentials'))
    expect(targets.map(entry => entry.path)).toContain(longSshDir)

    const opts = {
      cwd: path.join(longHome, 'project'),
      homeDir: longHome,
      platform: 'win32' as const,
      realpathSync: nativeLikeRealpath,
    }

    // Existing file via 8.3 short path is blocked.
    expect(
      findBlockedTargetForTool('read', { file_path: path.join(shortAwsDir, 'credentials') }, targets, opts)?.group,
    ).toBe('cloud')

    // Non-existent nested file under 8.3 short path ancestor is blocked via ancestor walk.
    expect(
      findBlockedTargetForTool('write', { file_path: path.join(shortSshDir, 'sub', 'id_rsa') }, targets, opts)?.group,
    ).toBe('git')

    // Non-existent file outside masked directories via 8.3 short path remains allowed.
    expect(
      findBlockedTargetForTool('write', { file_path: path.join(shortHome, 'project', 'missing.ts') }, targets, opts),
    ).toBeUndefined()

    // Always-throwing realpathSync terminates cleanly at the filesystem root and falls back to lexical.
    const alwaysThrow = () => {
      throw new Error('EACCES')
    }
    expect(
      findBlockedTargetForTool(
        'read',
        { file_path: path.join(longAwsDir, 'credentials') },
        targets,
        { cwd: path.join(longHome, 'project'), homeDir: longHome, platform: 'win32', realpathSync: alwaysThrow },
      )?.group,
    ).toBe('cloud')
  })
})
