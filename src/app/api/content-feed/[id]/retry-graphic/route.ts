/**
 * POST /api/content-feed/[id]/retry-graphic — re-enqueue a failed graphic's render (ENG-179 R7/R11).
 *
 * The operator's retry does NOT render here. It puts the run back on the queue and returns; the
 * graphics-queue cron picks it up on its next tick. Rendering in-request is precisely the 300s
 * failure this whole change exists to escape, and a retry is no shorter than a first attempt.
 *
 * Exactly-once is the server's job, not the button's: `requeueGraphicRun` CAS's on `failed`, so a
 * double-click produces one requeue and one `{ requeued: false }` (AE6).
 *
 * Authorized with `resolveWorkspaceActor` on the ROW's workspace — the server-owned
 * `content_outputs.client_workspace_id`, never a request field — matching the detail route beside it.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { requeueGraphicRun } from '@/lib/content/graphics-queue'

export const maxDuration = 30

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data: row, error } = await service
    .from('content_outputs')
    .select('id, run_id, client_workspace_id, infographic_image, runs!inner ( publisher_id )')
    .eq('id', id)
    .single()

  if (error || !row) return NextResponse.json({ error: 'Content not found' }, { status: 404 })

  const run = (Array.isArray(row.runs) ? row.runs[0] : row.runs) as { publisher_id?: string } | undefined
  if (row.client_workspace_id) {
    const actor = await resolveWorkspaceActor(row.client_workspace_id as string, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
  } else if (run?.publisher_id !== user.id) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  // Only a graphic has a render to retry. Refuse anything else rather than quietly flipping an
  // unrelated run's status to `awaiting_image`, where the queue worker would then find no
  // graphic_structure and fail it.
  if (!row.infographic_image) {
    return NextResponse.json({ error: 'This piece is not a graphic.' }, { status: 400 })
  }

  const { requeued } = await requeueGraphicRun(service, row.run_id as string)
  if (!requeued) {
    // Already back on the queue (a second click), or never failed. Not an error — the desired state
    // holds either way, and a 409 here would make a harmless double-click look broken.
    return NextResponse.json({ requeued: false, message: 'This graphic is already queued.' })
  }

  return NextResponse.json({ requeued: true })
}
