import { NextRequest, NextResponse } from 'next/server'

import { HoldReleaseRefusedError, releaseHeldPiece } from '@/lib/editorial/held-piece-release'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanReview } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/w/[workspaceId]/today/items/[itemId]/release — ENG-1712. A person looked at a piece its
 * slot held for a check and says it can post: it is approved as them and posts at its slot, or at
 * once when the slot has passed. Approving is a review, so a review-only person may do it.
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
    const result = await releaseHeldPiece(service, { workspaceId, itemId, actorUserId: user.id, now: new Date() })
    return NextResponse.json({ released: true, ...result })
  } catch (error) {
    if (error instanceof HoldReleaseRefusedError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.code === 'not_found' ? 404 : 409 })
    }
    throw error
  }
}
