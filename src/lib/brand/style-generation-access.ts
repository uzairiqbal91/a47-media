/**
 * ENG-1543 — who may start a style round.
 *
 * Workspace access is `created_by = actor OR is_staff(actor)`, checked by `resolveWorkspaceActor`.
 * This feature is staff only on top of that: an owner who is not staff is refused. An external
 * reviewer is refused by `forbidIfExternal`. The service role is not a person.
 */
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { isStyleSetGeneratorEnabled } from '@/lib/brand/style-set-generator'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export const STYLE_STAFF_ONLY = 'Only the A47 team can generate style sets.'

export type StyleGenerationAccess =
  | { ok: true; client: SupabaseClient; workspaceId: string; actorUserId: string }
  | { ok: false; response: Response }

export async function authoriseStyleGeneration(workspaceId: string): Promise<StyleGenerationAccess> {
  // Off means off: with the switch off the routes do not exist, for staff too.
  if (!isStyleSetGeneratorEnabled()) return { ok: false, response: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }

  const externalDenial = await forbidIfExternal(actor.client, user.id)
  if (externalDenial) return { ok: false, response: externalDenial }

  const staff = await isStaffActor(actor.client, actor.actorUserId)
  if (!staff) return { ok: false, response: NextResponse.json({ error: STYLE_STAFF_ONLY }, { status: 403 }) }

  return { ok: true, client: actor.client, workspaceId: actor.workspaceId, actorUserId: actor.actorUserId }
}

/**
 * The job's stored person, checked again before a side effect. A staff flag removed after the
 * round started stops the paint. The workflow's service client is not the authorization.
 */
export async function staffStillAuthorised(
  service: SupabaseClient,
  workspaceId: string,
  actorUserId: string,
): Promise<boolean> {
  const { data, error } = await service
    .from('client_workspaces')
    .select('id')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error || !data) return false
  return isStaffActor(service, actorUserId)
}
