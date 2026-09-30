import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { serializeVideoStatus } from '@/lib/agent/video/scene-status'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'
import type { AgentVideoMeta } from '@/lib/agent/video/stitch'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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
  // Read-only: an external Mission Control viewer may look (ENG-914).
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { allowViewer: true })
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

  const storedSections = storyboard?.sections || storyboard?.graphic_structure?.sections || []
  if (!Number.isInteger(storyboard?.assembly_version) || Number(storyboard.assembly_version) < 1) {
    return NextResponse.json({ error: 'Storyboard has an invalid assembly version' }, { status: 409 })
  }
  if (storedSections.length === 0) {
    return NextResponse.json({ error: 'Storyboard has no stored scene identities' }, { status: 409 })
  }
  {
    const storedSceneIds = storedSections.map((section: Record<string, unknown>) => section.scene_id)
    if (
      storedSceneIds.some((sceneId: unknown) =>
        typeof sceneId !== 'string' || sceneId !== sceneId.trim() || !UUID_RE.test(sceneId))
      || new Set(storedSceneIds).size !== storedSceneIds.length
    ) {
      return NextResponse.json(
        { error: 'Storyboard contains a missing or duplicate stable scene ID' },
        { status: 409 },
      )
    }
  }

  // Extract scenes from storyboard
  const scenes = extractScenes(storyboard, contentOutput.content as any, contentOutput.id)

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
    assemblyId: contentOutput.id,
    version: Number(storyboard.assembly_version),
    title: news?.title ?? 'Untitled Video',
    format: (formatSpec as any)?.spec_name ?? 'video',
    videoUrl: contentOutput.video_url,
    videoStatus: contentOutput.video_status,
    videoStage: status.videoStage,
    reviewStatus: status.reviewStatus,
    partialAccept: status.partialAccept,
    totalDuration: scenes.reduce((acc, s) => acc + s.duration, 0),
    scenes,
    status,
  })
}

interface Scene {
  sceneId: string
  index: number
  title: string
  duration: number
  startTime: number
  caption: string
  clipUrl: string | null
  thumbnailUrl: string | null
  confidence: number | null
  narration: string
  imagePrompt: string
  renderStatus: 'queued' | 'submitted' | 'completed' | 'failed' | null
  narrationUrl: string | null
}

function extractScenes(storyboard: any, content: any, assemblyId: string): Scene[] {
  // Try to extract scenes from storyboard structure
  const sections = storyboard?.sections || storyboard?.graphic_structure?.sections || []

  let currentTime = 0
  return sections.map((section: any, i: number) => {
    const duration = section.duration || section.estimated_duration || 12
    const scene: Scene = {
      sceneId: section.scene_id,
      index: i,
      title: section.title || section.heading || `Scene ${i + 1}`,
      duration,
      startTime: currentTime,
      caption: section.script || section.narration || section.caption || '',
      clipUrl: section.clip_url || null,
      thumbnailUrl: section.thumbnail_url || null,
      confidence: section.confidence || null,
      narration: section.narration || section.script || section.caption || '',
      imagePrompt: section.image_prompt || '',
      renderStatus: section.render_status || null,
      narrationUrl: section.narration_url || null,
    }
    currentTime += duration
    return scene
  })
}
