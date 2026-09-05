/**
 * POST /api/w/[workspaceId]/today/review/run-now — ENG-539 (ENG-529 U8). STAFF ONLY.
 *
 * Build this week's review now, instead of waiting for Sunday. It exists so the report can be seen
 * on a real account — A47's own — on a Tuesday, before a client ever gets one. A report nobody has
 * looked at before it ships is a report whose first reader is the person it is about.
 *
 * ── Why staff only, and why that is a SECOND gate ──
 *
 * `resolveWorkspaceActor` establishes that the caller may touch this workspace at all; `isStaffActor`
 * establishes that they are staff. Both are required. The check is the RPC and not
 * `actor.via === 'staff'`, because `via` short-circuits on the owner path — a staff member who
 * created the workspace resolves as `'owner'` and would be refused their own tool.
 *
 * ── It REPLACES, and only staff can ──
 *
 * `force: true` overwrites a report already stored for the week. That is the whole point of a test
 * button (run it, read it, fix the copy, run it again) and it is also why the Sunday cron never
 * passes it: the `(routine_id, week_start)` UNIQUE index is the cron's claim, and a cron that forced
 * past it would let two invocations write two different reports for one week.
 *
 * ── It does NOT notify ──
 *
 * A staff test run must not ring a client's bell for a report they did not ask for. The Sunday cron
 * is the only caller that passes `notify: true`. The response says `notified: false` so the operator
 * can see that rather than assume it.
 *
 * ── Which week ──
 *
 * The routine's own local today, resolved to its Monday by `weekStartFor` — the one place that
 * derives a `week_start`. On a Sunday that is the week ENDING today, which is exactly what the cron
 * would report six hours later; on any other day it is the week in progress, and the report says so
 * through `week_end` being in the future.
 *
 * 200 → `{ status, weekStart, notified: false }`
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff, or not staff, or the workspace is not live
 * 404 → this workspace has no newsroom routine
 * 429 → over the per-user cap
 * 500 → the build or the store failed
 */

import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { getRoutineForWorkspace } from '@/lib/editorial/routine-store'
import { localDateFor, weekStartFor } from '@/lib/editorial/time'
import { generateWeeklyReviewForRoutine } from '@/lib/editorial/weekly-review'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
/** A cumulative report walks up to 750 days of plans and their items. */
export const maxDuration = 120

type Params = { params: Promise<{ workspaceId: string }> }

/** A report is a whole history read. Enough for a few tries in a row, not a loop. */
const RUN_NOW_MAX_PER_WINDOW = 5
const RUN_NOW_WINDOW_MS = 60_000

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // The second gate. Outside any try/catch — it owns its own failure, and a `.rpc()` inside one is a
  // repo-wide refusal.
  const isStaff = await isStaffActor(actor.client, actor.actorUserId)
  if (!isStaff) {
    return NextResponse.json({ error: 'Workspace not found or access denied' }, { status: 403 })
  }

  const limit = checkRateLimit(`today-review-run:${user.id}`, RUN_NOW_MAX_PER_WINDOW, RUN_NOW_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many attempts — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  const routine = await getRoutineForWorkspace(actor.client, workspaceId)
  if (!routine) {
    return NextResponse.json({ error: 'This client has no newsroom routine yet.' }, { status: 404 })
  }

  const now = new Date()
  const weekStart = weekStartFor(localDateFor(routine, now))
  if (!weekStart) {
    return NextResponse.json(
      { error: 'This routine’s time zone does not resolve to a real date.' },
      { status: 500 },
    )
  }

  try {
    const outcome = await generateWeeklyReviewForRoutine(actor.client, {
      routine,
      weekStart,
      now,
      force: true,
      notify: false,
    })

    if (outcome.status === 'failed') {
      return NextResponse.json(
        { error: 'Could not build the weekly review.', detail: outcome.reason },
        { status: 500 },
      )
    }

    return NextResponse.json({ status: outcome.status, weekStart, notified: false })
  } catch (err) {
    console.error('[today/review/run-now] generation threw', { workspaceId, err })
    return NextResponse.json({ error: 'Could not build the weekly review.' }, { status: 500 })
  }
}
