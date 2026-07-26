/**
 * Release agent tasks and runs that a killed function left mid-flight (2026-07-26).
 *
 * ── The failure this exists for ──
 * `runAgentLoop` writes a terminal status at the END of a turn. When Vercel kills the function at its
 * 300s ceiling — which a slow image render makes routine — that write never happens, and the row
 * stays `executing` (or `generating`) forever.
 *
 * That is not merely untidy. The chat route caps a workspace at THREE concurrent tasks to stop cost
 * amplification, counting exactly these statuses. Measured on 2026-07-26: three stranded tasks aged
 * 15, 44 and 47 minutes had pinned a workspace at its ceiling, and every new message came back 429
 * "Too many active tasks". Nothing would ever have cleared them, so the workspace was bricked for
 * chat until someone edited the database by hand. The same rows also inflate the in-flight count the
 * content library now shows, which is how an operator sees "four generating" with three chats.
 *
 * ── Why a reaper rather than "just make the turn faster" ──
 * Faster turns shrink the window; they do not close it. Any process that can be killed without
 * running its own cleanup needs something OUTSIDE it to notice. The image work moving to a
 * background job removes the main cause, and this stays as the backstop for every other cause —
 * a deploy mid-turn, an OOM, a provider hang.
 *
 * ── Choosing the age ──
 * Deliberately generous. A turn that is genuinely still running must never be reaped out from under
 * a working stream, and the two failure directions are not symmetric: reaping too late leaves a slot
 * blocked for a few more minutes, while reaping too early kills live work and loses content the
 * operator is waiting for. `runAgentLoop` cannot outlive the function ceiling, so anything past a
 * comfortable multiple of it is provably dead rather than probably dead.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

export const maxDuration = 60

/**
 * How long past its start a task must be before it is considered dead.
 *
 * The serverless ceiling is 300s, so 15 minutes is three times the longest a turn can physically
 * run. Nothing legitimate lives here.
 */
function envInt(name: string, fallback: number): number {
  const n = parseInt(process.env[name] || '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}
const STRANDED_AFTER_MS = envInt('STRANDED_TASK_MINUTES', 15) * 60 * 1000

/** Statuses that consume a concurrency slot — the same list the chat route counts. */
const IN_FLIGHT_TASK_STATUSES = ['pending', 'processing', 'executing'] as const

const STRANDED_ERROR =
  'Stranded: the function was killed before it could write a terminal status (usually the 300s ' +
  'serverless ceiling). Released automatically so it stops holding a concurrency slot.'

export async function GET(request: NextRequest) {
  // The `!cronSecret` arm is the load-bearing half, and it is the repo's standing pattern (see
  // `chat-attachments-cleanup`, `feed-build`, `poll-postforme-posts`). Without it an UNSET
  // `CRON_SECRET` interpolates to the literal string `Bearer undefined`, which any caller can send —
  // so the environment most likely to be misconfigured is exactly the one where this endpoint, which
  // fails live agent tasks and runs, becomes unauthenticated.
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  const cutoff = new Date(Date.now() - STRANDED_AFTER_MS).toISOString()

  // Tasks first: these are what block new chat, so they are the ones an operator feels.
  const { data: tasks, error: taskError } = await client
    .from('agent_tasks')
    .update({ status: 'failed', error: STRANDED_ERROR })
    .in('status', IN_FLIGHT_TASK_STATUSES)
    .lt('created_at', cutoff)
    .select('id, workspace_id')

  if (taskError) {
    console.error('[reap-stranded] task sweep failed:', taskError.message)
  }

  /**
   * Runs are swept SEPARATELY, not as a side effect of their task.
   *
   * A run can strand without its task doing so (the automation/cron path has runs and no agent task
   * at all), and a run that already produced its content output is NOT a failure — the work landed
   * and only the status write was lost. Marking that one `failed` would record a lie about a piece
   * that exists and is sitting in the operator's feed, so it is completed instead.
   */
  const { data: staleRuns } = await client
    .from('runs')
    .select('id')
    .eq('status', 'generating')
    .lt('created_at', cutoff)

  let runsCompleted = 0
  let runsFailed = 0
  for (const run of staleRuns ?? []) {
    const { count } = await client
      .from('content_outputs')
      .select('id', { count: 'exact', head: true })
      .eq('run_id', run.id)

    const produced = (count ?? 0) > 0
    const { error } = await client
      .from('runs')
      .update({ status: produced ? 'completed' : 'failed' })
      .eq('id', run.id)
      .eq('status', 'generating') // CAS: never overwrite a status the real path just wrote
    if (error) continue
    if (produced) runsCompleted++
    else runsFailed++
  }

  const reapedTasks = tasks?.length ?? 0
  if (reapedTasks || runsFailed || runsCompleted) {
    console.warn('[reap-stranded] released', {
      tasks: reapedTasks,
      workspaces: Array.from(new Set((tasks ?? []).map((t) => t.workspace_id))).length,
      runsFailed,
      runsCompleted,
      olderThanMinutes: STRANDED_AFTER_MS / 60_000,
    })
  }

  // `ok` reflects the PRIMARY sweep, not merely "the handler returned". A failing `agent_tasks`
  // update was logged and then reported as a healthy 200, so the one signal a monitor watches would
  // stay green while stranded tasks kept holding concurrency slots — the condition this cron exists
  // to clear, invisible for exactly as long as it matters.
  return NextResponse.json({
    ok: !taskError,
    ...(taskError ? { error: taskError.message } : {}),
    reaped: { tasks: reapedTasks, runsFailed, runsCompleted },
  })
}
