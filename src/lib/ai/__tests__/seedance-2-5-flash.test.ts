import { describe, expect, it } from 'vitest'
import {
  AI_VIDEO_MODELS,
  getModelResolutionChoices,
  isSeedance2,
  isSeedance25,
  resolveModelResolution,
  seedanceReferenceLimits,
} from '@/lib/ai/ai-video-models'
import {
  calculateSeedance25FinalCredits,
  calculateSeedance25ReservationCredits,
  SEEDANCE_25_FLASH_POLICY_VERSION,
  seedance25PolicyVersionForResolution,
  seedance25ProviderUsd,
} from '@/lib/ai/seedance-2-5-pricing'
import { decideSeedance25Reconciliation } from '@/lib/ai/seedance-2-5-reconcile'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import { BYTEPLUS_TAX_MULTIPLIER, SEEDANCE_TOKENS_PER_SECOND, USAGE_MARKUP, videoUsageCents } from '@/lib/usage/prices'
import { listMcpVideoModels, referenceCapsForModel } from '@/lib/mcp/video-catalog'
import { catalogByCategory, seedanceCanvasPorts } from '@/components/power-studio/power-studio-catalog'

/** BytePlus ModelArk pricing page, 17 Nov 2026: Flash at 480p and 720p, USD per million tokens. */
const FLASH_RATE = { 'without-reference-video': 7.0, 'with-reference-video': 4.3 } as const

/** What we must charge: vendor cost incl. BytePlus tax × 2.25, rounded up to a cent. */
function expectedCents(tokens: number, tier: keyof typeof FLASH_RATE): number {
  return Math.ceil(Math.round(tokens * FLASH_RATE[tier] / 1_000_000 * BYTEPLUS_TAX_MULTIPLIER * USAGE_MARKUP * 100 * 1e6) / 1e6)
}

