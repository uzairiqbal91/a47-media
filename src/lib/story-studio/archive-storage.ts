import type { SupabaseClient } from '@supabase/supabase-js'
import { STORAGE_BUCKET } from '@/lib/ai/ai-image-models'

// Story Studio "soft delete" for storage. When a project or shot is deleted, its
// media (keyframes, reference images, motion boards, shot clips, narration WAVs)
// is MOVED under an `archive/` prefix instead of being removed — so it disappears
// from the user's view but stays recoverable for trace-back. Best-effort: a failed
// move is logged and never blocks the row delete.

const ARCHIVE_PREFIX = 'archive/'
const IMAGE_BUCKET = STORAGE_BUCKET // ai-generated-images — keyframes, refs, motion boards
export const VIDEO_BUCKET = 'ai_videos'    // shot clips + narration WAVs

export interface StorageItem { bucket: string; path: string | null | undefined }

/**
 * Move each object to archive/<path>. Returns how many moved. Never throws.
 *
 * Moves run concurrently (Promise.allSettled): each move is an independent
 * Supabase Storage round-trip, so a serial loop made the DELETE response scale
 * O(assets) — a large project (dozens of shots × 4 paths + narration WAVs) could
 * approach the route's maxDuration. Concurrency keeps wall-time ~one round-trip.
 */
export async function archiveStoryStorage(serviceClient: SupabaseClient, items: StorageItem[]): Promise<number> {
  let moved = 0
  await Promise.allSettled(
    items.map(async ({ bucket, path }) => {
      if (!path || path.startsWith(ARCHIVE_PREFIX)) return
      try {
        const { error } = await serviceClient.storage.from(bucket).move(path, `${ARCHIVE_PREFIX}${path}`)
        if (error) console.error('[story-studio] archive move failed', { bucket, path, error: error.message })
        else moved++
      } catch (err) {
        console.error('[story-studio] archive move threw', { bucket, path, err })
      }
    }),
  )
  return moved
}

/** Every storage object owned by a project: refs + each shot's image/video + per-scene narration. */
export async function collectProjectStorageItems(client: SupabaseClient, projectId: string): Promise<StorageItem[]> {
  const items: StorageItem[] = []

  const { data: refs } = await client
    .from('story_reference_assets').select('storage_path').eq('project_id', projectId)
  for (const r of refs ?? []) items.push({ bucket: IMAGE_BUCKET, path: r.storage_path })

  const { data: episodes } = await client
    .from('story_episodes').select('id').eq('project_id', projectId)
  const episodeIds = (episodes ?? []).map(e => e.id as string)
  if (episodeIds.length === 0) return items

  const { data: scenes } = await client
    .from('story_scenes').select('id, narration_storage_path').in('episode_id', episodeIds)
  const sceneIds = (scenes ?? []).map(s => s.id as string)
  for (const s of scenes ?? []) items.push({ bucket: VIDEO_BUCKET, path: s.narration_storage_path })

  if (sceneIds.length > 0) {
    const { data: shots } = await client
      .from('story_shots')
      .select('keyframe_storage_path, end_keyframe_storage_path, motion_board_path, video_storage_path')
      .in('scene_id', sceneIds)
    for (const sh of shots ?? []) items.push(...collectShotStorageItems(sh))
  }
  return items
}

/** Storage objects for a single shot row (its image + video paths). */
export function collectShotStorageItems(shot: {
  keyframe_storage_path?: string | null
  end_keyframe_storage_path?: string | null
  motion_board_path?: string | null
  video_storage_path?: string | null
}): StorageItem[] {
  return [
    { bucket: IMAGE_BUCKET, path: shot.keyframe_storage_path },
    { bucket: IMAGE_BUCKET, path: shot.end_keyframe_storage_path },
    { bucket: IMAGE_BUCKET, path: shot.motion_board_path },
    { bucket: VIDEO_BUCKET, path: shot.video_storage_path },
  ]
}
