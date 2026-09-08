import type { SupabaseClient } from '@supabase/supabase-js'

import type { EditorialRoutineRunRow } from '@/types/database'

import type {
  RoutineRunCost,
  RoutineRunKind,
  RoutineRunStatus,
  RoutineRunSummary,
} from './types'

/**
 * ENG-532 (ENG-529 U2) — the `editorial_routine_runs` ledger.
 *
 * ── Why this is a separate store from `plan-store.ts` ──
 * `daily_plans` records WHAT the routine decided; this table records THAT A CRON RAN and what it
 * cost. The two answer different questions and fail independently: a morning run that crashed
 * before it could claim a day has no plan row to hang a failure off, and the only evidence it ever
 * happened is a run row. U1 shipped the table and its row type but no writer — every unit that owns
 * a cron (U2's morning, U4/U6's sweep, U8's weekly) writes through here rather than hand-rolling
 * four different insert shapes against the same five columns.
 *
 * ── The run row is opened BEFORE the work and closed after ──
 * {@link startRoutineRun} inserts `status: 'running'`; {@link finishRoutineRun} CASes it to a
 * terminal status. A row left `running` therefore means the process died — which is a fact worth
 * having, and is the reason `finishRoutineRun` is never the same write as `startRoutineRun`.
 *
 * ── Best-effort, and that is a deliberate asymmetry ──
 * The ledger must never fail the work it describes. A morning run that proposed three good picks
 * and then could not write its own bookkeeping row has still done the thing the client cares
 * about, and aborting it would turn a lost log line into a lost editorial day. So every function
 * here returns `null`/`false` and logs on failure instead of throwing, exactly as
 * `recordEvents` in `plan-store.ts` does, and for the same reason.
 *
 * ⚠ SERVICE CLIENT ONLY. `editorial_routine_runs` is `REVOKE ALL … FROM anon, authenticated`, so a
 * browser client raises 42501 rather than quietly writing nothing.
 */

const RUN_COLUMNS = `
  id, routine_id, client_workspace_id, plan_id, kind, status,
  started_at, finished_at, summary, error, cost
`

export interface StartRoutineRunInput {
  routineId: string
  workspaceId: string
  kind: RoutineRunKind
  /** Null at the moment a morning run starts: the day has not been claimed yet. */
  planId?: string | null
  summary?: RoutineRunSummary
}

/**
 * Open a `running` row. Returns `null` when the insert failed — the caller carries on regardless.
 *
 * The returned id is the ONLY handle {@link finishRoutineRun} takes, so a caller that got `null`
 * simply does not close a row; it must not invent one, and it must not abort its own work.
 */
export async function startRoutineRun(
  client: SupabaseClient,
  input: StartRoutineRunInput,
): Promise<EditorialRoutineRunRow | null> {
  const { data, error } = await client
    .from('editorial_routine_runs')
    .insert({
      routine_id: input.routineId,
      client_workspace_id: input.workspaceId,
      plan_id: input.planId ?? null,
      kind: input.kind,
      status: 'running',
      started_at: new Date().toISOString(),
      summary: (input.summary ?? {}) as unknown as Record<string, unknown>,
    })
    .select(RUN_COLUMNS)
    .single()

  if (error) {
    console.error('[run-store] could not open a routine run row', {
      routineId: input.routineId,
      kind: input.kind,
      error: error.message,
    })
    return null
  }
  return data as unknown as EditorialRoutineRunRow
}

export interface FinishRoutineRunInput {
  status: Exclude<RoutineRunStatus, 'running'>
  /** Stamped now that the day has been claimed — a morning run learns its plan id mid-flight. */
  planId?: string | null
  summary?: RoutineRunSummary
  error?: string | null
  cost?: RoutineRunCost
}

/**
 * Close a run row, CAS from `running`.
 *
 * The CAS matters for the same reason every transition in `plan-store.ts` is one: a reaper that
 * later marks abandoned runs failed must not be able to overwrite a run that finished a second
 * after it looked. A row already terminal stays as it is and this returns `false`.
 *
 * `runId` is nullable so a caller whose {@link startRoutineRun} returned `null` can call this
 * unconditionally rather than branching around its own bookkeeping.
 */
export async function finishRoutineRun(
  client: SupabaseClient,
  runId: string | null | undefined,
  input: FinishRoutineRunInput,
): Promise<boolean> {
  if (!runId) return false

  const patch: Record<string, unknown> = {
    status: input.status,
    finished_at: new Date().toISOString(),
  }
  if (input.planId !== undefined) patch.plan_id = input.planId
  if (input.summary !== undefined) patch.summary = input.summary
  // An error string on a SUCCEEDED run would be unreadable, so only what was passed is written —
  // and the truncation is here rather than at each call site because a provider message can be a
  // whole HTML page.
  if (input.error !== undefined) patch.error = input.error ? input.error.slice(0, 2000) : null
  if (input.cost !== undefined) patch.cost = input.cost

  const { data, error } = await client
    .from('editorial_routine_runs')
    .update(patch)
    .eq('id', runId)
    .eq('status', 'running')
    .select('id')
    .maybeSingle()

  if (error) {
    console.error('[run-store] could not close a routine run row', {
      runId,
      status: input.status,
      error: error.message,
    })
    return false
  }
  return data !== null
}

/**
 * The most recent runs for a routine, newest first. U8's weekly review reads this.
 *
 * Throws rather than logging, unlike the writers above: a REPORT built from a failed read would
 * silently understate what the routine did, and "we could not read the ledger" is a different
 * sentence from "the routine did nothing".
 */
export async function listRoutineRuns(
  client: SupabaseClient,
  params: { routineId: string; kind?: RoutineRunKind; sinceIso?: string; limit?: number },
): Promise<EditorialRoutineRunRow[]> {
  let query = client
    .from('editorial_routine_runs')
    .select(RUN_COLUMNS)
    .eq('routine_id', params.routineId)

  if (params.kind) query = query.eq('kind', params.kind)
  if (params.sinceIso) query = query.gte('started_at', params.sinceIso)

  const { data, error } = await query
    .order('started_at', { ascending: false })
    .limit(Math.min(Math.max(1, params.limit ?? 50), 500))

  if (error) throw new Error(`editorial_routine_runs read failed: ${error.message}`)
  return (data ?? []) as unknown as EditorialRoutineRunRow[]
}
