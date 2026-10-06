import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-621 + ENG-624 — cheap "is there anything for the editorial sweep this minute?" probes.
 *
 * `/api/cron/editorial-sweep` runs every minute. Off-peak, the full tick still listed every active
 * routine and then ran six sweeps, each of which issued its own list query (including a scan of up
 * to 500 `pending` items hunting for half-finished confirms). With only a handful of active
 * routines, most minutes have nothing due: a proposed card whose deadline has not passed is not
 * work for this cron, and the pending-item repair scan is pure cost.
 *
 * ENG-624: a `confirmed`/`executing` plan is a day-long status, not "work this minute". The old
 * `hasOpenPlans` probe kept every confirmed day hot until completion. Skip only when nothing is
 * actually due: past-deadline proposed cards, half-finished confirms, completion-ready open plans,
 * in-flight execution, or a `made` piece whose `slot_at` has arrived.
 *
 * These probes are indexed `select id … limit 1` lookups (or a bounded id list). They OVER-include
 * rather than under-include: a false "has work" costs one full tick; a false idle skip would strand
 * a piece. Semantics of each sweep are unchanged — this only decides whether to enter them.
 */

/** Item states that mean a sweep has outward or settlement work regardless of slot time. */
const HOT_ITEM_STATUSES = ['queued', 'making', 'scheduled', 'publishing'] as const

/** Item states that mean an open plan still has unfinished execution or a future slot. */
const UNFINISHED_ITEM_STATUSES = [
  'queued',
  'making',
  'scheduled',
  'publishing',
] as const

/** Plan statuses completion and half-finished confirm still act on. */
const OPEN_PLAN_STATUSES = ['confirmed', 'executing'] as const

/**
 * Cap for the half-finished-confirm pending scan. Matching the repair's own bound: if this many
 * pending picks exist we cannot prove the confirmed+pending row is among them, so fail open.
 */
const HALF_FINISHED_PROBE_CAP = 200

/** Cap for open-plan ids when asking whether any of them is completion-ready. */
const OPEN_PLAN_PROBE_CAP = 200

/** Cap for active items on those open plans. Hitting it means we cannot prove idle — fail open. */
const ACTIVE_ITEM_PROBE_CAP = 500

/**
 * True when this tick should run the full editorial sweep.
 *
 * Short-circuits on the first hit so a busy minute pays one indexed probe, not five. A fully idle
 * minute never loads routines or full column projections.
 */
