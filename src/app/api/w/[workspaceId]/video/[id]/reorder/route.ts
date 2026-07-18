import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { isFullPermutation } from '@/lib/agent/video/permutation'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

/**
 * POST /api/w/[workspaceId]/video/[id]/reorder
 *
 * Reorder scenes in a video's storyboard. Body: { order: number[] } — a FULL permutation of the
 * existing scene indices in the desired order.
 *
 * Auth: the canonical owner-OR-staff gate (`resolveWorkspaceActor`), matching the sibling /scene and
 * /approve-render routes — NOT the bare workspace-existence check + user RLS this route used before
 * (which silently denied staff, since runs_update_own is publisher_id=auth.uid()). Editable ONLY before
 * approval: once approved the scenes are rendering against their positions and this whole-array rewrite
 * would race the render loop's per-scene generation_id/clip_url writes.
 */
export async function POST(req: NextRequest, { params }: RouteParams) {
  const { workspaceId, id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // O6 folded gate (#361): storyboard edits feed a paid render — not drivable for a not-onboarded workspace.
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const { client } = actor

  const body = await req.json().catch(() => null)
  const order = body?.order
  if (!Array.isArray(order)) {
    return NextResponse.json({ error: 'order must be an array of scene indices' }, { status: 400 })
  }

  const { data: contentOutput } = await client
    .from('content_outputs')
    .select('id, review_status, runs!inner(id, storyboard)')
    .eq('id', id)
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .maybeSingle()

  if (!contentOutput) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  if (contentOutput.review_status === 'approved' || contentOutput.review_status === 'published') {
    return NextResponse.json({ error: 'This storyboard is already approved and rendering; scene order is locked.' }, { status: 409 })
  }

  const run = Array.isArray(contentOutput.runs) ? contentOutput.runs[0] : contentOutput.runs
  const storyboard = run?.storyboard as Record<string, unknown> | null
  if (!storyboard) return NextResponse.json({ error: 'No storyboard data' }, { status: 400 })

  const graphic = storyboard.graphic_structure as Record<string, unknown> | undefined
  const sections = (storyboard.sections || graphic?.sections || []) as unknown[]

  // A subset/duplicate/out-of-range order would drop, clone, or hole scenes (and their billing state).
  if (!isFullPermutation(order, sections.length)) {
    return NextResponse.json({ error: `order must be a permutation of 0..${sections.length - 1}` }, { status: 400 })
  }

  const reordered = order.map((idx) => sections[idx])
  const updatedStoryboard = {
    ...storyboard,
    sections: reordered,
    ...(graphic ? { graphic_structure: { ...graphic, sections: reordered } } : {}),
  }

  const { error } = await client.from('runs').update({ storyboard: updatedStoryboard }).eq('id', run.id)
  if (error) return NextResponse.json({ error: 'Failed to save scene order' }, { status: 500 })

  return NextResponse.json({ success: true, sceneCount: reordered.length })
}
