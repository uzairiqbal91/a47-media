import { NextResponse } from 'next/server'

import { generateWeeklyReviews } from '@/lib/editorial/weekly-review'
import { createServiceClient } from '@/lib/supabase/service'

/**
 * ENG-539 (ENG-529 U8) — GET /api/cron/editorial-weekly. Every hour, UTC.
 *
 * ── Why hourly for a Sunday-morning event ──
 * Vercel crons are UTC and cannot be scheduled per client. Every routine carries its own zone, so
 * "08:00 on Sunday" is a different instant for each of them — anywhere from Sunday 20:00 UTC
 * (Auckland) to Sunday 16:00 UTC (Los Angeles). The schedule is therefore "look every hour" and the
 * decision is `weeklyReviewDue`, in code, against the routine's own clock. An hourly grain is
 * enough: unlike the morning card there is no deadline racing this, and a report that lands within
 * the hour is a report that lands.
 *
 * ── Crons are not serialised ──
 * Two invocations in one hour is normal, and neither reads-then-writes: the week is claimed on
 * `(routine_id, week_start)` UNIQUE, so the second reports `already_done` and stores nothing.
 *
 * ── This is a SEPARATE cron on purpose, for now ──
 * ENG-534/537's `editorial-sweep` does not exist on this branch's base. `generateWeeklyReviews` is
 * exported as a single call taking a client and an instant precisely so that, when that sweep
 * lands, this becomes one more line inside it and this route is deleted. Nothing here holds state
 * the sweep would have to inherit.
 *
 * ── The guard fails closed ──
 * An unset `CRON_SECRET` is a 401, never an open door. This route reads a client's whole history and
 * writes a row and a notification for them.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
/** Reads only, plus one insert per routine. Well inside this, with room for a slow Sunday. */
export const maxDuration = 120

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const client = await createServiceClient()
  const summary = await generateWeeklyReviews(client)

  return NextResponse.json(summary)
}
