import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { unarchiveConversation } from '@/lib/agent/archive-conversation'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/agent/[workspaceId]/conversations/[conversationId]/unarchive
 *
 * Restore an archived chat to the active list (ENG-119). Mirrors the archive route's gate exactly:
 * workspace access, not `canReply` — whoever can retire a chat can put it back.
 *
 * Clears BOTH `archived_at` and `archived_by`, so a restored chat carries no stale archiver.
 * `not_archived` is 200 with the status echoed, not a 4xx: the chat is active either way, which is
 * what the caller asked for.
 */
type Params = { params: Promise<{ workspaceId: string; conversationId: string }> }

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId, conversationId } = await params

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await assertCanGenerate(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const result = await unarchiveConversation(actor.client, {
    workspaceId: actor.workspaceId,
    conversationId,
  })

  if (result.status === 'not_found') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }
  if (result.status === 'not_archived') {
    return NextResponse.json({ status: 'not_archived', conversationId }, { status: 200 })
  }

  return NextResponse.json({
    status: 'ok',
    conversationId: result.conversationId,
    unarchivedAt: result.unarchivedAt,
  })
}
