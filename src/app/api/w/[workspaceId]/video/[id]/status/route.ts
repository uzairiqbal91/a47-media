/**
 * GET /api/w/[workspaceId]/video/[id]/status — lightweight poll for the storyboard review surface.
 *
 * Returns the item's review/video status plus each scene's render status + (denorm) clip URL, so the
 * review page can live-update scenes as they render without re-fetching the whole page. Read-only,
 * workspace-scoped via `resolveWorkspaceActor`.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { workspaceId, id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const { client } = actor

  const { data: co } = await client
    .from('content_outputs')
    .select('id, review_status, video_status, runs!inner(storyboard)')
    .eq('id', id)
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .maybeSingle()
  if (!co) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const run = Array.isArray(co.runs) ? co.runs[0] : co.runs
  const sections = ((run?.storyboard as { sections?: StoryboardSection[] } | null)?.sections ?? []) as StoryboardSection[]

  return NextResponse.json({
    reviewStatus: co.review_status,
    videoStatus: co.video_status,
    scenes: sections.map((s, index) => ({
      index,
      title: s.title,
      renderStatus: s.render_status ?? null,
      clipUrl: s.clip_url ?? null,
      narrationUrl: s.narration_url ?? null,
      error: s.error ?? null,
    })),
  })
}