describe('Seedance 2.5 Flash (ENG-2134)', () => {
  it('is registered on BytePlus with only 480p and 720p', () => {
    expect(AI_VIDEO_MODELS['seedance-2-5-flash'].modelId).toBe('dreamina-seedance-2-5-flash-261115')
    expect(AI_VIDEO_MODELS['seedance-2-5-flash'].provider).toBe('byteplus')
    expect(getModelResolutionChoices('seedance-2-5-flash')).toEqual(['480p', '720p'])
    expect(resolveModelResolution('seedance-2-5-flash', '1080p')).toBeNull()
    expect(resolveModelResolution('seedance-2-5-flash', '4k')).toBeNull()
    expect(isSeedance2('seedance-2-5-flash')).toBe(true)
    expect(isSeedance25('seedance-2-5-flash')).toBe(true)
    expect(isSeedance25('seedance-2-0')).toBe(false)
  })

  it('takes 10 pictures, 5 clips and 5 sounds, 20 files in all', () => {
    expect(seedanceReferenceLimits('seedance-2-5-flash')).toMatchObject({
      maxImages: 10, maxVideos: 5, maxAudio: 5, maxTotal: 20, maxVideoSec: 30, maxTotalVideoSec: 30,
    })
  })

  it.each([
    ['480p', 'without-reference-video'],
    ['720p', 'without-reference-video'],
    ['480p', 'with-reference-video'],
    ['720p', 'with-reference-video'],
  ] as const)('charges 2.25× BytePlus cost (tax included) at %s, %s', (resolution, tier) => {
    const tokens = SEEDANCE_TOKENS_PER_SECOND[resolution] * 5
    expect(calculateSeedance25FinalCredits(tokens, tier, resolution, 'seedance-2-5-flash')).toBe(expectedCents(tokens, tier))
  })

  it('pins the customer price of a 5 s clip', () => {
    // 720p: 108,000 tokens × $7.0/M = $0.756 → × 1.079 tax → × 2.25 = 183.5¢.
    expect(calculateSeedance25FinalCredits(108_000, 'without-reference-video', '720p', 'seedance-2-5-flash')).toBe(184)
    // 480p: 48,600 tokens × $7.0/M = $0.3402 → 82.6¢.
    expect(calculateSeedance25FinalCredits(48_600, 'without-reference-video', '480p', 'seedance-2-5-flash')).toBe(83)
    // With a reference clip the rate is $4.3/M.
    expect(calculateSeedance25FinalCredits(108_000, 'with-reference-video', '720p', 'seedance-2-5-flash')).toBe(113)
  })

  it('costs less than Seedance 2.5 for the same tokens', () => {
    for (const tier of ['without-reference-video', 'with-reference-video'] as const) {
      const flash = calculateSeedance25FinalCredits(108_000, tier, '720p', 'seedance-2-5-flash') ?? 0
      const full = calculateSeedance25FinalCredits(108_000, tier, '720p') ?? 0
      expect(flash).toBeLessThan(full)
    }
  })

  it('records the vendor cost before tax from Flash rates', () => {
    expect(seedance25ProviderUsd(108_000, 'without-reference-video', '720p', 'seedance-2-5-flash')).toBeCloseTo(0.756, 6)
    expect(seedance25ProviderUsd(108_000, 'with-reference-video', '720p', 'seedance-2-5-flash')).toBeCloseTo(0.4644, 6)
  })

  it('holds at least the final charge and settles down to the real tokens', () => {
    for (const resolution of ['480p', '720p'] as const) {
      const hold = calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, resolution, 'seedance-2-5-flash')
      const final = calculateSeedance25FinalCredits(SEEDANCE_TOKENS_PER_SECOND[resolution] * 5, 'without-reference-video', resolution, 'seedance-2-5-flash') ?? 0
      expect(hold).toBeGreaterThanOrEqual(final)
      const decision = decideSeedance25Reconciliation(hold, SEEDANCE_TOKENS_PER_SECOND[resolution] * 5, 'without-reference-video', resolution, 'seedance-2-5-flash')
      expect(decision.finalCredits).toBe(final)
      expect(decision.refundCredits ?? 0).toBe(hold - final)
    }
    expect(videoUsageCents({ model: 'seedance-2-5-flash', durationSec: 5, resolution: '720p' }))
      .toBe(calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '720p', 'seedance-2-5-flash'))
  })

  it('stamps its own billing policy version', () => {
    expect(seedance25PolicyVersionForResolution('720p', 'seedance-2-5-flash')).toBe(SEEDANCE_25_FLASH_POLICY_VERSION)
    expect(seedance25PolicyVersionForResolution('480p', 'seedance-2-5-flash')).toBe(SEEDANCE_25_FLASH_POLICY_VERSION)
  })

  it('normalizes a submission on Flash rates and refuses 1080p and the draft preview', () => {
    const ok = normalizeVideoSubmission(
      { prompt: 'A red kite over a beach', model: 'seedance-2-5-flash', options: { duration: 5, resolution: '720p' } },
      { pricingMode: 'manual' },
    )
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    expect(ok.value.estimateKind).toBe('provider_reconciled')
    expect(ok.value.seedance25Tier).toBe('without-reference-video')
    expect(ok.value.perVideoCost).toBe(calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '720p', 'seedance-2-5-flash'))

    const hd = normalizeVideoSubmission(
      { prompt: 'A red kite over a beach', model: 'seedance-2-5-flash', options: { duration: 5, resolution: '1080p' } },
      { pricingMode: 'manual' },
    )
    expect(hd.ok).toBe(false)

    const draft = normalizeVideoSubmission(
      { prompt: 'A red kite over a beach', model: 'seedance-2-5-flash', options: { duration: 5, resolution: '720p' } },
      { pricingMode: 'manual', seedanceDraftPreview: true },
    )
    expect(draft.ok && draft.value.seedanceDraftRole).toBeFalsy()
  })

  it('is listed for MCP with its own resolutions and reference caps', () => {
    const listing = listMcpVideoModels().find(model => model.id === 'seedance-2-5-flash')
    expect(listing?.label).toBe('Seedance 2.5 Flash')
    expect(listing?.resolutions).toEqual(['480p', '720p'])
    const caps = Object.fromEntries(referenceCapsForModel('seedance-2-5-flash').map(cap => [cap.role, cap.max]))
    expect(caps).toEqual({ first_frame: 1, last_frame: 1, reference_image: 10, reference_video: 5, reference_audio: 5 })
  })

  it('has a frames block and a reference block in Power Studio', () => {
    const flash = catalogByCategory('video').filter(entry => entry.modelId === 'seedance-2-5-flash')
    expect(flash.map(entry => entry.title).sort()).toEqual(['Seedance 2.5 Flash', 'Seedance 2.5 Flash Reference'])
    expect(flash.map(entry => seedanceCanvasPorts(entry.id)).sort()).toEqual(['frames', 'reference'])
  })
})
