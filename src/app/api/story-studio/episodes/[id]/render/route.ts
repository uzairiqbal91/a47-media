import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { isStoryRenderModel } from '@/lib/story-studio/model-routing'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * "Render all": pre-checks the full batch cost against the balance (B3),
 * then atomically marks every approved, non-stale shot as `queued`. The client
 * loop + per-shot render endpoint do the actual submission.
 * { includeCompleted: true } also re-queues already-rendered shots (explicit
 * redo on a different model — re-charges); default skips completed.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const includeCompleted = body?.includeCompleted === true
  const statuses = includeCompleted ? ['none', 'failed', 'completed'] : ['none', 'failed']
  // persist the chosen model on the queued shots so the server drain renders on
  // it (survives a closed tab); null = leave existing / auto-route
  const model = isStoryRenderModel(body?.model) ? body.model : null

  const { data: episode } = await supabase
    .from('story_episodes')
    .select('id')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!episode) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })

  const { data: eligible } = await supabase
    .from('story_shots')
    .select('id, duration_sec')
    .eq('episode_id', id)
    .eq('keyframe_status', 'approved')
    .eq('stale', false)
    .in('video_status', statuses)
  if (!eligible?.length) {
    return NextResponse.json({ error: 'No approved shots are ready to render' }, { status: 409 })
  }

  const totalCost = eligible.reduce((s, x) => s + calculateVideoCreditCost('seedance-2-0', x.duration_sec, '720p'), 0)
  const { data: credits } = await supabase
    .from('credits')
    .select('balance')
    .eq('publisher_id', user.id)
    .single()
  if ((credits?.balance ?? 0) < totalCost) {
    return NextResponse.json(
      { error: `Insufficient credits: this batch needs ${totalCost}, you have ${credits?.balance ?? 0}`, required: totalCost },
      { status: 402 }
    )
  }

  // atomic queue marking — the WHERE clause is the double-submit guard (S10):
  // shots already queued/rendering are untouched by definition of the filter.
  // Detach the old generation (video_generation_id = null): otherwise the status
  // reconciler reads the prior COMPLETED gen and flips a re-queued shot straight
  // back to completed before it can re-render (broke "re-render all incl
  // completed"). The old gen stays a stamped variant; video_url is kept so the
  // previous clip still shows until the new render lands.
  const serviceClient = await createServiceClient()
  const { data: queued } = await serviceClient
    .from('story_shots')
    .update({ video_status: 'queued', error_message: null, video_generation_id: null, ...(model ? { render_model: model } : {}) })
    .eq('episode_id', id)
    .eq('publisher_id', user.id)
    .eq('keyframe_status', 'approved')
    .eq('stale', false)
    .in('video_status', statuses)
    .select('id')

  return NextResponse.json({ queued: queued?.length ?? 0, totalCost }, { status: 202 })
}
