import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

/**
 * POST /api/w/[workspaceId]/video/[id]/reorder
 *
 * Reorder scenes in a video's storyboard using the immutable IDs and assembly version returned by
 * GET /assembly. The database owns validation, row locking, reorder, and version increment.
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
  
  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }
  
  const { client } = actor

  const body = await req.json().catch(() => null)
  const expectedVersion = body?.expectedVersion
  const orderedSceneIds = body?.orderedSceneIds
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    return NextResponse.json({ error: 'expectedVersion must be a positive integer' }, { status: 400 })
  }
  if (
    !Array.isArray(orderedSceneIds)
    || orderedSceneIds.length < 1
    || orderedSceneIds.length > 100
    || orderedSceneIds.some((sceneId) => typeof sceneId !== 'string' || !sceneId.trim() || sceneId.length > 500)
    || new Set(orderedSceneIds).size !== orderedSceneIds.length
  ) {
    return NextResponse.json({ error: 'orderedSceneIds must be 1-100 unique scene IDs' }, { status: 400 })
  }

  const { data, error } = await client.rpc('reorder_agent_video_scenes', {
    p_assembly_id: id,
    p_workspace_id: workspaceId,
    p_expected_version: expectedVersion,
    p_ordered_scene_ids: orderedSceneIds,
  })
  if (error || !data) {
    const code = error?.code
    const status = code === '40001' || code === '55000' ? 409 : code === 'P0002' ? 404 : code === '22023' ? 400 : 500
    return NextResponse.json({ error: error?.message ?? 'Failed to save scene order' }, { status })
  }

  return NextResponse.json(data)
}
