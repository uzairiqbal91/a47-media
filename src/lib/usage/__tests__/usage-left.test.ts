import { describe, expect, it } from 'vitest'
import { weeklyLeftCents } from '../usage-left'

const NOW = Date.parse('2026-10-07T12:00:00Z')

describe('weeklyLeftCents (mirror of SQL usage_remaining, display only)', () => {
  it('is the limit minus this window’s used cents', () => {
    expect(weeklyLeftCents({ weekly_limit_cents: 100, used_cents: 30, period_start: '2026-10-05T00:00:00Z' }, NOW)).toBe(70)
  })

  it('never goes below zero', () => {
    expect(weeklyLeftCents({ weekly_limit_cents: 100, used_cents: 140, period_start: '2026-10-05T00:00:00Z' }, NOW)).toBe(0)
  })

  it('treats a window older than a week as rolled (full limit, no rollover)', () => {
    expect(weeklyLeftCents({ weekly_limit_cents: 375, used_cents: 375, period_start: '2026-09-30T11:59:59Z' }, NOW)).toBe(375)
  })

  it('is zero without an allowance row (plan none)', () => {
    expect(weeklyLeftCents(null, NOW)).toBe(0)
  })
})
