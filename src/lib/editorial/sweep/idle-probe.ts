import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-621 — cheap "is there anything for the editorial sweep this minute?" probes.
 *
 * `/api/cron/editorial-sweep` runs every minute. Off-peak, the full tick still listed every active
 * routine and then ran six sweeps, each of which issued its own list query (including a scan of up
 * to 500 `pending` items hunting for half-finished confirms). With only a handful of active
 * routines, most minutes have nothing due: a proposed card whose deadline has not passed is not
 * work for this cron, and the pending-item repair scan is pure cost.
 *
 * These probes are indexed `select id … limit 1` lookups. They deliberately OVER-include rather
 * than under-include: a false "has work" costs one full tick; a false idle skip would strand a
 * piece. Semantics of each sweep are unchanged — this only decides whether to enter them.
 */

/** Item states that mean a sweep has outward or settlement work this minute. */
const IN_FLIGHT_ITEM_STATUSES = ['queued', 'making', 'made', 'scheduled', 'publishing'] as const

/** Plan states that mean deadline repair or completion still has something to derive. */
const OPEN_PLAN_STATUSES = ['confirmed', 'executing'] as const

/**
 * True when this tick should run the full editorial sweep.
 *
 * Short-circuits on the first hit so a busy minute pays one indexed probe, not three. A fully idle
 * minute pays at most three `limit 1` reads and never loads routines or full column projections.
 */
export async function hasEditorialSweepWork(
  service: SupabaseClient,
  now: Date,
): Promise<boolean> {
  if (await hasProposedPastDeadline(service, now)) return true
  if (await hasOpenPlans(service)) return true
  return hasInFlightItems(service)
}

/** Proposed cards whose silence window has closed — the deadline sweep's index. */
async function hasProposedPastDeadline(service: SupabaseClient, now: Date): Promise<boolean> {
  const { data, error } = await service
    .from('daily_plans')
    .select('id')
    .eq('status', 'proposed')
    .lte('deadline_at', now.toISOString())
    .limit(1)

  if (error) throw new Error(`editorial idle probe (deadline) failed: ${error.message}`)
  return (data?.length ?? 0) > 0
}

/**
 * Confirmed / executing plans — covers completion and the half-finished-confirm repair (those plans
 * are already `confirmed` with `pending` picks; the idle path must not skip them just because no
 * item is in an in-flight execution state yet).
 */
async function hasOpenPlans(service: SupabaseClient): Promise<boolean> {
  const { data, error } = await service
    .from('daily_plans')
    .select('id')
    .in('status', [...OPEN_PLAN_STATUSES])
    .limit(1)

  if (error) throw new Error(`editorial idle probe (open plans) failed: ${error.message}`)
  return (data?.length ?? 0) > 0
}

/**
 * Queued / in-flight / publishing pieces. Includes `publishing` even when the routine is paused or
 * the workspace is archived — publish settlement is the one sweep that must still finish those.
 */
async function hasInFlightItems(service: SupabaseClient): Promise<boolean> {
  const { data, error } = await service
    .from('daily_plan_items')
    .select('id')
    .in('execution_status', [...IN_FLIGHT_ITEM_STATUSES])
    .limit(1)

  if (error) throw new Error(`editorial idle probe (items) failed: ${error.message}`)
  return (data?.length ?? 0) > 0
}
