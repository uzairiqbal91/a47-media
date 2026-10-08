import type { SupabaseClient } from '@supabase/supabase-js'

import type { EditorialRoutineRow } from '@/types/database'

import { runMorningPlan, type MorningRunDeps, type MorningRunOutcome } from './morning-run'
import { MORNING_MODEL_WORST_CASE_MS } from './morning-prompt'
import { markPlanFailed } from './plan-store'
import { listActiveRoutines } from './routine-store'
import { isMorningWindow, localDateFor } from './time'
import { STALE_PLANNING_MS } from './types'

/**
 * ENG-532 (ENG-529 U2) — the morning sweep: which routines plan a day this minute, and the reaper.
 *
 * ── Why the loop is not in the route ──
 * The route is a Bearer check and a JSON response. Everything with a decision in it — is this
 * routine in its window, has it already run today, is there budget left for another — is here,
 * where it can be run against a fake clock and a fake client without an HTTP request.
 *
 * ── Vercel crons are UTC and are NOT serialised ──
 * So this runs every minute, works out "is it 08:30 where this client lives" in code, and treats
 * every claim as a compare-and-set. Two invocations inside one minute is a normal event: both may
 * pick the same routine, and `claimPlanForDate`'s UNIQUE index means exactly one of them plans the
 * day and the other reports `already_planned` having spent nothing.
 *
 * ── `last_morning_run_date` is a SKIP HINT, never the guard ──
 * It is stamped only AFTER a claim succeeds, and it is read only to avoid re-entering a routine
 * that has already planned today. If it were the guard, a crash between the stamp and the claim
 * would lose the day; because the claim is the guard, a lost stamp costs one wasted read.
 *
 * ── Idle minutes (ENG-621 / ENG-624) ──
 * Before the reaper loop and before any morning run, a thin stale-planning existence check plus a
 * schedule-only due probe decide whether this minute has work. The full routine projection loads
 * only when something is due. Off-peak the response carries `skipped_idle: true` and no plan claim
 * is attempted.
 */

/** Total wall-clock the sweep may use. The route's `maxDuration` is 300; this leaves the margin. */
export const SWEEP_BUDGET_MS = 285_000

/**
 * Stop starting new routines when less than this is left.
 *
 * A routine started with less time than it can consume is a routine that gets killed mid-flight,
 * and the cost is not one lost card: `claimPlanForDate` has already inserted the row, so the plan
 * sits in `planning` where `(routine_id, plan_date)` UNIQUE blocks every retry until the reaper
 * frees it 20 minutes later — most of the morning window — and the reclaim bumps `attempt`, which
 * changes the scan idempotency key and charges both trending scans a SECOND time.
 *
 * ⚠ DERIVED, NOT GUESSED. This read 120 s while `MORNING_TIMEOUT_MS` was raised to 240 s, so the
 * sweep would start a routine with half the time one model call was allowed to take. Three
 * hand-tuned numbers in three files is how that happens; `morning-budget.test.ts` now asserts the
 * chain against the route's own ceiling.
 *
 * The pack allowance is the footage step's own budget (90 s) plus room for the two scans and the
 * reads around them. Reserving the true worst case means a busy minute starts fewer routines — and
 * a deferred routine runs 60 seconds later with a full budget, which is strictly better than a
 * stranded one blocking its own retry for twenty minutes.
 */
export const MORNING_PACK_ALLOWANCE_MS = 100_000

export const MIN_MS_PER_ROUTINE = MORNING_MODEL_WORST_CASE_MS + MORNING_PACK_ALLOWANCE_MS

export interface MorningSweepSummary {
  considered: number
  proposed: number
  empty: number
  already_planned: number
  failed: number
  skipped_paused: number
  /** Routines in their window that the budget could not reach this minute. */
  deferred: number
  /** Plans stuck in `planning` past {@link STALE_PLANNING_MS} that this sweep failed. */
  reaped: number
  /**
   * ENG-621 — true when nothing was due and no stale planning row needed reaping.
   * Present on every response so Vercel cron logs can filter off-peak no-ops.
   */
  skipped_idle: boolean
}

