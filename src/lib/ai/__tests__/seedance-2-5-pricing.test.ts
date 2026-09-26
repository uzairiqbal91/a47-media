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

  it('calculates final credits from authoritative tokens and the persisted tier', () => {
    expect(calculateSeedance25FinalCredits(100_000, 'without-reference-video')).toBe(9)
    expect(calculateSeedance25FinalCredits(100_000, 'with-reference-video')).toBe(6)
  })

  it('holds less for a 480p preview and more for a 1080p final', () => {
    const preview = calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '480p')
    const delivery = calculateSeedance25ReservationCredits(5, 'without-reference-video')
    const finalCut = calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '1080p')
    expect(preview).toBeLessThan(delivery)
    expect(finalCut).toBeGreaterThan(delivery)
    expect(calculateSeedance25FinalCredits(100_000, 'without-reference-video', '1080p')).toBe(10)
    expect(calculateSeedance25FinalCredits(100_000, 'without-reference-video', '480p')).toBe(9)
  })

  it('uses the measured upper envelope for conservative reservation', () => {
    expect(calculateSeedance25ReservationCredits(4, 'without-reference-video')).toBe(8)
    expect(calculateSeedance25ReservationCredits(4, 'with-reference-video', 10)).toBe(16)
    expect(calculateSeedance25ReservationCredits(10, 'without-reference-video')).toBe(19)
  })

  it('does not let invalid uploaded duration reduce a reservation', () => {
    expect(calculateSeedance25ReservationCredits(4, 'with-reference-video', -10)).toBe(5)
    expect(calculateSeedance25ReservationCredits(4, 'with-reference-video', Number.NaN)).toBe(5)
  })
})
