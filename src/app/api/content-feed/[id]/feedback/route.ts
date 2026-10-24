import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { loadPieceFeedback } from '@/lib/content/client-feedback'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

type RouteParams = { params: Promise<{ id: string }> }

/**
 * GET /api/content-feed/[id]/feedback
 *
 * The staff chat a client change request started, for someone who may already open the piece.
 * Limited clients are not sent through `/api/agent/.../messages` (that route refuses them).
 */
export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data, error } = await service
    .from('content_outputs')
    .select('id, client_workspace_id, runs!inner(publisher_id)')
    .eq('id', id)
    .maybeSingle()
  if (error || !data) {
    if (error) console.error('[content-feed/feedback]', error.message)
    return NextResponse.json({ error: 'Content not found' }, { status: 404 })
  }

  const row = data as { id: string; client_workspace_id: string | null; runs: unknown }
  const run = (Array.isArray(row.runs) ? row.runs[0] : row.runs) as { publisher_id?: string } | null
  if (row.client_workspace_id) {
    const actor = await resolveWorkspaceActor(row.client_workspace_id, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
  } else if (run?.publisher_id !== user.id) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  if (!row.client_workspace_id) {
    return NextResponse.json({ conversationId: null, running: false, messages: [] })
  }

  try {
    const feedback = await loadPieceFeedback(service, {
      pieceId: row.id,
      workspaceId: row.client_workspace_id,
      viewerId: user.id,
    })
    return NextResponse.json(feedback)
  } catch (loadError) {
    console.error('[content-feed/feedback] could not read the chat', {
      pieceId: id,
      error: loadError instanceof Error ? loadError.message : loadError,
    })
    return NextResponse.json({ error: 'Could not load the feedback' }, { status: 500 })
  }
}
