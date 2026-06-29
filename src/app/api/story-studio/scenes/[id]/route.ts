import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { z } from 'zod'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const patchSchema = z.object({
  scriptText: z.string().min(1).max(10000).optional(),
  description: z.string().min(1).max(2000).optional(),
  // optimistic concurrency: stale tabs get a 409 instead of silently
  // overwriting newer edits (autosave race rule from the plan)
  expectedUpdatedAt: z.string().min(1),
}).refine(b => b.scriptText !== undefined || b.description !== undefined, { message: 'Nothing to update' })

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  // Read the pre-edit values so we cascade on what ACTUALLY changed, not just
  // what the client sent (Step 3 PATCHes both fields even when one is untouched).
  // The optimistic expectedUpdatedAt guard below ensures this reflects the same
  // version being replaced (a concurrent edit → 409, no cascade).
  const { data: before } = await supabase
    .from('story_scenes')
    .select('description, script_text')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()

  const update: Record<string, unknown> = {}
  if (parsed.data.scriptText !== undefined) update.script_text = parsed.data.scriptText
  if (parsed.data.description !== undefined) update.description = parsed.data.description

  const { data, error } = await supabase
    .from('story_scenes')
    .update(update)
    .eq('id', id)
    .eq('publisher_id', user.id)
    .eq('updated_at', parsed.data.expectedUpdatedAt)
    .select('id, episode_id, scene_number, description, script_text, stale, narration_audio_url, narration_status, updated_at')
    .maybeSingle()
  if (error) {
    console.error('[story-studio] scene patch failed:', error)
    return NextResponse.json({ error: 'Failed to save scene' }, { status: 500 })
  }
  if (!data) {
    // row exists but updated_at moved (another tab), or not owned/missing
    const { data: current } = await supabase
      .from('story_scenes')
      .select('id, episode_id, scene_number, description, script_text, stale, narration_audio_url, narration_status, updated_at')
      .eq('id', id)
      .eq('publisher_id', user.id)
      .maybeSingle()
    if (current) {
      return NextResponse.json({ error: 'Scene was modified elsewhere', scene: current }, { status: 409 })
    }
    return NextResponse.json({ error: 'Scene not found' }, { status: 404 })
  }

  // Decoupled cascade (issues #2/#3): the two fields drive two unrelated chains,
  // so invalidate only the chain whose source actually changed.
  //  • description → VISUAL chain: restale shots + dequeue queued renders.
  //  • script_text → AUDIO chain: reset this scene's narration (re-voice needed).
  // A script edit no longer restales visuals (the shots are already materialized
  // and never re-read the live script); a description edit no longer touches the
  // voiceover.
  const descriptionChanged = parsed.data.description !== undefined && parsed.data.description !== before?.description
  const scriptChanged = parsed.data.scriptText !== undefined && parsed.data.scriptText !== before?.script_text

  const serviceClient = await createServiceClient()
  const tasks: PromiseLike<unknown>[] = []
  if (descriptionChanged) {
    // Surgical restale (#7): continuity threads FORWARD (the storyboard seeds each
    // scene from the previous one's tail), so a description change affects THIS
    // scene and the ones AFTER it — never the ones before. Restale just those,
    // instead of the whole episode (which needlessly invalidated upstream shots).
    const { data: downstream } = await serviceClient
      .from('story_scenes')
      .select('id')
      .eq('episode_id', data.episode_id ?? '')
      .gte('scene_number', data.scene_number)
    const downstreamIds = (downstream ?? []).map(s => s.id)
    if (downstreamIds.length > 0) {
      tasks.push(
        serviceClient.from('story_shots')
          .update({ stale: true })
          .in('scene_id', downstreamIds)
          .eq('stale', false),
        serviceClient.from('story_shots')
          .update({ video_status: 'none' })
          .in('scene_id', downstreamIds)
          .eq('video_status', 'queued'),
      )
    }
  }
  if (scriptChanged) {
    tasks.push(
      serviceClient.from('story_scenes')
        .update({ narration_status: 'none' })
        .eq('id', id)
        .neq('narration_status', 'none'),
    )
  }
  if (tasks.length > 0) await Promise.all(tasks)

  // reflect the narration reset in the returned row so the client updates without a refetch
  const scene = scriptChanged && data.narration_status !== 'none' ? { ...data, narration_status: 'none' } : data
  return NextResponse.json({ scene })
}
