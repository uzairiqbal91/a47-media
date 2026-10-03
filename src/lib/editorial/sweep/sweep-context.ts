import type { SupabaseClient } from '@supabase/supabase-js'

import { ITEM_COLUMNS, PLAN_COLUMNS } from '@/lib/editorial/plan-store'
import { listActiveRoutines } from '@/lib/editorial/routine-store'
import { finishRoutineRun, startRoutineRun } from '@/lib/editorial/run-store'
import type { ItemExecutionStatus, RoutineRunKind } from '@/lib/editorial/types'
import type { DailyPlanItemRow, DailyPlanRow, EditorialRoutineRow } from '@/types/database'

/**
 * ENG-534 / ENG-537 (ENG-529 U4 + U6) — what every sweep in this folder shares.
 *
 * ── One tick, six sweeps, one budget ──
 * `/api/cron/editorial-sweep` runs every minute with `maxDuration = 300`. Six sweeps share that,
 * and one of them (the clip-reel compositor) can legitimately spend two minutes on a single piece.
 * So each sweep gets a SLICE of the tick and stops TAKING NEW WORK when its slice is spent — it
 * never abandons work already started, because a half-dispatched piece is worse than a late one.
 * The slice is a wall-clock instant rather than a countdown so that a sweep which overruns steals
 * from its own successor and not from the whole tick.
 *
 * ── Nothing here reads a clock of its own ──
 * `now` is passed in. Everything downstream is testable at fixed instants, which is the only way to
 * assert a 40-minute reaper without waiting 40 minutes.
 *
 * ── The routine index is the authorization ──
 * `listActiveRoutines` is an INNER join to `client_workspaces` on `archived_at IS NULL`, so a
 * routine belonging to an archived workspace is not in the map at all. Every sweep resolves its
 * items THROUGH this map: an item whose routine is missing is skipped, which is how "a pause stops
 * everything" and "an archived workspace starts nothing" hold without each sweep re-deriving them.
 * A pause between two ticks therefore stops the next tick, whatever any item's status says.
 *
 * ONE sweep opts out, and only to FINISH something: publish settlement passes
 * `includeStoppedRoutines`, which resolves through `listRoutinesById` instead. See that function.
 */

/**
 * The tick's own budget, 15 s under Vercel's 300 s ceiling so the response still gets written.
 *
 * Named for THIS cron rather than shared with `morning-sweep.ts`'s constant of the same value: the
 * two crons run on different schedules and one of them will eventually want a different number, and
 * a shared constant would make that a change to both.
 */
export const EDITORIAL_SWEEP_BUDGET_MS = 285_000

/**
 * How the tick is divided, in milliseconds, in the order the sweeps run.
 *
 * Execution gets the largest share because it is the only sweep that does synchronous outward work
 * — the clip-reel compositor runs INLINE (it returns in about two minutes) rather than through a
 * queue, so a tick that starts one must be able to finish it. Everything else is database reads and
 * one HTTP call per piece.
 *
 * The sum is asserted against {@link EDITORIAL_SWEEP_BUDGET_MS} by `sweep-context.test.ts`; a slice added
 * without taking the time from somewhere else would otherwise silently overrun the function.
 */
export const SWEEP_SLICES = Object.freeze({
  deadline: 40_000,
  execution: 130_000,
  settlement: 35_000,
  publish: 50_000,
  publishSettlement: 20_000,
  completion: 10_000,
})

export type SweepName = keyof typeof SWEEP_SLICES

/** The instants each sweep must stop taking new work at, cumulative from the tick's start. */
export type SweepPlan = Record<SweepName, number>

export function buildSweepPlan(startedAtMs: number, budgetMs = EDITORIAL_SWEEP_BUDGET_MS): SweepPlan {
  const names = Object.keys(SWEEP_SLICES) as SweepName[]
  const hardStop = startedAtMs + budgetMs
  let cursor = startedAtMs
  const plan = {} as SweepPlan
  for (const name of names) {
    cursor += SWEEP_SLICES[name]
    plan[name] = Math.min(cursor, hardStop)
  }
  return plan
}

export interface SweepContext {
  /** The SERVICE client. These tables are `REVOKE ALL … FROM anon, authenticated`. */
  service: SupabaseClient
  /** The tick's instant. Every age and deadline comparison is made against this one value. */
  now: Date
  /** Monotonic-enough wall clock for the budget. Injected so tests can drive it. */
  clock: () => number
  plan: SweepPlan
  /** Active routines on non-archived workspaces, by `editorial_routines.id`. */
  routines: Map<string, EditorialRoutineRow>
  /** One `editorial_routine_runs` row per routine per sweep kind, opened lazily. */
  ledger: RunLedger
}

