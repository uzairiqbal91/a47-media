import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { fetchRun, isApifyConfigured } from '@/lib/ingest/apify'
import { finalizeClaimedIngestRun } from '@/lib/ingest/finalize-run'
import { ORPHAN_SWEEP_BUDGET_MS, sweepOrphanedBrandAssetObjects } from '@/lib/ingest/sweep-orphaned-brand-assets'

/**
 * GET /api/cron/ingest-reconcile
 *
 * Webhooks get lost.
 *
 * Apify retries a failed delivery 11 times over 32 hours and then gives up — and a run stuck in
 * `running` forever is INVISIBLE. It does not error, it does not complete, it just sits there
 * looking like it is still working, which is indistinguishable from an ingest that genuinely is.
 * The operator waits, and then files a bug about a brand kit that never finished.
 *
 * So: poll what is stuck, ask Apify what actually happened, and finish it.
 *
 * This is deliberately the SAME logic as the webhook, reached a different way. A reconciler that
 * drifts from the path it reconciles is a second implementation of the bug.
 */

export const maxDuration = 300

/** Only reconcile runs older than this — a run that started 20s ago is not stuck, it is young. */
const STUCK_AFTER_MS = 10 * 60 * 1000
/** Kept back from the sweep's budget for its deletes and this response. */
const SWEEP_TAIL_MARGIN_MS = 30 * 1000
/** Below this much time left, the sweep waits for the next tick rather than start a walk it cannot finish. */
const SWEEP_MIN_BUDGET_MS = 10 * 1000

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  // FAIL CLOSED. `if (cronSecret && ...)` short-circuits: with CRON_SECRET unset the check is
  // skipped entirely and this endpoint is world-callable — which is the opposite of what a
  // security control is for. A guard whose whole job is to survive a misconfiguration must not
  // disable itself on one.
  //
  // This route is not passive: it drives PAID Apify runs and mutates ingest state. Every other
  // cron in this repo already uses the form below (`automation`, `feed-embed`,
  // `compliance-audit-anchor`); the three new ones inverted it.
  const cronSecret = process.env.CRON_SECRET
  const auth = req.headers.get('authorization')
  if (!cronSecret || auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!isApifyConfigured()) {
    // An environment with no scrapes can still have removals: the sweep runs regardless — but
    // an environment with no service key at all still answers "skipped", as it always did.
    try {
      const orphans = await sweepOrphanedBrandAssetObjects(await createServiceClient())
      return NextResponse.json({ ok: true, skipped: 'apify_not_configured', orphans })
    } catch (e) {
      return NextResponse.json({ ok: true, skipped: 'apify_not_configured', orphans: { error: (e as Error).message } })
    }
  }

  const service = await createServiceClient()
  const cutoff = new Date(Date.now() - STUCK_AFTER_MS).toISOString()

  // ─── Staleness is `updated_at`, NOT `created_at` ───
  //
  // `created_at` is when the SCRAPE STARTED. An Instagram profile scrape routinely exceeds ten
  // minutes, so keying on it means the normal case — not the edge case — looks stuck: the run is
  // created at t=0, Apify finishes at t=19m, the webhook claims the row and starts mirroring, and
  // this cron fires at t=20m and sees a row "created 20 minutes ago" that is in fact being
  // actively worked, right now, by the webhook.
  //
  // `updated_at` is when WE last made progress. The webhook stamps it when it takes its claim, so
  // a row it is mid-mirror on is NOT stale, and one whose webhook never arrived (or died) IS.
  const { data: stuck } = await service
    .from('brand_kit_ingest_runs')
    .select('id, brand_kit_id, client_workspace_id, external_run_id, source_type, status')
    .in('status', ['running', 'ingesting'])
    .not('external_run_id', 'is', null)
    .lt('updated_at', cutoff)
    .order('updated_at', { ascending: true })
    .limit(20)

  const rows = (stuck ?? []) as Array<{
    id: string
    brand_kit_id: string
    client_workspace_id: string | null
    external_run_id: string
    source_type: string
    status: string
  }>

  let recovered = 0
  let failed = 0

  for (const row of rows) {
    try {
      // ─── CLAIM IT, the same way the webhook does ───
      //
      // The webhook CAS-claims `running → ingesting` precisely so a second delivery matches
      // nothing — and this route's own docstring says "a reconciler that drifts from the path it
      // reconciles is a second implementation of the bug". So take a claim here too, instead of
      // reading `ingesting` rows unguarded and racing the handler that is holding them.
      //
      // `status = 'ingesting' WHERE status IN ('running','ingesting')` LOOKS like the same-state
      // CAS this repo has shipped before (both racers match, the mock says it is fine). It is not,
      // because of `.lt('updated_at', cutoff)`: the claim BUMPS `updated_at`, so under READ
      // COMMITTED the second racer re-evaluates its WHERE against the new value, fails the time
      // predicate, and matches zero rows. The lease is the discriminator, not the status.
      //
      // It has to accept BOTH states: `running` (the webhook never arrived) and `ingesting` (the
      // webhook arrived and then died mid-mirror). Both are genuinely stuck; only the lease tells
      // us nobody else is on it.
      const { data: claimed } = await service
        .from('brand_kit_ingest_runs')
        .update({ status: 'ingesting', updated_at: new Date().toISOString() })
        .eq('id', row.id)
        .in('status', ['running', 'ingesting'])
        .lt('updated_at', cutoff)
        .select('id')
        .maybeSingle()

      // Somebody else holds it — a live webhook, or a concurrent tick of this cron.
      if (!claimed) continue

      const run = await fetchRun(row.external_run_id)

      // Apify has never heard of it, or it is still genuinely running. Leave it alone.
      if (!run) continue
      if (run.status === 'RUNNING' || run.status === 'READY') continue

      const result = await finalizeClaimedIngestRun(service, row, run)
      if (result === 'completed') recovered += 1
      else failed += 1
    } catch (e) {
      console.error(`[ingest-reconcile] ${row.id} failed:`, (e as Error).message)
    }
  }

  if (recovered > 0 || failed > 0) {
    console.log(`[ingest-reconcile] recovered ${recovered}, failed ${failed}, of ${rows.length} stuck`)
  }

  // ENG-710 — the bucket's orphan sweep rides on this cron: a bulk removal deletes its storage
  // objects after its response, and what that leaves behind is collected here within ten
  // minutes. AFTER the stuck runs, and on whatever budget is LEFT of this function's 300 s (less
  // a margin for the deletes and the response) — a busy tick of paid scrapes must not be killed
  // mid-sweep, and a slow Storage API must not starve them. Skipped when too little is left.
  const remainingMs = maxDuration * 1000 - (Date.now() - startedAt) - SWEEP_TAIL_MARGIN_MS
  const orphans = remainingMs >= SWEEP_MIN_BUDGET_MS
    ? await sweepOrphanedBrandAssetObjects(service, { budgetMs: Math.min(ORPHAN_SWEEP_BUDGET_MS, remainingMs) })
    : { scanned: 0, deleted: 0, failed: 0, skipped: 'no_time_left' as const }

  return NextResponse.json({ ok: true, checked: rows.length, recovered, failed, orphans })
}
