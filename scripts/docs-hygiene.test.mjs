import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const pluginDirs = readdirSync(join(root, 'plugins'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && existsSync(join(root, 'plugins', entry.name, 'package.json')))
  .map(entry => entry.name)

const STALE_DOC_PATTERN = /(?:-rc\.|\b-alpha\.|预发布|已验证)/u
const MACHINE_LOCAL_PATH_PATTERN = /(?:[A-Za-z]:\\(?:Users|Reference)\\[^*\s]+|(?<!\/mnt\/[a-z])\/Users\/[A-Za-z0-9._-]+\/|\/home\/[A-Za-z0-9._-]+\/)/u

test('each plugin package maintains bilingual READMEs without stale wording or local paths', () => {
  for (const dir of pluginDirs) {
    const pkgPath = join(root, 'plugins', dir, 'package.json')
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    const files = new Set(pkg.files ?? [])

    for (const readme of ['README.md', 'README.en.md']) {
      const fullPath = join(root, 'plugins', dir, readme)
      assert.ok(existsSync(fullPath), `${pkg.name}: missing ${readme}`)
      if (readme === 'README.en.md') {
        assert.ok(
          files.has('README.en.md') || files.has('README*.md'),
          `${pkg.name}: package.json files must include README.en.md or README*.md`,
        )
      }
      const content = readFileSync(fullPath, 'utf8')
      assert.doesNotMatch(content, STALE_DOC_PATTERN, `${pkg.name}/${readme} contains stale prerelease/verification wording`)
      assert.doesNotMatch(content, MACHINE_LOCAL_PATH_PATTERN, `${pkg.name}/${readme} leaks a machine-local path`)
    }
  }
})

test('root READMEs and AGENTS.md stay free of stale prerelease wording and machine-local paths', () => {
  for (const rel of ['README.md', 'README.en.md', 'AGENTS.md']) {
    const content = readFileSync(join(root, rel), 'utf8')
    assert.doesNotMatch(content, MACHINE_LOCAL_PATH_PATTERN, `${rel} must not contain machine-local paths`)
    if (rel !== 'AGENTS.md') {
      assert.doesNotMatch(content, STALE_DOC_PATTERN, `${rel} contains stale prerelease/verification wording`)
    }
  }
})

test('subdir AGENTS.md files remain consolidated in root AGENTS.md', () => {
  assert.equal(existsSync(join(root, 'plugins', 'AGENTS.md')), false, 'plugins/AGENTS.md should stay consolidated in root AGENTS.md')
  assert.equal(existsSync(join(root, 'site', 'AGENTS.md')), false, 'site/AGENTS.md should stay consolidated in root AGENTS.md')
})
