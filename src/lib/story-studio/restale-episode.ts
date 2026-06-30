import type { SupabaseClient } from '@supabase/supabase-js'
import type { RestaleCounts } from '@/types/story-studio'

// Episode-wide cascade helpers, shared by every site that invalidates a whole
// episode's downstream (manual beat-sheet re-approval + brief re-shape via
// POST /beats). They mirror the per-scene cascades but operate over the whole
// episode.
//
// ⚠ SERVICE-ROLE / NO AUTH OF THEIR OWN: these run on the service client (RLS
// bypass) and take only an episodeId — ONLY call them AFTER an ownership-checked
// read/write in the same handler (e.g. the beats save's `.eq('publisher_id', …)`),
// never on an unverified id.
//
// Two SEPARATE chains, deliberately not merged (mirrors scenes/[id] PATCH, which
// decouples the visual `stale` chain from the audio `narration_status` chain):
//  - restaleEpisode      → visual: mark scenes+shots stale, dequeue queued renders
//  - resetEpisodeNarration → audio: reset narration so stale voiceover isn't reused
// Both are idempotent (CAS guards) so a retry after a partial failure re-converges,
// and both THROW on any failed sub-update so the caller returns 500 (never a silent
// partial cascade reported as success). Neither touches `rendering`/`completed`
// shots, deletes media, refunds, or spends credits.

/**
 * Visual cascade: mark every not-yet-stale scene + shot in the episode `stale`,
 * and dequeue (`queued → none`) so outdated content can't spend a render credit.
 * `rendering` finishes as-is; a shot that completes after this lands `completed`
 * + `stale:true` (the completion paths never clear `stale`). Counts are
 * independent row-sets (a shot can be both freshly-staled and dequeued) — do NOT
 * sum them. Throws on any sub-update failure.
 */
export async function restaleEpisode(
  serviceClient: SupabaseClient,
  episodeId: string,
): Promise<RestaleCounts> {
  const [scenesRes, shotsRes] = await Promise.all([
    serviceClient.from('story_scenes')
      .update({ stale: true })
      .eq('episode_id', episodeId).eq('stale', false)
      .select('id'),
    serviceClient.from('story_shots')
      .update({ stale: true })
      .eq('episode_id', episodeId).eq('stale', false)
      .select('id'),
  ])
  if (scenesRes.error) throw new Error(`restaleEpisode: scenes — ${scenesRes.error.message}`)
  if (shotsRes.error) throw new Error(`restaleEpisode: shots — ${shotsRes.error.message}`)

  // Loud dequeue: a silently-still-queued stale shot would fire a render on the
  // OLD beats, the exact spend this cascade exists to prevent (cf. reference-regen).
  const dequeueRes = await serviceClient.from('story_shots')
    .update({ video_status: 'none' })
    .eq('episode_id', episodeId).eq('video_status', 'queued')
    .select('id')
  if (dequeueRes.error) throw new Error(`restaleEpisode: dequeue — ${dequeueRes.error.message}`)

  return {
    scenes: scenesRes.data?.length ?? 0,
    shots: shotsRes.data?.length ?? 0,
    dequeued: dequeueRes.data?.length ?? 0,
  }
}

/**
 * Audio cascade: reset every voiced scene's narration to `none` (keeping
 * `narration_audio_url` so the user can re-voice manually — no auto-spend). The
 * `.neq('narration_status','none')` guard keeps the count honest + idempotent.
 * Throws on failure. Returns the number of scenes reset.
 */
export async function resetEpisodeNarration(
  serviceClient: SupabaseClient,
  episodeId: string,
): Promise<number> {
  const res = await serviceClient.from('story_scenes')
    .update({ narration_status: 'none' })
    .eq('episode_id', episodeId).neq('narration_status', 'none')
    .select('id')
  if (res.error) throw new Error(`resetEpisodeNarration: ${res.error.message}`)
  return res.data?.length ?? 0
}
