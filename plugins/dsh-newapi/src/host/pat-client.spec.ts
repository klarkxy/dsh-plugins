import { describe, expect, it, vi } from 'vitest'
import { NewApiClient, NewApiError } from './pat-client.js'

describe('NewApiClient AbortSignal handling', () => {
  it('rejects immediately without calling fetch when signal is already aborted', async () => {
    const fetchImpl = vi.fn()
    const client = new NewApiClient({
      baseUrl: 'http://newapi.test',
      pat: 'nap_test',
      userId: 1,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    const controller = new AbortController()
    controller.abort()

    await expect(client.getStatus(controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('rejects with the custom abort reason and skips mutations when pre-aborted', async () => {
    const fetchImpl = vi.fn()
    const client = new NewApiClient({
      baseUrl: 'http://newapi.test',
      pat: 'nap_test',
      userId: 1,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    const reason = new Error('caller cancelled before mutation')
    const controller = new AbortController()
    controller.abort(reason)

    await expect(client.createGroupToken('default', 'dsh-auto-default', controller.signal)).rejects.toBe(reason)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('aborts in-flight requests when caller signal aborts without adding listeners to caller signal', async () => {
    const controller = new AbortController()
    const addListenerSpy = vi.spyOn(controller.signal, 'addEventListener')
    const fetchImpl = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(init.signal.reason ?? new DOMException('Aborted', 'AbortError'))
          return
        }
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError')),
          { once: true },
        )
      })
    })
    const client = new NewApiClient({
      baseUrl: 'http://newapi.test',
      pat: 'nap_test',
      userId: 1,
      timeoutMs: 5_000,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    const pending = client.getStatus(controller.signal)
    controller.abort()

    const error = await pending.catch((err) => err)
    expect(error).toBeInstanceOf(NewApiError)
    expect(error).toMatchObject({ code: 'TIMEOUT' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(addListenerSpy).not.toHaveBeenCalled()
  })

  it('classifies in-flight caller abort with custom reason as TIMEOUT', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError')),
          { once: true },
        )
      })
    })
    const client = new NewApiClient({
      baseUrl: 'http://newapi.test',
      pat: 'nap_test',
      userId: 1,
      timeoutMs: 5_000,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    const pending = client.getStatus(controller.signal)
    controller.abort(new Error('cancelled'))

    const error = await pending.catch((err) => err)
    expect(error).toBeInstanceOf(NewApiError)
    expect(error).toMatchObject({ code: 'TIMEOUT' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('aborts in-flight requests with TIMEOUT when timeoutMs elapses', async () => {
    const fetchImpl = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason ?? new DOMException('Request timed out', 'TimeoutError')),
          { once: true },
        )
      })
    })
    const client = new NewApiClient({
      baseUrl: 'http://newapi.test',
      pat: 'nap_test',
      userId: 1,
      timeoutMs: 30,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    const error = await client.getStatus().catch((err) => err)
    expect(error).toBeInstanceOf(NewApiError)
    expect(error).toMatchObject({ code: 'TIMEOUT' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
