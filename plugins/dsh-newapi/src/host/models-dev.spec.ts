import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ModelsDevCatalog, MODELS_DEV_TTL_MS } from './models-dev.js'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-newapi-models-dev-'))
  tempDirs.push(dir)
  return dir
}

function payloadFor(modelId: string, displayName: string): Record<string, unknown> {
  return {
    openai: {
      models: {
        [modelId]: {
          name: displayName,
          limit: { context: 128_000, output: 16_384 },
        },
      },
    },
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('ModelsDevCatalog.ensureFresh', () => {
  it('deduplicates concurrent refreshes into a single fetch and only aborts when the last waiter aborts', async () => {
    const dataDir = await makeTempDir()
    let fetchCalls = 0
    let underlyingAborted = false
    let resolveFetch!: (res: Response) => void

    const fetchImpl: typeof fetch = (_input, init) => {
      fetchCalls += 1
      return new Promise<Response>((resolve, reject) => {
        resolveFetch = resolve
        init?.signal?.addEventListener('abort', () => {
          underlyingAborted = true
          reject(new DOMException('Aborted', 'AbortError'))
        }, { once: true })
      })
    }

    const catalog = new ModelsDevCatalog({ dataDir, fetchImpl })
    const ctrlA = new AbortController()
    const ctrlB = new AbortController()

    const pA = catalog.ensureFresh(ctrlA.signal)
    const pB = catalog.ensureFresh(ctrlB.signal)

    await new Promise(resolve => setTimeout(resolve, 10))
    expect(fetchCalls).toBe(1)

    // Aborting caller A while caller B is still waiting must NOT abort the shared fetch
    ctrlA.abort()
    await pA
    expect(underlyingAborted).toBe(false)

    resolveFetch(new Response(JSON.stringify(payloadFor('gpt-5', 'Fresh GPT-5')), { status: 200 }))
    await pB
    expect(catalog.lookup('gpt-5').entry?.displayName).toBe('Fresh GPT-5')
  })

  it('aborts the underlying fetch when the sole caller aborts and prevents stale disk fallback from overwriting a newer refresh', async () => {
    const dataDir = await makeTempDir()
    const staleFetchedAt = Date.now() - MODELS_DEV_TTL_MS - 60_000
    await writeFile(
      join(dataDir, 'models-dev-cache.json'),
      JSON.stringify({ fetchedAt: staleFetchedAt, data: payloadFor('gpt-5', 'Stale Disk GPT-5') }),
      'utf8',
    )

    let fetchCalls = 0
    let firstAborted = false
    let rejectFirst!: (err: unknown) => void

    // Simulate a slow/uncooperative first request that ignores abort and fails later after a second refresh succeeds
    const fetchImpl: typeof fetch = (_input, init) => {
      fetchCalls += 1
      if (fetchCalls === 1) {
        init?.signal?.addEventListener('abort', () => {
          firstAborted = true
        }, { once: true })
        return new Promise<Response>((_resolve, reject) => {
          rejectFirst = reject
        })
      }
      return Promise.resolve(
        new Response(JSON.stringify(payloadFor('gpt-5', 'Fresh Network GPT-5')), { status: 200 }),
      )
    }

    const catalog = new ModelsDevCatalog({ dataDir, fetchImpl })

    const ctrl1 = new AbortController()
    const first = catalog.ensureFresh(ctrl1.signal)
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(fetchCalls).toBe(1)

    // Sole caller aborts -> underlying signal is aborted and in-flight slot is cleared for retry
    ctrl1.abort()
    await first
    expect(firstAborted).toBe(true)

    // Immediate retry succeeds and loads fresh network data
    await catalog.ensureFresh(new AbortController().signal)
    expect(fetchCalls).toBe(2)
    expect(catalog.lookup('gpt-5').entry?.displayName).toBe('Fresh Network GPT-5')

    // Even if the first request settles with an error afterwards, stale disk cache must not overwrite fresh index/loadedAt
    rejectFirst(new Error('late timeout'))
    await new Promise(resolve => setTimeout(resolve, 10))

    expect(catalog.lookup('gpt-5').entry?.displayName).toBe('Fresh Network GPT-5')
    // A subsequent ensureFresh should still see the index as fresh (no 3rd fetch)
    await catalog.ensureFresh()
    expect(fetchCalls).toBe(2)
  })
})
