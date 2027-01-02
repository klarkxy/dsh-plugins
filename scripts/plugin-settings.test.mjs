import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('../', import.meta.url))

// Every plugin's settings live on its own Plugins page, in the bundle detail
// page's Settings tab, through the host list slot `plugins.bundle.settings`.
// The host's Settings list keeps none of them: a `settings.section` page, a
// `settings.general.item` row, a `settings.models.footer` row and a
// `settings.section.icon` contribution from a plugin would all put plugin
// settings back into the global list.
const settingsListSeats = ['settings.section', 'settings.general.item', 'settings.models.footer', 'settings.section.icon']
const pluginPageSeat = 'plugins.bundle.settings'
const helper = 'registerPluginPageSettings'
const helperModule = '@klarkxy/dsh-plugin-kit/client-utils'

// The Plugins page also has form seats for a bundle's own Config schema and for
// a row's Config. Plugin settings do not belong there: those forms edit
// cordis.patch.yml values through the host, while a plugin's settings are its
// own stored preferences. The legacy dsh-editor seats stay retired as well.
const forbidden = /['"`](?:plugins\.(?:bundle|row)\.config|dsh-editor\.settings\.[\w-]+)['"`]/

// Per-file exemptions: registrations on a Plugins page form seat that are NOT
// settings. dsh-dev-index mounts DocumentationBrowser — a pure documentation
// iframe — under plugins.bundle.config only; it is not a settings entry, stays
// on the Plugins page, and must not be migrated or flagged. Only that one
// literal is exempted: plugins.row.config and dsh-editor seats still flag.
const exempted = new Map([
  ['plugins/dsh-dev-index/client.js', /['"`]plugins\.bundle\.config['"`]/g],
])

// A plugin whose own page carries a setting the host also shows in Settings →
// General may hide that one native row while the plugin is enabled: it
// registers the native cell id at a lower priority rendering nothing, so the
// host's entry stays on the ledger and renders again when the plugin unloads.
// The override may only shadow one native cell — never add a visible row.
const nativeCellOverrides = new Map([
  ['plugins/dsh-font/src/client.tsx', { seat: 'settings.general.item', id: 'font-size' }],
])

// The plugins that own settings. Each registers through the kit helper, which
// renders an entry only on its own bundle's page.
const settingsPlugins = [
  'dsh-acp-agents',
  'dsh-current-title',
  'dsh-doro-mode',
  'dsh-font',
  'dsh-model-hub',
  'dsh-newapi',
  'dsh-secret-manager',
  'dsh-session-manager',
  'dsh-sidebar-layout',
  'dsh-zhihu',
]

function* sources(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!['node_modules', 'lib', 'dist', 'test', 'tests', 'docs', '.npm-cache'].includes(entry.name)) yield* sources(join(directory, entry.name))
    } else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(?:spec|test)\./.test(entry.name)) {
      // Frozen public contracts may still export old names for external consumers.
      // Runtime/client implementations must not use those old settings seats.
      if (entry.name !== 'contracts.ts') yield join(directory, entry.name)
    }
  }
}

const read = path => readFileSync(path, 'utf8')

/** A seat registration: an injected wait for the seat or a register spec naming it. */
function registersSeat(source, seat) {
  const literal = seat.replaceAll('.', '\\.')
  return new RegExp(`slots\\.inject\\(\\s*['"\`]${literal}['"\`]`).test(source)
    || new RegExp(`slots\\.register\\(\\s*\\{[^}]*?['"\`]?name['"\`]?\\s*:\\s*['"\`]${literal}['"\`]`).test(source)
}

