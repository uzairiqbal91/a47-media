import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

type RouteParams = { params: Promise<{ workspaceId: string; id: string }> }

export const maxDuration = 120

/**
 * POST /api/w/[workspaceId]/video/[id]/render
 *
 * Trigger a re-render of the video with the current scene order.
 * Sends the job to the VPS video worker.
 */
export async function POST(req: NextRequest, { params }: RouteParams) {
  const { workspaceId, id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: workspace } = await supabase
    .from('client_workspaces').select('id').eq('id', workspaceId).single()
  if (!workspace) return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })

  const { data: contentOutput } = await supabase
    .from('content_outputs')
    .select('id, run_id, video_status')
    .eq('id', id)
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .single()

  if (!contentOutput) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // Guard: don't re-render if already rendering
  if (contentOutput.video_status === 'rendering') {
    return NextResponse.json({ error: 'Video is already rendering' }, { status: 409 })
  }

  // Update status to rendering
  await supabase
    .from('content_outputs')
    .update({ video_status: 'rendering', video_progress: 0 })
    .eq('id', id)

  // Trigger VPS worker
  const workerUrl = process.env.VIDEO_WORKER_URL
  const workerSecret = process.env.VIDEO_WORKER_SECRET

  if (workerUrl) {
    try {
      await fetch(`${workerUrl}/api/render`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(workerSecret ? { Authorization: `Bearer ${workerSecret}` } : {}),
        },
        body: JSON.stringify({
          runId: contentOutput.run_id,
          contentOutputId: id,
          rerender: true,
        }),
      })
    } catch (error) {
      // Worker might be unavailable — status stays rendering, will timeout
      console.error('[VideoRender] Worker request failed:', error)
    }
  }

  return NextResponse.json({ success: true, status: 'rendering' })
}
