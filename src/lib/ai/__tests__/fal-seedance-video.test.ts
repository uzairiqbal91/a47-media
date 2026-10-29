import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FalKlingApiError, falKlingEndpointFromStored, falQueueIdForEndpoint } from '@/lib/ai/fal-kling-video-provider'
import { falSeedanceFaceEndpoint, submitFalSeedanceFace } from '@/lib/ai/fal-seedance-video'

const ARGS = { model: 'seedance-2-5', prompt: 'a walk', imageUrl: 'https://example.com/face.png', duration: 5, resolution: '720p' }

beforeEach(() => {
  process.env.FAL_KEY = 'fal-test-key'
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.FAL_KEY
})

describe('submitFalSeedanceFace (ENG-1386)', () => {
  it('reports a timeout or dropped connection as an unknown outcome, never a plain failure', async () => {
    for (const error of [new DOMException('The operation was aborted due to timeout', 'TimeoutError'), new TypeError('fetch failed')]) {
      vi.stubGlobal('fetch', vi.fn(async () => { throw error }))
      const thrown = await submitFalSeedanceFace(ARGS).catch((err: unknown) => err)
      expect(thrown).toBeInstanceOf(FalKlingApiError)
      expect((thrown as FalKlingApiError).failureClass).toBe('indeterminate')
    }
  })

  it('reports an accepted submit without a request id as an unknown outcome', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
    await expect(submitFalSeedanceFace(ARGS)).rejects.toMatchObject({ failureClass: 'indeterminate' })
  })

  it('still fails plainly on a refusal FAL actually returned', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"detail":"bad input"}', { status: 422 })))
    const thrown = await submitFalSeedanceFace(ARGS).catch((err: unknown) => err)
    expect((thrown as FalKlingApiError).failureClass).not.toBe('indeterminate')
    expect((thrown as Error).message).toContain('HTTP 422')
  })

  it('returns the request id FAL gave back', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"request_id":"req-1"}', { status: 200 })))
    await expect(submitFalSeedanceFace(ARGS)).resolves.toBe('req-1')
  })
})

describe('submitFalSeedanceFace callback (ENG-1779)', () => {
  it('sends the row callback as fal_webhook on the model endpoint', async () => {
    const fetchMock = vi.fn(async (_url: URL | string) => new Response('{"request_id":"req-1"}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await submitFalSeedanceFace({ ...ARGS, webhookUrl: 'https://app.test/api/webhook/fal-kling-video?row=r1&token=t' })
    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.pathname).toBe('/bytedance/seedance-2.5/reference-to-video')
    expect(url.searchParams.get('fal_webhook')).toBe('https://app.test/api/webhook/fal-kling-video?row=r1&token=t')
  })

  it('maps each model to the endpoint the poll reads it under', () => {
    expect(falSeedanceFaceEndpoint('seedance-2-5')).toBe('bytedance/seedance-2.5/reference-to-video')
    expect(falSeedanceFaceEndpoint('seedance-2-0')).toBe('bytedance/seedance-2.0/reference-to-video')
    expect(falKlingEndpointFromStored({ falEndpointId: falSeedanceFaceEndpoint('seedance-2-5') })).toBe('bytedance/seedance-2.5/reference-to-video')
    expect(falQueueIdForEndpoint('bytedance/seedance-2.5/reference-to-video')).toBe('bytedance/seedance-2.5')
  })
})
