import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-421 U3 (R13, R14; KTD4) — the rulebook regeneration's run rows, and its coalescing.
 *
 * An operator editing six sections of a Master Lens saves six times in a minute. Each save now
 * regenerates the whole editorial guideline, which is a 60-90 second frontier-model call. Six
 * overlapping regenerations of the same document is six bills and a last-writer-wins race.
 *
 * The one-running partial unique index turns the 2nd..6th away. They are NOT dropped: the run in
 * flight is seeding from the lens as it was at save #1, so the later edits would silently never
 * reach the rulebook. A blocked enqueue sets `rerun_requested`, and whichever of the finishing run
 * or the reaper acts on it clears it and runs once more against the FINAL lens.
 */

/** Postgres unique_violation — the index is the guard, not a read-then-write. */
const UNIQUE_VIOLATION = '23505'

export type StartRegenRunResult =
  | { state: 'started'; runId: string }
  /** Coalesced into the run already in flight, which will re-run once when it finishes. */
  | { state: 'coalesced' }
  | { state: 'error'; message: string }

export async function startRegenRun(
  client: SupabaseClient,
  params: { workspaceId: string; lensVersionId: string | null; startedByUserId?: string | null },
): Promise<StartRegenRunResult> {
  const first = await tryInsert(client, params)
  if (first.state !== 'conflict') return first

  const flagged = await requestRerun(client, params.workspaceId)
  if (!flagged.ok) return { state: 'error', message: flagged.message }

  // ─── The race the flag alone does not close ───
  //
  // If the in-flight run FINISHED between our 23505 and that UPDATE, zero rows matched: the flag
  // landed nowhere, and nothing is left to act on it. Reporting `coalesced` there loses the
  // regeneration silently — the workflow returns, no run row exists, and the board shows the
  // previous run as `completed`. The slot is free now, so take it.
  if (flagged.flagged) return { state: 'coalesced' }

  const second = await tryInsert(client, params)
  if (second.state !== 'conflict') return second

  // A third run started in that window. It is genuinely in flight, so flagging it is correct and
  // this time there is something to flag.
  const reflagged = await requestRerun(client, params.workspaceId)
  if (!reflagged.ok) return { state: 'error', message: reflagged.message }
  return { state: 'coalesced' }
}

async function tryInsert(
  client: SupabaseClient,
  params: { workspaceId: string; lensVersionId: string | null; startedByUserId?: string | null },
): Promise<StartRegenRunResult | { state: 'conflict' }> {
  const inserted = await client
    .from('guideline_regen_runs')
    .insert({
      client_workspace_id: params.workspaceId,
      lens_version_id: params.lensVersionId,
      status: 'running',
      started_by: params.startedByUserId ?? null,
    })
    .select('id')
    .single()

  if (!inserted.error) {
    return { state: 'started', runId: (inserted.data as { id: string }).id }
  }
  if (inserted.error.code === UNIQUE_VIOLATION) return { state: 'conflict' }
  return { state: 'error', message: inserted.error.message }
}

/**
 * Ask the in-flight run to go again when it finishes.
 *
 * Sets the flag on the RUNNING row rather than the newest row: the newest row may already be
 * `completed`, and a flag on a finished run is a flag nobody will ever read.
 */
export async function requestRerun(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ ok: true; flagged: boolean } | { ok: false; message: string }> {
  const { data, error } = await client
    .from('guideline_regen_runs')
    .update({ rerun_requested: true })
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'running')
    .select('id')

  if (error) return { ok: false, message: error.message }

  // `flagged` is the load-bearing half. A run that finished between the failed insert and this
  // update leaves NOTHING to act on the flag, and a caller that treats that as "coalesced" drops
  // the regeneration on the floor. `.select()` is what makes the zero-row case visible — without
  // it PostgREST returns `{ error: null }` either way.
  return { ok: true, flagged: (data ?? []).length > 0 }
}

export async function completeRegenRun(client: SupabaseClient, runId: string): Promise<void> {
  await finish(client, runId, { status: 'completed' })
}

export async function failRegenRun(
  client: SupabaseClient,
  runId: string,
  failureReason: string,
): Promise<void> {
  await finish(client, runId, {
    status: 'failed',
    failure_reason: failureReason.trim().slice(0, 500) || 'No detail recorded.',
  })
}

/**
 * Close a run and report whether a re-run was asked for while it was in flight.
 *
 * The read and the clear are one statement, conditional on the flag still being set, so two
 * finishers (the run itself and the reaper, racing) cannot both come away believing they own the
 * trailing re-run.
 */
