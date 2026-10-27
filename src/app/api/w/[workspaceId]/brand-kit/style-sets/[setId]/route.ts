import { NextResponse } from 'next/server'

import {
  setStyleSetDefault,
  setStyleSetTags,
  setStyleSetVideoCover,
  StyleSetTagError,
  suggestTagsForStyleSet,
} from '@/lib/brand/style-set-gallery'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

/**
 * ENG-1546 — accept tags, ask for suggestions, or mark the default.
 *
 *   PATCH { tags: string[] }           → the accepted tags. This is the only write of `topic_tags`.
 *   POST  { action: 'suggest', notes? } → { suggestedTags }. Does not save them.
 *   POST  { action: 'video_cover', on } → ENG-1549: a generated carousel set's matching video cover.
 *   POST  { action: 'default' }        → this set becomes the default of its kind (image carousel,
 *                                        video carousel or reel); the other kinds keep theirs.
 *                                        A carousel set also becomes the chosen style and answers
 *                                        `analyseStyle: true`: run style analysis next.
 *
 * Staff only, after workspace access (`created_by` or staff). An external reviewer is refused.
 */
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ workspaceId: string; setId: string }> }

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

function failure(error: unknown): Response {
  if (error instanceof StyleSetTagError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error('[brand-kit/style-sets] write failed:', error)
  return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
}

export async function PATCH(request: Request, { params }: Params) {
  const { workspaceId, setId } = await params
  const auth = await authorise(workspaceId)
  if (!auth.ok) return auth.response
  const body = await request.json().catch(() => null) as { tags?: unknown } | null
  try {
    const tags = await setStyleSetTags(auth.client, auth.workspaceId, setId, body?.tags)
    return NextResponse.json({ id: setId, tags })
  } catch (error) {
    return failure(error)
  }
}

export async function POST(request: Request, { params }: Params) {
  const { workspaceId, setId } = await params
  const auth = await authorise(workspaceId)
  if (!auth.ok) return auth.response
  const body = await request.json().catch(() => null) as { action?: unknown; notes?: unknown; on?: unknown } | null
  const action = body?.action
  try {
    if (action === 'suggest') {
      const notes = typeof body?.notes === 'string' ? body.notes : null
      const suggestedTags = await suggestTagsForStyleSet(auth.client, auth.workspaceId, setId, notes)
      return NextResponse.json({ id: setId, suggestedTags })
    }
    if (action === 'default') {
      const result = await setStyleSetDefault(auth.client, auth.workspaceId, setId)
      return NextResponse.json(result)
    }
    if (action === 'video_cover') {
      // ENG-1549 — a carousel painted in this set opens with a matching video cover.
      if (typeof body?.on !== 'boolean') return NextResponse.json({ error: 'on must be true or false' }, { status: 400 })
      return NextResponse.json(await setStyleSetVideoCover(auth.client, auth.workspaceId, setId, body.on))
    }
    return NextResponse.json({ error: 'action must be "suggest", "default" or "video_cover"' }, { status: 400 })
  } catch (error) {
    return failure(error)
  }
}