export interface RunMorningSweepInput {
  now?: Date
  deps?: MorningRunDeps
  /** Test seam for the budget clock. Production reads `Date.now`. */
  clock?: () => number
}

export async function runMorningSweep(
  client: SupabaseClient,
  input: RunMorningSweepInput = {},
): Promise<MorningSweepSummary> {
  const now = input.now ?? new Date()
  const clock = input.clock ?? (() => Date.now())
  const startedAt = clock()

  const summary: MorningSweepSummary = {
    considered: 0,
    proposed: 0,
    empty: 0,
    already_planned: 0,
    failed: 0,
    skipped_paused: 0,
    deferred: 0,
    reaped: 0,
    skipped_idle: false,
  }

  // Thin existence check first (indexed `daily_plans_stale_planning_idx`). Avoids the reaper's
  // fuller select when there is nothing stuck — the common off-peak case.
  const hasStale = await hasStalePlanning(client, now)

  // Schedule-only columns + archived-workspace inner join. The full ROUTINE_COLUMNS projection
  // (format prefs, off-limits, platforms, …) loads only when a hint is actually due.
  const dueHintIds = (await listActiveRoutineDueHints(client))
    .filter((routine) => isDueThisMinute(routine, now))
    .map((routine) => routine.id)
  summary.considered = dueHintIds.length

  if (!hasStale && dueHintIds.length === 0) {
    summary.skipped_idle = true
    return summary
  }

  // The reaper runs before planning when there is something to free. A plan stuck in `planning`
  // blocks its own day's retry, so freeing it before the sweep chooses routines means a routine
  // whose earlier attempt died can be reclaimed in this same invocation rather than tomorrow.
  if (hasStale) {
    summary.reaped = await reapStalePlanning(client, now)
  }

  if (dueHintIds.length === 0) {
    return summary
  }

  const dueHintSet = new Set(dueHintIds)
  const due = (await listActiveRoutines(client)).filter((routine) => dueHintSet.has(routine.id))

  for (const routine of due) {
    if (clock() - startedAt > SWEEP_BUDGET_MS - MIN_MS_PER_ROUTINE) {
      // Not a failure and not a skip: the routine is still in its window (30 minutes wide, for
      // exactly this reason) and the next minute's invocation will reach it.
      summary.deferred += 1
      continue
    }

    let outcome: MorningRunOutcome
    try {
      const result = await runMorningPlan(client, { routine, now, deps: input.deps })
      outcome = result.outcome
      if (result.outcome === 'proposed' || result.outcome === 'empty') {
        await stampLastMorningRun(client, routine, localDateFor(routine, now))
      }
    } catch (error) {
      // `runMorningPlan` handles its own failures and marks its own plan; reaching here means the
      // claim itself threw. One routine's bad row must not end the sweep for everyone else.
      console.error('[morning-sweep] a routine threw outside its own handler', {
        routineId: routine.id,
        error: error instanceof Error ? error.message : String(error),
      })
      outcome = 'failed'
    }

    countOutcome(summary, outcome)
  }

  return summary
}

/** Schedule columns only — enough for `isDueThisMinute` without the full routine projection. */
const DUE_HINT_COLUMNS = 'id, status, timezone, morning_time, last_morning_run_date'

type RoutineDueHint = Pick<
  EditorialRoutineRow,
  'id' | 'status' | 'timezone' | 'morning_time' | 'last_morning_run_date'
>

/**
 * ENG-624 — cheap due-probe before plan work. Same archived-workspace inner join as
 * `listActiveRoutines`, but only the five columns the due filter reads.
 */
async function listActiveRoutineDueHints(client: SupabaseClient): Promise<RoutineDueHint[]> {
  const { data, error } = await client
    .from('editorial_routines')
    .select(`${DUE_HINT_COLUMNS}, client_workspaces!inner(archived_at)`)
    .eq('status', 'active')
    .is('client_workspaces.archived_at', null)

  if (error) throw new Error(`editorial_routines due-hint list failed: ${error.message}`)

  return ((data ?? []) as (RoutineDueHint & { client_workspaces?: unknown })[]).map((row) => {
    const { client_workspaces: _joined, ...hint } = row
    return hint
  })
}

/**
 * Indexed existence probe for the reaper. `select id … limit 1` on the partial planning index —
 * not the fuller column projection `reapStalePlanning` uses when it actually has work.
 */
