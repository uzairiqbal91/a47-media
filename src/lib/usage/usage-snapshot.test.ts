import { describe, expect, it } from 'vitest'
import {
  balanceForUsage,
  rolledUsage,
  STAFF_UNLIMITED_BALANCE,
  usageLeftCents,
  usageSnapshotFromResponse,
  usageSnapshotFromSummaryRow,
  weeklyLeftCents,
  type UsageSnapshot,
} from './usage-snapshot'
import { packUsageCents } from './pack-usage'
import { CENTS_PER_OLD_CREDIT } from './prices'

const free: UsageSnapshot = {
  plan: 'free',
  weeklyLimitCents: 100,
  usedCents: 40,
  resetsAt: '2026-10-08T00:00:00.000Z',
  extraCents: 1240,
  isStaff: false,
}

describe('usage snapshot', () => {
  it('counts weekly left plus extra usage', () => {
    expect(weeklyLeftCents(free)).toBe(60)
    expect(usageLeftCents(free)).toBe(1300)
    expect(balanceForUsage(free)).toBe(1300)
    expect(weeklyLeftCents({ ...free, usedCents: 150 })).toBe(0)
  })

  it('rolls the week locally once resetsAt has passed (bar and gates are never stale)', () => {
    const at = Date.parse(free.resetsAt!)
    expect(rolledUsage(free, at - 1)).toBe(free)
    expect(rolledUsage(free, null)).toBe(free)
    const rolled = rolledUsage(free, at + 1000)!
    expect(rolled).toMatchObject({ usedCents: 0, extraCents: 1240, resetsAt: '2026-10-15T00:00:00.000Z' })
    expect(balanceForUsage(rolled)).toBe(1340)
    expect(rolledUsage(free, at + 8 * 24 * 60 * 60 * 1000)!.resetsAt).toBe('2026-10-22T00:00:00.000Z')
  })

  it('never blocks staff', () => {
    const staff = { ...free, isStaff: true, extraCents: 0 }
    expect(balanceForUsage(staff)).toBe(STAFF_UNLIMITED_BALANCE)
    expect(balanceForUsage(null)).toBeNull()
  })

  it('reads the usage_summary row and the /api/credits body into the same shape', () => {
    expect(usageSnapshotFromSummaryRow({
      plan: 'free', weekly_limit_cents: 100, used_cents: 40, resets_at: free.resetsAt, extra_cents: 1240, is_staff: false,
    })).toEqual(free)
    expect(usageSnapshotFromResponse({ ...free, balance: 1240 })).toEqual(free)
    expect(usageSnapshotFromResponse({ balance: 30 })).toBeNull()
    expect(usageSnapshotFromSummaryRow(null)).toBeNull()
    expect(usageSnapshotFromSummaryRow({ plan: 'gold', weekly_limit_cents: -5 })).toMatchObject({ plan: 'none', weeklyLimitCents: 0 })
  })
})

describe('packUsageCents', () => {
  it('adds the old credits at the conversion rate', () => {
    expect(packUsageCents(60)).toBe(60 * CENTS_PER_OLD_CREDIT)
    expect(packUsageCents(0)).toBe(0)
    expect(packUsageCents(Number.NaN)).toBe(0)
  })
})
