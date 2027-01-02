import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ReasoningEffortLevel, SupportedModality } from '../protocol.js'

export const MODELS_DEV_API_URL = 'https://models.dev/api.json'
export const MODELS_DEV_TTL_MS = 24 * 60 * 60 * 1000

export interface ModelsDevRawModel {
  id?: string
  name?: string
  attachment?: boolean
  reasoning?: boolean
  tool_call?: boolean
  reasoning_options?: {
    supported?: boolean
    effort?: string[]
  }
  limit?: {
    context?: number
    input?: number
    output?: number
  }
  modalities?: {
    input?: string[]
    output?: string[]
  }
}

export interface ModelsDevResolvedEntry {
  matchedId: string
  providerId: string
  displayName?: string
  contextWindow?: number
  maxOutputTokens?: number
  inputModalities?: SupportedModality[]
  toolCall?: boolean
  reasoning?: boolean
  reasoningEfforts?: ReasoningEffortLevel[]
}

export interface NormalizedModelLookupResult {
  candidates: string[]
  inferredReasoningFromSuffix: boolean
  entry?: ModelsDevResolvedEntry
}

const PREFERRED_LAB_PROVIDERS = [
  'openai',
  'anthropic',
  'google',
  'deepseek',
  'xai',
  'alibaba',
  'moonshotai',
  'zhipuai',
  'minimax',
  'bytedance',
  'mistral',
  'meta',
]

const VALID_EFFORTS = new Set<ReasoningEffortLevel>([
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
])

/**
 * Generate ordered normalization candidates for a gateway model name:
 * 1. Exact raw name (trimmed, lowercased for lookup)
 * 2. Strip channel/bracket/vendor prefixes (`openai/`, `anthropic/`, `[官转]`, `【满血】`, `(逆向)`)
 * 3. Strip date suffixes (`-20250514`, `-2025-05-14`, `@20250514`)
 * 4. Strip mode/tier suffixes (`-thinking`, `-nothinking`, `-high`, `:free`, `-latest`, etc.)
 */
export function buildModelNormalizationCandidates(rawModelName: string): {
  candidates: string[]
  inferredReasoningFromSuffix: boolean
} {
  const seen = new Set<string>()
  const push = (val: string) => {
    const clean = val.trim().toLowerCase()
    if (clean) seen.add(clean)
  }

  const trimmed = rawModelName.trim()
  const lower = trimmed.toLowerCase()
  const inferredReasoningFromSuffix = /(?:^|[-:_])thinking(?:$|[-:_])/i.test(lower) &&
    !/(?:no|non)[-_]?thinking/i.test(lower)

  push(lower)

  // Step 1: Strip leading bracket tags (`[官转]`, `【低价】`, `(VIP)`) and vendor prefixes (`openai/`)
  let noPrefix = lower
    .replace(/^(?:\[[^\]]+\]|【[^】]+】|\([^)]+\))+\s*/g, '')
    .replace(/^[a-z0-9_-]+\//, '')
    .trim()
  push(noPrefix)

  // If nested slash remains (`publishers/google/models/gemini-2.5-pro`), also take last segment
  if (noPrefix.includes('/')) {
    const tail = noPrefix.split('/').pop()!
    push(tail)
    noPrefix = tail
  }

  // Step 2: Strip date suffixes (`-20250514`, `-2025-05-14`, `@20250514`, `-0514`)
  const stripDate = (s: string) =>
    s
      .replace(/[@-]\d{4}-\d{2}-\d{2}$/, '')
      .replace(/[@-]20\d{6}$/, '')
      .replace(/-\d{4}$/, '')

  const noDate = stripDate(noPrefix)
  push(noDate)

  // Step 3: Strip mode/reasoning/tier suffixes iteratively (`:free`, `-thinking`, `-high`, `-nothinking`, `-latest`)
  const modeSuffixPattern =
    /(?::(?:free|thinking|exacto|beta|nitro)|-(?:thinking|nothinking|non-thinking|reasoning|minimal|low|medium|high|xhigh|max|free|latest|preview|exp))$/i

  let cursor = noDate
  for (let i = 0; i < 3; i++) {
    const next = stripDate(cursor.replace(modeSuffixPattern, ''))
    if (next === cursor || !next) break
    push(next)
    cursor = next
  }

  // Also try stripping mode suffix first, then date suffix (e.g. `claude-sonnet-4-20250514-thinking`)
  let modeFirst = noPrefix
  for (let i = 0; i < 3; i++) {
    const next = modeFirst.replace(modeSuffixPattern, '')
    if (next === modeFirst || !next) break
    push(next)
    push(stripDate(next))
    modeFirst = next
  }

  return {
    candidates: [...seen],
    inferredReasoningFromSuffix,
  }
}

