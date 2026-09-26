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

  it('calls a timed-out submit ambiguous: the body may have landed, so it must never be re-sent', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }))
    const { submitGeneration, isAmbiguousSubmitFailure } = await import('../higgsfield-client')
    const err = await submitGeneration('x/y', { prompt: 'hi' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ kind: 'network' })
    expect(isAmbiguousSubmitFailure(err)).toBe(true)
  })

  it('calls a 5xx on submit ambiguous too', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }))
    const { submitGeneration, isAmbiguousSubmitFailure } = await import('../higgsfield-client')
    const err = await submitGeneration('x/y', { prompt: 'hi' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ kind: 'server', status: 502 })
    expect(isAmbiguousSubmitFailure(err)).toBe(true)
  })

  it.each([503, 423])('reads a %s as Higgsfield’s documented "model unavailable" refusal, not a job that may be running (ENG-836)', async (status) => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Model is disabled' }), { status }))
    const { submitGeneration, isAmbiguousSubmitFailure } = await import('../higgsfield-client')
    const err = await submitGeneration('x/y', { prompt: 'hi' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ kind: 'unavailable', status })
    expect(isAmbiguousSubmitFailure(err)).toBe(false)
  })

  it.each([
    ['a proxy’s HTML page', '<html><body>503 Service Temporarily Unavailable</body></html>'],
    ['plain text', 'upstream connect error or disconnect/reset before headers'],
    ['JSON that does not name the model', JSON.stringify({ detail: 'Service unavailable' })],
  ])('keeps any other 503 ambiguous (%s): a proxy may answer it after the job was queued', async (_label, body) => {
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 503 }))
    const { submitGeneration, isAmbiguousSubmitFailure } = await import('../higgsfield-client')
    const err = await submitGeneration('x/y', { prompt: 'hi' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ kind: 'server', status: 503 })
    expect(isAmbiguousSubmitFailure(err)).toBe(true)
  })

  it('calls a failure before any byte was sent safe to retry', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))
    const { submitGeneration, isAmbiguousSubmitFailure } = await import('../higgsfield-client')
    const err = await submitGeneration('x/y', { prompt: 'hi' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ kind: 'unreachable' })
    expect(isAmbiguousSubmitFailure(err)).toBe(false)
  })

  it('tells an empty account (403 Insufficient credits) apart from a refused key', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Insufficient credits' }), { status: 403 }))
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Forbidden' }), { status: 403 }))
    const { submitGeneration } = await import('../higgsfield-client')
    await expect(submitGeneration('x/y', { prompt: 'hi' })).rejects.toMatchObject({ kind: 'credits', status: 403 })
    await expect(submitGeneration('x/y', { prompt: 'hi' })).rejects.toMatchObject({ kind: 'auth', status: 403 })
  })

  it('treats an unlisted 4xx as a refusal, not a job that may have been accepted', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Conflict' }), { status: 409 }))
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Slow down' }), { status: 429 }))
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Payment required' }), { status: 402 }))
    const { submitGeneration, isAmbiguousSubmitFailure } = await import('../higgsfield-client')
    const conflict = await submitGeneration('x/y', { prompt: 'hi' }).catch((e: unknown) => e)
    expect(conflict).toMatchObject({ kind: 'server', status: 409 })
    expect(isAmbiguousSubmitFailure(conflict)).toBe(false)
    await expect(submitGeneration('x/y', { prompt: 'hi' })).rejects.toMatchObject({ kind: 'concurrency', status: 429 })
    await expect(submitGeneration('x/y', { prompt: 'hi' })).rejects.toMatchObject({ kind: 'credits', status: 402 })
  })

  it('calls a 408 ambiguous: a gateway timed out after passing the job on', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Request Timeout', { status: 408 }))
    const { submitGeneration, isAmbiguousSubmitFailure } = await import('../higgsfield-client')
    expect(isAmbiguousSubmitFailure(await submitGeneration('x/y', { prompt: 'hi' }).catch((e: unknown) => e))).toBe(true)
  })

  it('calls a success reply it cannot read ambiguous: Higgsfield may be running the job', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>ok</html>', { status: 200 }))
    const { submitGeneration, isAmbiguousSubmitFailure } = await import('../higgsfield-client')
    const err = await submitGeneration('x/y', { prompt: 'hi' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ kind: 'unreadable' })
    expect(isAmbiguousSubmitFailure(err)).toBe(true)
  })

  it('reports a missing key as configuration, never as a request that may have been sent', async () => {
    process.env.HIGGSFIELD_API_KEY = ''
    const { submitGeneration, isAmbiguousSubmitFailure } = await import('../higgsfield-client')
    const err = await submitGeneration('x/y', { prompt: 'hi' }).catch((e: unknown) => e)
    expect(err).toMatchObject({ kind: 'auth' })
    expect(isAmbiguousSubmitFailure(err)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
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
