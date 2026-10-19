/**
 * ENG-1422 — what free usage costs us today. Observe only: this reads and alerts, it never limits
 * anyone.
 *
 * "Free usage" is the vendor cost of non-staff users without a paid plan (`usage_allowances.plan`
 * 'none', 'free', or no row yet). The sum runs in `free_tier_vendor_spend` (one SQL pass, so no
 * PostgREST page can clip it). The ENG-1362 farm cost about $20–30 a day; normal free usage is a
 * few dollars at most.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/** Alert once free usage has cost this much in one UTC day. Ken, 19 Oct 2026. */
export const FREE_TIER_DAILY_ALERT_USD = 20

/** Urgent kind (emails and rings the bell, see `urgent-alerts.ts`). One static key: one row per incident. */
export const FREE_TIER_SPEND_ALERT = { kind: 'free_tier_spend', dedupeKey: 'free_tier_spend_daily' } as const
/** The check itself failed. Panel only: "we did not look" is not "free usage is fine". */
export const FREE_TIER_SPEND_PROBE_ALERT = { kind: 'free_tier_spend_probe', dedupeKey: 'free_tier_spend_probe_failed' } as const

export interface FreeTierSpend {
  usd: number
  users: number
  top: Array<{ userId: string; usd: number }>
}

export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

export async function readFreeTierSpend(service: SupabaseClient, since: Date, until: Date): Promise<FreeTierSpend> {
  const { data, error } = await service.rpc('free_tier_vendor_spend', {
    p_since: since.toISOString(),
    p_until: until.toISOString(),
  })
  if (error) throw new Error(`free-tier spend read failed: ${error.message}`)
  const raw = (data ?? {}) as { usd?: unknown; users?: unknown; top?: unknown }
  const top = Array.isArray(raw.top) ? (raw.top as Array<{ user_id?: unknown; usd?: unknown }>) : []
  return {
    usd: Number(raw.usd ?? 0),
    users: Number(raw.users ?? 0),
    top: top.map((row) => ({ userId: String(row.user_id), usd: Number(row.usd ?? 0) })),
  }
}

export function freeTierSpendMessage(spend: FreeTierSpend, day: Date): string {
  const date = day.toISOString().slice(0, 10)
  return `Free usage has cost $${spend.usd.toFixed(2)} so far on ${date} (UTC) across ${spend.users} accounts — over the $${FREE_TIER_DAILY_ALERT_USD}/day alert line. Check for an account farm. Nothing has been blocked.`
}
