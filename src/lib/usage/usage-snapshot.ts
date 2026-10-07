/**
 * ENG-1142 — the usage a person has left, as the browser sees it. Browser-safe, no imports
 * beyond the price module.
 *
 * `/api/credits` and the layouts build this from the `usage_summary` RPC. Every amount is US cents.
 * "Left" = this week's allowance left + extra usage. Staff are never blocked or charged.
 */
import { formatUsageDollars, type UsagePlan } from '@/lib/usage/prices'

export interface UsageSnapshot {
  plan: UsagePlan
  weeklyLimitCents: number
  usedCents: number
  /** ISO time the weekly allowance resets. */
  resetsAt: string | null
  extraCents: number
  isStaff: boolean
}

/**
 * The number the studios compare a cost against (`balance >= cost`). Staff are never blocked, so
 * they get the largest safe integer — never shown, because every chip checks `isStaff` first.
 */
export const STAFF_UNLIMITED_BALANCE = Number.MAX_SAFE_INTEGER

const PLANS: readonly UsagePlan[] = ['none', 'free', 'creator', 'editor', 'producer', 'publisher']

function cents(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

/** Weekly allowance left this window, in cents. */
export function weeklyLeftCents(usage: UsageSnapshot): number {
  return Math.max(0, usage.weeklyLimitCents - usage.usedCents)
}

/** Weekly left + extra usage, in cents. */
export function usageLeftCents(usage: UsageSnapshot): number {
  return weeklyLeftCents(usage) + Math.max(0, usage.extraCents)
}

/** What `useCreditBalance().balance` carries: usage left in cents, or unlimited for staff. */
export function balanceForUsage(usage: UsageSnapshot | null): number | null {
  if (!usage) return null
  return usage.isStaff ? STAFF_UNLIMITED_BALANCE : usageLeftCents(usage)
}

/** "$1.23 left" / "Staff — unlimited" for a header chip. */
export function formatUsageLeft(usage: UsageSnapshot | null, balance: number | null): string | null {
  if (usage?.isStaff || balance === STAFF_UNLIMITED_BALANCE) return 'Staff — unlimited'
  const left = usage ? usageLeftCents(usage) : balance
  if (left === null || left === undefined) return null
  return `${formatUsageDollars(Math.max(0, left))} left`
}

/** One `usage_summary` RPC row → a snapshot. Null when the row is missing or malformed. */
export function usageSnapshotFromSummaryRow(row: unknown): UsageSnapshot | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  const plan = PLANS.includes(r.plan as UsagePlan) ? (r.plan as UsagePlan) : 'none'
  return {
    plan,
    weeklyLimitCents: cents(r.weekly_limit_cents),
    usedCents: cents(r.used_cents),
    resetsAt: typeof r.resets_at === 'string' ? r.resets_at : null,
    extraCents: cents(r.extra_cents),
    isStaff: r.is_staff === true,
  }
}

/** `/api/credits` JSON → a snapshot. Null when the body is not the usage shape. */
export function usageSnapshotFromResponse(body: unknown): UsageSnapshot | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (typeof b.weeklyLimitCents !== 'number' || typeof b.extraCents !== 'number') return null
  return {
    plan: PLANS.includes(b.plan as UsagePlan) ? (b.plan as UsagePlan) : 'none',
    weeklyLimitCents: cents(b.weeklyLimitCents),
    usedCents: cents(b.usedCents),
    resetsAt: typeof b.resetsAt === 'string' ? b.resetsAt : null,
    extraCents: cents(b.extraCents),
    isStaff: b.isStaff === true,
  }
}

/** Chip value: "—" while loading, "Unlimited" for staff, else "$1.23" of usage left. */
export function formatUsageChip(balance: number | null): string {
  if (balance === null) return '—'
  if (balance >= STAFF_UNLIMITED_BALANCE) return 'Unlimited'
  return formatUsageDollars(Math.max(0, balance))
}

/** Screen-reader label for a usage chip. */
export function usageChipLabel(balance: number | null): string {
  if (balance === null) return 'Usage loading'
  if (balance >= STAFF_UNLIMITED_BALANCE) return 'Staff — unlimited usage'
  return `${formatUsageDollars(Math.max(0, balance))} of usage left`
}
