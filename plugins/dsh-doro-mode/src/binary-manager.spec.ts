import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  installDoroFromGithubReleases,
  loadDoroConfig,
  parseSha256Sums,
  platformAssetName,
  probeDoroBinary,
  resolveDoroPaths,
  saveDoroConfig,
} from './binary-manager.ts'
import { DEFAULT_DORO_CONFIG, normalizeDoroConfig, validateDoroConfigPatch } from './contracts.ts'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('contracts and config persistence', () => {
  it('normalizes defaults and validates patches', () => {
    expect(normalizeDoroConfig(null)).toEqual(DEFAULT_DORO_CONFIG)
    expect(normalizeDoroConfig({ preset: 'invalid', timeoutMs: -10 })).toEqual(DEFAULT_DORO_CONFIG)

    const valid = validateDoroConfigPatch({ preset: 'coding', confineWorkdir: 'always', timeoutMs: 30000 })
    expect(valid).toEqual({ ok: true, value: { preset: 'coding', confineWorkdir: 'always', timeoutMs: 30000 } })

    const invalid = validateDoroConfigPatch({ preset: 'bogus' })
    expect(invalid.ok).toBe(false)

    // #8: Fractional numbers must be rejected rather than truncated to 0 (which disables timeout/idle archive).
    expect(validateDoroConfigPatch({ timeoutMs: 0.5 }).ok).toBe(false)
    expect(validateDoroConfigPatch({ idleTtlMs: 0.5 }).ok).toBe(false)
    expect(validateDoroConfigPatch({ maxResultBytes: 1024.5 }).ok).toBe(false)
    expect(validateDoroConfigPatch({ maxLogBytes: 2048.9 }).ok).toBe(false)
    expect(normalizeDoroConfig({ timeoutMs: 0.5, idleTtlMs: 0.5 })).toEqual(DEFAULT_DORO_CONFIG)
  })

  it('saves and reloads config atomically', () => {
    const root = makeTempDir('doro-cfg-')
    const paths = resolveDoroPaths({ profileDir: root })
    expect(loadDoroConfig(paths.configFile)).toEqual(DEFAULT_DORO_CONFIG)

    saveDoroConfig(paths.configFile, {
      ...DEFAULT_DORO_CONFIG,
      preset: 'readonly',
      timeoutMs: 45_000,
      archiveEnabled: false,
    })
    const loaded = loadDoroConfig(paths.configFile)
    expect(loaded.preset).toBe('readonly')
    expect(loaded.timeoutMs).toBe(45_000)
    expect(loaded.archiveEnabled).toBe(false)
  })
})

describe('platformAssetName & parseSha256Sums', () => {
  it('maps supported release targets and returns null for unsupported ones', () => {
    expect(platformAssetName('win32', 'x64')).toBe('doro-windows-amd64.exe')
    expect(platformAssetName('win32', 'arm64')).toBe('doro-windows-arm64.exe')
    expect(platformAssetName('darwin', 'arm64')).toBe('doro-darwin-arm64')
    expect(platformAssetName('darwin', 'x64')).toBe('doro-darwin-amd64')
    expect(platformAssetName('linux', 'x64')).toBe('doro-linux-amd64')
    expect(platformAssetName('linux', 'arm64')).toBe('doro-linux-arm64')
    expect(platformAssetName('freebsd', 'x64')).toBeNull()
  })

  it('parses standard sha256sum output including binary asterisk markers', () => {
    const hashA = 'a'.repeat(64)
    const hashB = 'B'.repeat(64)
    const parsed = parseSha256Sums(`# comment\n${hashA}  doro-linux-amd64\r\n${hashB} *doro-windows-amd64.exe\nmalformed line\n`)
    expect(parsed.get('doro-linux-amd64')).toBe(hashA)
    expect(parsed.get('doro-windows-amd64.exe')).toBe('b'.repeat(64))
    expect(parsed.size).toBe(2)
  })
})

