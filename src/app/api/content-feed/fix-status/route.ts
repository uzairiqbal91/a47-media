import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import { isStaffActor, resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { IMAGE_STATUS_MAX_IDS, isUuid } from '@/lib/content/feed-image-status'
import { loadPieceFixes } from '@/lib/content/staff-fix'
import type { PieceFixCard } from '@/lib/content/staff-fix-rules'

export const maxDuration = 15

export interface FixStatusEntry {
  fix: PieceFixCard | null
  reviewStatus: string | null
  rejectionReason: string | null
}

/**
 * GET /api/content-feed/fix-status?workspace_id=…&ids=a,b
 *
 * ENG-2009 — "Is this 'Reject & fix it' done yet?" for the cards showing "Fixing…". Narrow on purpose,
 * like `image-status`: the Library patches these cards by id instead of re-polling the whole feed.
 * A fix whose turn has ended is settled here (`loadPieceFixes`), so the answer is the card's new state.
 * Team only.
 */
export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const workspaceId = searchParams.get('workspace_id')
  const ids = (searchParams.get('ids') ?? '').split(',').map((id) => id.trim()).filter(Boolean)
  if (!workspaceId || !isUuid(workspaceId)) return NextResponse.json({ error: 'workspace_id must be a UUID' }, { status: 400 })
  if (ids.length === 0) return NextResponse.json({ fixes: {} })
  if (ids.some((id) => !isUuid(id))) return NextResponse.json({ error: 'ids must be UUIDs' }, { status: 400 })
  if (ids.length > IMAGE_STATUS_MAX_IDS) return NextResponse.json({ error: `At most ${IMAGE_STATUS_MAX_IDS} ids` }, { status: 400 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  // Team only, as the feed's `fix` field is: the reply and the chat are the team's.
  if (!(await isStaffActor(actor.client, user.id))) return NextResponse.json({ error: 'Not authorized' }, { status: 403 })

  const cards = await loadPieceFixes(actor.client, actor.client, workspaceId, ids)
  const { data, error } = await actor.client
    .from('content_outputs')
    .select('id, review_status, rejection_reason')
    .eq('client_workspace_id', workspaceId)
    .in('id', ids)
  if (error) {
    console.error('[content-feed/fix-status]', error.message)
    return NextResponse.json({ error: 'Could not read the pieces' }, { status: 500 })
  }

  const fixes: Record<string, FixStatusEntry> = {}
  for (const row of (data ?? []) as Array<{ id: string; review_status: string | null; rejection_reason: string | null }>) {
    fixes[row.id] = { fix: cards.get(row.id) ?? null, reviewStatus: row.review_status, rejectionReason: row.rejection_reason }
  }
  return NextResponse.json({ fixes })
}
