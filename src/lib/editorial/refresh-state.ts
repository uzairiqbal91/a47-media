import type { DailyPlanRow } from '@/types/database'

/**
 * ENG-1072 — what a card's refresh state is, read from the plan row alone. PURE and import-free so
 * the Today card (a client component) can read it without reaching the server-side run
 * (`refresh-run.ts` pulls in the morning pack, the model and the database).
 */

/** A lock older than this is a run that died at its function limit (300 s) without clearing it. */
export const REFRESH_LOCK_STALE_MS = 6 * 60_000
/** Refreshes an owner may use on one day's card (Andre, 6 Oct). Staff are not limited. */
export const OWNER_REFRESHES_PER_DAY = 2

/** What `daily_plans.context` records about refreshes. */
export interface RefreshRecord {
  /** Every refresh started today, staff and nothing-new included — the scan charge key's sequence. */
  refresh_count?: number
  /** Refreshes that counted against the owner's daily allowance. */
  owner_refreshes?: number
  /** When the card last gained stories (the morning, or a refresh that brought some). */
  last_card_at?: string
  last_refresh?: {
    at: string
    outcome: 'refreshed' | 'nothing_new' | 'failed' | 'plan_moved'
    since: string
    new?: number
    replaced?: number
  }
}

export function refreshRecordOf(plan: Pick<DailyPlanRow, 'context'>): RefreshRecord {
  const context = (plan.context ?? {}) as Record<string, unknown>
  return {
    refresh_count: typeof context.refresh_count === 'number' ? context.refresh_count : 0,
    owner_refreshes: typeof context.owner_refreshes === 'number' ? context.owner_refreshes : 0,
    last_card_at: typeof context.last_card_at === 'string' ? context.last_card_at : undefined,
    last_refresh: (context.last_refresh as RefreshRecord['last_refresh']) ?? undefined,
  }
}

/** True while a refresh holds the card's lock. */
export function isRefreshing(plan: Pick<DailyPlanRow, 'refreshing_since'>, now: Date): boolean {
  const since = plan.refreshing_since ? Date.parse(plan.refreshing_since) : Number.NaN
  return Number.isFinite(since) && now.getTime() - since < REFRESH_LOCK_STALE_MS
}

/** Posts are read from here: when the card last gained stories. */
export function refreshSince(plan: Pick<DailyPlanRow, 'context' | 'proposed_at' | 'created_at'>): Date {
  return new Date(refreshRecordOf(plan).last_card_at ?? plan.proposed_at ?? plan.created_at)
}

