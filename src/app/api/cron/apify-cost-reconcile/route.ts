import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { isApifyConfigured } from '@/lib/ingest/apify'
import { reconcileApifyCosts } from '@/lib/ingest/apify-cost-reconcile'

/**
 * GET /api/cron/apify-cost-reconcile — every 10 minutes (ENG-843).
 *
 * Re-reads the Apify runs behind recent `workspace_cost_ledger` rows and corrects each row to what
 * Apify finally charged. The rule and why it is needed live in `@/lib/ingest/apify-cost-reconcile`.
 * Reads only: one free GET per run, never a new run.
 */

export const maxDuration = 120

/** Kept back from `maxDuration` for the response and the slowest in-flight GET. */
const TAIL_MARGIN_MS = 30 * 1000

export async function GET(req: NextRequest) {
  // FAIL CLOSED, the same form as every other cron here: with CRON_SECRET unset nobody gets in.
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!isApifyConfigured()) {
    return NextResponse.json({ ok: true, skipped: 'apify_not_configured' })
  }

  try {
    const summary = await reconcileApifyCosts(await createServiceClient(), {
      budgetMs: maxDuration * 1000 - TAIL_MARGIN_MS,
    })
    console.log(
      `[apify-cost-reconcile] checked ${summary.checked}, corrected ${summary.corrected} `
      + `(raised ${summary.raised}, lowered ${summary.lowered}, net ${summary.deltaUsd >= 0 ? '+' : ''}$${summary.deltaUsd.toFixed(6)}), `
      + `matched ${summary.matched}, not finished ${summary.notTerminal + summary.settling}, `
      + `not found ${summary.notFound}, no cost ${summary.noCost}, raced ${summary.raced}, errors ${summary.errors}, deferred ${summary.deferred}`,
    )
    return NextResponse.json({ ok: true, ...summary })
  } catch (e) {
    console.error('[apify-cost-reconcile] failed:', (e as Error).message)
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 })
  }
}
