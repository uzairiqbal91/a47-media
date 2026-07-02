import type { SupabaseClient } from '@supabase/supabase-js'
import type { RestaleCounts } from '@/types/story-studio'
import { archiveStoryStorage, collectShotStorageItems, VIDEO_BUCKET, type StorageItem } from './archive-storage'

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

/**
 * Prune orphan scenes after a beat re-shape. Nothing else deletes `story_scenes`, so
 * regenerating beats to a SMALLER count strands the tail scenes (e.g. beats shrink 7→5
 * but scenes 6,7 linger with no beat) — their numbers stop mirroring the beat sheet and
 * they'd ride downstream into the storyboard. Delete every scene whose `scene_number`
 * is not in `keepSceneNumbers` (the new beat numbers); the `story_shots.scene_id` FK
 * cascades their shots. Media is archived first (best-effort, mirrors project/shot
 * delete — no hard `storage.remove`). Throws on the delete so the caller returns 500.
 * Returns the number of scenes pruned. No-op when `keepSceneNumbers` covers every scene.
 */
export async function pruneOrphanScenes(
  serviceClient: SupabaseClient,
  episodeId: string,
  keepSceneNumbers: number[],
): Promise<number> {
  if (keepSceneNumbers.length === 0) return 0 // guard: never build an empty `in ()`
  const { data: orphans, error: findError } = await serviceClient
    .from('story_scenes')
    .select('id, narration_storage_path')
    .eq('episode_id', episodeId)
    .not('scene_number', 'in', `(${keepSceneNumbers.join(',')})`)
  if (findError) throw new Error(`pruneOrphanScenes: find — ${findError.message}`)
  if (!orphans || orphans.length === 0) return 0

  const orphanIds = orphans.map(s => s.id as string)

  // Archive the orphans' media (shot clips/keyframes/boards + narration) before delete.
  const { data: shots, error: shotsErr } = await serviceClient
    .from('story_shots')
    .select('keyframe_storage_path, end_keyframe_storage_path, motion_board_path, video_storage_path')
    .in('scene_id', orphanIds)
  // Best-effort archive: on a lookup error the delete still proceeds (archive never blocks
  // the row delete), but log it so a stranded-media leak is traceable rather than silent.
  if (shotsErr) console.error('[story-studio] pruneOrphanScenes: shot media lookup failed — shot media not archived:', shotsErr.message)
  const items: StorageItem[] = []
  for (const sh of shots ?? []) items.push(...collectShotStorageItems(sh))
  for (const s of orphans) items.push({ bucket: VIDEO_BUCKET, path: s.narration_storage_path as string | null })
  await archiveStoryStorage(serviceClient, items)

  const { error: delError } = await serviceClient
    .from('story_scenes')
    .delete()
    .in('id', orphanIds)
  if (delError) throw new Error(`pruneOrphanScenes: delete — ${delError.message}`)
  return orphanIds.length
}
