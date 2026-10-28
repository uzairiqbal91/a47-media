/**
 * ENG-1551 — who may read and decide a brand book: staff, never an external user (refused first,
 * as for the style rounds), on a workspace they may act for.
 */
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { isStaffActor, resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

export type BrandBookAccess = { ok: true; client: SupabaseClient; userId: string; brandKitId: string } | { ok: false; response: Response }

export async function brandBookAccess(workspaceId: string): Promise<BrandBookAccess> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false, response: workspaceActorErrorResponse(actor) }
  const external = await forbidIfExternal(actor.client, user.id)
  if (external) return { ok: false, response: external }
  if (!await isStaffActor(actor.client, user.id)) return { ok: false, response: NextResponse.json({ error: 'Only A47 staff can read brand books.' }, { status: 403 }) }
  const { data: workspace } = await actor.client.from('client_workspaces').select('brand_kit_id').eq('id', workspaceId).maybeSingle()
  const brandKitId = (workspace as { brand_kit_id?: string | null } | null)?.brand_kit_id
  if (!brandKitId) return { ok: false, response: NextResponse.json({ error: 'Brand kit not found' }, { status: 404 }) }
  return { ok: true, client: actor.client, userId: user.id, brandKitId }
}
