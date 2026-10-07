import { describe, expect, it } from 'vitest'
import {
  calculateSeedance25FinalCredits,
  calculateSeedance25ReservationCredits,
  parseSeedance25TotalTokens,
} from '@/lib/ai/seedance-2-5-pricing'

describe('Seedance 2.5 pricing', () => {
  it('strictly accepts a positive safe integer total_tokens value', () => {
    expect(parseSeedance25TotalTokens({ usage: { total_tokens: 86_400 } })).toBe(86_400)
    for (const value of [0, -1, 1.5, '86400', Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseSeedance25TotalTokens({ usage: { total_tokens: value } })).toBeUndefined()
    }
  })

  it('calculates final usage cents from authoritative tokens, the persisted tier and BytePlus tax (ENG-1142)', () => {
    expect(calculateSeedance25FinalCredits(100_000, 'without-reference-video')).toBe(260)
    expect(calculateSeedance25FinalCredits(100_000, 'with-reference-video')).toBe(156)
  })

  it('holds less for a 480p preview and more for a 1080p final', () => {
    const preview = calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '480p')
    const delivery = calculateSeedance25ReservationCredits(5, 'without-reference-video')
    const finalCut = calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '1080p')
    expect(preview).toBeLessThan(delivery)
    expect(finalCut).toBeGreaterThan(delivery)
    expect(calculateSeedance25FinalCredits(100_000, 'without-reference-video', '1080p')).toBe(285)
    expect(calculateSeedance25FinalCredits(100_000, 'without-reference-video', '480p')).toBe(260)
  })

  it('uses the measured upper envelope for conservative reservation', () => {
    expect(calculateSeedance25ReservationCredits(4, 'without-reference-video')).toBe(229)
    expect(calculateSeedance25ReservationCredits(4, 'with-reference-video', 10)).toBe(479)
    expect(calculateSeedance25ReservationCredits(10, 'without-reference-video')).toBe(572)
  })

  it('does not let invalid uploaded duration reduce a reservation', () => {
    expect(calculateSeedance25ReservationCredits(4, 'with-reference-video', -10)).toBe(137)
    expect(calculateSeedance25ReservationCredits(4, 'with-reference-video', Number.NaN)).toBe(137)
  })

  it('prices a 5-second hold in cents: 480p draft, 720p, 1080p final', () => {
    expect(calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '480p')).toBe(182)
    expect(calculateSeedance25ReservationCredits(5, 'without-reference-video')).toBe(286)
    expect(calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '1080p')).toBe(924)
  })

  it('settles exactly ceil(tokens × rate × 1.079 × 225 / 1e6) and never below 1 cent', () => {
    // 21,600 tokens/s × 5 s at 720p, the average real job: ~24.9¢ a second of cost.
    expect(calculateSeedance25FinalCredits(108_000, 'without-reference-video')).toBe(Math.ceil(108_000 * 10.7 * 1.079 * 225 / 1e6))
    expect(calculateSeedance25FinalCredits(1, 'without-reference-video')).toBe(1)
    expect(calculateSeedance25FinalCredits(0, 'without-reference-video')).toBeNull()
  })
})
