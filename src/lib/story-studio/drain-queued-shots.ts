import type { SupabaseClient } from '@supabase/supabase-js'
import { GENERATION_TO_SHOT_STATUS } from '@/types/story-studio'
import { submitShotRender } from './submit-shot-render'

// Server-side fallback for Story Studio render state. Both halves of the render
// lifecycle are otherwise driven ONLY by the interactive client poll
// (useEpisodeStatus / episodes/[id]/status), which runs only while that
// episode's tab is visible. So leaving/closing an episode mid-batch would
// strand shots in two ways — this cron fixes both:
//   1. RECONCILE: a shot stuck `rendering` whose generation already finished
//      (the clip exists) → flip to completed/failed + denormalize the URL.
//   2. DRAIN: a shot stuck `queued` that was never submitted (no gen row yet,
//      so the /ai-videos drainPendingJobs cron can't see it) → submit it,
//      respecting the per-user 2-cap; reset ineligible ones to `none`.

const MAX_PER_RUN = 200

export interface DrainResult { reconciled: number; submitted: number; reset: number; skipped: number; resynced: number }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function drainStoryShots(serviceClient: SupabaseClient<any>): Promise<DrainResult> {
  let reconciled = 0, submitted = 0, reset = 0, skipped = 0, resynced = 0

  // ── 1) RECONCILE finished renders (mirrors episodes/[id]/status, server-side) ──
  const { data: rendering } = await serviceClient
    .from('story_shots')
    .select('id, video_generation_id')
    .eq('video_status', 'rendering')
    .not('video_generation_id', 'is', null)
    .limit(MAX_PER_RUN)
  if (rendering?.length) {
    const { data: gens } = await serviceClient
      .from('ai_video_generations')
      .select('id, status, video_url, storage_path')
      .in('id', rendering.map(s => s.video_generation_id))
    const genById = new Map((gens ?? []).map(g => [g.id, g]))
    for (const shot of rendering) {
      const gen = genById.get(shot.video_generation_id)
      if (!gen) continue
      const mapped = GENERATION_TO_SHOT_STATUS[gen.status] // pending/processing/downloading→rendering
      if (mapped !== 'completed' && mapped !== 'failed') continue // still in flight
      const { data: updated } = await serviceClient
        .from('story_shots')
        .update({
          video_status: mapped,
          ...(mapped === 'completed' && { video_url: gen.video_url, video_storage_path: gen.storage_path }),
        })
        .eq('id', shot.id)
        .eq('video_status', 'rendering') // CAS: don't clobber a concurrent client reconcile
        .select('id')
        .maybeSingle()
      if (updated) reconciled++
    }
  }

  // ── 2) DRAIN queued shots (submit eligible, reset ineligible) ──
  const { data: queued } = await serviceClient
    .from('story_shots')
    .select('id, publisher_id, keyframe_status, stale, video_prompt')
    .eq('video_status', 'queued')
    .order('updated_at', { ascending: true })
    .limit(MAX_PER_RUN)
  if (queued?.length) {
    // once a user hits their slot cap (429), skip their remaining shots this run
    const fullUsers = new Set<string>()
    for (const shot of queued) {
      if (shot.keyframe_status !== 'approved' || shot.stale || !shot.video_prompt) {
        const { data: cleared } = await serviceClient
          .from('story_shots')
          .update({ video_status: 'none', error_message: shot.stale ? 'Outdated — regenerate the keyframe before rendering' : null })
          .eq('id', shot.id)
          .eq('video_status', 'queued')
          .select('id')
          .maybeSingle()
        if (cleared) reset++
        continue
      }
      if (fullUsers.has(shot.publisher_id)) { skipped++; continue }
      const result = await submitShotRender(serviceClient, shot.publisher_id, shot.id)
      if (result.status === 202) submitted++
      else if (result.status === 429) { fullUsers.add(shot.publisher_id); skipped++ }
      else skipped++ // 402/409/500/502 — submitShotRender already set none/failed
    }
  }

  // ── 3) RE-SYNC completed shots stranded on the provider CDN URL ──
  // The reupload cron swaps the GENERATION row's URL CDN→permanent Supabase
  // AFTER completion, but the denormalized story_shots copy isn't updated, so
  // the provider CDN URL on the shot expires (DashScope OSS / BytePlus) →
  // unplayable. `video_storage_path IS NULL` on a completed shot is the exact
  // tell-tale of "never re-synced to Supabase"; heal it from the reuploaded gen.
  const { data: stranded } = await serviceClient
    .from('story_shots')
    .select('id, video_generation_id')
    .eq('video_status', 'completed')
    .is('video_storage_path', null)
    .not('video_generation_id', 'is', null)
    .limit(MAX_PER_RUN)
  if (stranded?.length) {
    const { data: gens } = await serviceClient
      .from('ai_video_generations')
      .select('id, video_url, storage_path')
      .in('id', stranded.map(s => s.video_generation_id))
    const genById = new Map((gens ?? []).map(g => [g.id, g]))
    for (const shot of stranded) {
      const gen = genById.get(shot.video_generation_id)
      if (!gen?.storage_path || !gen.video_url) continue // reupload not finished yet
      const { data: updated } = await serviceClient
        .from('story_shots')
        .update({ video_url: gen.video_url, video_storage_path: gen.storage_path })
        .eq('id', shot.id)
        .is('video_storage_path', null) // CAS: don't clobber a concurrent heal
        .select('id')
        .maybeSingle()
      if (updated) resynced++
    }
  }

  return { reconciled, submitted, reset, skipped, resynced }
}
