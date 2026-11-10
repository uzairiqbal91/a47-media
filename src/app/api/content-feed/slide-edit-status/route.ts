import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { IMAGE_STATUS_MAX_IDS, isUuid } from '@/lib/content/feed-image-status'
import { loadPieceSlideEdits } from '@/lib/content/load-piece-slide-edits'
import type { SlideEditCard } from '@/lib/content/slide-edit-card'

export const maxDuration = 15

/**
 * GET /api/content-feed/slide-edit-status?workspace_id=…&ids=a,b
 *
 * ENG-2010 — "Is this slide edit done yet?" for the Library cards saying "Changing slide …". Narrow on
 * purpose, like `fix-status` and `image-status`: the Library patches these cards by id instead of
 * re-polling the whole feed. A piece with no slide edit in the last day answers `null`.
 */
export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const workspaceId = searchParams.get('workspace_id')
  const ids = (searchParams.get('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean)
  if (!workspaceId || !isUuid(workspaceId)) return NextResponse.json({ error: 'workspace_id must be a UUID' }, { status: 400 })
  if (ids.some((id) => !isUuid(id))) return NextResponse.json({ error: 'ids must be UUIDs' }, { status: 400 })
  if (ids.length > IMAGE_STATUS_MAX_IDS) return NextResponse.json({ error: `At most ${IMAGE_STATUS_MAX_IDS} ids` }, { status: 400 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  if (ids.length === 0) return NextResponse.json({ edits: {} })

  const cards = await loadPieceSlideEdits(actor.client, workspaceId, ids)
  const edits: Record<string, SlideEditCard | null> = {}
  for (const id of ids) edits[id] = cards.get(id) ?? null
  return NextResponse.json({ edits })
}
