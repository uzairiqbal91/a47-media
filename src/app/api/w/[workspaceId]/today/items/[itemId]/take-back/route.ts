import { NextRequest, NextResponse } from 'next/server'

import { TakeBackRefusedError, takeBackApproval } from '@/lib/editorial/take-back-approval'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanReview } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/w/[workspaceId]/today/items/[itemId]/take-back — ENG-1862. "Take back approval" on one
 * Today story: it goes back to waiting for a person, its finished piece kept, and never posts until
 * a person approves it again. Taking back is a review, so whoever may approve may do it.
 *
 * 200 → `{ takenBack: true, storyHeld, pieceReset }`
 * 401 / 403 → not signed in / may not review here · 404 → no such story · 409 → already going out,
 * not approved, or it moved while the request was in flight (the message says which)
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string; itemId: string }> }

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId, itemId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const service = await createServiceClient()
  const denial = await assertCanReview(service, user.id, workspaceId)
  if (denial) return denial

  try {
    const result = await takeBackApproval(service, { workspaceId, itemId, actorUserId: user.id, now: new Date() })
    return NextResponse.json({ takenBack: true, ...result })
  } catch (error) {
    if (error instanceof TakeBackRefusedError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.code === 'not_found' ? 404 : error.code === 'regulated' ? 403 : 409 })
    }
    throw error
  }
}