describe('probeDoroBinary', () => {
  it('prefers explicit configured path and fails loudly when missing', async () => {
    const root = makeTempDir('doro-probe-')
    const paths = resolveDoroPaths({ profileDir: root, platform: 'win32' })
    const fakeBin = join(root, 'custom-doro.exe')
    writeFileSync(fakeBin, 'stub')

    const found = await probeDoroBinary(
      { ...DEFAULT_DORO_CONFIG, binaryPath: fakeBin },
      { paths, platform: 'win32', arch: 'x64', env: {}, homeDir: root, versionProbe: async () => 'doro v0.1.0' },
    )
    expect(found.found).toBe(true)
    expect(found.source).toBe('configured')
    expect(found.version).toBe('doro v0.1.0')

    const missing = await probeDoroBinary(
      { ...DEFAULT_DORO_CONFIG, binaryPath: join(root, 'nope.exe') },
      { paths, platform: 'win32', arch: 'x64', env: {}, homeDir: root, versionProbe: async () => 'doro v0.1.0' },
    )
    expect(missing.found).toBe(false)
    expect(missing.source).toBe('configured')

    // #1: Non-doro executable (e.g. node returning v24.x.x) must be rejected.
    const nonDoro = await probeDoroBinary(
      { ...DEFAULT_DORO_CONFIG, binaryPath: fakeBin },
      { paths, platform: 'win32', arch: 'x64', env: {}, homeDir: root, versionProbe: async () => 'v24.13.3' },
    )
    expect(nonDoro.found).toBe(false)
    expect(nonDoro.error).toMatch(/not a supported doro binary/i)
  })

  it('skips non-doro candidates on PATH and continues auto-detection to managed binary', async () => {
    const root = makeTempDir('doro-probe-skip-')
    const fakePathDir = join(root, 'path-bin')
    mkdirSync(fakePathDir, { recursive: true })
    const impostor = join(fakePathDir, 'doro.exe')
    writeFileSync(impostor, 'not-doro')
    const paths = resolveDoroPaths({ profileDir: root, platform: 'win32' })
    mkdirSync(paths.binDir, { recursive: true })
    writeFileSync(paths.managedBinaryPath, 'real-doro')

    const hit = await probeDoroBinary(DEFAULT_DORO_CONFIG, {
      paths,
      platform: 'win32',
      arch: 'x64',
      env: { PATH: fakePathDir },
      homeDir: root,
      versionProbe: async (bin) => bin === impostor ? 'v24.13.3' : 'doro v0.1.0',
    })
    expect(hit.found).toBe(true)
    expect(hit.source).toBe('managed')
    expect(hit.binaryPath).toBe(paths.managedBinaryPath)
  })

  it('falls back from PATH to ~/.local/bin to managed directory', async () => {
    const root = makeTempDir('doro-probe-order-')
    const paths = resolveDoroPaths({ profileDir: root, platform: 'win32' })
    mkdirSync(paths.binDir, { recursive: true })
    writeFileSync(paths.managedBinaryPath, 'managed')

    const fromManaged = await probeDoroBinary(DEFAULT_DORO_CONFIG, {
      paths,
      platform: 'win32',
      arch: 'x64',
      env: { PATH: '' },
      homeDir: root,
      versionProbe: async () => 'doro v0.1.0-managed',
    })
    expect(fromManaged.found).toBe(true)
    expect(fromManaged.source).toBe('managed')

    const localBin = join(root, '.local', 'bin')
    mkdirSync(localBin, { recursive: true })
    writeFileSync(join(localBin, 'doro.exe'), 'local')
    const fromLocal = await probeDoroBinary(DEFAULT_DORO_CONFIG, {
      paths,
      platform: 'win32',
      arch: 'x64',
      env: { PATH: '' },
      homeDir: root,
      versionProbe: async () => 'doro v0.1.0-local',
    })
    expect(fromLocal.source).toBe('local-bin')
  })
})

