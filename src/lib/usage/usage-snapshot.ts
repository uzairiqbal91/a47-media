/**
 * ENG-1142 — the usage a person has left, as the browser sees it. Browser-safe, no imports
 * beyond the price module.
 *
 * `/api/credits` and the layouts build this from the `usage_summary` RPC. Every amount is US cents.
 * "Left" = this week's allowance left + extra usage. Staff are never blocked or charged.
 */
import { PLAN_WEEKLY_LIMIT_CENTS, type UsagePlan } from '@/lib/usage/prices'

export interface UsageSnapshot {
  plan: UsagePlan
  weeklyLimitCents: number
  usedCents: number
  /** ISO time the weekly allowance resets. */
  resetsAt: string | null
  extraCents: number
  /**
   * Never blocked or charged: `publishers.unlimited_usage` (usage_summary's `is_staff` column). Since
   * 14 Oct 2026 this is NOT every staff member — admin access is separate.
   */
  isStaff: boolean
  /**
   * ENG-1142 (b): whether the account's email is confirmed, when the server knows. Plan 'none'
   * means "verify your email" only when this is false; otherwise the plan is paused or ended.
   */
  emailVerified?: boolean
  /**
   * ENG-1417: why an account on plan 'none' gets no free usage (usage_summary's `free_usage_block`).
   * Absent when there is no such reason: free usage, a paid plan, only the email still to confirm,
   * or a paid plan that was paused or ended.
   */
  freeUsageBlock?: FreeUsageBlock
}

/** 'email_domain': not Google and the domain is not trusted. 'inbox_taken': an earlier account uses the inbox. */
export type FreeUsageBlock = 'email_domain' | 'inbox_taken'

function freeUsageBlock(value: unknown): { freeUsageBlock: FreeUsageBlock } | Record<string, never> {
  return value === 'email_domain' || value === 'inbox_taken' ? { freeUsageBlock: value } : {}
}

/**
 * The number the studios compare a cost against (`balance >= cost`). Staff are never blocked, so
 * they get the largest safe integer — never shown, because the usage bar checks `isStaff` first.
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

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/**
 * ENG-2496: the weekly limit after an ended week rolls. Mirror of `usage_lock_and_roll`: a free
 * week goes back to the normal free limit (a $3 first week becomes $1); other plans keep theirs.
 */
export function rolledWeeklyLimitCents(plan: string | null | undefined, storedLimitCents: number): number {
  return plan === 'free' ? PLAN_WEEKLY_LIMIT_CENTS.free : storedLimitCents
}

/**
 * ENG-1142 (b): the snapshot as it stands at `now`. Once `resetsAt` has passed the weekly window has
 * rolled (the SQL rolls it lazily on the next read or charge): nothing used this week yet, a free
 * first week is back to the normal free limit, and the next reset is the following whole week. `now` null (clock not known yet) = unchanged.
 */
export function rolledUsage(usage: UsageSnapshot | null, now: number | null): UsageSnapshot | null {
  if (!usage || now === null || !usage.resetsAt) return usage
  const resetsAt = Date.parse(usage.resetsAt)
  if (!Number.isFinite(resetsAt) || now < resetsAt) return usage
  const weeks = Math.floor((now - resetsAt) / WEEK_MS) + 1
  return {
    ...usage,
    weeklyLimitCents: rolledWeeklyLimitCents(usage.plan, usage.weeklyLimitCents),
    usedCents: 0,
    resetsAt: new Date(resetsAt + weeks * WEEK_MS).toISOString(),
  }
}

/** What `useCreditBalance().balance` carries: usage left in cents, or unlimited for staff. */
export function balanceForUsage(usage: UsageSnapshot | null): number | null {
  if (!usage) return null
  return usage.isStaff ? STAFF_UNLIMITED_BALANCE : usageLeftCents(usage)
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
    ...freeUsageBlock(r.free_usage_block),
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
    ...(typeof b.emailVerified === 'boolean' ? { emailVerified: b.emailVerified } : {}),
    ...freeUsageBlock(b.freeUsageBlock),
  }
}
