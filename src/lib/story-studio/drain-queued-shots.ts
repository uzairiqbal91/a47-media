import type { SupabaseClient } from '@supabase/supabase-js'
import { submitShotRender } from './submit-shot-render'

// Server-side fallback for Story Studio render queueing. The interactive client
// loop (useEpisodeStatus) only submits queued shots while its tab is VISIBLE, so
// closing/leaving the episode mid-batch would otherwise strand queued shots
// forever (they have no ai_video_generations row yet, so the /ai-videos
// drainPendingJobs cron can't see them). This drains them on a schedule:
//  - submits eligible queued shots, oldest first, respecting the per-user 2-cap
//    (submitShotRender re-checks the budget and returns 429 when full)
//  - resets ineligible queued shots (stale / unapproved / no prompt) to 'none'
//    so they don't sit "queued" forever and can't be silently dropped

const MAX_QUEUED_PER_RUN = 100

export interface DrainResult { submitted: number; reset: number; skipped: number }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function drainQueuedShots(serviceClient: SupabaseClient<any>): Promise<DrainResult> {
  const { data: queued } = await serviceClient
    .from('story_shots')
    .select('id, publisher_id, keyframe_status, stale, video_prompt')
    .eq('video_status', 'queued')
    .order('updated_at', { ascending: true })
    .limit(MAX_QUEUED_PER_RUN)
  if (!queued?.length) return { submitted: 0, reset: 0, skipped: 0 }

  let submitted = 0, reset = 0, skipped = 0
  // once a user hits their slot cap (429), stop trying their remaining shots
  // this run — they drain on the next tick as slots free.
  const fullUsers = new Set<string>()

  for (const shot of queued) {
    // ineligible-but-queued can never render → reset (cleanup), CAS-guarded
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
    else skipped++ // 402/409/500/502 — submitShotRender already set none/failed as appropriate
  }

  return { submitted, reset, skipped }
}
