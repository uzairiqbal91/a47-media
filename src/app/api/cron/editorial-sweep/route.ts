import { NextResponse } from 'next/server'

import { runEditorialSweep } from '@/lib/editorial/sweep'
import { createServiceClient } from '@/lib/supabase/service'

/**
 * ENG-534 + ENG-537 (ENG-529 U4 + U6) — GET /api/cron/editorial-sweep. Every minute, UTC.
 *
 * ── Why every minute, and why the decisions are in code ──
 * Vercel crons are UTC and cannot be scheduled per client. Every routine carries its own zone, its
 * own `deadline_time` and its own slot times, so the schedule is "check constantly" and every
 * decision — has this day's deadline passed, has this piece's slot come — is a comparison against a
 * timestamp already stamped on the row (`daily_plans.deadline_at`, `daily_plan_items.slot_at`),
 * resolved once when the plan was written. Re-deriving a slot from the routine at read time would
 * let a settings change at noon move a piece already waiting to go out at 13:00.
 *
 * ── Crons are not serialised, and this one publishes ──
 * Two invocations inside one minute is normal. Nothing in the sweep reads-then-writes: every
 * transition is a compare-and-set on the item's current state, so the second invocation moves
 * nothing and spends nothing. That is the only thing standing between an overlapping tick and a
 * piece posted twice to a client's Instagram account.
 *
 * ── The guard fails closed ──
 * An unset `CRON_SECRET` is a 401, never an open door: this route dispatches agent turns that spend
 * credits and it posts to live social accounts.
 *
 * ── Why it always answers 200 ──
 * The summary carries an `errors` array. A 500 would tell Vercel's cron log that the whole tick
 * failed when five of six sweeps did their work, and would hide which one broke; the body names it.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// The platform's ceiling for this plan. `EDITORIAL_SWEEP_BUDGET_MS` (285 s) leaves the sweep room to
// return its summary rather than being killed with a piece half-dispatched.
export const maxDuration = 300

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  const summary = await runEditorialSweep(client)
  if (summary.skipped_idle) {
    console.log('[editorial-sweep] skipped_idle')
  }

  return NextResponse.json(summary)
}
