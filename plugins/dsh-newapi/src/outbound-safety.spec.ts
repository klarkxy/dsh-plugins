import { describe, expect, it } from 'vitest'
import { verifyInferenceKey } from './index.js'
import { NewApiClient, NewApiError } from './host/pat-client.js'

describe('outbound redirect safety', () => {
  it('management requests reject redirects without fetching the Location', async () => {
    const calls: Array<{ url: string; redirect?: string }> = []
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), redirect: init?.redirect })
      return new Response(null, { status: 302, headers: { location: 'http://evil.test/api/status' } })
    }
    const client = new NewApiClient({ baseUrl: 'http://newapi.test', pat: 'nap_test', userId: 1, fetchImpl: fetchImpl as never })

    const error = await client.getStatus().catch(err => err)
    expect(error).toBeInstanceOf(NewApiError)
    expect(error).toMatchObject({ code: 'REDIRECT', status: 302 })
    expect(calls).toEqual([{ url: 'http://newapi.test/api/status', redirect: 'manual' }])
  })

  it('inference key verification reports a redirect instead of following it', async () => {
    const calls: Array<{ url: string; redirect?: string; hasSignal: boolean }> = []
    const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), redirect: init?.redirect, hasSignal: init?.signal instanceof AbortSignal })
      return new Response(null, { status: 302, headers: { location: 'http://evil.test/v1/models' } })
    }

    const result = await verifyInferenceKey({ baseUrl: 'http://newapi.test' }, 'sk-test-token-value', fetchImpl as never)
    expect(result).toEqual({ ok: false, unauthorized: false, error: 'HTTP 302 redirect' })
    expect(calls).toEqual([{ url: 'http://newapi.test/v1/models', redirect: 'manual', hasSignal: true }])
  })
})
