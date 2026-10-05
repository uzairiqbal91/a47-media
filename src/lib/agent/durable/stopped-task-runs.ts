import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-1022 — close a `runs` row nobody will finish, by what it left behind.
 *
 * A run that already produced a `content_outputs` row is `completed`: the work landed and only the
 * status write was lost, so `failed` would record a lie about a piece sitting in the feed. Anything
 * else is `failed`. The `generating` CAS never overwrites a status the real path just wrote, and the
 * pipeline's own completion flip is unconditional, so a piece that lands after this still ends
 * `completed`.
 *
 * Shared by the stale-run sweep in `reap-stranded-tasks` and the Stop paths below, so the rule cannot
 * drift between the two.
 */
export async function closeStrandedRun(
  client: SupabaseClient,
  runId: string,
): Promise<'completed' | 'failed' | null> {
  const { count, error: countError } = await client
    .from('content_outputs')
    .select('id', { count: 'exact', head: true })
    .eq('run_id', runId)
  if (countError) return null

  const status = (count ?? 0) > 0 ? 'completed' : 'failed'
  const { error } = await client
    .from('runs')
    .update(status === 'completed' ? { status, completed_at: new Date().toISOString() } : { status })
    .eq('id', runId)
    .eq('status', 'generating')
  return error ? null : status
}

/**
 * ENG-1022 — when a task ends `cancelled`, its pipeline run stops too, but nothing wrote that down:
 * the row stayed `generating`, `/active-runs` kept reporting it, and the chat feed painted
 * "Creating content…" (even after a reload) until the 15-minute stale-run sweep.
 *
 * `status = 'generating'` rides `idx_runs_status`, so the jsonb filter scans only in-flight rows.
 * Returns how many runs were closed.
 */
export async function closeRunsOfStoppedTask(
  client: SupabaseClient,
  taskId: string,
): Promise<number> {
  const { data, error } = await client
    .from('runs')
    .select('id')
    .eq('status', 'generating')
    .eq('metadata->>agent_task_id', taskId)
  if (error || !data) return 0

  let closed = 0
  for (const run of data as Array<{ id: string }>) {
    if (await closeStrandedRun(client, run.id)) closed += 1
  }
  return closed
}