/** The list cells a source registers into one seat: id plus shadowing rank. */
function registeredCells(source, seat) {
  const cells = []
  const pattern = new RegExp(`slots\\.register\\(\\s*(\\{[^{}]*?['"\`]${seat.replaceAll('.', '\\.')}['"\`][^{}]*?\\})`, 'g')
  for (const match of source.matchAll(pattern)) {
    const literal = match[1]
    const id = /['"`]?id['"`]?\s*:\s*['"`]([^'"`]+)['"`]/.exec(literal)
    const priority = /['"`]?priority['"`]?\s*:\s*(-?\d+)/.exec(literal)
    cells.push({ id: id?.[1], priority: priority ? Number(priority[1]) : undefined })
  }
  return cells
}

test('plugin settings stay out of the host Settings list', () => {
  const violations = []
  for (const path of sources(join(root, 'plugins'))) {
    const rel = relative(root, path).replaceAll('\\', '/')
    const source = read(path)
    for (const seat of settingsListSeats) {
      if (!registersSeat(source, seat)) continue
      if (nativeCellOverrides.get(rel)?.seat === seat) continue
      violations.push(`${rel}: ${seat}`)
    }
  }
  assert.deepEqual(violations, [], 'A plugin never registers a settings.section page, a settings.general.item or settings.models.footer row, or a settings.section.icon: its settings live on its own Plugins page')
})

test('a native cell override shadows one native cell and keeps a plugin page for it', () => {
  const violations = []
  for (const [rel, override] of nativeCellOverrides) {
    const source = read(join(root, rel))
    // The override belongs to a plugin page: without one there would be no
    // place to configure the setting, and the native row would have to stay.
    if (!source.includes(helper)) {
      violations.push(`${rel}: no ${helper} entry (a native cell override moves a setting onto the plugin page)`)
    }
    const cells = registeredCells(source, override.seat)
    if (cells.length !== 1) {
      violations.push(`${rel}: ${cells.length} ${override.seat} cells (expected one shadow of the native cell ${override.id})`)
      continue
    }
    const cell = cells[0]
    if (cell.id !== override.id) {
      violations.push(`${rel}: ${override.seat} cell ${cell.id} (expected the native cell ${override.id})`)
    }
    // A shadow ranks below the native row, which keeps priority 0: the host's
    // entry stays the fallback whenever the plugin is gone.
    if (cell.priority === undefined || cell.priority >= 0) {
      violations.push(`${rel}: ${override.seat} cell priority ${cell.priority} (a shadow must rank below the native cell)`)
    }
  }
  assert.deepEqual(violations, [], 'A plugin that overrides a native cell shadows that one cell at a lower priority and keeps its own plugin page for the setting; it never adds a second visible row')
})

test('business settings never use a Config form seat', () => {
  const violations = []
  for (const path of sources(join(root, 'plugins'))) {
    const rel = relative(root, path).replaceAll('\\', '/')
    const exempt = exempted.get(rel)
    const lines = read(path).split('\n')
    lines.forEach((line, index) => {
      const stripped = exempt ? line.replace(exempt, '') : line
      if (forbidden.test(stripped)) violations.push(`${rel}:${index + 1}`)
    })
  }
  assert.deepEqual(violations, [], 'Plugin settings register the Plugins page settings seat; never plugins.bundle.config / plugins.row.config or a legacy dsh-editor.settings seat')
})

test('every plugin with settings registers through the kit helper, and the seat name stays in the kit', () => {
  const violations = []
  for (const name of settingsPlugins) {
    const files = [...sources(join(root, 'plugins', name))].map(read)
    if (!files.some(source => source.includes(helper) && source.includes(`'${helperModule}'`))) {
      violations.push(`plugins/${name}: no ${helper} import from ${helperModule}`)
    }
  }
  for (const path of sources(join(root, 'plugins'))) {
    const rel = relative(root, path).replaceAll('\\', '/')
    if (rel.startsWith('plugins/dsh-plugin-kit/')) continue
    if (new RegExp(`['"\`]${pluginPageSeat.replaceAll('.', '\\.')}['"\`]`).test(read(path))) {
      violations.push(`${rel}: spells out ${pluginPageSeat} (the kit helper owns the seat and the bundle check)`)
    }
  }
  assert.deepEqual(violations, [], 'Each plugin with settings calls registerPluginPageSettings from the kit; only the kit names the Plugins page settings seat')
})

test('the kit helper owns the plugin-page settings seat and touches no Settings list seat', () => {
  const helperSource = read(join(root, 'plugins/dsh-plugin-kit/src/client-utils.ts'))
  const violations = []
  if (!helperSource.includes(`export function ${helper}`)) violations.push('plugins/dsh-plugin-kit/src/client-utils.ts: the helper is missing')
  if (!helperSource.includes(`'${pluginPageSeat}'`)) violations.push('plugins/dsh-plugin-kit/src/client-utils.ts: the helper does not register the Plugins page settings seat')
  for (const seat of settingsListSeats) {
    if (registersSeat(helperSource, seat)) violations.push(`plugins/dsh-plugin-kit/src/client-utils.ts: ${seat}`)
  }
  assert.deepEqual(violations, [], 'plugin-kit owns the plugin-page settings registration, and it never registers into the host Settings list')
})
