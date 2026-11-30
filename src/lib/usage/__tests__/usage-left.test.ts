import { describe, expect, it } from 'vitest'
import { usageLeftCents } from '@/lib/usage/usage-snapshot'
import { usageSnapshotFromRead, usageWindowStart, weeklyLeftCents } from '../usage-left'

const NOW = Date.parse('2026-10-07T12:00:00Z')

describe('weeklyLeftCents (mirror of SQL usage_remaining, display only)', () => {
  it('is the limit minus this window’s used cents', () => {
    expect(weeklyLeftCents({ plan: 'creator', weekly_limit_cents: 100, used_cents: 30, period_start: '2026-10-05T00:00:00Z' }, NOW)).toBe(70)
  })

  it('never goes below zero', () => {
    expect(weeklyLeftCents({ plan: 'creator', weekly_limit_cents: 100, used_cents: 140, period_start: '2026-10-05T00:00:00Z' }, NOW)).toBe(0)
  })

  it('treats a window older than a week as rolled (full limit, no rollover)', () => {
    expect(weeklyLeftCents({ plan: 'creator', weekly_limit_cents: 375, used_cents: 375, period_start: '2026-09-30T11:59:59Z' }, NOW)).toBe(375)
  })

  it('an ended free first week ($3) reports the normal $1 week it rolls to (ENG-2496)', () => {
    expect(weeklyLeftCents({ plan: 'free', weekly_limit_cents: 300, used_cents: 250, period_start: '2026-09-30T11:00:00Z' }, NOW)).toBe(100)
  })

  it('a running free first week still shows $3 minus used', () => {
    expect(weeklyLeftCents({ plan: 'free', weekly_limit_cents: 300, used_cents: 250, period_start: '2026-10-05T00:00:00Z' }, NOW)).toBe(50)
  })

  it('is zero without an allowance row (plan none)', () => {
    expect(weeklyLeftCents(null, NOW)).toBe(0)
  })
})

describe('usageSnapshotFromRead', () => {
  it('keeps a missing row as plan none and does not invent a free allowance', () => {
    const view = usageSnapshotFromRead({ allowance: null, extraCents: 40, unlimited: false, emailVerified: true }, NOW)
    expect(view).toMatchObject({
      plan: 'none',
      weeklyLimitCents: 0,
      usedCents: 0,
      resetsAt: null,
      extraCents: 40,
      isStaff: false,
    })
    expect(usageLeftCents(view)).toBe(40)
  })

  it('shows an ended free first week as the normal $1 week it rolls to (ENG-2496)', () => {
    const anchor = '2026-09-29T00:00:00.000Z'
    const allowance = { plan: 'free', weekly_limit_cents: 300, used_cents: 290, period_start: anchor, anchor_at: anchor }
    const view = usageSnapshotFromRead({ allowance, extraCents: 15, unlimited: false }, NOW)
    expect(view).toMatchObject({ plan: 'free', weeklyLimitCents: 100, usedCents: 0, extraCents: 15 })
    expect(usageLeftCents(view)).toBe(weeklyLeftCents(allowance, NOW) + 15)
    expect(usageLeftCents(view)).toBe(115)
  })

  it('shows an ended week as the full allowance and the next reset, without changing the plan', () => {
    const anchor = '2026-09-01T00:00:00.000Z'
    const view = usageSnapshotFromRead({
      allowance: {
        plan: 'none',
        weekly_limit_cents: 100,
        used_cents: 80,
        period_start: anchor,
        anchor_at: anchor,
      },
      extraCents: 25,
      unlimited: false,
      emailVerified: true,
    }, NOW)
    const nextReset = usageWindowStart(Date.parse(anchor), NOW) + 7 * 24 * 60 * 60 * 1000
    expect(view.plan).toBe('none')
    expect(view.usedCents).toBe(0)
    expect(view.weeklyLimitCents).toBe(100)
    expect(view.extraCents).toBe(25)
    expect(view.resetsAt).toBe(new Date(nextReset).toISOString())
    expect(Date.parse(view.resetsAt ?? '')).toBeGreaterThan(NOW)
    expect(usageLeftCents(view)).toBe(weeklyLeftCents({
      plan: 'none',
      weekly_limit_cents: 100,
      used_cents: 80,
      period_start: anchor,
    }, NOW) + 25)
  })
})