/** Has this sweep run out of its slice? Checked BEFORE taking each new unit of work, never during. */
export function sliceSpent(ctx: SweepContext, name: SweepName): boolean {
  return ctx.clock() >= ctx.plan[name]
}

export async function loadActiveRoutineIndex(
  service: SupabaseClient,
): Promise<Map<string, EditorialRoutineRow>> {
  const routines = await listActiveRoutines(service)
  return new Map(routines.map((routine) => [routine.id, routine]))
}

export async function createSweepContext(params: {
  service: SupabaseClient
  now?: Date
  clock?: () => number
  budgetMs?: number
  ledger?: RunLedger
}): Promise<SweepContext> {
  const now = params.now ?? new Date()
  const clock = params.clock ?? (() => Date.now())
  return {
    service: params.service,
    now,
    clock,
    plan: buildSweepPlan(clock(), params.budgetMs ?? EDITORIAL_SWEEP_BUDGET_MS),
    routines: await loadActiveRoutineIndex(params.service),
    ledger: params.ledger ?? createRunLedger(params.service),
  }
}

// ─── Reading the work ────────────────────────────────────────────────────────────────────────────

/** One piece, with the plan it belongs to and the routine that owns it. All three, or none. */
export interface SweepItem {
  item: DailyPlanItemRow
  plan: DailyPlanRow
  routine: EditorialRoutineRow
}

/** Plans by id, in one read. */
async function listPlansByIds(
  service: SupabaseClient,
  ids: string[],
): Promise<Map<string, DailyPlanRow>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await service.from('daily_plans').select(PLAN_COLUMNS).in('id', ids)
  if (error) throw new Error(`daily_plans bulk read failed: ${error.message}`)
  const rows = (data ?? []) as unknown as DailyPlanRow[]
  return new Map(rows.map((plan) => [plan.id, plan]))
}

export interface LoadSweepItemsParams {
  statuses: ItemExecutionStatus[]
  /** Only items whose slot has arrived. Items with a NULL `slot_at` never match. */
  slotAtOnOrBefore?: Date
  orderBy?: { column: 'slot_at' | 'updated_at' | 'created_at'; ascending?: boolean }
  limit?: number
  /**
   * Also return items whose routine — or whose whole workspace — is paused or archived.
   *
   * ONE sweep sets this: publish settlement. A piece in `publishing` was handed to Post for Me
   * before the pause, and `cancelUnexecutedItems` deliberately leaves it alone — so if settlement
   * only ever looked at active routines, pausing between the submission and the webhook would
   * strand that piece in `publishing` for good, with the card never learning whether it posted.
   *
   * The same argument covers an ARCHIVED workspace, and ENG-552 item 1 made it load-bearing: the
   * archive trigger now spares `publishing` rather than cancelling it, so those rows exist and
   * something has to ask the provider how they ended.
   *
   * Recording what a provider already did is not "doing work for a paused routine". Every sweep
   * that STARTS something leaves this off.
   */
  includeStoppedRoutines?: boolean
}

/**
 * Every piece in the given execution states that a sweep is allowed to touch this tick.
 *
 * ── Why the routine filter is a JOIN IN CODE and not a query ──
 * The item table carries `client_workspace_id` but not `routine_id`, and PostgREST cannot filter a
 * child table on a grandparent's column without an embedded resource. Resolving the plan and then
 * the routine in code costs two extra reads per tick and makes the drop explicit: an item whose
 * plan is gone, or whose routine is paused, archived, or on an archived workspace, is DROPPED here
 * — once, in one place, rather than in six sweeps that could each forget.
 */
export async function loadSweepItems(
  ctx: SweepContext,
  params: LoadSweepItemsParams,
): Promise<SweepItem[]> {
  const limit = params.limit ?? 100

  let query = ctx.service
    .from('daily_plan_items')
    .select(ITEM_COLUMNS)
    .in('execution_status', params.statuses)

  if (params.slotAtOnOrBefore) query = query.lte('slot_at', params.slotAtOnOrBefore.toISOString())

  const order = params.orderBy ?? { column: 'slot_at' as const, ascending: true }
  const { data, error } = await query
    .order(order.column, { ascending: order.ascending !== false })
    .limit(limit)

  if (error) throw new Error(`daily_plan_items sweep read failed: ${error.message}`)
  const items = (data ?? []) as unknown as DailyPlanItemRow[]
  if (items.length === 0) return []

  const plans = await listPlansByIds(ctx.service, [...new Set(items.map((item) => item.plan_id))])

  let stopped: Map<string, EditorialRoutineRow> | null = null
  if (params.includeStoppedRoutines) {
    const missing = [...new Set([...plans.values()].map((plan) => plan.routine_id))].filter(
      (routineId) => !ctx.routines.has(routineId),
    )
    stopped = await listRoutinesById(ctx.service, missing)
  }

  const out: SweepItem[] = []
  for (const item of items) {
    const plan = plans.get(item.plan_id)
    if (!plan) continue
    const routine = ctx.routines.get(plan.routine_id) ?? stopped?.get(plan.routine_id)
    if (!routine) continue
    out.push({ item, plan, routine })
  }
  return out
}

