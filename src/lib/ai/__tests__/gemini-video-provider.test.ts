import { describe, expect, it, vi } from 'vitest'

// upload-video.ts reads Supabase env at module load and throws when unset (test env).
// The function under test is pure and never calls it — mock the boundary so the import resolves.
vi.mock('@/lib/storage/upload-video', () => ({ downloadAndUploadVideo: vi.fn(), uploadVideoToStorage: vi.fn() }))

import { outputVideoSeconds, VIDEO_TOKENS_PER_SECOND } from '@/lib/ai/gemini-video-provider'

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
