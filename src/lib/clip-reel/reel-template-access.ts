/**
 * ENG-1854 — who may use the reel template gallery: the A47 team only (Andre, 3 Nov). Workspace access
 * first (`created_by = actor OR is_staff(actor)`), then staff on top; an external reviewer is refused.
 */
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { isStaffActor, resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

export const TEMPLATES_STAFF_ONLY = 'Only the A47 team can use reel templates.'

export type TemplateAccess =
  | { ok: true; client: SupabaseClient; workspaceId: string; actorUserId: string }
  | { ok: false; response: Response }

export async function authoriseReelTemplates(workspaceId: string): Promise<TemplateAccess> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }
  const external = await forbidIfExternal(actor.client, user.id)
  if (external) return { ok: false, response: external }
  if (!(await isStaffActor(actor.client, actor.actorUserId))) return { ok: false, response: NextResponse.json({ error: TEMPLATES_STAFF_ONLY }, { status: 403 }) }
  return { ok: true, client: actor.client, workspaceId: actor.workspaceId, actorUserId: actor.actorUserId }
}