function mapModalities(rawInput?: string[], attachment?: boolean): SupportedModality[] | undefined {
  if (!Array.isArray(rawInput) && attachment === undefined) return undefined
  const modalities = new Set<SupportedModality>(['text'])
  if (Array.isArray(rawInput)) {
    for (const item of rawInput) {
      const lower = String(item).toLowerCase()
      if (lower === 'image' || lower.startsWith('image/')) {
        modalities.add('image')
      }
    }
  } else if (attachment === true) {
    modalities.add('image')
  }
  return [...modalities]
}

function mapReasoningEfforts(raw?: ModelsDevRawModel): ReasoningEffortLevel[] | undefined {
  const rawEfforts = raw?.reasoning_options?.effort
  if (!Array.isArray(rawEfforts) || rawEfforts.length === 0) return undefined
  const filtered = rawEfforts.filter((e): e is ReasoningEffortLevel =>
    VALID_EFFORTS.has(e as ReasoningEffortLevel),
  )
  return filtered.length > 0 ? filtered : undefined
}

export class ModelsDevCatalog {
  private readonly cachePath: string
  private readonly fetchImpl?: typeof fetch
  private readonly ttlMs: number
  private index = new Map<string, ModelsDevResolvedEntry>()
  private loadedAt = 0
  private inFlightRefresh?: {
    controller: AbortController
    waiters: Set<symbol>
    disk?: { data: Record<string, unknown>; fetchedAt: number }
    promise: Promise<void>
  }

  constructor(options: { dataDir: string; fetchImpl?: typeof fetch; ttlMs?: number }) {
    this.cachePath = join(options.dataDir, 'models-dev-cache.json')
    this.fetchImpl = options.fetchImpl
    this.ttlMs = options.ttlMs ?? MODELS_DEV_TTL_MS
  }

  /**
   * Load from a raw `models.dev/api.json` payload object directly (useful in unit tests and sync).
   */
  loadFromPayload(payload: Record<string, unknown>): void {
    const nextIndex = new Map<string, ModelsDevResolvedEntry>()
    const providerEntries = Object.entries(payload)

    // Sort providers so first-party labs win over third-party relays when indexing bare model IDs
    providerEntries.sort(([a], [b]) => {
      const rankA = PREFERRED_LAB_PROVIDERS.indexOf(a)
      const rankB = PREFERRED_LAB_PROVIDERS.indexOf(b)
      if (rankA !== -1 && rankB !== -1) return rankA - rankB
      if (rankA !== -1) return -1
      if (rankB !== -1) return 1
      return a.localeCompare(b)
    })

    for (const [providerId, providerObj] of providerEntries) {
      if (!providerObj || typeof providerObj !== 'object') continue
      const modelsMap = (providerObj as Record<string, unknown>).models
      if (!modelsMap || typeof modelsMap !== 'object') continue

      for (const [modelKey, rawModelVal] of Object.entries(modelsMap as Record<string, unknown>)) {
        if (!rawModelVal || typeof rawModelVal !== 'object') continue
        const raw = rawModelVal as ModelsDevRawModel
        const contextWindow =
          typeof raw.limit?.context === 'number' && raw.limit.context > 0
            ? raw.limit.context
            : undefined
        const maxOutputTokens =
          typeof raw.limit?.output === 'number' && raw.limit.output > 0
            ? raw.limit.output
            : undefined
        const resolved: ModelsDevResolvedEntry = {
          matchedId: modelKey,
          providerId,
          displayName: typeof raw.name === 'string' ? raw.name : undefined,
          contextWindow,
          maxOutputTokens,
          inputModalities: mapModalities(raw.modalities?.input, raw.attachment),
          toolCall: typeof raw.tool_call === 'boolean' ? raw.tool_call : undefined,
          reasoning:
            typeof raw.reasoning === 'boolean'
              ? raw.reasoning
              : raw.reasoning_options?.supported,
          reasoningEfforts: mapReasoningEfforts(raw),
        }

        const keysToRegister = [modelKey.toLowerCase()]
        if (modelKey.includes('/')) {
          keysToRegister.push(modelKey.split('/').pop()!.toLowerCase())
        }
        for (const key of keysToRegister) {
          if (!nextIndex.has(key)) {
            nextIndex.set(key, resolved)
          }
        }
      }
    }

    this.index = nextIndex
    this.loadedAt = Date.now()
  }

