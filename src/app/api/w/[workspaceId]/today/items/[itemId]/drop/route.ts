/**
 * POST /api/w/[workspaceId]/today/items/[itemId]/drop — ENG-533 (ENG-529 U3).
 *
 * Stop ONE piece after the day was confirmed. Drop stays available on a piece until it is
 * published, which is the whole point of this route: before confirmation `?/today/decide` records a
 * `drop` decision, and afterwards there is no decision left to record — the piece is being made, or
 * is waiting for its slot, and the client has changed their mind.
 *
 * ── `published` is the one state this cannot touch ──
 *
 * The `from` list is every PRE-PUBLISH execution state and nothing else. A piece that already
 * reached the client's Instagram account cannot be un-published by a status column, and recording
 * it as cancelled would make the weekly review under-count what the account actually posted —
 * `cancelUnexecutedItems` states the same rule for the same reason. A drop on a published piece is
 * a 409 that says so, not a silent no-op.
 *
 * `publishing` is deliberately IN the list and deliberately dangerous to read as safe: the sweep
 * may already have handed the post to Post for Me. What the CAS guarantees is that this write and
 * the sweep's settlement write cannot both land — one of them finds the row in a state it did not
 * name and returns null. So the honest sentence for a caller who wins the race against a submitted
 * post is "we stopped it here; if it had already left, the post settles anyway", which is what
 * `stopped` vs `already_gone` in the response says.
 *
 * ── The CAS is the answer, not the read ──
 *
 * `transitionItemExecution` returns null when the row was not in a state the caller named. That
 * return is what tells "I stopped it" from "someone else already did", and treating a no-op as a
 * success is how a client is told a piece was stopped that is at that moment going out.
 *
 * 200 → `{ stopped: true, item }`
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff, or the workspace is not live
 * 404 → no such piece in this workspace
 * 409 → already published, already stopped, or it moved while the request was in flight
 * 429 → over the per-user cap
 */

import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { recordEvent, transitionItemExecution } from '@/lib/editorial/plan-store'
import { withdrawApprovalFromPlan } from '@/lib/editorial/sweep/approve-from-plan'
import type { ItemExecutionStatus } from '@/lib/editorial/types'
import type { DailyPlanItemRow } from '@/types/database'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string; itemId: string }> }

const DROP_MAX_PER_WINDOW = 20
const DROP_WINDOW_MS = 60_000

/**
 * Every state a piece can be stopped from.
 *
 * Written out rather than derived as "not terminal", because the two lists differ on purpose:
 * `held` IS droppable (a held piece is waiting for a person, and "no thanks" is an answer a person
 * may give), while `published`, `failed` and `cancelled` are not. Deriving this from
 * `TERMINAL_EXECUTION_STATUSES` would have been shorter and would have silently made every future
 * non-terminal state droppable the day it was added.
 */
const DROPPABLE_FROM: ItemExecutionStatus[] = [
  'pending',
  'held',
  'queued',
  'making',
  'made',
  'scheduled',
  'publishing',
]

const STOPPED_BY_CLIENT = 'Stopped by the client from the Today card.'

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId, itemId } = await params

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

  const limit = checkRateLimit(`today-drop:${user.id}`, DROP_MAX_PER_WINDOW, DROP_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many changes at once — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  const { data: existing, error: readError } = await actor.client
    .from('daily_plan_items')
    .select('id, plan_id, client_workspace_id, kind, headline, execution_status, content_output_id')
    .eq('id', itemId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()

  if (readError) {
    console.error('[today/drop] item lookup failed', { itemId, error: readError.message })
    return NextResponse.json({ error: 'Could not stop that piece.' }, { status: 500 })
  }
  if (!existing) return NextResponse.json({ error: 'No such piece on this card.' }, { status: 404 })

  const row = existing as Pick<
    DailyPlanItemRow,
    | 'id'
    | 'plan_id'
    | 'client_workspace_id'
    | 'kind'
    | 'headline'
    | 'execution_status'
    | 'content_output_id'
  >

  if (row.execution_status === 'published') {
    return NextResponse.json(
      {
        error: 'This one has already gone out — it cannot be pulled back from here.',
        code: 'already_published',
      },
      { status: 409 },
    )
  }

  try {
    const stopped = await transitionItemExecution(actor.client, {
      itemId,
      from: DROPPABLE_FROM,
      to: 'cancelled',
      patch: { failure_reason: STOPPED_BY_CLIENT },
    })

    if (!stopped) {
      // The row moved between the read above and this write, or it was never droppable. Either way
      // this request did not stop anything, and saying it did is the bug the CAS exists to prevent.
      return NextResponse.json(
        {
          error: 'That piece moved on before we could stop it — reload to see where it stands.',
          code: 'already_gone',
        },
        { status: 409 },
      )
    }

    await recordEvent(actor.client, {
      planId: row.plan_id,
      itemId,
      workspaceId,
      eventType: 'cancelled',
      actorKind: 'human',
      actorUserId: actor.actorUserId,
      payload: { from: row.execution_status, headline: row.headline, source: 'today_card' },
    })

    // ENG-635: the plan row is cancelled; the Library reads `content_outputs.review_status`.
    // Withdraw the plan stamp after the CAS, never before — a failed withdraw must not undo the
    // stop. Skip when nothing was made yet, and when the piece was already handing off to Post
    // for Me (`publishing`): that write may already have left.
    if (row.content_output_id && row.execution_status !== 'publishing') {
      try {
        await withdrawApprovalFromPlan(actor.client, {
          planId: row.plan_id,
          itemId,
          workspaceId,
          contentOutputId: row.content_output_id,
          actorUserId: actor.actorUserId,
        })
      } catch (err) {
        console.error('[today/drop] withdraw plan approval failed', { itemId, err })
      }
    }

    return NextResponse.json({ stopped: true, item: stopped })
  } catch (err) {
    console.error('[today/drop] transition failed', { itemId, err })
    return NextResponse.json({ error: 'Could not stop that piece.' }, { status: 500 })
  }
}
