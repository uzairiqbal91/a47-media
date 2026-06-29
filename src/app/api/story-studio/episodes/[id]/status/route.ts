import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { GENERATION_TO_SHOT_STATUS, type ShotVideoStatus } from '@/types/story-studio'

export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STRANDED_RENDERING_MS = 5 * 60 * 1000

/**
 * Read-only rollup + reconciliation. ai_video_generations.status is
 * authoritative post-submission (webhook/cron update it); this endpoint
 * reconciles story_shots.video_status from it, denormalizes the final
 * video URL on completion, and sweeps stranded `rendering` rows back to
 * `queued`. No provider calls, no submissions (drain is client-driven).
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: shots } = await supabase
    .from('story_shots')
    .select('id, scene_id, shot_number, duration_sec, keyframe_status, video_generation_id, video_status, video_url, stale, error_message, copyright_refined, motion_board_url, motion_board_status, updated_at')
    .eq('episode_id', id)
    .eq('publisher_id', user.id)
    .order('shot_number')
  if (!shots) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })

  const genIds = shots.map(s => s.video_generation_id).filter((g): g is string => !!g)
  const genById = new Map<string, { id: string; status: string; video_url: string | null; storage_path: string | null; error_message: string | null }>()
  if (genIds.length > 0) {
    const { data: gens } = await supabase
      .from('ai_video_generations')
      .select('id, status, video_url, storage_path, error_message')
      .in('id', genIds)
    for (const g of gens ?? []) genById.set(g.id, g)
  }

  const serviceClient = await createServiceClient()
  const now = Date.now()
  const reconciled = await Promise.all(shots.map(async shot => {
    let videoStatus: ShotVideoStatus = shot.video_status as ShotVideoStatus
    let videoUrl = shot.video_url
    let errorMessage = shot.error_message

    const gen = shot.video_generation_id ? genById.get(shot.video_generation_id) : undefined
    if (gen) {
      const mapped = GENERATION_TO_SHOT_STATUS[gen.status] ?? videoStatus
      // URL drift: a completed shot is served the provider CDN URL immediately,
      // then the reupload cron swaps the GENERATION row's URL CDN→permanent
      // Supabase AFTER completion. The shot's one-time denorm goes stale (and the
      // provider CDN URL expires → unplayable), so re-sync whenever they differ.
      const urlDrift = mapped === 'completed' && !!gen.video_url && gen.video_url !== videoUrl
      if (mapped !== videoStatus || (mapped === 'completed' && !videoUrl) || urlDrift) {
        videoStatus = mapped
        if (mapped === 'completed') videoUrl = gen.video_url
        if (mapped === 'failed') errorMessage = gen.error_message ?? 'Render failed (credits refunded)'
        // column-scoped cache update — never touches stale/keyframe columns.
        // CAS on the status we read so a concurrent drain reconcile (server-side
        // cron) or another poll doesn't get clobbered back.
        await serviceClient
          .from('story_shots')
          .update({
            video_status: mapped,
            ...(mapped === 'completed' && { video_url: gen.video_url, video_storage_path: gen.storage_path }),
            ...(mapped === 'failed' && { error_message: errorMessage }),
          })
          .eq('id', shot.id)
          .eq('video_status', shot.video_status)
      }
    } else if (
      shot.video_status === 'rendering' &&
      !shot.video_generation_id &&
      now - new Date(shot.updated_at).getTime() > STRANDED_RENDERING_MS
    ) {
      // submission died between CAS and row link — recover to queued. CAS on
      // (rendering, NULL gen id) so we lose to a concurrent submit that is just
      // now linking its gen row, rather than stomping it back to queued.
      videoStatus = 'queued'
      await serviceClient
        .from('story_shots')
        .update({ video_status: 'queued' })
        .eq('id', shot.id)
        .eq('video_status', 'rendering')
        .is('video_generation_id', null)
    }

    return { ...shot, video_status: videoStatus, video_url: videoUrl, error_message: errorMessage }
  }))

  const counts = { queued: 0, rendering: 0, completed: 0, failed: 0, none: 0 }
  for (const s of reconciled) counts[s.video_status as keyof typeof counts] += 1

  return NextResponse.json({ shots: reconciled, counts })
}
