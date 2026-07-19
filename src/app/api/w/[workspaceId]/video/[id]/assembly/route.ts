import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { serializeVideoStatus } from '@/lib/agent/video/scene-status'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'
import type { AgentVideoMeta } from '@/lib/agent/video/stitch'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

/**
 * GET /api/w/[workspaceId]/video/[id]/assembly
 *
 * Returns the scene breakdown for a video content output. The per-scene render truth + item-level
 * `status` block comes from `serializeVideoStatus` (U11 — the same serializer the status route and the
 * agent's `get_video_assembly` emit); the display extras (title/format/captions/startTime) ride
 * alongside it.
 */
export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { workspaceId, id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Workspace authorization: created_by === actor OR is_staff — the canonical owner-OR-staff gate the
  // sibling status/scene/reorder routes use. Reading via the service-role `client` it returns also
  // fixes the false-404 a non-owner staffer hit here under plain user-JWT RLS.
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const { client } = actor

  // Fetch content output with run data
  const { data: contentOutput, error } = await client
    .from('content_outputs')
    .select(`
      id, content, video_url, video_status, video_stage, review_status,
      runs!inner (
        id, format_spec_id, storyboard, news_id, metadata,
        news (title),
        format_specs (spec_name)
      )
    `)
    .eq('id', id)
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .single()

  if (error || !contentOutput) {
    return NextResponse.json({ error: 'Content output not found' }, { status: 404 })
  }

  const run = Array.isArray(contentOutput.runs) ? contentOutput.runs[0] : contentOutput.runs
  const news = Array.isArray(run?.news) ? run.news[0] : run?.news
  const formatSpec = Array.isArray(run?.format_specs) ? run.format_specs[0] : run?.format_specs
  const storyboard = run?.storyboard as any

  // Extract scenes from storyboard
  const scenes = extractScenes(storyboard, contentOutput.content as any)

  // U11 — the shared per-scene render truth + explicit assemblyState (only meaningful for
  // sections-shaped storyboards; the legacy graphic_structure fallback serializes its coerced view).
  const sections = (storyboard?.sections ?? []) as StoryboardSection[]
  const agentVideo = ((run?.metadata as { agent_video?: AgentVideoMeta } | null)?.agent_video ?? null)
  const status = serializeVideoStatus({
    sections,
    reviewStatus: (contentOutput as { review_status?: string | null }).review_status ?? null,
    videoStatus: contentOutput.video_status,
    videoStage: (contentOutput as { video_stage?: string | null }).video_stage ?? null,
    partialAccept: agentVideo?.partialAccept ?? null,
  })

  return NextResponse.json({
    id: contentOutput.id,
    title: news?.title ?? 'Untitled Video',
    format: (formatSpec as any)?.spec_name ?? 'video',
    videoUrl: contentOutput.video_url,
    videoStatus: contentOutput.video_status,
    totalDuration: scenes.reduce((acc, s) => acc + s.duration, 0),
    scenes,
    status,
  })
}

interface Scene {
  index: number
  title: string
  duration: number
  startTime: number
  caption: string
  clipUrl: string | null
  thumbnailUrl: string | null
  confidence: number | null
}

function extractScenes(storyboard: any, content: any): Scene[] {
  // Try to extract scenes from storyboard structure
  const sections = storyboard?.sections || storyboard?.graphic_structure?.sections || []

  if (sections.length === 0) {
    // Fallback: create a single scene from the content
    return [
      {
        index: 0,
        title: 'Full Video',
        duration: 60,
        startTime: 0,
        caption: content?.script || content?.caption || '',
        clipUrl: null,
        thumbnailUrl: null,
        confidence: null,
      },
    ]
  }

  let currentTime = 0
  return sections.map((section: any, i: number) => {
    const duration = section.duration || section.estimated_duration || 12
    const scene: Scene = {
      index: i,
      title: section.title || section.heading || `Scene ${i + 1}`,
      duration,
      startTime: currentTime,
      caption: section.script || section.narration || section.caption || '',
      clipUrl: section.clip_url || null,
      thumbnailUrl: section.thumbnail_url || null,
      confidence: section.confidence || null,
    }
    currentTime += duration
    return scene
  })
}
