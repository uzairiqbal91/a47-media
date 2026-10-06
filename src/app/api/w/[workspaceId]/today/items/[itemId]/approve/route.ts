import { NextRequest, NextResponse } from 'next/server'

import { ApproveRefusedError, approveRefreshedItem } from '@/lib/editorial/refresh-run'
import { getRoutineForWorkspace } from '@/lib/editorial/routine-store'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/w/[workspaceId]/today/items/[itemId]/approve — ENG-1072. Approve one story a refresh
 * brought in. It is then made and posted at the next free posting time today, or — with none left —
 * made and left in the Content Library for the person to post (Andre, 6 Oct 2026). Skip is the
 * existing drop route. Paid generation follows, so the same gates as run-now.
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
  const capabilityDenial = await assertCanGenerate(service, user.id)
  if (capabilityDenial) return capabilityDenial

  const routine = await getRoutineForWorkspace(actor.client, workspaceId)
  if (!routine) return NextResponse.json({ error: 'This workspace has no daily editorial routine yet.' }, { status: 404 })

  try {
    const result = await approveRefreshedItem(service, { routine, itemId, actorUserId: user.id, now: new Date() })
    return NextResponse.json({ approved: true, slotAt: result.slotAt, waitingFor: result.waitingFor })
  } catch (error) {
    if (error instanceof ApproveRefusedError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    throw error
  }
}