export async function closeRegenRunAndClaimRerun(
  client: SupabaseClient,
  runId: string,
  outcome: { status: 'completed' } | { status: 'failed'; failureReason: string },
): Promise<{ rerunClaimed: boolean }> {
  const claimed = await client
    .from('guideline_regen_runs')
    .update({
      ...(outcome.status === 'completed'
        ? { status: 'completed' }
        : { status: 'failed', failure_reason: outcome.failureReason.trim().slice(0, 500) || 'No detail recorded.' }),
      rerun_requested: false,
      finished_at: new Date().toISOString(),
    })
    .eq('id', runId)
    .eq('rerun_requested', true)
    .select('id')

  if (claimed.error) {
    console.error('[guideline-regen] failed to close run', { runId, error: claimed.error.message })
    return { rerunClaimed: false }
  }
  if ((claimed.data ?? []).length > 0) return { rerunClaimed: true }

  // No re-run was pending: close it plainly. This second write is the only way `.eq()` semantics
  // let us express "clear the flag if set, and close either way" without a round-trip read whose
  // answer our own write invalidates.
  await finish(
    client,
    runId,
    outcome.status === 'completed'
      ? { status: 'completed' }
      : { status: 'failed', failure_reason: outcome.failureReason.trim().slice(0, 500) || 'No detail recorded.' },
  )
  return { rerunClaimed: false }
}

async function finish(
  client: SupabaseClient,
  runId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const { error } = await client
    .from('guideline_regen_runs')
    .update({ ...patch, finished_at: new Date().toISOString() })
    .eq('id', runId)

  if (error) {
    console.error('[guideline-regen] failed to close run', { runId, error: error.message })
  }
}

export interface GuidelineRegenRun {
  id: string
  lensVersionId: string | null
  status: 'running' | 'completed' | 'failed'
  failureReason: string | null
  rerunRequested: boolean
  startedAt: string
  finishedAt: string | null
}

/** The newest regeneration for a workspace. What the Rules chapter and the board read. */
export async function getLatestRegenRun(
  client: SupabaseClient,
  workspaceId: string,
): Promise<GuidelineRegenRun | null> {
  const { data, error } = await client
    .from('guideline_regen_runs')
    .select('id, lens_version_id, status, failure_reason, rerun_requested, started_at, finished_at')
    .eq('client_workspace_id', workspaceId)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    // The caller renders `unknown`, never `queued` — "we could not check" is not "it has not
    // started" (R8/AE8).
    throw new Error(`guideline_regen_runs read failed: ${error.message}`)
  }
  if (!data) return null

  const row = data as {
    id: string
    lens_version_id: string | null
    status: 'running' | 'completed' | 'failed'
    failure_reason: string | null
    rerun_requested: boolean
    started_at: string
    finished_at: string | null
  }
  return {
    id: row.id,
    lensVersionId: row.lens_version_id,
    status: row.status,
    failureReason: row.failure_reason,
    rerunRequested: row.rerun_requested,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }
}

/**
 * A regeneration left `running` by a worker that died is two bugs, not one.
 *
 * The Rules chapter shows "regenerating" forever, AND the one-running unique index means no future
 * save can regenerate that client's rulebook at all — the stuck badge and the block are the same
 * row. The reaper closes it.
 *
 * It returns the workspaces whose reaped run had `rerun_requested` set, because those are exactly
 * the clients whose LAST lens edit never reached their rules. The caller re-enqueues them: doing
 * it here would couple this module to the workflow bundle, and the cron route is where the
 * re-enqueue belongs.
 */
export const STALE_GUIDELINE_REGEN_MS = 20 * 60 * 1000

export interface ReapedRegenRun {
  workspaceId: string
  startedByUserId: string | null
  rerunRequested: boolean
}

export async function reapStaleGuidelineRegens(
  client: SupabaseClient,
  opts: { olderThanMs?: number; now?: Date } = {},
): Promise<ReapedRegenRun[]> {
  const cutoff = new Date(
    (opts.now?.getTime() ?? Date.now()) - (opts.olderThanMs ?? STALE_GUIDELINE_REGEN_MS),
  ).toISOString()

  // Read BEFORE the write. PostgREST's `.select()` on an UPDATE returns the row as written, so
  // clearing `rerun_requested` in the same statement would hand back `false` for every row and the
  // clients whose last lens edit never reached their rules would be indistinguishable from the
  // ones that were simply slow.
  const stale = await client
    .from('guideline_regen_runs')
    .select('id, client_workspace_id, started_by, rerun_requested')
    .eq('status', 'running')
    .lt('started_at', cutoff)

  if (stale.error) {
    console.error('[guideline-regen] stale reaper read failed', { error: stale.error.message })
    return []
  }
  const rows = (stale.data ?? []) as {
    id: string
    client_workspace_id: string
    started_by: string | null
    rerun_requested: boolean
  }[]
  if (rows.length === 0) return []

  // `status = 'running'` is still in the predicate: a run that finished between the read and here
  // closed itself, and it handled its own trailing re-run. Only the rows this UPDATE actually
  // claims are ours to report.
  const claimed = await client
    .from('guideline_regen_runs')
    .update({
      status: 'failed',
      failure_reason: 'The rebuild did not finish — the worker stopped before recording a result.',
      rerun_requested: false,
      finished_at: new Date().toISOString(),
    })
    .in('id', rows.map((row) => row.id))
    .eq('status', 'running')
    .select('id')

  if (claimed.error) {
    console.error('[guideline-regen] stale reaper failed', { error: claimed.error.message })
    return []
  }
  const claimedIds = new Set((claimed.data ?? []).map((row) => (row as { id: string }).id))

  return rows
    .filter((row) => claimedIds.has(row.id))
    .map((row) => ({
      workspaceId: row.client_workspace_id,
      startedByUserId: row.started_by,
      rerunRequested: row.rerun_requested,
    }))
}
