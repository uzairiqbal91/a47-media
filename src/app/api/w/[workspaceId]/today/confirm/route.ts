/**
 * POST /api/w/[workspaceId]/today/confirm — ENG-533 (ENG-529 U3).
 *
 * The one human decision of the morning: lock today's plan in, with whatever Keep / Swap / Drop
 * answers are set. An unanswered pick is a KEPT one — §8a's whole argument is that the default is
 * action — and `decideConfirmation` applies that rule, not this route.
 *
 * ── A human confirm is not a silence confirm ──
 *
 * `kind: 'human'` is passed as a literal and the `silenceCap` is only ever the routine's own. Under
 * a human confirm the cap does not apply and `auto_approved` is not stamped — a person tapping
 * Confirm HAS approved, and marking their picks auto-approved would corrupt the one number §7 says
 * will tell us whether D5 (silence confirms) was wrong. The 11:00 sweep (U4/U6) is the only caller
 * that ever passes `'silence'`, and it lives in a cron, not here.
 *
 * ── The 409 ──
 *
 * `confirmPlan` CASes on `status = 'proposed'`. A client tapping Confirm at 10:59:59 while the
 * sweep runs loses that race and writes nothing, so a day cannot be confirmed twice with two
 * different actors on the record. It returns `{ confirmed: false, reason: 'not_proposed' }`, which
 * is a 409 here — the card re-reads and shows what actually happened.
 *
 * `repaired: true` is NOT a 409. It means this call finished an earlier confirmation that died
 * between the plan flip and its item writes, using the plan's OWN stored kind and actor rather than
 * this caller's. The client sees a normal confirmation, because from where they are sitting that is
 * what happened.
 *
 * ── The notification ──
 *
 * Best effort and after the fact, exactly as `notifyRoutine`'s posture requires: a failed
 * notification must never fail the confirmation that produced the thing being notified about. It is
 * sent to the routine's OWNER, who may not be the person who tapped Confirm — a staff member
 * confirming on a client's behalf is a normal morning.
 *
 * 200 → `{ confirmed: true, queued, held, repaired }`
 * 400 → malformed body
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff, or the workspace is not live
 * 404 → no such plan in this workspace
 * 409 → the day was already locked in
 * 429 → over the per-user cap
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { confirmPlan } from '@/lib/editorial/plan-store'
import { getRoutineForWorkspace } from '@/lib/editorial/routine-store'
import { resolveDeadlineSilenceAction } from '@/lib/editorial/types'
import { notifyRoutine } from '@/lib/editorial/notify'
import { todayHref } from '@/components/workspace/today/today-date-param'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

/** One confirm a morning, with room for a double tap and a retry after a dropped connection. */
const CONFIRM_MAX_PER_WINDOW = 10
const CONFIRM_WINDOW_MS = 60_000

const confirmSchema = z.object({ planId: z.string().uuid() })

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

  // External Mission Control users are blocked. Regular creators and staff can.
  // Confirms and queues the daily content generation plan
  {
    const capabilityDenial = await assertCanGenerate(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const parsed = confirmSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Malformed request.' }, { status: 400 })
  const { planId } = parsed.data

  const limit = checkRateLimit(`today-confirm:${user.id}`, CONFIRM_MAX_PER_WINDOW, CONFIRM_WINDOW_MS)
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

  // The plan must belong to THIS workspace's routine. `confirmPlan` CASes on the plan's status and
  // knows nothing about who owns it, so a plan id from a neighbouring workspace would otherwise be
  // confirmable by anyone who happens to own any workspace at all.
  const { data: planRow, error: planError } = await actor.client
    .from('daily_plans')
    .select('id')
    .eq('id', planId)
    .eq('routine_id', routine.id)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()

  if (planError) {
    console.error('[today/confirm] plan lookup failed', { planId, error: planError.message })
    return NextResponse.json({ error: 'Could not confirm today’s plan.' }, { status: 500 })
  }
  if (!planRow) return NextResponse.json({ error: 'No such card.' }, { status: 404 })

  try {
    const result = await confirmPlan(actor.client, {
      planId,
      kind: 'human',
      actorUserId: actor.actorUserId,
      silenceCap: routine.silence_cap,
      // Only read if this call FINISHES an earlier silence confirmation that died mid-way.
      silenceAction: resolveDeadlineSilenceAction(routine.deadline_silence_action),
    })

    if (!result.confirmed) {
      return NextResponse.json(
        {
          error: 'Today’s plan was already locked in — the card now shows where it stands.',
          code: 'not_proposed',
        },
        { status: 409 },
      )
    }

    // `confirmPlan` writes `confirmed_human` and one event per item itself. Nothing is recorded
    // here, or the weekly review would double-count every confirmation.
    await notifyRoutine(actor.client, {
      ownerUserId: routine.owner_user_id,
      type: result.held.length > 0 ? 'morning_card_held' : 'morning_card_confirmed',
      title:
        result.held.length > 0
          ? 'Today’s plan is confirmed, with some pieces held'
          : 'Today’s plan is confirmed',
      message:
        result.held.length > 0
          ? `${result.queued.length} being made, ${result.held.length} held for a person to look at.`
          : `${result.queued.length} ${result.queued.length === 1 ? 'piece is' : 'pieces are'} being made.`,
      href: todayHref(workspaceId),
      planId,
    })

    return NextResponse.json({
      confirmed: true,
      repaired: result.repaired,
      queued: result.queued,
      held: result.held,
    })
  } catch (err) {
    console.error('[today/confirm] confirm failed', { planId, err })
    return NextResponse.json({ error: 'Could not confirm today’s plan.' }, { status: 500 })
  }
}
