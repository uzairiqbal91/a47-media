import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchRun, type FetchedRun } from '@/lib/ingest/apify'

/**
 * ENG-843 — correct Apify rows in `workspace_cost_ledger` to what Apify finally charged.
 *
 * ─── Why a second reading at all ───
 *
 * The ledger row is written inside the request, from a reading taken seconds after the run settles
 * (`settledCostUsd` in `apify.ts`). A pay-per-event actor adds its charges ONE AT A TIME over those
 * seconds, and nothing inside the request can know it has seen the last one: on production, 73 of
 * 153 rows (22–26 Sept 2026) were below Apify's own `usageTotalUsd`, none above. So the in-request
 * figure stays as the first estimate and this re-reads each run once Apify is done with it.
 *
 * ─── The rule ───
 *
 * A row is corrected only when ALL of these hold:
 * - `provider = 'apify'`, it carries the Apify run id, and it was written between
 *   {@link RECONCILE_MIN_AGE_MS} and {@link RECONCILE_MAX_AGE_MS} ago;
 * - Apify knows the run and it is TERMINAL (SUCCEEDED / FAILED / ABORTED / TIMED-OUT), and it
 *   finished at least {@link RUN_SETTLED_AFTER_MS} ago (charges land a few seconds after the status);
 * - Apify reports a cost for it, and that cost differs from the row by more than
 *   {@link RECONCILE_TOLERANCE_USD}.
 * Then the row takes Apify's figure — in EITHER direction. Apify's settled figure on a finished run
 * is the bill; the in-request figure was only ever a reading of a bill still being written. A run
 * that is still going, unknown to Apify, or reports no cost is left exactly as it is: an unknown is
 * never written as a number (AGENTS.md: unknown external effects are observed, not guessed).
 *
 * Idempotent: a corrected row matches Apify on the next tick and is not written again. The write is
 * compare-and-set on the cost it read, so two overlapping ticks cannot interleave.
 *
 * No "reconciled" marker column: without one, every row in the window is re-read on every tick
 * (at most {@link RECONCILE_BATCH} free GETs, newest first). At today's ~40 Apify rows a day that is
 * well inside the batch, and it keeps this change free of a migration. If the daily volume ever
 * approaches the batch size, a `reconciled_at` column is the next step.
 */

/** A row this young may belong to a run whose charges are still landing. */
export const RECONCILE_MIN_AGE_MS = 2 * 60 * 1000
/** Past this, a row is history: it was checked on every tick for two days. */
export const RECONCILE_MAX_AGE_MS = 48 * 60 * 60 * 1000
/** Rows per tick. One Apify GET each. */
export const RECONCILE_BATCH = 200
/** The ledger column is `numeric(12,6)`: anything finer is rounding, not a correction. */
export const RECONCILE_TOLERANCE_USD = 0.000001
/** A run that finished less than this ago may still be adding pay-per-event charges. */
export const RUN_SETTLED_AFTER_MS = 60 * 1000
/** Parallel Apify GETs. Small: this is a background tidy-up, not a race. */
export const RECONCILE_CONCURRENCY = 4

const TERMINAL_RUN_STATUSES = new Set(['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'])

export interface LedgerRowToReconcile {
  id: string
  external_id: string
  cost_usd: number | string
}

export type ReconcileDecision =
  | { action: 'update'; costUsd: number }
  | { action: 'skip'; reason: 'not_found' | 'not_terminal' | 'settling' | 'no_cost' | 'matches' }

/** The rule above, for one row and what Apify said about its run. Pure. */
export function decideReconcile(recordedUsd: number, run: FetchedRun | null, now: number): ReconcileDecision {
  if (!run) return { action: 'skip', reason: 'not_found' }
  if (!TERMINAL_RUN_STATUSES.has(run.status)) return { action: 'skip', reason: 'not_terminal' }
  if (run.finishedAt) {
    const finished = Date.parse(run.finishedAt)
    if (Number.isFinite(finished) && now - finished < RUN_SETTLED_AFTER_MS) return { action: 'skip', reason: 'settling' }
  }
  const apify = run.usageTotalUsd
  if (typeof apify !== 'number' || !Number.isFinite(apify) || apify < 0) return { action: 'skip', reason: 'no_cost' }
  if (Math.abs(apify - recordedUsd) <= RECONCILE_TOLERANCE_USD) return { action: 'skip', reason: 'matches' }
  return { action: 'update', costUsd: Number(apify.toFixed(6)) }
}