export async function hasStalePlanning(client: SupabaseClient, now: Date): Promise<boolean> {
  const cutoff = new Date(now.getTime() - STALE_PLANNING_MS).toISOString()

  const { data, error } = await client
    .from('daily_plans')
    .select('id')
    .eq('status', 'planning')
    .lt('updated_at', cutoff)
    .limit(1)

  if (error) {
    console.error('[morning-sweep] stale-planning idle probe failed', { error: error.message })
    // Fail open into the reaper: a probe error must not hide a stuck day.
    return true
  }

  return (data?.length ?? 0) > 0
}

function countOutcome(summary: MorningSweepSummary, outcome: MorningRunOutcome): void {
  switch (outcome) {
    case 'proposed':
      summary.proposed += 1
      break
    case 'empty':
      summary.empty += 1
      break
    case 'already_planned':
      summary.already_planned += 1
      break
    case 'skipped_paused':
    // ENG-1144 — paused because the client is out of usage; counted with the other pauses.
    case 'skipped_no_usage':
      summary.skipped_paused += 1
      break
    default:
      summary.failed += 1
  }
}

/**
 * Is this routine inside its morning window, and has it not already planned today?
 *
 * Both halves are computed in the ROUTINE'S OWN zone. `last_morning_run_date` holds a local date, so
 * comparing it against a UTC "today" would let a Gulf routine skip its own morning for the four
 * hours either side of midnight.
 */
export function isDueThisMinute(
  routine: Pick<EditorialRoutineRow, 'status' | 'timezone' | 'morning_time' | 'last_morning_run_date'>,
  now: Date,
): boolean {
  if (routine.status !== 'active') return false
  if (!isMorningWindow(routine, now)) return false
  return routine.last_morning_run_date !== localDateFor(routine, now)
}

/**
 * Stamp the skip hint. Best effort by contract — see the file docblock: the CLAIM is the guard, and
 * a lost stamp costs one wasted read tomorrow morning, not a duplicated day.
 */
async function stampLastMorningRun(
  client: SupabaseClient,
  routine: EditorialRoutineRow,
  planDate: string,
): Promise<void> {
  const { error } = await client
    .from('editorial_routines')
    .update({ last_morning_run_date: planDate })
    .eq('id', routine.id)

  if (error) {
    console.error('[morning-sweep] could not stamp last_morning_run_date', {
      routineId: routine.id,
      error: error.message,
    })
  }
}

/**
 * The reaper: plans that have sat in `planning` longer than {@link STALE_PLANNING_MS}.
 *
 * A plan in `planning` means a morning run is in flight. When the process holding it dies — a
 * function timeout, a deploy mid-run — nothing else can ever move that row, and because the claim
 * is `(routine_id, plan_date)` UNIQUE the day cannot be re-attempted either. So after twenty
 * minutes it is called `failed`, which is the ONE status `claimPlanForDate` can reclaim.
 *
 * ⚠ `updated_at` is the clock this reads, not `created_at`: a run that is making progress touches
 * the row, and reaping a live run would produce two morning runs writing one plan.
 */
export async function reapStalePlanning(client: SupabaseClient, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - STALE_PLANNING_MS).toISOString()

  const { data, error } = await client
    .from('daily_plans')
    .select('id, client_workspace_id')
    .eq('status', 'planning')
    .lt('updated_at', cutoff)
    .limit(50)

  if (error) {
    console.error('[morning-sweep] could not list stale planning rows', { error: error.message })
    return 0
  }

  let reaped = 0
  for (const row of (data ?? []) as { id: string }[]) {
    // `markPlanFailed` CASes from `planning`, so a run that finished between the list and this write
    // is left alone. That is why this is a loop of guarded writes rather than one bulk update.
    const failed = await markPlanFailed(
      client,
      row.id,
      'The morning run stopped without finishing. Nothing was proposed for this day.',
    ).catch((error) => {
      console.error('[morning-sweep] reaping a stale plan threw', {
        planId: row.id,
        error: error instanceof Error ? error.message : String(error),
      })
      return null
    })
    if (failed) reaped += 1
  }

  return reaped
}
