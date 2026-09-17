/**
 * Brand-asset text-density backlog (ENG-709).
 *
 * A scrape scores at most 16 of its pictures for text density (cost + the 300 s budget of the
 * webhook); whatever was not reached stays `text_density = NULL`, which the read gate treats as
 * usable. Measured on production 2026-09-17: 714 of 1,015 scraped pictures had never been scored,
 * including a text-heavy poster that then rode into a carousel as its Cover. This cron drains the
 * remainder a few at a time, oldest scrape first, until none are NULL — and once ENG-705's rule
 * is in place, a picture it flags loses any style role it held.
 *
 * One tick at a time: a tick can take 16 × 25 s / 4 workers = 100 s (one attempt per picture), and a slow one can outlast the gap
 * between ticks, and two ticks on the same rows would pay the vision model twice and race each
 * other's writes. The repo's lease lock (`withAdvisoryLock`, 360 s TTL > the 300 s budget) makes
 * the overlapping tick a no-op that says so.
 *
 * Triggered by Vercel Cron every five minutes (`vercel.json`). Vercel crons run on PRODUCTION
 * deployments only; use `vercel crons run /api/cron/brand-asset-text-density` to trigger it on
 * demand rather than waiting for a tick.
 *
 * Auth: Vercel sends `Authorization: Bearer <CRON_SECRET>` automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { scoreUnscoredBrandAssets } from '@/lib/ingest/score-brand-asset'

/** 16 pictures × 25 s worst case, four at a time, fits with room; the webhook uses the same budget. */
export const maxDuration = 300

const LOCK_KEY = hashLockKey('cron:brand-asset-text-density')

export async function GET(request: NextRequest) {
  // FAIL CLOSED. `if (cronSecret && ...)` short-circuits: with CRON_SECRET unset the check is
  // skipped entirely and this endpoint is world-callable. It spends money on vision calls.
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = await createServiceClient()
  const outcome = await withAdvisoryLock(service, LOCK_KEY, () => scoreUnscoredBrandAssets(service))
  if (!outcome.acquired) {
    if (outcome.reason === 'rpc_error') {
      // Not "busy": the lease itself could not be taken. Said as a failure, so a broken grant on
      // the lease function cannot read as a tick that politely stood aside, every minute, for good.
      console.error('[brand-asset-text-density] lease RPC failed; tick not run')
      return NextResponse.json({ success: false, error: 'lease_rpc_failed' }, { status: 500 })
    }
    console.log('[brand-asset-text-density] skipped_busy — the previous tick still holds the lease')
    return NextResponse.json({ success: true, skipped_busy: true })
  }
  const result = outcome.result
  if (result.error) {
    // The pass could not select its rows (a missing column, a grant, the network). Said as a
    // failure: a tick that returned "idle" every minute would look exactly like a drained backlog.
    console.error('[brand-asset-text-density] backlog scoring failed:', result.error)
    return NextResponse.json({ success: false, error: 'backlog_scoring_failed', detail: result.error }, { status: 500 })
  }
  const skippedIdle = result.picked === 0
  console.log(skippedIdle ? '[brand-asset-text-density] skipped_idle' : '[brand-asset-text-density] drained:', result)
  return NextResponse.json({ success: true, skipped_idle: skippedIdle, ...result })
}
