import { describe, expect, it } from 'vitest'
import { WALL_OFFER_HOURS, wallOfferEndsAt, wallOfferFirstMonthCents } from '@/lib/billing/plans'
import { buildWeeklyLimitEmail } from '@/lib/usage/limit-email'

describe('ENG-2255 wall offer', () => {
  it('is Editor at half price for the first month', () => {
    expect(wallOfferFirstMonthCents()).toBe(2450)
  })

  it('ends 48 hours after the week ran out', () => {
    expect(WALL_OFFER_HOURS).toBe(48)
    expect(wallOfferEndsAt('2026-11-22T10:00:00.000Z')?.toISOString()).toBe('2026-11-24T10:00:00.000Z')
    expect(wallOfferEndsAt(null)).toBeNull()
  })

  it('adds the offer and a See plans link to the weekly-limit email only when it is open', () => {
    const withOffer = buildWeeklyLimitEmail({ resetsAt: '2026-11-25T10:00:00Z', extraCents: 0, wallOffer: { endsAt: '2026-11-24T10:00:00Z' } }).text
    expect(withOffer).toContain('your first month of Editor is half price: $24.50, then $49.00 a month')
    expect(withOffer).toContain('/dashboard/settings?tab=billing&plan=editor')
    const without = buildWeeklyLimitEmail({ resetsAt: '2026-11-25T10:00:00Z', extraCents: 0 }).text
    expect(without).not.toContain('half price')
  })
})
