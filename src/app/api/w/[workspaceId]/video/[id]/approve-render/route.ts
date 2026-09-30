/**
 * POST /api/w/[workspaceId]/video/[id]/approve-render  — U5 approve affordance → U6 render (R4)
 *
 * The review gate's terminal action: approve a multi-scene storyboard and start the credit-expensive
 * per-scene render. Sets `review_status='approved'` (+ reviewer audit) and `video_status='rendering'`,
 * then renders a bounded first batch INLINE for immediate progress; the `agent-video-drain` cron picks
 * up the rest and reconciles completion. It does NOT pre-mark scenes or otherwise write the storyboard
 * blob — `renderApprovedScenes` owns every `runs.storyboard` mutation under its per-content-output
 * advisory lock and submits not-yet-started (undefined) scenes via needsSubmit(), so an unlocked write
 * from here would only race the render loop's generation_id writes. Re-approval is rejected once the
 * item has left the gate ('rendering'/'stitching'/'rendered'/'completed').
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
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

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

  // O6 folded gate (#361): rendering is paid generation — never drivable for a not-onboarded
  // workspace, even by a crafted request (defence-in-depth; storyboards only originate via the
  // already-gated chat today).
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { requireOnboarded: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const externalDenial = await forbidIfExternal(actor.client, user.id)
  if (externalDenial) return externalDenial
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

  const run = (Array.isArray(co.runs) ? co.runs[0] : co.runs) as RunRow | null
  const sections = run?.storyboard?.sections
  if (!run || !Array.isArray(sections) || sections.length === 0) {
    return NextResponse.json({ error: 'No storyboard scenes to render' }, { status: 400 })
  }

  // #381 — a `rendered` item with ≥1 FAILED scene may be re-approved to retry JUST the failed scenes —
  // but only while it is still `approved`: a `published` item must not silently re-render (and
  // renderApprovedScenes would refuse it anyway, which used to leave the status flipped and the item
  // wedged invisible to the cron). Every other post-gate state is still rejected: 'rendering' (a render
  // is in flight — a second approve would race it), 'stitching' (the worker is combining — re-approval
  // would fire a duplicate stitch), a CLEAN 'rendered' (nothing to retry), and 'completed' (done).
  const status = co.video_status ?? ''
  const hasFailedScene = sections.some((s) => s.render_status === 'failed')
  const isRetry = status === 'rendered' && hasFailedScene && co.review_status === 'approved'
  if (!isRetry && ['rendering', 'stitching', 'rendered', 'completed'].includes(status)) {
    return NextResponse.json({ error: 'This video is already rendering or has rendered.' }, { status: 409 })
  }

  // Approve (fresh approvals only). We DO NOT write the storyboard blob here: renderApprovedScenes owns
  // every mutation of `runs.storyboard` under its per-content-output advisory lock (including the #381
  // failed-scene requeue) and picks up not-yet-started (undefined) scenes via needsSubmit(), so
  // pre-marking them 'queued' from here — an UNLOCKED read-modify-write — is redundant and would race
  // the render loop's own generation_id writes. On a RETRY we write NOTHING here: the item is already
  // approved (audit preserved by omission), and renderApprovedScenes flips `video_status` to
  // 'rendering' itself, under the lock, only after the requeue persisted — so a retry that never
  // executes (lock refused, crash) leaves the item at `rendered` + failed scenes, still retryable,
  // instead of wedged at 'rendering' where the cron's normal loop would converge it to terminal.
  if (!isRetry) {
    const { error: approveError } = await client
      .from('content_outputs')
      .update({
        review_status: 'approved',
        reviewed_by: actor.actorUserId,
        reviewed_at: new Date().toISOString(),
        video_status: 'rendering',
      })
      .eq('id', co.id)
      .eq('client_workspace_id', workspaceId)
    if (approveError) {
      return NextResponse.json({ error: 'Failed to approve storyboard' }, { status: 500 })
    }
  }

  const meta = run.metadata?.agent_video
  const render = await renderApprovedScenes({
    serviceClient: client,
    workspaceId,
    actorUserId: run.publisher_id,
    contentOutputId: co.id,
    aspectRatio: (meta?.aspectRatio ?? '9:16') as StoryAspectRatio,
    visualStyle: (meta?.visualStyle ?? null) as VisualStyle | null,
    retryFailed: isRetry,
  })

  // A refusal here would be a server bug (we just set approved) — surface it rather than lie.
  if (render.refused) {
    return NextResponse.json({ error: 'Render was refused after approval; please retry.' }, { status: 500 })
  }
  // A retry that did not actually start (advisory lock held by a concurrent render/reconcile, requeue
  // write failure) must NOT report success — nothing was requeued, and the button should be retried.
  if (isRetry && !render.ok) {
    return NextResponse.json(
      { error: render.reason ?? 'Another render is in progress — try again shortly.' },
      { status: 409 },
    )
  }

  return NextResponse.json({
    success: true,
    approved: true,
    retry: isRetry,
    sceneCount: sections.length,
    submitted: render.submitted ?? 0,
    remaining: render.remaining ?? sections.length,
    message: isRetry
      ? 'Retrying the failed scenes — they will re-render.'
      : 'Approved. Rendering started — scenes will appear as they complete.',
  })
}
