import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { runMorningPlan } from '@/lib/editorial/morning-run'
import { getPlanWithItems } from '@/lib/editorial/plan-store'
import { getRoutineForWorkspace } from '@/lib/editorial/routine-store'
import { localDateFor } from '@/lib/editorial/time'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/w/[workspaceId]/today/run-now — ENG-532. Plan today's card NOW.
 *
 * ── What this is for ──
 * The morning run fires once a day inside a thirty-minute window, which makes it untestable on a
 * real workspace without waiting until tomorrow. This is the door: an owner or a staff member asks
 * for today's card and gets the same `runMorningPlan` the cron calls, on the same routine, with the
 * same claim.
 *
 * ── It is the SAME function, deliberately ──
 * Not a "manual mode" with its own rules. A manual path that differs from the scheduled one is a
 * path that passes here and fails at 08:30, which is precisely the bug this route exists to catch
 * before a client sees it.
 *
 * ── Why a plan already existing is a 409 and not a re-run ──
 * `(routine_id, plan_date)` UNIQUE means today can be claimed once. Re-running would report
 * `already_planned` and do nothing, so saying so plainly beats a 200 that looks like it worked.
 * Staff may pass `force: true`, which does NOT delete today's plan or bypass the claim — it only
 * lets the request through to `runMorningPlan`, whose reclaim path handles a `failed` plan that
 * never proposed. A plan that DID propose carries the client's decisions and is never re-run.
 *
 * ── Cost ──
 * Each call is up to two charged live searches plus a completion, billed to the routine's owner.
 * That is why it is rate limited and why it is not a GET.
 *
 * 200 → `{ outcome, planId?, planDate?, summary }`
 * 400 → the body did not validate
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff, or the workspace is not live yet
 * 404 → this workspace has no editorial routine
 * 409 → today already has a plan (and the caller is not staff, or the plan already proposed)
 * 429 → over the per-user cap
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

/**
 * Two an hour per person. A morning run is the most expensive read-only thing in the product — two
 * live searches and a completion — and there is no legitimate reason to plan the same day four
 * times. The window is long for the same reason: a per-minute cap would let a bored hand spend
 * twenty credits in twenty minutes.
 */
const RUN_NOW_MAX_PER_WINDOW = 2
const RUN_NOW_WINDOW_MS = 60 * 60 * 1000

const bodySchema = z.object({
  /** Staff only. Lets a FAILED, never-proposed plan be reclaimed rather than reported as a clash. */
  force: z.boolean().optional(),
})

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // `requireOnboarded`: this SPENDS CREDITS and writes a client-facing card, so it is a
  // side-effecting route and a workspace that has not gone live must not be driven through it.
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await assertCanGenerate(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: 'malformed body' }, { status: 400 })
  }
  // `force` is a STAFF word. An owner sending it gets the un-forced behaviour rather than a 403:
  // the request is otherwise legitimate and refusing it would only teach them to stop sending it.
  //
  // ENG-614 — "is this person staff" is `isStaffActor`, NOT `actor.via === 'staff'`. `via`
  // short-circuits on the owner path: a staff member who CREATED the workspace (every test
  // workspace) resolves as `'owner'` and never reaches the staff check, so `force` was silently
  // dropped for exactly the people who use it and the pre-flight 409'd on the failed plan it
  // exists to reclaim. Same trap ENG-539 closed on the review run-now. `via === 'staff'` is still
  // a TRUE positive (that path did ask), so it is trusted; the RPC is asked only for the owner
  // path, and only when `force` was sent — the common request costs no extra round trip.
  const force =
    Boolean(parsed.data.force)
    && (actor.via === 'staff' || (await isStaffActor(actor.client, actor.actorUserId)))

  const limit = checkRateLimit(
    `editorial-run-now:${user.id}`,
    RUN_NOW_MAX_PER_WINDOW,
    RUN_NOW_WINDOW_MS,
  )
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Today has been planned enough times for now — try again later.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  const routine = await getRoutineForWorkspace(actor.client, workspaceId)
  if (!routine) {
    return NextResponse.json(
      { error: 'This workspace has no daily editorial routine yet.' },
      { status: 404 },
    )
  }

  /**
   * The pre-flight clash check.
   *
   * It is NOT the guard — `claimPlanForDate` is, and it is the only thing that can be, because two
   * requests can pass this read in the same millisecond. This exists to give an honest 409 instead
   * of a 200 carrying `already_planned`, which reads as success. `runMorningPlan` still refuses
   * correctly if the race is lost.
   *
   * It reads the plan for the routine's OWN local date rather than through
   * `getTodayPlanForWorkspace`, whose fallback deliberately returns yesterday's still-live card
   * when today has none. That fallback is right for the page (a card with an hour left must not
   * vanish because someone changed a timezone) and wrong here: yesterday's plan does not stop
   * today's claim, so treating it as a clash would refuse a legitimate run.
   */
  const now = new Date()
  const planDate = localDateFor(routine, now)
  const existing = (await getPlanWithItems(actor.client, { routineId: routine.id, planDate }))?.plan
  if (existing && !(force && existing.status === 'failed' && existing.proposed_at === null)) {
    return NextResponse.json(
      {
        error: 'Today already has a plan.',
        planId: existing.id,
        status: existing.status,
      },
      { status: 409 },
    )
  }

  const result = await runMorningPlan(actor.client, { routine, now })

  // `already_planned` here means the claim was lost to a concurrent writer between the read above
  // and the insert — a real clash, reported as one.
  if (result.outcome === 'already_planned') {
    return NextResponse.json(
      { error: 'Today already has a plan.', planId: result.planId },
      { status: 409 },
    )
  }

  return NextResponse.json({
    outcome: result.outcome,
    planId: result.planId ?? null,
    planDate: result.planDate ?? null,
    summary: result.summary,
  })
}
