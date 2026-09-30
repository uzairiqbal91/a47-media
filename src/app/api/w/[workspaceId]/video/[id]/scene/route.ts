/**
 * POST /api/w/[workspaceId]/video/[id]/scene  — U5 per-scene edit (review gate)
 *
 * Targeted mutation of ONE storyboard scene's narration and/or image prompt — NOT a full re-roll — so
 * the operator can fix a single wrong scene without discarding the good ones (R4 / adversarial F5).
 * Editing is only allowed BEFORE approval (a `pending_review`/`draft` storyboard); once approved the
 * scenes are rendering, so an edit would silently diverge from the rendered clip → 409.
 *
 * Auth: the canonical owner-OR-staff gate (`resolveWorkspaceActor`), mirroring `brand-kit` — NOT the
 * bare existence check the legacy video routes use.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

const MAX_NARRATION = 600
const MAX_IMAGE_PROMPT = 950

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
  const sceneId = body?.sceneId
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    return NextResponse.json({ error: 'expectedVersion must be a positive integer' }, { status: 400 })
  }
  if (typeof sceneId !== 'string' || !sceneId.trim() || sceneId.length > 500) {
    return NextResponse.json({ error: 'sceneId is required' }, { status: 400 })
  }
  const hasNarration = typeof body?.narration === 'string'
  const hasImagePrompt = typeof body?.image_prompt === 'string'
  if (!hasNarration && !hasImagePrompt) {
    return NextResponse.json({ error: 'nothing to update (provide narration and/or image_prompt)' }, { status: 400 })
  }

  if (hasNarration && body.narration.length > MAX_NARRATION) {
    return NextResponse.json({ error: `narration must be ${MAX_NARRATION} characters or fewer` }, { status: 400 })
  }
  let imagePrompt: string | null = null
  if (hasImagePrompt) {
    imagePrompt = String(body.image_prompt).trim()
    if (!imagePrompt) return NextResponse.json({ error: 'image_prompt cannot be empty' }, { status: 400 })
    if (imagePrompt.length > MAX_IMAGE_PROMPT) {
      return NextResponse.json({ error: `image_prompt must be ${MAX_IMAGE_PROMPT} characters or fewer` }, { status: 400 })
    }
  }

  const { data, error } = await client.rpc('edit_agent_video_scene', {
    p_assembly_id: id,
    p_workspace_id: workspaceId,
    p_expected_version: expectedVersion,
    p_scene_id: sceneId,
    p_narration: hasNarration ? body.narration : null,
    p_image_prompt: imagePrompt,
  })
  if (error || !data) {
    const code = error?.code
    const status = code === '40001' || code === '55000' ? 409 : code === 'P0002' ? 404 : code === '22023' ? 400 : 500
    return NextResponse.json({ error: error?.message ?? 'Failed to save scene' }, { status })
  }

  return NextResponse.json(data)
}
