/**
 * ENG-1142 — usage left for a publisher, in US cents: this week's allowance left + extra usage.
 *
 * A read-only mirror of SQL `usage_remaining()` for responses that echo a balance (Music, Sound
 * Scenes). It never decides a charge — `usage_take` does, under a row lock — so a stale or missing
 * allowance row only makes the echoed number conservative. Returns null when the credits row
 * cannot be read.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export function weeklyLeftCents(
  allowance: { weekly_limit_cents: number; used_cents: number; period_start: string } | null | undefined,
  now: number = Date.now(),
): number {
  if (!allowance) return 0
  const limit = Math.max(0, allowance.weekly_limit_cents)
  const start = Date.parse(allowance.period_start)
  if (Number.isFinite(start) && now >= start + WEEK_MS) return limit
  return Math.max(0, limit - Math.max(0, allowance.used_cents))
}

export async function readUsageLeftCents(service: SupabaseClient, publisherId: string): Promise<number | null> {
  const { data: credits, error } = await service.from('credits').select('balance').eq('publisher_id', publisherId).maybeSingle()
  if (error || typeof credits?.balance !== 'number') return null
  const { data: allowance } = await service
    .from('usage_allowances')
    .select('weekly_limit_cents, used_cents, period_start')
    .eq('publisher_id', publisherId)
    .maybeSingle()
  return weeklyLeftCents(allowance) + Math.max(0, credits.balance)
}
