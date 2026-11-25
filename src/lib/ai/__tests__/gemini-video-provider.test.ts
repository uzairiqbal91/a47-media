import { afterEach, describe, expect, it, vi } from 'vitest'

// upload-video.ts reads Supabase env at module load and throws when unset (test env).
// The function under test is pure and never calls it — mock the boundary so the import resolves.
vi.mock('@/lib/storage/upload-video', () => ({ downloadAndUploadVideo: vi.fn(), uploadVideoToStorage: vi.fn() }))

import { outputVideoSeconds, reconcileGeminiCredit, generateGeminiVideo, GEMINI_MAX_DURATION_SECONDS, VIDEO_TOKENS_PER_SECOND } from '@/lib/ai/gemini-video-provider'
import { SubmitOutcomeUnknownError } from '@/lib/ai/submit-indeterminate'

/**
 * outputVideoSeconds is the billing-critical quantity: it derives the length we bill on
 * from the provider's server-observed usage tokens, closing the credit-bypass where the
 * client-supplied duration was trusted. These tests pin the math and the safe-by-default
 * fallback (missing/garbage usage → undefined → caller keeps the full cap, never underbills).
 */
describe('outputVideoSeconds', () => {
  const usage = (tokens: unknown) => ({
    usage: { output_tokens_by_modality: [{ modality: 'video', tokens }] },
  })

  it('converts probe-verified 57,920 video tokens to 10 seconds', () => {
    expect(outputVideoSeconds(usage(10 * VIDEO_TOKENS_PER_SECOND))).toBe(10)
  })

  it('bills a short edit by its real produced length (4s)', () => {
    expect(outputVideoSeconds(usage(4 * VIDEO_TOKENS_PER_SECOND))).toBe(4)
  })

  it('rounds partial-second token counts to the nearest whole second', () => {
    // 4.5s worth of tokens → rounds to 5 (whole-credit billing granularity)
    expect(outputVideoSeconds(usage(Math.round(4.5 * VIDEO_TOKENS_PER_SECOND)))).toBe(5)
  })

  it('never returns below 1s when any positive video tokens are present', () => {
    expect(outputVideoSeconds(usage(1))).toBe(1)
  })

  it('returns undefined when the usage block is absent (caller keeps the full cap)', () => {
    expect(outputVideoSeconds({})).toBeUndefined()
  })

  it('returns undefined when no video modality is reported', () => {
    expect(outputVideoSeconds({ usage: { output_tokens_by_modality: [{ modality: 'audio', tokens: 999 }] } })).toBeUndefined()
  })

  it('returns undefined for zero, negative, or non-numeric token counts (never underbills)', () => {
    expect(outputVideoSeconds(usage(0))).toBeUndefined()
    expect(outputVideoSeconds(usage(-5000))).toBeUndefined()
    expect(outputVideoSeconds(usage('5792'))).toBeUndefined()
  })
})

/**
 * reconcileGeminiCredit turns the upfront 10-credit cap + the model's real output length into
 * {creditCost, refund}. It is the exact money-moving math the route runs, so these tests pin
 * the two properties that keep it safe: it NEVER underbills (missing output → full cap kept)
 * and it NEVER mints credits (refund is clamped to [0, cap]). costFor models 720p @ 1cr/s.
 */
describe('reconcileGeminiCredit', () => {
  const CAP = 10
  const costPerSec = (sec: number) => sec // 720p Gemini = 1 credit / second

  it('keeps the full cap and refunds nothing when output length is unknown', () => {
    expect(reconcileGeminiCredit(CAP, undefined, costPerSec)).toEqual({ creditCost: CAP, refund: 0 })
  })

  it('is a no-op at the full 10s output (generate happy path)', () => {
    expect(reconcileGeminiCredit(CAP, GEMINI_MAX_DURATION_SECONDS, costPerSec)).toEqual({ creditCost: 10, refund: 0 })
  })

  it('refunds the difference for a short edit (4s → net 4 credits, refund 6)', () => {
    expect(reconcileGeminiCredit(CAP, 4, costPerSec)).toEqual({ creditCost: 4, refund: 6 })
  })

  it('clamps an over-cap output down to the 10s cap (no negative refund)', () => {
    expect(reconcileGeminiCredit(CAP, 15, costPerSec)).toEqual({ creditCost: 10, refund: 0 })
  })

  it('clamps a sub-1s output up to 1s (bills at least one credit)', () => {
    expect(reconcileGeminiCredit(CAP, 0.4, costPerSec)).toEqual({ creditCost: 1, refund: 9 })
  })

  it('never returns a negative refund even if the actual cost exceeds the charged cap', () => {
    // Defensive: perVideoCost(5) < actual(10) → refund floored at 0, cost stays at the cap.
    expect(reconcileGeminiCredit(5, 10, costPerSec)).toEqual({ creditCost: 5, refund: 0 })
  })

  it('keeps the full cap for non-finite output (NaN / Infinity — never underbills)', () => {
    expect(reconcileGeminiCredit(CAP, Number.NaN, costPerSec)).toEqual({ creditCost: CAP, refund: 0 })
    expect(reconcileGeminiCredit(CAP, Number.POSITIVE_INFINITY, costPerSec)).toEqual({ creditCost: CAP, refund: 0 })
  })
})

describe('generateGeminiVideo when Google gives no answer', () => {
  const opts = {
    ratio: '16:9',
    publisherId: 'publisher-1',
    rowId: 'row-1',
    serviceClient: {} as never,
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.GEMINI_API_KEY
  })

  it('treats the first 504 as unknown and does not send the video again', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    const fetchMock = vi.fn().mockResolvedValue(new Response('gateway timeout', { status: 504 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(generateGeminiVideo('a street at night', opts)).rejects.toBeInstanceOf(SubmitOutcomeUnknownError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('ENG-2361: asks Omni 1.2 for the 10 seconds we charge, whatever length the words ask for', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await generateGeminiVideo('a 15 second walk down a street at night', opts).catch(() => undefined)
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({
      model: 'gemini-omni-1.2-flash',
      response_format: { type: 'video', aspect_ratio: '16:9', duration: '10s' },
    })
  })

  it('ENG-2361: an edit keeps its own length: no duration or ratio is sent', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    const sent: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: { body?: unknown }) => {
      const url = String(input)
      if (url.includes('/interactions')) { sent.push(JSON.parse(String(init?.body))); return new Response('{}', { status: 200 }) }
      if (url.includes('/upload/v1beta/files')) return new Response('', { status: 200, headers: { 'x-goog-upload-url': 'https://upload.example/u' } })
      if (url.includes('upload.example')) return Response.json({ file: { name: 'files/a', uri: 'https://generativelanguage.googleapis.com/v1beta/files/a', state: 'ACTIVE' } })
      return new Response('clip', { status: 200, headers: { 'content-type': 'video/mp4' } })
    }))

    await generateGeminiVideo('warmer light', { ...opts, editVideoUrl: 'https://cdn.example/in.mp4' }).catch(() => undefined)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.response_format).not.toHaveProperty('duration')
    expect(sent[0]!.response_format).not.toHaveProperty('aspect_ratio')
  })

  it('still retries a 500 Google answered', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('busy', { status: 500 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const error = await generateGeminiVideo('a street at night', opts).catch(err => err)
    expect(error).not.toBeInstanceOf(SubmitOutcomeUnknownError)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
