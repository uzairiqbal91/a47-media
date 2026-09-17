import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentTaskStatus } from '@/lib/agent/durable/contracts'

/**
 * ENG-690 — a carousel render variant that its function never came back to.
 *
 * A render writes `pass` / `needs_review` / `failed` at the END of its job. When the function is
 * killed at its ceiling — a manual 7-slide render that spent 3¾ minutes on context before the
 * first slide — that write never happens and the variant sits at `rendering` with no images,
 * forever. The feed polls a `rendering` variant as "Drawing n/m" (`feed-image-status.ts`), so
 * the operator waits for a terminal state that is never coming. Ten such rows on production
 * dated 13 Aug → 16 Sept when this was written.
 *
 * ─── What this does, and deliberately does not ───
 *
 * It fails the row, recording `error: 'stranded'` in `render_metadata` for whoever reads the row
 * (the feed keys off `status` alone and stops polling; nothing in the UI shows the reason yet).
 * It does NOT retry: the image credits for those slides were already spent, and a render the
 * function died inside is an unknown external effect — observe it, never re-run it blind.
 *
 * ─── The lease ───
 *
 * The durable render effect holds a 330 s lease while it paints. Age is the guard that does the
 * work: twenty minutes is far past any lease, the manual route's 600 s, and the sweep cron's
 * 300 s — nothing legitimate is still inside a render that old. The second guard is narrower
 * than it sounds: a variant whose run's CREATING task (`runs.metadata->>agent_task_id`, stamped
 * once at insert) is `dispatching` or `running` is held back, because that task may still be
 * executing the render effect. A later task re-rendering on an old run is not seen by it and is
 * protected by age alone. Every other non-terminal task state (`queued`, `waiting`, `cancelling`,
 * `needs_reconciliation`) has no function inside it that could still write this row, and
 * `needs_reconciliation` in particular is human-owned and can sit for days — deferring on it
 * would recreate the symptom this exists to end.
 *
 * The carousel renderers never resume a variant id; the Seedream EDIT path does
 * (`persistSeedreamCarouselEditResult` passes `id`), and its late `completeCarouselRenderVariant`
 * writes by id without a status check — so an edit resumed after a reap lands its own result
 * over `failed`, which is the right outcome. Do not add a status CAS there on the strength of
 * this sweep.
 *
 * ─── The window ───
 *
 * A held-back row is never written, so its `updated_at` never advances and it would sit at the
 * front of an `updated_at ASC` window forever, hiding newer reapable rows behind it once enough
 * accumulate. The executing tasks are read FIRST and their runs excluded from the read itself.
 *
 * ─── CAS'd on the status it expects ───
 *
 * The write is `WHERE status IN ('queued','rendering')`, so a render that lands `pass` between
 * the read and the write keeps its result — this cron never overwrites a finished variant.
 */

export const STRANDED_VARIANT_AFTER_MS = 20 * 60 * 1000
export const STRANDED_VARIANT_BATCH = 50
/** Recorded in `render_metadata.error` so the row says why it failed; no reader keys off it yet. */
export const STRANDED_VARIANT_ERROR = 'stranded'
/** The only task states in which a function may still be executing the render effect. */
export const EXECUTING_TASK_STATUSES: readonly AgentTaskStatus[] = ['dispatching', 'running']

export type StrandedVariantSweep = Readonly<{
  /** Non-terminal variants older than the fence that the read returned (executing runs excluded). */
  checked: number
  /** Failed with `error: 'stranded'` by this sweep. */
  reaped: number
  /** Stranded-looking variants held back because their run's creating task is still executing. */
  heldBack: number
  /** Matched nothing on the CAS write — settled by its own render between the read and the write. */
  settledMeanwhile: number
  /** The ids reaped, so a tick's work can be traced from its response. */
  reapedIds: string[]
  /** The caller's deadline arrived before the batch was done; the rest waits for the next tick. */
  outOfTime?: true
  error?: string
}>

type VariantRow = {
  id: string
  run_id: string | null
  status: 'queued' | 'rendering'
  updated_at: string
  render_metadata: Record<string, unknown> | null
}

