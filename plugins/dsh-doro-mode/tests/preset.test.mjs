import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const normalizeEol = text => text.replace(/\r\n/g, '\n')
const patchUrl = new URL('../cordis.patch.yml', import.meta.url)
const pkgRoot = fileURLToPath(new URL('..', import.meta.url))
const patch = normalizeEol(readFileSync(patchUrl, 'utf8'))
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const contracts = readFileSync(new URL('../src/contracts.ts', import.meta.url), 'utf8')
const workspaceBaseline = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
).devDependencies

function tsString(source, name) {
  const match = new RegExp(`export const ${name} =\\s*(?:\\r?\\n\\s*)?'([^']*)'`).exec(source)
  assert.ok(match, `missing ${name}`)
  return match[1]
}

function roster(source) {
  const rows = []
  const pattern = /^[ ]{10,}- id: ([A-Za-z0-9-]+)\n[ ]{10,}name: (.+)$/gm
  for (const match of source.matchAll(pattern)) {
    rows.push([match[1], match[2].trim().replace(/^'|'$/g, '')])
  }
  return rows
}

test('bundle declaration inserts preset-doro and host doro-mode row cleanly', () => {
  assert.equal(patch.match(/^- insert:$/gm)?.length, 1)
  assert.doesNotMatch(patch, /^- (patch|remove):/m)
  assert.equal(patch.match(/name: '@deepseek-ai\/dsh-agent-preset'/g)?.length, 1)
  assert.equal(patch.match(/^ {4}- id: /gm)?.length, 2)
  assert.match(patch, /^ {4}- id: preset-doro\n/m)
  assert.match(patch, /^ {4}- id: doro-mode\n {6}name: '@klarkxy\/dsh-doro-mode'\n/m)
})

test('preset-doro metadata matches contracts.ts copy', () => {
  assert.match(patch, /\n {8}id: doro\n/)
  assert.match(patch, /\n {8}order: 3\.5\n/)
  assert.equal(patch.match(/\n {8}name: (.+)\n/)?.[1], tsString(contracts, 'PRESET_NAME_ZH'))
  assert.equal(patch.match(/\n {8}description: (.+)\n/)?.[1], tsString(contracts, 'PRESET_DESCRIPTION_ZH'))
})

test('preset-doro uses only host-registered persona variables', () => {
  const slots = new Set([...patch.matchAll(/\{\{[^}]+\}\}/g)].map(m => m[0]))
  assert.deepEqual([...slots].sort(), ['{{model}}'])
})

test('preset-doro mirrors the official ptc preset tool roster with tool-registry-doro', () => {
  const hostManifest = import.meta.resolve('@deepseek-ai/dsh-web-app/package.json')
  const ptcPatch = normalizeEol(readFileSync(new URL('./presets/ptc.patch.yml', hostManifest), 'utf8'))
  const ours = roster(patch)
  const expected = roster(ptcPatch).map(([id, name]) =>
    id === 'tool-registry-ptc' ? ['tool-registry-doro', '@klarkxy/dsh-doro-mode/registry'] : [id, name],
  )
  assert.deepEqual(ours, expected)
  assert.equal(JSON.parse(readFileSync(new URL(hostManifest), 'utf8')).version, manifest.devDependencies['@deepseek-ai/dsh'])
})

test('package manifest follows workspace conventions and includes required files', () => {
  assert.equal(manifest.name, '@klarkxy/dsh-doro-mode')
  assert.equal(manifest.engines.dsh, '>=0.4.0-rc.1')
  assert.equal(manifest.exports['./registry'].default, './lib/registry.js')
  assert.equal(manifest.exports['./client'].default, './lib/client.js')
  assert.equal(manifest.devDependencies['@deepseek-ai/cordis'], workspaceBaseline['@deepseek-ai/cordis'])
  assert.equal(manifest.devDependencies['@deepseek-ai/dsh'], workspaceBaseline['@deepseek-ai/dsh'])
  for (const name of ['icon.svg', 'cordis.patch.yml', 'README.md', 'README.en.md', 'NOTICE.md', 'LICENSE', 'locale/en.json', 'locale/zh.json']) {
    assert.ok(existsSync(`${pkgRoot}${name}`), `missing ${name}`)
  }
})
