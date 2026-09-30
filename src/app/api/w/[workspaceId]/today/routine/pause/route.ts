/**
 * POST /api/w/[workspaceId]/today/routine/pause — ENG-533 (ENG-529 U3).
 *
 * "I'm away — pause the routine", and its resume.
 *
 * ── Why this exists at all ──
 *
 * §7's first cheap protection. D5 says silence at 11:00 CONFIRMS, and that is only defensible
 * because "I'm away this week" and "I did not open the card" are different states with different
 * outcomes. Without a pause switch they are the same state, and the second one publishes.
 *
 * ── Pausing stops TODAY as well as tomorrow ──
 *
 * `setRoutineStatus` alone would stop future mornings and leave today's already-proposed card to
 * auto-confirm at 11:00 — a client who pauses at 10:00 because they are boarding a plane would
 * watch three pieces go out anyway. So a pause also runs `cancelUnexecutedItems` against the live
 * plan, which stops every piece that has not already been published.
 *
 * ── The one piece a pause cannot take back ──
 *
 * A piece already handed to Post for Me (`publishing`) is left alone: `createPost` may have been
 * called and the post may be live this second, so recording it as `cancelled` would be a false
 * record AND would strand the submission, since only `publishing` rows are ever settled. The
 * response says so — `stillPublishing`, and a sentence — because reporting "3 pieces stopped" when
 * one of them is on its way to a live account is the same lie however it is told.
 *
 * A RESUME deliberately does NOT un-cancel anything. A cancelled piece is a decision that was
 * recorded and acted on; reviving it would republish work the client stopped. Tomorrow's morning
 * run writes a fresh card, which is the honest way back.
 *
 * ── The refusal that is not a permission problem ──
 *
 * `setRoutineStatus` CASes on `status <> 'archived'` and returns null when nothing matched —
 * meaning either no such routine or it is archived, and archived is TERMINAL. Both are "this write
 * did not happen", and reporting success for either would leave a switch on screen that does
 * nothing.
 *
 * 200 → `{ routine, cancelledItems, stillPublishing, message }`
 * 400 → malformed body
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff, or the workspace is not live
 * 404 → no routine, or it is archived
 * 429 → over the per-user cap
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { getRoutineForWorkspace, setRoutineStatus } from '@/lib/editorial/routine-store'
import {
  cancelUnexecutedItems,
  getTodayPlanForWorkspace,
  recordEvent,
} from '@/lib/editorial/plan-store'
import { TERMINAL_PLAN_STATUSES } from '@/lib/editorial/types'
// The card's own copy module: the sentence the switch produces and the sentence the card would show
// for the same fact must be one string, not two that drift.
import { pauseOutcomeMessage } from '@/components/workspace/today/today-copy'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

const PAUSE_MAX_PER_WINDOW = 10
const PAUSE_WINDOW_MS = 60_000

const pauseSchema = z.object({
  paused: z.boolean(),
  reason: z.string().trim().max(500).nullish(),
})

export async function POST(req: NextRequest, { params }: Params) {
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
  {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const parsed = pauseSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Malformed request.' }, { status: 400 })
  const { paused } = parsed.data
  const reason = parsed.data.reason?.trim() || null

  const limit = checkRateLimit(`today-pause:${user.id}`, PAUSE_MAX_PER_WINDOW, PAUSE_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many changes at once — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  const existing = await getRoutineForWorkspace(actor.client, workspaceId)
  if (!existing) {
    return NextResponse.json({ error: 'This client has no newsroom routine yet.' }, { status: 404 })
  }

  try {
    const routine = await setRoutineStatus(actor.client, existing.id, paused ? 'paused' : 'active', {
      actorUserId: actor.actorUserId,
      reason: paused ? reason : null,
    })

    if (!routine) {
      // Null means the CAS matched nothing: no such routine, or it is archived. Archived is
      // terminal, and a switch that reports success would keep offering to un-archive it.
      return NextResponse.json(
        { error: 'This routine has been switched off for good and cannot be restarted.' },
        { status: 404 },
      )
    }

    // The live plan is read ONCE, BEFORE anything cancels it — read through the store that owns the
    // timezone fallback, so a routine whose zone moved across a date boundary still has its card
    // found, which is exactly the day somebody is most likely to be pausing from an airport.
    //
    // Reading it again afterwards would not do: `cancelUnexecutedItems` moves the plan to
    // `cancelled`, and the fallback arm only looks at NON-terminal plans — so the event row would
    // silently lose its plan and the pause would leave no durable trace at all.
    const today = await getTodayPlanForWorkspace(actor.client, workspaceId, new Date())
    const plan = today?.today?.plan ?? null
    const planId = plan?.id ?? null

    let cancelledItems = 0
    let stillPublishing = 0
    if (paused && plan && !TERMINAL_PLAN_STATUSES.includes(plan.status)) {
      const result = await cancelUnexecutedItems(
        actor.client,
        plan.id,
        reason ? `Routine paused: ${reason}` : 'Routine paused by the client.',
        { kind: 'human', userId: actor.actorUserId },
      )
      cancelledItems = result.cancelledItems.length
      stillPublishing = result.inFlightItems.length
    }

    // The routine's own pause history is `daily_plan_events`, not the routine row —
    // `setRoutineStatus` CLEARS `paused_at`/`pause_reason` on resume rather than keeping them,
    // because a stale reason under a running routine reads as a live one. This is where the durable
    // record goes, and it is written against the day's plan when there is one.
    if (planId) {
      await recordEvent(actor.client, {
        planId,
        workspaceId,
        eventType: paused ? 'paused' : 'resumed',
        actorKind: 'human',
        actorUserId: actor.actorUserId,
        payload: { reason },
      })
    }

    return NextResponse.json({
      routine,
      cancelledItems,
      stillPublishing,
      message: pauseOutcomeMessage({ paused, cancelledItems, stillPublishing }),
    })
  } catch (err) {
    console.error('[today/pause] status write failed', { workspaceId, err })
    return NextResponse.json({ error: 'Could not change the routine.' }, { status: 500 })
  }
}
