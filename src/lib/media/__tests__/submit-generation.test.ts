import { beforeEach, describe, expect, it, vi } from 'vitest'
import { postGenerationSubmit } from '../submit-generation'

const trackEvent = vi.hoisted(() => vi.fn())
vi.mock('@/lib/analytics/gtag', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics/gtag')>()),
  trackEvent,
}))

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const sentBodies = (fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>) =>
  fetchImpl.mock.calls.map(call => JSON.parse(String(call[1]?.body)))
const sentKeys = (fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>) =>
  sentBodies(fetchImpl).map(body => body.idempotencyKey)

describe('postGenerationSubmit (ENG-1781)', () => {
  it('sends the key with the body', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(202, { ids: ['v1'] }))
    const res = await postGenerationSubmit('/api/v1/ai-videos', { prompt: 'p' }, 'key-00000001', { fetchImpl })
    expect(res.status).toBe(202)
    expect(sentBodies(fetchImpl)).toEqual([{ prompt: 'p', idempotencyKey: 'key-00000001' }])
  })

  it('retries a dropped connection with the same key', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(json(200, { images: [] }))
    const res = await postGenerationSubmit('/api/v1/ai-images', {}, 'key-00000001', { fetchImpl, sleep: async () => {} })
    expect(res.status).toBe(200)
    expect(sentKeys(fetchImpl)).toEqual(['key-00000001', 'key-00000001'])
  })

  it('waits out a 409 already_starting and asks again with the same key', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(409, { code: 'already_starting', error: 'This video is already starting.' }))
      .mockResolvedValueOnce(json(202, { ids: ['v1'], status: 'pending' }))
    const res = await postGenerationSubmit('/api/v1/ai-videos', {}, 'key-00000001', { fetchImpl, sleep: async () => {} })
    expect(res.status).toBe(202)
    expect(sentKeys(fetchImpl)).toEqual(['key-00000001', 'key-00000001'])
  })

  it('returns any other 409 (overflow price, stale plan) without retrying', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(409, { needsOverflowConfirm: true, credits: 368 }))
    const res = await postGenerationSubmit('/api/v1/ai-videos', {}, 'key-00000001', { fetchImpl, sleep: async () => {} })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ needsOverflowConfirm: true })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('gives up after a few already_starting answers and returns the last one', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(409, { code: 'already_starting' }))
    const res = await postGenerationSubmit('/api/v1/ai-videos', {}, 'key-00000001', { fetchImpl, sleep: async () => {} })
    expect(res.status).toBe(409)
    expect(fetchImpl).toHaveBeenCalledTimes(5)
  })
})

describe('postGenerationSubmit analytics (ENG-2252)', () => {
  beforeEach(() => { trackEvent.mockClear() })
  const events = () => trackEvent.mock.calls

  it('reports a started submit once, after retries settle', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(409, { code: 'already_starting' }))
      .mockResolvedValueOnce(json(202, { ids: ['v1'] }))
    await postGenerationSubmit('/api/v1/ai-videos', {}, 'key-00000001', { fetchImpl, sleep: async () => {} })
    expect(events()).toEqual([['generate_submitted', { kind: 'video' }]])
  })

  it('reports a submit refused for lack of usage', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(402, { error: 'Not enough usage left.' }))
    await postGenerationSubmit('/api/v1/ai-images', {}, 'key-00000001', { fetchImpl })
    expect(events()).toEqual([['generate_refused', { kind: 'image', reason: 'usage' }]])
  })

  it('reports nothing for other errors', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(500, { error: 'boom' }))
    await postGenerationSubmit('/api/v1/ai-images', {}, 'key-00000001', { fetchImpl })
    expect(events()).toEqual([])
  })
})
