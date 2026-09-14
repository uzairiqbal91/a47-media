import { NextResponse } from 'next/server'

import { runMorningSweep } from '@/lib/editorial/morning-sweep'
import { createServiceClient } from '@/lib/supabase/service'

/**
 * ENG-532 (ENG-529 U2) — GET /api/cron/editorial-morning. Every minute, UTC.
 *
 * ── Why every minute for an 08:30 event ──
 * Vercel crons are UTC and cannot be scheduled per client. Every routine carries its own zone and
 * its own `morning_time`, so the schedule is "check constantly" and the decision is
 * `isMorningWindow`, in code, against the routine's zone. The window is thirty minutes wide because
 * this is a sequential sweep with a budget: a one-minute window would drop every routine that did
 * not get a turn in its own minute.
 *
 * ── Crons are not serialised ──
 * Two invocations inside one minute is normal. Nothing here reads-then-writes: the day is claimed
 * on `(routine_id, plan_date)` UNIQUE, so the second invocation reports `already_planned` and
 * spends nothing. See `morning-sweep.ts` for the loop and the reaper.
 *
 * ── The guard fails closed ──
 * An unset `CRON_SECRET` is a 401, never an open door: this route spends credits on live searches
 * and completions for every active routine.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// The platform's ceiling for this plan. `SWEEP_BUDGET_MS` (285 s) leaves the sweep room to return a
// summary rather than being killed with a routine half-planned.
export const maxDuration = 300

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  const summary = await runMorningSweep(client)
  if (summary.skipped_idle) {
    console.log('[editorial-morning] skipped_idle')
  }

  return NextResponse.json(summary)
}
