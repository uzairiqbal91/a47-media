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
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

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
  const { client } = actor

  const body = await req.json().catch(() => null)
  const index = body?.index
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
    return NextResponse.json({ error: 'index (a scene index) is required' }, { status: 400 })
  }
  const hasNarration = typeof body?.narration === 'string'
  const hasImagePrompt = typeof body?.image_prompt === 'string'
  if (!hasNarration && !hasImagePrompt) {
    return NextResponse.json({ error: 'nothing to update (provide narration and/or image_prompt)' }, { status: 400 })
  }

  const { data: co } = await client
    .from('content_outputs')
    .select('id, review_status, runs!inner(id, storyboard)')
    .eq('id', id)
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .maybeSingle()
  if (!co) return NextResponse.json({ error: 'Video not found in this workspace' }, { status: 404 })

  // Only editable before approval — after approval the scenes are rendering against these prompts.
  if (co.review_status === 'approved' || co.review_status === 'published') {
    return NextResponse.json({ error: 'This storyboard is already approved and rendering; edits are locked.' }, { status: 409 })
  }

  const run = Array.isArray(co.runs) ? co.runs[0] : co.runs
  const storyboard = (run?.storyboard as { sections?: StoryboardSection[] } | null) ?? null
  const sections = storyboard?.sections
  if (!Array.isArray(sections) || index >= sections.length) {
    return NextResponse.json({ error: 'Scene index out of range' }, { status: 400 })
  }

  if (hasNarration) sections[index].narration = String(body.narration).slice(0, MAX_NARRATION)
  if (hasImagePrompt) {
    const prompt = String(body.image_prompt).trim().slice(0, MAX_IMAGE_PROMPT)
    if (!prompt) return NextResponse.json({ error: 'image_prompt cannot be empty' }, { status: 400 })
    sections[index].image_prompt = prompt
  }

  const { error } = await client.from('runs').update({ storyboard: { ...storyboard, sections } }).eq('id', run.id)
  if (error) return NextResponse.json({ error: 'Failed to save scene' }, { status: 500 })

  return NextResponse.json({ success: true, index, scene: sections[index] })
}
