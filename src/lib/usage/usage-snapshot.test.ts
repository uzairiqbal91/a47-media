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

  it('rolls a free $3 first week to the normal $1 week, and keeps a paid limit (ENG-2496)', () => {
    const at = Date.parse(free.resetsAt!)
    const firstWeek = { ...free, weeklyLimitCents: 300, usedCents: 290, extraCents: 0 }
    expect(rolledUsage(firstWeek, at - 1)).toMatchObject({ weeklyLimitCents: 300, usedCents: 290 })
    const rolled = rolledUsage(firstWeek, at + 1000)!
    expect(rolled).toMatchObject({ weeklyLimitCents: 100, usedCents: 0 })
    expect(balanceForUsage(rolled)).toBe(100)
    const creator = { ...free, plan: 'creator' as const, weeklyLimitCents: 375, usedCents: 375, extraCents: 0 }
    expect(rolledUsage(creator, at + 1000)).toMatchObject({ weeklyLimitCents: 375, usedCents: 0 })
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

  it('ENG-1417: carries the free-plan gate reason from usage_summary and /api/credits, and drops anything else', () => {
    const none = { plan: 'none', weekly_limit_cents: 0, used_cents: 0, resets_at: null, extra_cents: 0, is_staff: false }
    expect(usageSnapshotFromSummaryRow({ ...none, free_usage_block: 'email_domain' })).toMatchObject({ freeUsageBlock: 'email_domain' })
    expect(usageSnapshotFromSummaryRow({ ...none, free_usage_block: 'inbox_taken' })).toMatchObject({ freeUsageBlock: 'inbox_taken' })
    expect(usageSnapshotFromSummaryRow({ ...none, free_usage_block: null })).not.toHaveProperty('freeUsageBlock')
    expect(usageSnapshotFromSummaryRow({ ...none, free_usage_block: 'banned' })).not.toHaveProperty('freeUsageBlock')
    const body = { ...free, plan: 'none', weeklyLimitCents: 0, freeUsageBlock: 'inbox_taken' }
    expect(usageSnapshotFromResponse(body)).toMatchObject({ freeUsageBlock: 'inbox_taken' })
    expect(usageSnapshotFromResponse({ ...body, freeUsageBlock: null })).not.toHaveProperty('freeUsageBlock')
  })
})

describe('packUsageCents', () => {
  it('adds the old credits at the conversion rate', () => {
    expect(packUsageCents(60)).toBe(60 * CENTS_PER_OLD_CREDIT)
    expect(packUsageCents(0)).toBe(0)
    expect(packUsageCents(Number.NaN)).toBe(0)
  })
})
