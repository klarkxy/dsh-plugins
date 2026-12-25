// Cross-platform wrapper to run tsdown with a 4 GB V8 heap limit
// without POSIX-only inline env syntax or hardcoded hoisted paths.
import { spawnSync } from 'node:child_process'

const heapFlag = '--max-old-space-size=4096'
const existing = process.env.NODE_OPTIONS?.trim() ?? ''
const nodeOptions = existing.includes('--max-old-space-size')
  ? existing
  : existing ? `${existing} ${heapFlag}` : heapFlag

const isWin = process.platform === 'win32'
const result = spawnSync(isWin ? 'tsdown.cmd' : 'tsdown', process.argv.slice(2), {
  stdio: 'inherit',
  shell: isWin,
  env: { ...process.env, NODE_OPTIONS: nodeOptions },
})
if (result.error) throw result.error
process.exit(result.status ?? 1)
