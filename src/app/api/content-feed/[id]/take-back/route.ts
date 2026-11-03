import { NextRequest, NextResponse } from 'next/server'

import { TakeBackRefusedError, takeBackApproval } from '@/lib/editorial/take-back-approval'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanReview } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/content-feed/[id]/take-back — ENG-1862. "Take back approval" on one Library piece: its
 * review goes back to waiting, and when a Today story posts it, that story waits for a person too.
 * The same people as Approve (`/review`): the workspace's creator or staff, with review rights.
 *
 * 200 → `{ takenBack: true, storyHeld, pieceReset }`
 * 401 / 403 / 404 → as `/review` · 409 → already going out, or not approved (the message says which)
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

type RouteParams = { params: Promise<{ id: string }> }

export async function POST(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // The service client reads the piece (owner-only RLS would 0-row a staffer); the workspace comes from
  // the stored row and the person is authorised on it below, as the review route does.
  const service = await createServiceClient()
  const { data: piece, error } = await service.from('content_outputs').select('id, client_workspace_id').eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ error: 'Could not read that piece.' }, { status: 500 })
  const workspaceId = (piece as { client_workspace_id?: string | null } | null)?.client_workspace_id
  if (!piece || !workspaceId) return NextResponse.json({ error: 'Content output not found' }, { status: 404 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const denial = await assertCanReview(service, user.id, workspaceId)
  if (denial) return denial

  try {
    const result = await takeBackApproval(service, { workspaceId, contentOutputId: id, actorUserId: user.id, now: new Date() })
    return NextResponse.json({ takenBack: true, ...result })
  } catch (caught) {
    if (caught instanceof TakeBackRefusedError) {
      return NextResponse.json({ error: caught.message, code: caught.code }, { status: caught.code === 'not_found' ? 404 : caught.code === 'regulated' ? 403 : 409 })
    }
    throw caught
  }
}
