import { NextResponse } from 'next/server'

import { listStyleSetGallery, StyleSetTagError } from '@/lib/brand/style-set-gallery'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

/**
 * ENG-1546 — the style-set gallery the screens read.
 *
 *   GET → { sets, fixedTags }
 *
 * Each set carries its cover path, name, accepted tags, default flag, and the tags the generator
 * suggests (those are not saved). Brand setup edits are staff-only, on top of workspace access
 * (`created_by` or staff). An external reviewer is refused.
 */
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ workspaceId: string }> }

async function authorise(workspaceId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false as const, response: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { ok: false as const, response: workspaceActorErrorResponse(actor) }
  const external = await forbidIfExternal(actor.client, user.id)
  if (external) return { ok: false as const, response: external }
  if (!(await isStaffActor(actor.client, user.id))) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: 'Only A47 staff can change a brand\'s style sets' }, { status: 403 }),
    }
  }
  return { ok: true as const, client: actor.client, workspaceId }
}

export async function GET(_request: Request, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authorise(workspaceId)
  if (!auth.ok) return auth.response
  try {
    const gallery = await listStyleSetGallery(auth.client, auth.workspaceId)
    return NextResponse.json(gallery)
  } catch (error) {
    if (error instanceof StyleSetTagError) return NextResponse.json({ error: error.message }, { status: error.status })
    console.error('[brand-kit/style-sets] GET failed:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
