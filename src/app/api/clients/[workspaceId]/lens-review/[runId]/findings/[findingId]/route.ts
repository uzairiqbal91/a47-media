import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { recordFindingDecision, isFindingOutcome } from '@/lib/clients/lens-review-decisions'

/**
 * ENG-404 U13 (R22; KD13, KTD6) — PATCH one review card's decision.
 *
 * Accept / accept-with-my-wording / reject, persisted as the operator makes it so a closed tab does
 * not lose a walk-through. Staff only; the deciding user comes from the verified session.
 */
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string; runId: string; findingId: string }> }

export async function PATCH(req: NextRequest, { params }: Params) {
  const { workspaceId, runId, findingId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) return staffSessionErrorResponse(session)

  let body: { outcome?: unknown; editedRewrite?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 })
  }

  if (!isFindingOutcome(body.outcome)) {
    return NextResponse.json({ error: 'invalid_outcome' }, { status: 400 })
  }
  const edited = typeof body.editedRewrite === 'string' ? body.editedRewrite : null

  const result = await recordFindingDecision(session.client, {
    workspaceId,
    runId,
    findingId,
    outcome: body.outcome,
    editedRewrite: edited,
    // KTD6 — from the session. A request-supplied user id here would let the record of who agreed
    // to change a client's voice be authored by anyone who can reach the route.
    actorUserId: user.id,
  })

  if (result.status === 'not_found') return NextResponse.json({ error: 'not_found' }, { status: 404 })
  if (result.status === 'already_applied') {
    return NextResponse.json(
      {
        error: 'already_applied',
        detail: 'This review has been finished. Run a new review to make further changes.',
      },
      { status: 409 },
    )
  }
  if (result.status === 'edit_requires_wording') {
    return NextResponse.json(
      { error: 'edit_requires_wording', detail: 'Type the wording you want before saving an edit.' },
      { status: 400 },
    )
  }
  return NextResponse.json({ status: 'ok' })
}
