import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
  type WorkspaceActorSession,
} from '@/lib/workspace/resolve-workspace-actor'

/**
 * Desk habit reads and writes: the workspace owner, staff, or an allowlisted
 * coworker (`resolveWorkspaceActor`). The service client is used only after
 * that check, and every query still filters on the resolved workspace id.
 */
export async function resolveChatPreferenceActor(
  workspaceId: string,
): Promise<{ ok: true; session: WorkspaceActorSession } | { ok: false; response: Response }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }
  return { ok: true, session: actor }
}
