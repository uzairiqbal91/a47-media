import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { archiveConversation } from '@/lib/agent/archive-conversation'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

/**
 * POST /api/agent/[workspaceId]/conversations/[conversationId]/archive
 *
 * Retire a chat from the workspace's active list (ENG-119). Nothing is deleted (R17) — the
 * conversation row and every message under it are retained, the chat stays readable, and it stays
 * searchable with an `archived` flag.
 *
 * ─── Gated on workspace ACCESS, deliberately not on `canReply` (R13) ───
 *
 * The reply guard is narrower on purpose: a staff member may only POST into a conversation they
 * started. Archiving is housekeeping over a SHARED surface — the ENG-117 locked decision is that
 * anyone with workspace access can retire any chat in it, and the archiver is recorded so the act is
 * attributable. Do not "tighten" this to `canReply`: it would leave a departed colleague's stale
 * chats permanently un-archivable by anyone.
 *
 * ─── Idempotent, not error-on-repeat ───
 *
 * `already_archived` is 200 with the status echoed, not a 4xx. Two operators clicking the same row,
 * or one double-click, is a normal outcome of a shared list — the desired end state is reached
 * either way, and the FIRST archiver keeps the attribution (the helper's CAS guarantees it).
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

  // `actor.workspaceId` is the VERIFIED id, not the raw route param — the helper scopes both its
  // read and its write by it, so a conversation id from another workspace resolves to not_found.
  const result = await archiveConversation(actor.client, {
    workspaceId: actor.workspaceId,
    conversationId,
    actorUserId: actor.actorUserId,
  })

  if (result.status === 'not_found') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }
  if (result.status === 'already_archived') {
    return NextResponse.json({ status: 'already_archived', conversationId }, { status: 200 })
  }

  return NextResponse.json({
    status: 'ok',
    conversationId: result.conversationId,
    archivedAt: result.archivedAt,
  })
}
