/**
 * ENG-1543 / ENG-1553 — who may start and work a style round, for the routes.
 *
 * Workspace access is `created_by = actor OR is_staff(actor)`, checked by `resolveWorkspaceActor`. An
 * external reviewer is refused by `forbidIfExternal`. Then `styleGeneratorRole`: staff, or the brand's
 * owner when the brand is billed to their own account (ENG-1553). The service role is not a person.
 */
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { styleGeneratorRole, type StyleGeneratorRole } from '@/lib/brand/style-generation-role'
import { isStyleSetGeneratorEnabled } from '@/lib/brand/style-set-generator'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export type StyleGenerationAccess =
  | { ok: true; client: SupabaseClient; workspaceId: string; actorUserId: string; role: StyleGeneratorRole }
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

  const role = await styleGeneratorRole(actor.client, { workspaceId: actor.workspaceId, userId: actor.actorUserId, via: actor.via })
  if (!role.ok) return { ok: false, response: NextResponse.json({ error: role.message }, { status: role.status }) }

  return { ok: true, client: actor.client, workspaceId: actor.workspaceId, actorUserId: actor.actorUserId, role: role.role }
}
