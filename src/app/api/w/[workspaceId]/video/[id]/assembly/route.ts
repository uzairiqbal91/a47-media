import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

/**
 * GET /api/w/[workspaceId]/video/[id]/assembly
 *
 * Returns the scene breakdown for a video content output.
 * Extracts scenes from the storyboard data attached to the run.
 */
export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { workspaceId, id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Verify workspace ownership via RLS
  const { data: workspace } = await supabase
    .from('client_workspaces')
    .select('id')
    .eq('id', workspaceId)
    .single()

  if (!workspace) {
    return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
  }

  // Fetch content output with run data
  const { data: contentOutput, error } = await supabase
    .from('content_outputs')
    .select(`
      id, content, video_url, video_status,
      runs!inner (
        id, format_spec_id, storyboard, news_id,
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

  return NextResponse.json({
    id: contentOutput.id,
    title: news?.title ?? 'Untitled Video',
    format: (formatSpec as any)?.spec_name ?? 'video',
    videoUrl: contentOutput.video_url,
    videoStatus: contentOutput.video_status,
    totalDuration: scenes.reduce((acc, s) => acc + s.duration, 0),
    scenes,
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