export async function reapStrandedRenderVariants(
  client: SupabaseClient,
  options: { olderThanMs?: number; batch?: number; now?: Date; deadlineMs?: number } = {},
): Promise<StrandedVariantSweep> {
  const now = options.now ?? new Date()
  const cutoff = new Date(now.getTime() - (options.olderThanMs ?? STRANDED_VARIANT_AFTER_MS)).toISOString()
  const empty = { checked: 0, reaped: 0, heldBack: 0, settledMeanwhile: 0, reapedIds: [] as string[] }
  // A wall-clock deadline from the caller: the cron this runs in has other sweeps ahead of it and
  // a 60 s ceiling. Out of time is not an error — what is left waits for the next tick.
  const outOfTime = () => options.deadlineMs !== undefined && Date.now() >= options.deadlineMs
  if (outOfTime()) return { ...empty, outOfTime: true }
  try {
    const executing = await runsWithExecutingTasks(client)
    if ('error' in executing) return { ...empty, error: executing.error }

    // The number reported is what the gate held back — stranded-looking variants on an executing
    // run — not how many runs happen to be executing (that is non-zero whenever anyone is chatting).
    let heldBack = 0
    if (executing.runIds.length > 0) {
      const { count, error: heldError } = await client
        .from('content_render_variants')
        .select('id', { count: 'exact', head: true })
        .in('status', ['queued', 'rendering'])
        .lt('updated_at', cutoff)
        .in('run_id', executing.runIds)
      if (heldError) return { ...empty, error: `could not count held-back variants: ${heldError.message}` }
      heldBack = count ?? 0
    }

    let query = client
      .from('content_render_variants')
      .select('id, run_id, status, updated_at, render_metadata')
      .in('status', ['queued', 'rendering'])
      .lt('updated_at', cutoff)
    if (executing.runIds.length > 0) query = query.not('run_id', 'in', `(${executing.runIds.join(',')})`)
    const { data, error } = await query.order('updated_at', { ascending: true }).limit(options.batch ?? STRANDED_VARIANT_BATCH)
    if (error) return { ...empty, error: `could not read render variants: ${error.message}` }
    const candidates = (data ?? []) as VariantRow[]
    if (candidates.length === 0) return { ...empty, heldBack }

    let reaped = 0
    let settledMeanwhile = 0
    let stoppedEarly = false
    const reapedIds: string[] = []
    for (const variant of candidates) {
      if (outOfTime()) { stoppedEarly = true; break }
      const { data: written, error: writeError } = await client
        .from('content_render_variants')
        .update({
          status: 'failed',
          render_metadata: {
            ...(variant.render_metadata ?? {}),
            error: STRANDED_VARIANT_ERROR,
            stranded_at: now.toISOString(),
            stranded_from_status: variant.status,
            stranded_last_update_at: variant.updated_at,
          },
          updated_at: now.toISOString(),
        })
        .eq('id', variant.id)
        .in('status', ['queued', 'rendering'])
        .select('id')
      if (writeError) {
        console.error(`[reap-stranded-variants] ${variant.id}: write failed:`, writeError.message)
        continue
      }
      if ((written ?? []).length === 0) {
        settledMeanwhile += 1
        continue
      }
      reaped += 1
      reapedIds.push(variant.id)
    }
    if (reaped > 0 || heldBack > 0 || stoppedEarly) {
      console.log(`[reap-stranded-variants] checked ${candidates.length}, reaped ${reaped}, held back ${heldBack}, settled meanwhile ${settledMeanwhile}${stoppedEarly ? ', out of time before the batch was done' : ''}`, reapedIds)
    }
    return { checked: candidates.length, reaped, heldBack, settledMeanwhile, reapedIds, ...(stoppedEarly ? { outOfTime: true } : {}) }
  } catch (e) {
    console.error('[reap-stranded-variants] sweep threw:', (e as Error).message)
    return { ...empty, error: (e as Error).message }
  }
}

/**
 * The run ids whose agent task is executing right now (`dispatching` / `running`) — the only
 * runs a render effect could still be writing a variant for. Read before the variants so those
 * runs never enter the window at all. Errors fail closed: nothing is reaped this tick.
 */
async function runsWithExecutingTasks(client: SupabaseClient): Promise<{ runIds: string[] } | { error: string }> {
  const { data: tasks, error: taskError } = await client
    .from('agent_tasks')
    .select('id')
    .in('status', [...EXECUTING_TASK_STATUSES])
  if (taskError) {
    console.error('[reap-stranded-variants] could not read executing tasks; nothing reaped this tick:', taskError.message)
    return { error: `could not read agent tasks: ${taskError.message}` }
  }
  const taskIds = ((tasks ?? []) as Array<{ id: string }>).map((t) => t.id)
  if (taskIds.length === 0) return { runIds: [] }
  const { data: runs, error: runError } = await client
    .from('runs')
    .select('id')
    .in('metadata->>agent_task_id', taskIds)
  if (runError) {
    console.error('[reap-stranded-variants] could not read runs of executing tasks; nothing reaped this tick:', runError.message)
    return { error: `could not read runs: ${runError.message}` }
  }
  return { runIds: ((runs ?? []) as Array<{ id: string }>).map((r) => r.id) }
}
