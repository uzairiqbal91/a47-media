/**
 * ENG-825 — every Seedream attempt lands in `ai_call_usage`, success or failure, with the job's tag
 * and the failure's class leading the error message. Measured 25 Sept 2026: Seedream calls were
 * absent from the meter entirely, so a week of failing story pictures had no provider-side record.
 *
 * The in-process tap (`onAiUsage`) sees every event whether or not the database sink is on; the
 * sink stays off under Vitest, so the only `fetch` calls below are the provider's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onAiUsage, type AiUsageEvent } from '../usage-meter'
import { generateSingleImage } from '../seedream'
import { SEEDREAM_MODEL } from '../ai-image-models'

const fetchMock = vi.fn()
let events: AiUsageEvent[] = []
let stop: () => void = () => {}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  events = []
  stop = onAiUsage((event) => events.push(event))
})

afterEach(() => {
  stop()
  vi.unstubAllGlobals()
})

const ok = () => new Response(JSON.stringify({ model: SEEDREAM_MODEL, data: [{ url: 'https://ark-cdn.bytepluses.com/out.png?sig=x' }] }), { status: 200 })

describe('generateSingleImage meters every attempt (ENG-825)', () => {
  it('a success: one ok row, tagged, with the model the provider named', async () => {
    fetchMock.mockResolvedValueOnce(ok())
    const result = await generateSingleImage('a harbour at dawn', '2K', false, undefined, undefined, undefined, { tag: 'carousel.content-picture' })
    expect(result.tempUrl).toContain('bytepluses.com')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      label: 'image',
      tag: 'carousel.content-picture',
      requestedModel: SEEDREAM_MODEL,
      returnedModel: SEEDREAM_MODEL,
      status: 'ok',
      httpStatus: 200,
      attempt: 1,
    })
    expect(events[0].costUsd ?? null).toBeNull()
  })

  it('a moderation refusal: an error row whose message leads with the class; the throw is unchanged', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"error":{"code":"OutputImageSensitiveContentDetected","message":"may contain sensitive information"}}', { status: 400 }))
    await expect(generateSingleImage('x', '2K', false, undefined, undefined, undefined, { tag: 'carousel.content-picture' }))
      .rejects.toThrow('Seedream API error 400: {"error":{"code":"OutputImageSensitiveContentDetected"')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ status: 'error', httpStatus: 400, tag: 'carousel.content-picture' })
    expect(events[0].errorMessage).toMatch(/^moderation: Seedream API error 400/)
  })

  it('a 5xx that is retried: one row per attempt — the failure AND the success', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('overloaded', { status: 503 }))
      .mockResolvedValueOnce(ok())
    await generateSingleImage('x', '2K', false)
    expect(events.map((e) => [e.status, e.httpStatus, e.attempt])).toEqual([['error', 503, 1], ['ok', 200, 2]])
    expect(events[0].errorMessage).toMatch(/^http_5xx: /)
    // Untagged callers (the AI Images studio) are still recorded.
    expect(events[0].tag).toBeNull()
  })

  it('a transport timeout: an error row classed `timeout`, and the original error is rethrown', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    fetchMock.mockRejectedValueOnce(timeout)
    await expect(generateSingleImage('x', '2K', false)).rejects.toBe(timeout)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ status: 'error', httpStatus: null })
    expect(events[0].errorMessage).toMatch(/^timeout: /)
  })

  it('a 200 with no picture in it: an error row classed `invalid_response`', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
    await expect(generateSingleImage('x', '2K', false)).rejects.toThrow('No URL in Seedream response')
    expect(events[0]).toMatchObject({ status: 'error', httpStatus: 200 })
    expect(events[0].errorMessage).toBe('invalid_response: No URL in Seedream response')
  })
})
