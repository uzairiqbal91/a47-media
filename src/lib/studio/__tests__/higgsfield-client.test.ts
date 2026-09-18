import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('higgsfield client', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
    process.env.HIGGSFIELD_API_KEY = 'id-part:secret-part'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('refuses to submit without a prompt before any network call', async () => {
    const { submitGeneration } = await import('../higgsfield-client')
    await expect(submitGeneration('kling-video/v3.0/std/text-to-video', { duration: 5 })).rejects.toThrow(/without a prompt/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends Key ID:SECRET and the webhook on hf_webhook', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ request_id: 'r1', status_url: 's', cancel_url: 'c' }), { status: 200, headers: { 'content-type': 'application/json' } }),
    )
    const { submitGeneration } = await import('../higgsfield-client')
    const out = await submitGeneration('xai/grok-imagine-image-2.0', { prompt: 'hi' }, 'https://a47media.com/api/webhook/higgsfield?job=1&token=t')
    expect(out.requestId).toBe('r1')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.higgsfield.ai/xai/grok-imagine-image-2.0?hf_webhook=' + encodeURIComponent('https://a47media.com/api/webhook/higgsfield?job=1&token=t'))
    expect((init.headers as Record<string, string>).Authorization).toBe('Key id-part:secret-part')
  })

  it('classifies the concurrency refusal so the queue can back off', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Maximum number of concurrent requests (20) has been reached' }), { status: 400 }))
    const { submitGeneration, HiggsfieldError } = await import('../higgsfield-client')
    await expect(submitGeneration('x/y', { prompt: 'hi' })).rejects.toMatchObject({ kind: 'concurrency' })
    expect(HiggsfieldError).toBeDefined()
  })

  it('fails closed when the key is not an ID:SECRET pair', async () => {
    process.env.HIGGSFIELD_API_KEY = 'single-string-key'
    const { getGenerationStatus, isHiggsfieldConfigured } = await import('../higgsfield-client')
    expect(isHiggsfieldConfigured()).toBe(false)
    await expect(getGenerationStatus('r1')).rejects.toThrow(/ID:SECRET/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('parses images[] and video.url into outputUrls', async () => {
    const { parseStatusPayload } = await import('../higgsfield-client')
    expect(parseStatusPayload({ status: 'completed', images: [{ url: 'a' }, { url: 'b' }] }).outputUrls).toEqual(['a', 'b'])
    expect(parseStatusPayload({ status: 'completed', video: { url: 'v' } }).outputUrls).toEqual(['v'])
    expect(parseStatusPayload({ status: 'nsfw', error: 'blocked' })).toMatchObject({ status: 'nsfw', error: 'blocked', outputUrls: [] })
  })
})
