import { describe, expect, it } from 'vitest'
import {
  balanceForUsage,
  formatUsageChip,
  formatUsageLeft,
  STAFF_UNLIMITED_BALANCE,
  usageChipLabel,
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

  it('never blocks staff and labels them unlimited', () => {
    const staff = { ...free, isStaff: true, extraCents: 0 }
    expect(balanceForUsage(staff)).toBe(STAFF_UNLIMITED_BALANCE)
    expect(formatUsageChip(balanceForUsage(staff))).toBe('Unlimited')
    expect(usageChipLabel(balanceForUsage(staff))).toBe('Staff — unlimited usage')
    expect(formatUsageLeft(staff, null)).toBe('Staff — unlimited')
  })

  it('shows usage left in dollars, and a dash while loading', () => {
    expect(formatUsageChip(1300)).toBe('$13.00')
    expect(formatUsageChip(null)).toBe('—')
    expect(usageChipLabel(5)).toBe('$0.05 of usage left')
    expect(formatUsageLeft(free, null)).toBe('$13.00 left')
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
