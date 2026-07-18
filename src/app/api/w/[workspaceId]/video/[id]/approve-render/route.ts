/**
 * POST /api/w/[workspaceId]/video/[id]/approve-render  — U5 approve affordance → U6 render (R4)
 *
 * The review gate's terminal action: approve a multi-scene storyboard and start the credit-expensive
 * per-scene render. Sets `review_status='approved'` (+ reviewer audit) and `video_status='rendering'`,
 * marks every un-started scene `queued`, then renders a bounded first batch INLINE for immediate
 * progress; the `agent-video-drain` cron picks up the rest and reconciles completion.
 *
 * Server-side approval is the source of truth: `renderApprovedScenes` independently re-reads and refuses
 * anything not `approved` (defence in depth), so a caller can never render an un-reviewed storyboard.
 *
 * Auth: canonical owner-OR-staff gate (`resolveWorkspaceActor`). The RENDER is attributed to the run's
 * publisher (the storyboard's owner — consistent with the drain cron + credit attribution); the APPROVAL
 * audit (`reviewed_by`) is the human who approved.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'
import { renderApprovedScenes } from '@/lib/agent/video/render-scenes'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'
import type { StoryAspectRatio, VisualStyle } from '@/types/story-studio'

// Keyframe generation runs inline for the first batch → allow room (Vercel default would cut it short).
export const maxDuration = 300

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

interface RunRow {
  id: string
  publisher_id: string
  storyboard: { sections?: StoryboardSection[] } | null
  metadata: { agent_video?: { aspectRatio?: string | null; visualStyle?: string | null } } | null
}

export async function POST(_req: NextRequest, { params }: RouteParams) {
  const { workspaceId, id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const { client } = actor

  const { data: co } = await client
    .from('content_outputs')
    .select('id, content, review_status, video_status, run_id, runs!inner(id, publisher_id, storyboard, metadata)')
    .eq('id', id)
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .maybeSingle()
  if (!co) return NextResponse.json({ error: 'Video not found in this workspace' }, { status: 404 })

  const kind = (co.content as { kind?: string } | null)?.kind
  if (kind !== AGENT_VIDEO_STORYBOARD_KIND) {
    return NextResponse.json({ error: 'This is not a multi-scene storyboard.' }, { status: 400 })
  }
  if (co.video_status === 'rendered' || co.video_status === 'completed') {
    return NextResponse.json({ error: 'This video has already rendered.' }, { status: 409 })
  }

  const run = (Array.isArray(co.runs) ? co.runs[0] : co.runs) as RunRow | null
  const sections = run?.storyboard?.sections
  if (!run || !Array.isArray(sections) || sections.length === 0) {
    return NextResponse.json({ error: 'No storyboard scenes to render' }, { status: 400 })
  }

  // Queue every not-yet-started scene, then approve. Order matters: mark queued + approve BEFORE the
  // render so the render's own approval re-check passes and the cron can resume if this request dies.
  const queued = sections.map((s) =>
    s.render_status === undefined ? { ...s, render_status: 'queued' as const } : s,
  )
  await client.from('runs').update({ storyboard: { ...run.storyboard, sections: queued } }).eq('id', run.id)
  await client
    .from('content_outputs')
    .update({
      review_status: 'approved',
      reviewed_by: actor.actorUserId,
      reviewed_at: new Date().toISOString(),
      video_status: 'rendering',
    })
    .eq('id', co.id)
    .eq('client_workspace_id', workspaceId)

  const meta = run.metadata?.agent_video
  const render = await renderApprovedScenes({
    serviceClient: client,
    workspaceId,
    actorUserId: run.publisher_id,
    contentOutputId: co.id,
    aspectRatio: (meta?.aspectRatio ?? '9:16') as StoryAspectRatio,
    visualStyle: (meta?.visualStyle ?? null) as VisualStyle | null,
  })

  // A refusal here would be a server bug (we just set approved) — surface it rather than lie.
  if (render.refused) {
    return NextResponse.json({ error: 'Render was refused after approval; please retry.' }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    approved: true,
    sceneCount: sections.length,
    submitted: render.submitted ?? 0,
    remaining: render.remaining ?? sections.length,
    message: 'Approved. Rendering started — scenes will appear as they complete.',
  })
}
