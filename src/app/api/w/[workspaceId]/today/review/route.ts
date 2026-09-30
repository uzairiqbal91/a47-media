/**
 * GET /api/w/[workspaceId]/today/review — ENG-539 (ENG-529 U8).
 *
 * One stored weekly review: the week named by `?review=YYYY-MM-DD`, or the LATEST when none is
 * named. The report is read, never built — building it is the Sunday cron's job and the staff
 * "generate now" button's, and a GET that generated one would rewrite a client's history every time
 * somebody opened the page.
 *
 * ── Authorization ──
 *
 * `resolveWorkspaceActor` — creator OR staff, the single workspace predicate. NOT the staff-only
 * helper: this is the client's own report about their own week.
 *
 * NO `requireOnboarded`. This is a READ, and the O6 gate's contract is that a workspace which has
 * not gone live must not be DRIVEN. The sibling POST carries its own, stricter gate.
 *
 * ── Why the service client ──
 *
 * `editorial_weekly_reviews` and `editorial_routines` are both
 * `REVOKE ALL … FROM anon, authenticated`, so a browser-session client raises Postgres 42501 rather
 * than returning an empty list. The read runs on `actor.client` after the human is authorised.
 *
 * ── `?week=` ──
 *
 * The PAGE's deep link is `?review=`; this route's param is `?week=`, because the route is already
 * `/today/review` and `?review=` there would name itself twice. Both spellings live in
 * `today-date-param.ts` and both are read by the SAME `readReviewWeek`, so the two names can never
 * mean two different things.
 *
 * `readReviewWeek` fails closed: a repeated param, or anything that is not a real calendar date,
 * resolves to no week — which means the latest report. That is the safe direction here, unlike
 * `?date=`: the newest report is the one worth reading, and a mistyped link should not produce a
 * blank screen.
 *
 * 200 → the view (`hasRoutine: false` for a workspace with no routine, `report: null` when no review
 *       has been generated yet — both are states, not errors)
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff
 * 500 → the store failed
 */

import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { loadWeeklyReviewView } from '@/lib/editorial/weekly-review'
import { readReviewWeek, REVIEW_WEEK_PARAM } from '@/components/workspace/today/today-date-param'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Read-only: an external Mission Control viewer may look (ENG-914).
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { allowViewer: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // `searchParams.get` returns the FIRST of a repeated param. `getAll` is what lets the reader see
  // `?week=a&week=b` and refuse it, rather than silently picking one.
  const raw = req.nextUrl.searchParams.getAll(REVIEW_WEEK_PARAM)
  const weekStart = readReviewWeek(raw.length > 1 ? raw : raw[0])

  // `canGenerate` is the SAME predicate that guards the route the button posts to — `isStaffActor`,
  // not `actor.via === 'staff'`. `via` short-circuits on the owner path, so a staff member who
  // created the workspace resolves as `'owner'` and would be shown no button at all. It sits
  // OUTSIDE the try because it owns its own failure (a check that could not run is not a check that
  // passed), and because `.rpc()` inside a try/catch is a repo-wide refusal.
  const canGenerate = await isStaffActor(actor.client, actor.actorUserId)

  try {
    const view = await loadWeeklyReviewView(actor.client, { workspaceId, weekStart })
    return NextResponse.json({ ...view, canGenerate })
  } catch (err) {
    console.error('[today/review] view load failed', { workspaceId, err })
    return NextResponse.json({ error: 'Could not load the weekly review.' }, { status: 500 })
  }
}
