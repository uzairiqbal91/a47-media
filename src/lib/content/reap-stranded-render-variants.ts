import type { SupabaseClient } from '@supabase/supabase-js'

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
 * ─── Age is the guard, and why there is no other ───
 *
 * The durable render effect holds `RENDER_CAROUSEL_LEASE_SECONDS` while it draws and paints; the
 * manual route's ceiling is 600 s; the sweep cron's is 300 s. Twenty minutes is past all of them
 * by a wide margin — the test asserts it past the lease plus one cron tick of phase, and past the
 * manual route — so nothing legitimate is still inside a render that old. The lease itself lives in the runtime's
 * `effect_operations` (not readable from this cron), and its task lives in `agent_tasks`, which
 * this cron must not read or write at all — every non-terminal agent task belongs to
 * `/api/cron/agent-reconcile` (ENG-427; the cron's docblock and its test pin it). So the
 * variant's own `updated_at` is what is judged, and the fence is sized so that judging it is safe.
 *
 * The carousel renderers never resume a variant id; the Seedream EDIT path does
 * (`persistSeedreamCarouselEditResult` passes `id`), and its late `completeCarouselRenderVariant`
 * writes by id without a status check — so an edit resumed after a reap lands its own result
 * over `failed`, which is the right outcome. Do not add a status CAS there on the strength of
 * this sweep.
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

export type StrandedVariantSweep = Readonly<{
  /** Non-terminal variants older than the fence that the read returned. */
  checked: number
  /** Failed with `error: 'stranded'` by this sweep. */
  reaped: number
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
  const empty = { checked: 0, reaped: 0, settledMeanwhile: 0, reapedIds: [] as string[] }
  // A wall-clock deadline from the caller: the cron this runs in has other sweeps ahead of it and
  // a 60 s ceiling. Out of time is not an error — what is left waits for the next tick.
  const outOfTime = () => options.deadlineMs !== undefined && Date.now() >= options.deadlineMs
  if (outOfTime()) return { ...empty, outOfTime: true }
  try {
    const { data, error } = await client
      .from('content_render_variants')
      .select('id, status, updated_at, render_metadata')
      .in('status', ['queued', 'rendering'])
      .lt('updated_at', cutoff)
      .order('updated_at', { ascending: true })
      .limit(options.batch ?? STRANDED_VARIANT_BATCH)
    if (error) {
      console.error('[reap-stranded-variants] could not read render variants; nothing reaped this tick:', error.message)
      return { ...empty, error: `could not read render variants: ${error.message}` }
    }
    const candidates = (data ?? []) as VariantRow[]
    if (candidates.length === 0) return empty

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
    if (reaped > 0 || stoppedEarly) {
      console.log(`[reap-stranded-variants] checked ${candidates.length}, reaped ${reaped}, settled meanwhile ${settledMeanwhile}${stoppedEarly ? ', out of time before the batch was done' : ''}`, reapedIds)
    }
    return { checked: candidates.length, reaped, settledMeanwhile, reapedIds, ...(stoppedEarly ? { outOfTime: true } : {}) }
  } catch (e) {
    console.error('[reap-stranded-variants] sweep threw:', (e as Error).message)
    return { ...empty, error: (e as Error).message }
  }
}
