import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FalKlingApiError } from '@/lib/ai/fal-kling-video-provider'
import { submitFalSeedanceFace } from '@/lib/ai/fal-seedance-video'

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
    expect(thrown).not.toBeInstanceOf(FalKlingApiError)
    expect((thrown as Error).message).toContain('HTTP 422')
  })

  it('returns the request id FAL gave back', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"request_id":"req-1"}', { status: 200 })))
    await expect(submitFalSeedanceFace(ARGS)).resolves.toBe('req-1')
  })
})