/**
 * Routines by id, WHATEVER their status and WHATEVER their workspace's.
 *
 * ⚠ Reached only under `includeStoppedRoutines`, which exactly one sweep sets: publish settlement.
 *
 * This used to carry `client_workspaces!inner(archived_at) IS NULL`, on the ground that "an
 * archived workspace runs nothing at all, including settlement, because the archive trigger has
 * already cancelled its items and there is nothing left to record". ENG-552 item 1 made the first
 * half of that sentence false: the trigger now SPARES `publishing`, because a post already handed
 * to Post for Me cannot be un-sent and cancelling it wrote a false record and stranded the money.
 *
 * With the filter still here, the spared row was stranded a different way — nothing would ever ask
 * the provider how it ended, and it would sit in `publishing` for good. The trigger's fix only
 * lands if this lookup can find the routine behind it.
 *
 * Settlement STARTS nothing. It reads a submission the provider already has and writes down how it
 * ended, refunding what did not land. That is exactly the work an archived workspace still needs
 * doing; every sweep that starts something resolves through `ctx.routines`, which still excludes it.
 */
async function listRoutinesById(
  service: SupabaseClient,
  ids: string[],
): Promise<Map<string, EditorialRoutineRow>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await service
    .from('editorial_routines')
    .select(ROUTINE_SWEEP_COLUMNS)
    .in('id', ids)

  if (error) throw new Error(`editorial_routines by-id read failed: ${error.message}`)
  return new Map(
    ((data ?? []) as EditorialRoutineRow[]).map((routine) => [routine.id, routine]),
  )
}

/**
 * The routine columns the sweeps read. Spelled out rather than `select('*')` for the reason
 * `routine-store.ts` gives: a column a later migration adds would otherwise start appearing in one
 * reader's rows and not the other's.
 */
const ROUTINE_SWEEP_COLUMNS = `
  id, client_workspace_id, owner_user_id, status, timezone,
  morning_time, deadline_time, slot_times,
  max_pieces, silence_cap, deadline_silence_action, weekend_max_pieces,
  publish_enabled, platforms, scan_platforms,
  format_preferences, off_limits, cleared_footage_accounts,
  paused_at, paused_by, pause_reason,
  created_by, updated_by, created_at, updated_at,
  last_morning_run_date, last_weekly_review_week
`

// ─── The run ledger ──────────────────────────────────────────────────────────────────────────────

export interface RunLedgerKey {
  routineId: string
  workspaceId: string
  planId?: string | null
  kind: RoutineRunKind
}

export interface RunLedger {
  /** Count one outcome for a routine, opening its `running` row on first use. */
  note: (key: RunLedgerKey, outcome: string, options?: { failed?: boolean }) => Promise<void>
  /** Close every row this ledger opened. Call it once, at the end of the sweep. */
  closeAll: () => Promise<void>
}

/**
 * `editorial_routine_runs` rows for a sweep, opened LAZILY and closed at the end.
 *
 * ── Why lazily ──
 * A tick reads every active routine and usually acts on none of them. Opening a row per routine per
 * tick would write thousands of empty rows a day into the table U8's weekly review reads, and the
 * signal — "this routine did something at 13:00" — would be buried in them. So a row exists only
 * once a routine actually had a piece to move.
 *
 * ── Why `startRoutineRun` / `finishRoutineRun` and not one insert ──
 * That store is ENG-532's and its contract is deliberate: a row left `running` means the process
 * died, which is a fact worth having. A sweep killed mid-tick leaves exactly that, rather than no
 * trace at all.
 */
export function createRunLedger(service: SupabaseClient): RunLedger {
  const open = new Map<
    string,
    { runId: string | null; counts: Record<string, number>; failed: boolean }
  >()

  return {
    async note(key, outcome, options) {
      const mapKey = `${key.routineId}:${key.kind}`
      let entry = open.get(mapKey)
      if (!entry) {
        const row = await startRoutineRun(service, {
          routineId: key.routineId,
          workspaceId: key.workspaceId,
          planId: key.planId ?? null,
          kind: key.kind,
        })
        entry = { runId: row?.id ?? null, counts: {}, failed: false }
        open.set(mapKey, entry)
      }
      entry.counts[outcome] = (entry.counts[outcome] ?? 0) + 1
      if (options?.failed) entry.failed = true
    },

    async closeAll() {
      for (const entry of open.values()) {
        await finishRoutineRun(service, entry.runId, {
          status: entry.failed ? 'failed' : 'succeeded',
          summary: entry.counts,
        })
      }
      open.clear()
    },
  }
}
