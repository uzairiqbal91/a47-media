/**
 * POST /api/w/[workspaceId]/today/decide — ENG-533 (ENG-529 U3).
 *
 * One pick's answer: Keep, Swap-for-a-backup, or Drop. The client taps this three or four times a
 * morning and then taps Confirm once.
 *
 * ── Every write re-verifies the actor ──
 *
 * `resolveWorkspaceActor` runs on THIS request, not on a session established earlier. Authorising
 * once and trusting it for a whole morning widens the revocation window from one tap to the whole
 * visit — the rule `resolve-workspace-actor.ts` states in its own docblock.
 *
 * ── The 409 is the product, not an error ──
 *
 * `setItemDecision` CASes on the plan being `proposed` AND the item still being `pending`. A tap
 * that lands a millisecond after the 11:00 sweep confirmed the day matches nothing and comes back
 * `plan_not_proposed`. WITHOUT that predicate the late tap wrote `decision: 'drop'` onto a row
 * already carrying `execution_status: 'queued'` — a piece the client had just dropped, on its way
 * to their Instagram account, with the record saying they dropped it. So a 409 here means "the day
 * moved on", and the card re-reads rather than retrying.
 *
 * ── Why the plan id is in the body ──
 *
 * It is not trusted — `setItemDecision` reads the item's OWN `plan_id` and CASes on that plan. It is
 * checked against the item's plan and the workspace so a caller cannot reach an item belonging to
 * another workspace's plan through a workspace they do happen to own.
 *
 * 200 → the updated item (and the backup that was swapped in, if any)
 * 400 → malformed body
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff, or the workspace is not live
 * 404 → no such item in this workspace
 * 409 → the day is no longer answerable, or the backup was already taken
 * 422 → a swap with no backup named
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
import { setItemDecision } from '@/lib/editorial/plan-store'
import { itemDecisionSchema } from '@/lib/editorial/types'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

/**
 * Four picks × a few changes of mind each, with room for a fat-fingered double tap. Far above any
 * real morning, far below a loop — the same posture `guided-questions` takes on its own front door.
 */
const DECIDE_MAX_PER_WINDOW = 40
const DECIDE_WINDOW_MS = 60_000

const decideSchema = z.object({
  planId: z.string().uuid(),
  itemId: z.string().uuid(),
  decision: itemDecisionSchema,
  swappedWithItemId: z.string().uuid().nullish(),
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

  // External Mission Control users are blocked. Regular creators and staff can.
  // These decisions affect which content is queued for generation/publication
  {
    const capabilityDenial = await assertCanGenerate(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const parsed = decideSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Malformed decision.' }, { status: 400 })
  }
  const { planId, itemId, decision, swappedWithItemId } = parsed.data

  const limit = checkRateLimit(`today-decide:${user.id}`, DECIDE_MAX_PER_WINDOW, DECIDE_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many changes at once — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  // The item must belong to the plan the caller named AND to the workspace they were authorised
  // for. Without this, an id from a neighbouring workspace's plan reaches `setItemDecision`, whose
  // own guards are about the LIFECYCLE (is the plan proposed, is the item pending) and not about
  // who owns the row.
  const { data: itemRow, error: itemError } = await actor.client
    .from('daily_plan_items')
    .select('id, plan_id, client_workspace_id')
    .eq('id', itemId)
    .eq('plan_id', planId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()

  if (itemError) {
    console.error('[today/decide] item lookup failed', { itemId, error: itemError.message })
    return NextResponse.json({ error: 'Could not record that.' }, { status: 500 })
  }
  if (!itemRow) return NextResponse.json({ error: 'No such pick on this card.' }, { status: 404 })

  try {
    const result = await setItemDecision(actor.client, {
      itemId,
      decision,
      actorUserId: actor.actorUserId,
      swappedWithItemId: swappedWithItemId ?? null,
    })

    if (!result.ok) return decisionRefusal(result.reason)
    // `setItemDecision` writes the `decision_set` event itself, so this route does not — a second
    // row would double-count every decision in the weekly review's audit.
    return NextResponse.json({ item: result.item, swappedIn: result.swappedIn ?? null })
  } catch (err) {
    console.error('[today/decide] decision write failed', { itemId, err })
    return NextResponse.json({ error: 'Could not record that.' }, { status: 500 })
  }
}

/**
 * Each refusal gets the status AND the sentence that says what to do about it. A bare 409 tells a
 * client nothing about whether to try again or re-read the page.
 */
function decisionRefusal(reason: string): NextResponse {
  switch (reason) {
    case 'item_not_found':
      return NextResponse.json({ error: 'No such pick on this card.', code: reason }, { status: 404 })
    case 'not_a_pick':
      return NextResponse.json(
        { error: 'Only today’s picks can be kept, swapped or dropped.', code: reason },
        { status: 422 },
      )
    case 'backup_required':
      return NextResponse.json(
        { error: 'Choose which backup to swap in.', code: reason },
        { status: 422 },
      )
    case 'backup_unavailable':
      return NextResponse.json(
        { error: 'That backup is already standing in for another pick.', code: reason },
        { status: 409 },
      )
    case 'plan_not_proposed':
    default:
      return NextResponse.json(
        {
          error: 'Today’s plan is already locked in, so this can no longer be changed — the card now shows where it stands.',
          code: 'plan_not_proposed',
        },
        { status: 409 },
      )
  }
}