  private async readDiskCache(): Promise<{ data: Record<string, unknown>; fetchedAt: number } | undefined> {
    try {
      const rawText = await readFile(this.cachePath, 'utf8')
      const wrapped = JSON.parse(rawText) as {
        fetchedAt?: number
        data?: Record<string, unknown>
      }
      if (wrapped?.data && typeof wrapped.data === 'object') {
        return { data: wrapped.data, fetchedAt: typeof wrapped.fetchedAt === 'number' ? wrapped.fetchedAt : 0 }
      }
    } catch {
      // Cache absent or corrupted
    }
    return undefined
  }

  async loadCached(): Promise<void> {
    const disk = await this.readDiskCache()
    if (!disk) return
    this.loadFromPayload(disk.data)
    this.loadedAt = disk.fetchedAt
  }

  private applyDiskFallback(disk?: { data: Record<string, unknown>; fetchedAt: number }): void {
    if (disk && (this.index.size === 0 || this.loadedAt < disk.fetchedAt)) {
      this.loadFromPayload(disk.data)
      this.loadedAt = disk.fetchedAt
    }
  }

  async ensureFresh(signal?: AbortSignal): Promise<void> {
    const now = Date.now()
    if (this.index.size > 0 && now - this.loadedAt < this.ttlMs) {
      return
    }
    if (signal?.aborted) {
      return
    }

    let entry = this.inFlightRefresh
    if (!entry) {
      const controller = new AbortController()
      const waiters = new Set<symbol>()
      const created: NonNullable<ModelsDevCatalog['inFlightRefresh']> = {
        controller,
        waiters,
        promise: Promise.resolve(),
      }
      created.promise = this.runRefresh(created).finally(() => {
        if (this.inFlightRefresh === created) {
          this.inFlightRefresh = undefined
        }
      })
      this.inFlightRefresh = created
      entry = created
    }

    const waiter = Symbol('models-dev-waiter')
    entry.waiters.add(waiter)

    if (!signal) {
      try {
        await entry.promise
      } finally {
        entry.waiters.delete(waiter)
      }
      return
    }

    await new Promise<void>((resolve) => {
      let settled = false
      const cleanup = () => {
        entry.waiters.delete(waiter)
        signal.removeEventListener('abort', onAbort)
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        if (entry.waiters.size === 0) {
          if (this.inFlightRefresh === entry) {
            this.inFlightRefresh = undefined
          }
          entry.controller.abort(signal.reason)
        }
        this.applyDiskFallback(entry.disk)
        resolve()
      }
      signal.addEventListener('abort', onAbort, { once: true })
      void entry.promise.finally(() => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      })
    })
  }

  private async runRefresh(entry: NonNullable<ModelsDevCatalog['inFlightRefresh']>): Promise<void> {
    const now = Date.now()
    if (this.index.size > 0 && now - this.loadedAt < this.ttlMs) {
      return
    }

    // 1. Try disk cache first
    const disk = await this.readDiskCache()
    entry.disk = disk
    if (disk && now - disk.fetchedAt < this.ttlMs) {
      this.applyDiskFallback(disk)
      return
    }

    // 2. Refresh from https://models.dev/api.json; fall back to stale disk cache if offline
    try {
      const fetchFn = this.fetchImpl ?? globalThis.fetch
      const res = await fetchFn(MODELS_DEV_API_URL, {
        headers: { Accept: 'application/json' },
        signal: entry.controller.signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const freshData = (await res.json()) as Record<string, unknown>
      if (entry.controller.signal.aborted) return
      this.loadFromPayload(freshData)
      await this.writeDiskCache(freshData)
    } catch {
      this.applyDiskFallback(disk)
    }
  }

  private async writeDiskCache(data: Record<string, unknown>): Promise<void> {
    try {
      await mkdir(dirname(this.cachePath), { recursive: true })
      const tmp = `${this.cachePath}.${process.pid}.${Date.now()}.tmp`
      await writeFile(tmp, JSON.stringify({ fetchedAt: Date.now(), data }), 'utf8')
      await rename(tmp, this.cachePath)
    } catch {
      // Non-fatal cache write failure
    }
  }

  lookup(rawModelName: string): NormalizedModelLookupResult {
    const { candidates, inferredReasoningFromSuffix } =
      buildModelNormalizationCandidates(rawModelName)
    for (const candidate of candidates) {
      const hit = this.index.get(candidate)
      if (hit) {
        return {
          candidates,
          inferredReasoningFromSuffix,
          entry: hit,
        }
      }
    }
    return {
      candidates,
      inferredReasoningFromSuffix,
    }
  }
}