export async function hasEditorialSweepWork(
  service: SupabaseClient,
  now: Date,
): Promise<boolean> {
  if (await hasProposedPastDeadline(service, now)) return true
  if (await hasHalfFinishedConfirm(service)) return true
  if (await hasCompletionDue(service)) return true
  return hasDueInFlightItems(service, now)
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
 * Confirmed plan + pending pick/backup — the half-finished confirm repair. A proposed card with
 * pending picks is NOT this case (that is idle until `deadline_at`).
 */
async function hasHalfFinishedConfirm(service: SupabaseClient): Promise<boolean> {
  const { data: pending, error } = await service
    .from('daily_plan_items')
    .select('plan_id')
    .eq('execution_status', 'pending')
    .in('kind', ['pick', 'backup'])
    .limit(HALF_FINISHED_PROBE_CAP)

  if (error) throw new Error(`editorial idle probe (half-finished items) failed: ${error.message}`)
  if (!pending?.length) return false
  if (pending.length === HALF_FINISHED_PROBE_CAP) return true

  const planIds = [...new Set(pending.map((row) => row.plan_id).filter(Boolean))]
  if (planIds.length === 0) return false

  const { data: confirmed, error: planError } = await service
    .from('daily_plans')
    .select('id')
    .in('id', planIds)
    .eq('status', 'confirmed')
    .limit(1)

  if (planError) throw new Error(`editorial idle probe (half-finished plans) failed: ${planError.message}`)
  return (confirmed?.length ?? 0) > 0
}

/**
 * An open plan whose items are all terminal (or empty) — completion must stamp `completed`.
 * An open plan that still has pending/queued/made pieces is not completion-due this minute.
 */
async function hasCompletionDue(service: SupabaseClient): Promise<boolean> {
  const { data: open, error } = await service
    .from('daily_plans')
    .select('id')
    .in('status', [...OPEN_PLAN_STATUSES])
    .limit(OPEN_PLAN_PROBE_CAP)

  if (error) throw new Error(`editorial idle probe (open plans) failed: ${error.message}`)
  if (!open?.length) return false
  if (open.length === OPEN_PLAN_PROBE_CAP) return true

  const openIds = open.map((row) => row.id)
  const { data: unfinished, error: itemError } = await service
    .from('daily_plan_items')
    .select('plan_id')
    .in('plan_id', openIds)
    .in('execution_status', [...UNFINISHED_ITEM_STATUSES])
    .limit(ACTIVE_ITEM_PROBE_CAP)

  if (itemError) throw new Error(`editorial idle probe (completion items) failed: ${itemError.message}`)
  if ((unfinished?.length ?? 0) === ACTIVE_ITEM_PROBE_CAP) return true

  // A `made` piece is unfinished only while it has a slot to go out at. One with none waits for a
  // person (ENG-1072, `waitsForAPerson` in plan-completion.ts), so it must not hold a day open.
  const { data: madeSlotted, error: madeError } = await service
    .from('daily_plan_items')
    .select('plan_id')
    .in('plan_id', openIds)
    .eq('execution_status', 'made')
    .not('slot_at', 'is', null)
    .limit(ACTIVE_ITEM_PROBE_CAP)

  if (madeError) throw new Error(`editorial idle probe (completion made) failed: ${madeError.message}`)
  if ((madeSlotted?.length ?? 0) === ACTIVE_ITEM_PROBE_CAP) return true

  // Pending backups that were never swapped in are not effective picks; they must not hide a
  // completion-ready day. Pending picks are the half-finished-confirm case.
  const { data: pendingPicks, error: pendingError } = await service
    .from('daily_plan_items')
    .select('plan_id')
    .in('plan_id', openIds)
    .eq('execution_status', 'pending')
    .eq('kind', 'pick')
    .limit(ACTIVE_ITEM_PROBE_CAP)

  if (pendingError) throw new Error(`editorial idle probe (completion picks) failed: ${pendingError.message}`)
  if ((pendingPicks?.length ?? 0) === ACTIVE_ITEM_PROBE_CAP) return true

  const unfinishedPlans = new Set([
    ...(unfinished ?? []).map((row) => row.plan_id),
    ...(madeSlotted ?? []).map((row) => row.plan_id),
    ...(pendingPicks ?? []).map((row) => row.plan_id),
  ])
  return openIds.some((id) => !unfinishedPlans.has(id))
}

/**
 * Queued / making / scheduled / publishing pieces, or a `made` piece whose slot has arrived.
 * A `made` piece waiting for a later `slot_at` is not work for this minute.
 */
async function hasDueInFlightItems(service: SupabaseClient, now: Date): Promise<boolean> {
  const { data: hot, error: hotError } = await service
    .from('daily_plan_items')
    .select('id')
    .in('execution_status', [...HOT_ITEM_STATUSES])
    .limit(1)

  if (hotError) throw new Error(`editorial idle probe (hot items) failed: ${hotError.message}`)
  if ((hot?.length ?? 0) > 0) return true

  const { data: dueMade, error: madeError } = await service
    .from('daily_plan_items')
    .select('id')
    .eq('execution_status', 'made')
    .lte('slot_at', now.toISOString())
    .limit(1)

  if (madeError) throw new Error(`editorial idle probe (made due) failed: ${madeError.message}`)
  if ((dueMade?.length ?? 0) > 0) return true

  // Null slot_at cannot be timed; fail open so publish dispatch still sees the piece.
  const { data: unslotted, error: nullError } = await service
    .from('daily_plan_items')
    .select('id')
    .eq('execution_status', 'made')
    .is('slot_at', null)
    // ENG-1072 — a refreshed story approved after the day's last slot is made with no slot BY
    // DESIGN and waits for a person; it is not work for the sweep, and would otherwise wake it
    // every minute for good.
    .is('material->>approved_after_refresh_at', null)
    .limit(1)

  if (nullError) throw new Error(`editorial idle probe (made unslotted) failed: ${nullError.message}`)
  return (unslotted?.length ?? 0) > 0
}
