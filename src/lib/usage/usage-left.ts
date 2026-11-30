/**
 * ENG-1142 — usage left for a publisher, in US cents: this week's allowance left + extra usage.
 *
 * A read-only mirror of SQL `usage_remaining()` for responses that echo a balance (Music, Sound
 * Scenes). It never decides a charge — `usage_take` does, under a row lock — so a stale or missing
 * allowance row only makes the echoed number conservative. Returns null when the credits row
 * cannot be read.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { PLAN_WEEKLY_LIMIT_CENTS, type UsagePlan } from '@/lib/usage/prices'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const PLANS: readonly UsagePlan[] = ['none', 'free', 'creator', 'editor', 'producer', 'publisher']

/**
 * ENG-2496: the weekly limit after an ended week rolls. Mirror of `usage_lock_and_roll`: a free
 * week goes back to the normal free limit (so a $3 first week becomes $1); other plans keep theirs.
 */
export function rolledWeeklyLimitCents(plan: string | null | undefined, storedLimitCents: number): number {
  return plan === 'free' ? PLAN_WEEKLY_LIMIT_CENTS.free : storedLimitCents
}

export function weeklyLeftCents(
  allowance: { plan?: string | null; weekly_limit_cents: number; used_cents: number; period_start: string } | null | undefined,
  now: number = Date.now(),
): number {
  if (!allowance) return 0
  const limit = Math.max(0, allowance.weekly_limit_cents)
  const start = Date.parse(allowance.period_start)
  if (Number.isFinite(start) && now >= start + WEEK_MS) return Math.max(0, rolledWeeklyLimitCents(allowance.plan, limit))
  return Math.max(0, limit - Math.max(0, allowance.used_cents))
}

export type UsageAllowanceRead = {
  plan: string
  weekly_limit_cents: number
  used_cents: number
  period_start: string
  anchor_at?: string | null
}

/** Start of the 7-day window that contains `now`, counted from `anchorMs`. Mirror of SQL `usage_window_start`. */
export function usageWindowStart(anchorMs: number, now: number): number {
  if (!Number.isFinite(anchorMs)) return now
  if (now <= anchorMs) return anchorMs
  return anchorMs + Math.floor((now - anchorMs) / WEEK_MS) * WEEK_MS
}

function wholeCents(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

function planOf(value: string | null | undefined): UsagePlan {
  return PLANS.includes(value as UsagePlan) ? value as UsagePlan : 'none'
}

/**
 * Snapshot for a plain read of `credits` and `usage_allowances`.
 * A missing allowance stays plan `none` with no weekly limit. An ended week shows the allowance
 * the week rolls to (a free first week rolls to the normal free limit) and the next reset. The stored plan is not changed. This function does not write.
 */
export function usageSnapshotFromRead(input: {
  allowance: UsageAllowanceRead | null
  extraCents: number
  unlimited: boolean
  emailVerified?: boolean
}, now: number): UsageSnapshot {
  const extraCents = wholeCents(input.extraCents)
  const email = typeof input.emailVerified === 'boolean' ? { emailVerified: input.emailVerified } : {}
  if (!input.allowance) {
    return {
      plan: 'none',
      weeklyLimitCents: 0,
      usedCents: 0,
      resetsAt: null,
      extraCents,
      isStaff: input.unlimited,
      ...email,
    }
  }
  const plan = planOf(input.allowance.plan)
  const weeklyLimitCents = wholeCents(input.allowance.weekly_limit_cents)
  const start = Date.parse(input.allowance.period_start)
  const ended = Number.isFinite(start) && now >= start + WEEK_MS
  if (!ended) {
    return {
      plan,
      weeklyLimitCents,
      usedCents: wholeCents(input.allowance.used_cents),
      resetsAt: Number.isFinite(start) ? new Date(start + WEEK_MS).toISOString() : null,
      extraCents,
      isStaff: input.unlimited,
      ...email,
    }
  }
  const anchor = Date.parse(input.allowance.anchor_at ?? '')
  const windowStart = usageWindowStart(Number.isFinite(anchor) ? anchor : start, now)
  return {
    plan,
    weeklyLimitCents: rolledWeeklyLimitCents(plan, weeklyLimitCents),
    usedCents: 0,
    resetsAt: new Date(windowStart + WEEK_MS).toISOString(),
    extraCents,
    isStaff: input.unlimited,
    ...email,
  }
}

export async function readUsageLeftCents(service: SupabaseClient, publisherId: string): Promise<number | null> {
  const { data: credits, error } = await service.from('credits').select('balance').eq('publisher_id', publisherId).maybeSingle()
  if (error || typeof credits?.balance !== 'number') return null
  const { data: allowance } = await service
    .from('usage_allowances')
    .select('plan, weekly_limit_cents, used_cents, period_start')
    .eq('publisher_id', publisherId)
    .maybeSingle()
  return weeklyLeftCents(allowance) + Math.max(0, credits.balance)
}
