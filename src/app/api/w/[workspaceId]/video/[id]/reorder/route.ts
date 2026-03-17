import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

/**
 * POST /api/w/[workspaceId]/video/[id]/reorder
 *
 * Reorder scenes in a video's storyboard.
 * Body: { order: number[] } — new scene indices in desired order
 */
export async function POST(req: NextRequest, { params }: RouteParams) {
  const { workspaceId, id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: workspace } = await supabase
    .from('client_workspaces').select('id').eq('id', workspaceId).single()
  if (!workspace) return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })

  const body = await req.json()
  const { order } = body

  if (!Array.isArray(order)) {
    return NextResponse.json({ error: 'order must be an array of scene indices' }, { status: 400 })
  }

  // Fetch run via content output
  const { data: contentOutput } = await supabase
    .from('content_outputs')
    .select('id, runs!inner(id, storyboard)')
    .eq('id', id)
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .single()

  if (!contentOutput) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const run = Array.isArray(contentOutput.runs) ? contentOutput.runs[0] : contentOutput.runs
  const storyboard = run?.storyboard as any
  if (!storyboard) return NextResponse.json({ error: 'No storyboard data' }, { status: 400 })

  // Reorder sections
  const sections = storyboard.sections || storyboard.graphic_structure?.sections || []
  const reordered = order.map((idx: number) => sections[idx]).filter(Boolean)

  const updatedStoryboard = {
    ...storyboard,
    sections: reordered,
    ...(storyboard.graphic_structure ? {
      graphic_structure: { ...storyboard.graphic_structure, sections: reordered }
    } : {}),
  }

  await supabase.from('runs').update({ storyboard: updatedStoryboard }).eq('id', run.id)

  return NextResponse.json({ success: true, sceneCount: reordered.length })
}