export interface ReconcileSummary {
  checked: number
  corrected: number
  raised: number
  lowered: number
  /** Net change to the ledger, USD. */
  deltaUsd: number
  matched: number
  notTerminal: number
  settling: number
  notFound: number
  noCost: number
  /** The row changed between the read and the write (another tick got there first). */
  raced: number
  errors: number
  /** Rows left for the next tick because the time budget ran out. */
  deferred: number
}

export interface ReconcileOptions {
  now?: number
  /** Stop starting new rows after this long. */
  budgetMs?: number
  /** Injected for tests; defaults to the real one-GET `fetchRun`. */
  fetchRunFn?: (runId: string) => Promise<FetchedRun | null>
}

/** Re-read recent Apify ledger rows and correct the ones Apify billed differently. Never throws per row. */
export async function reconcileApifyCosts(service: SupabaseClient, opts: ReconcileOptions = {}): Promise<ReconcileSummary> {
  const startedAt = Date.now()
  const now = opts.now ?? startedAt
  const budgetMs = opts.budgetMs ?? Number.POSITIVE_INFINITY
  const readRun = opts.fetchRunFn ?? fetchRun

  const summary: ReconcileSummary = {
    checked: 0, corrected: 0, raised: 0, lowered: 0, deltaUsd: 0, matched: 0, notTerminal: 0,
    settling: 0, notFound: 0, noCost: 0, raced: 0, errors: 0, deferred: 0,
  }

  const { data, error } = await service
    .from('workspace_cost_ledger')
    .select('id, external_id, cost_usd')
    .eq('provider', 'apify')
    .not('external_id', 'is', null)
    .gte('created_at', new Date(now - RECONCILE_MAX_AGE_MS).toISOString())
    .lte('created_at', new Date(now - RECONCILE_MIN_AGE_MS).toISOString())
    // Newest first: an older row was already checked on the ticks while it was among the newest.
    .order('created_at', { ascending: false })
    .limit(RECONCILE_BATCH)
  if (error) throw new Error(`ledger read failed: ${error.message}`)
  const rows = (data ?? []) as LedgerRowToReconcile[]

  const reconcileOne = async (row: LedgerRowToReconcile): Promise<void> => {
    const recorded = Number(row.cost_usd)
    if (!Number.isFinite(recorded)) {
      summary.errors += 1
      return
    }
    let run: FetchedRun | null
    try {
      run = await readRun(row.external_id)
    } catch (e) {
      // apify-client throws on a 404 for some resources and returns null for others; either way
      // an unknown run is left untouched.
      const status = (e as { statusCode?: number }).statusCode
      if (status === 404) {
        summary.notFound += 1
        return
      }
      summary.errors += 1
      console.warn(`[apify-cost-reconcile] run ${row.external_id} read failed: ${(e as Error).message}`)
      return
    }
    summary.checked += 1
    const decision = decideReconcile(recorded, run, now)
    if (decision.action === 'skip') {
      if (decision.reason === 'matches') summary.matched += 1
      else if (decision.reason === 'not_terminal') summary.notTerminal += 1
      else if (decision.reason === 'settling') summary.settling += 1
      else if (decision.reason === 'not_found') summary.notFound += 1
      else summary.noCost += 1
      return
    }
    const { data: updated, error: updateError } = await service
      .from('workspace_cost_ledger')
      .update({ cost_usd: decision.costUsd })
      .eq('id', row.id)
      .eq('cost_usd', row.cost_usd)
      .select('id')
    if (updateError) {
      summary.errors += 1
      console.warn(`[apify-cost-reconcile] row ${row.id} update failed: ${updateError.message}`)
      return
    }
    if (!updated || updated.length === 0) {
      summary.raced += 1
      return
    }
    summary.corrected += 1
    if (decision.costUsd > recorded) summary.raised += 1
    else summary.lowered += 1
    summary.deltaUsd += decision.costUsd - recorded
  }

  let next = 0
  const worker = async () => {
    while (next < rows.length) {
      if (Date.now() - startedAt >= budgetMs) return
      const row = rows[next++]
      try {
        await reconcileOne(row)
      } catch (e) {
        summary.errors += 1
        console.warn(`[apify-cost-reconcile] row ${row.id} failed: ${(e as Error).message}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(RECONCILE_CONCURRENCY, rows.length) }, worker))
  summary.deferred = rows.length - next
  summary.deltaUsd = Number(summary.deltaUsd.toFixed(6))
  return summary
}
