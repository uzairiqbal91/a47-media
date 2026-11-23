import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { brandAdPosterBlock } from '@/lib/social/brand-ad-poster'

/**
 * ENG-2116 — the signed-in owner or staff member of a brand a customer created for themselves, or the
 * response that refuses them. Agency client workspaces (staff-created) are refused: their posts go
 * through the client's approval in Mission Control, never straight from a library file.
 * ENG-2202: the brand Ads page posts its pictures through the same check.
 */
export async function brandPosterFromSession(workspaceId: string): Promise<{ userId: string } | { response: Response }> {
  const session = await createClient()
  const { data: { user } } = await session.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { response: workspaceActorErrorResponse(actor) }
  const chat = actor.workspace.origin === 'chat'
  let creatorIsStaff = false
  let staffLookupFailed = false
  // A non-chat workspace is refused before the staff lookup, same as before.
  if (chat) {
    const staff = await actor.client.rpc('is_staff', { uid: actor.workspace.created_by })
    creatorIsStaff = staff.data === true
    staffLookupFailed = Boolean(staff.error)
  }
  const block = brandAdPosterBlock({
    via: actor.via,
    isPersonal: actor.workspace.is_personal === true,
    origin: actor.workspace.origin ?? null,
    creatorIsStaff,
    staffLookupFailed,
    allowStaffCreated: false,
  })
  if (block) return { response: NextResponse.json({ error: block.error }, { status: block.status }) }
  return { userId: user.id }
}