describe('installDoroFromGithubReleases', () => {
  it('downloads, verifies SHA-256, probes version, and installs atomically (with prerelease fallback)', async () => {
    const root = makeTempDir('doro-install-')
    const paths = resolveDoroPaths({ profileDir: root, platform: 'linux' })
    const binaryBytes = Buffer.from('#!/bin/sh\necho doro v0.1.0-rc.1\n')
    const expectedSha = createHash('sha256').update(binaryBytes).digest('hex')

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) {
        return new Response('Not Found', { status: 404 })
      }
      if (url.includes('/releases?per_page=20')) {
        return new Response(JSON.stringify([
          { tag_name: 'mode/v0.1.0', draft: false, assets: [] },
          {
            tag_name: 'v0.1.0-rc.1',
            draft: false,
            prerelease: true,
            assets: [
              { name: 'doro-linux-amd64', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.1.0-rc.1/doro-linux-amd64' },
              { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.1.0-rc.1/SHA256SUMS.txt' },
            ],
          },
        ]), { status: 200 })
      }
      if (url.endsWith('/SHA256SUMS.txt')) {
        return new Response(`${expectedSha}  doro-linux-amd64\n`, { status: 200 })
      }
      if (url.endsWith('/doro-linux-amd64')) {
        return new Response(binaryBytes, { status: 200 })
      }
      return new Response('unexpected', { status: 500 })
    }

    const result = await installDoroFromGithubReleases({
      paths,
      platform: 'linux',
      arch: 'x64',
      fetchImpl: mockFetch,
      versionProbe: async () => 'doro v0.1.0-rc.1 (linux/amd64)',
    })

    expect(result.tag).toBe('v0.1.0-rc.1')
    expect(result.sha256).toBe(expectedSha)
    expect(result.binaryPath).toBe(paths.managedBinaryPath)
    expect(existsSync(paths.managedBinaryPath)).toBe(true)
  })

  it('rejects SHA-256 mismatch without leaving target binary on disk', async () => {
    const root = makeTempDir('doro-bad-sha-')
    const paths = resolveDoroPaths({ profileDir: root, platform: 'linux' })

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) {
        return new Response(JSON.stringify({
          tag_name: 'v0.1.0',
          draft: false,
          assets: [
            { name: 'doro-linux-amd64', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.1.0/doro-linux-amd64' },
            { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.1.0/SHA256SUMS.txt' },
          ],
        }), { status: 200 })
      }
      if (url.endsWith('/SHA256SUMS.txt')) {
        return new Response(`${'0'.repeat(64)}  doro-linux-amd64\n`, { status: 200 })
      }
      return new Response(Buffer.from('corrupted-bytes'), { status: 200 })
    }

    await expect(installDoroFromGithubReleases({
      paths,
      platform: 'linux',
      arch: 'x64',
      fetchImpl: mockFetch,
      versionProbe: async () => 'doro v0.1.0',
    })).rejects.toThrow(/SHA-256 verification failed/)

    expect(existsSync(paths.managedBinaryPath)).toBe(false)
  })

  it('refuses redirects to untrusted hosts', async () => {
    const root = makeTempDir('doro-bad-host-')
    const paths = resolveDoroPaths({ profileDir: root, platform: 'linux' })

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) {
        return new Response(JSON.stringify({
          tag_name: 'v0.1.0',
          draft: false,
          assets: [
            { name: 'doro-linux-amd64', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.1.0/doro-linux-amd64' },
            { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.1.0/SHA256SUMS.txt' },
          ],
        }), { status: 200 })
      }
      return new Response('', { status: 302, headers: { location: 'https://evil.example/payload' } })
    }

    await expect(installDoroFromGithubReleases({
      paths,
      platform: 'linux',
      arch: 'x64',
      fetchImpl: mockFetch,
    })).rejects.toThrow(/untrusted host/)
  })

  it('cancels unconsumed response bodies on redirects and early rejections', async () => {
    const root = makeTempDir('doro-cancel-body-')
    const paths = resolveDoroPaths({ profileDir: root, platform: 'linux' })
    const cancelled: string[] = []
    const makeTrackedResponse = (tag: string, status: number, headers: Record<string, string>) => {
      const stream = new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])) },
        cancel() { cancelled.push(tag) },
      })
      return new Response(stream, { status, headers })
    }

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) {
        return makeTrackedResponse('latest-404', 404, {})
      }
      if (url.includes('/releases?per_page=20')) {
        return new Response(JSON.stringify([{
          tag_name: 'v0.1.0',
          draft: false,
          assets: [
            { name: 'doro-linux-amd64', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.1.0/doro-linux-amd64' },
            { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.1.0/SHA256SUMS.txt' },
          ],
        }]), { status: 200 })
      }
      if (url.endsWith('/SHA256SUMS.txt')) {
        return makeTrackedResponse('sums-302', 302, { location: 'https://objects.githubusercontent.com/sums' })
      }
      if (url === 'https://objects.githubusercontent.com/sums') {
        return makeTrackedResponse('sums-oversize', 200, { 'content-length': String(999 * 1024 * 1024) })
      }
      return new Response('unexpected', { status: 500 })
    }

    await expect(installDoroFromGithubReleases({
      paths,
      platform: 'linux',
      arch: 'x64',
      fetchImpl: mockFetch,
    })).rejects.toThrow(/exceeds limit/)

    expect(cancelled).toEqual(['latest-404', 'sums-302', 'sums-oversize'])
  })

  it('does not replace managed binary when install signal aborts during versionProbe', async () => {
    const root = makeTempDir('doro-abort-probe-')
    const paths = resolveDoroPaths({ profileDir: root, platform: 'linux' })
    mkdirSync(paths.binDir, { recursive: true })
    writeFileSync(paths.managedBinaryPath, 'original-binary')
    const binaryBytes = Buffer.from('new-binary-bytes')
    const expectedSha = createHash('sha256').update(binaryBytes).digest('hex')
    const ac = new AbortController()

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.endsWith('/releases/latest')) {
        return new Response(JSON.stringify({
          tag_name: 'v0.2.0',
          draft: false,
          assets: [
            { name: 'doro-linux-amd64', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.2.0/doro-linux-amd64' },
            { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/klarkxy/doro/releases/download/v0.2.0/SHA256SUMS.txt' },
          ],
        }), { status: 200 })
      }
      if (url.endsWith('/SHA256SUMS.txt')) {
        return new Response(`${expectedSha}  doro-linux-amd64\n`, { status: 200 })
      }
      return new Response(binaryBytes, { status: 200 })
    }

    await expect(installDoroFromGithubReleases({
      paths,
      platform: 'linux',
      arch: 'x64',
      fetchImpl: mockFetch,
      signal: ac.signal,
      versionProbe: async () => {
        ac.abort(new Error('client disconnected'))
        return 'doro v0.2.0'
      },
    })).rejects.toThrow(/client disconnected|aborted/i)

    const { readFileSync } = await import('node:fs')
    expect(readFileSync(paths.managedBinaryPath, 'utf8')).toBe('original-binary')
  })
})
