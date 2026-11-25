import type { SupabaseClient } from '@supabase/supabase-js'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, checkGuestGeneration } from '@/lib/workspace/guest-own-account'

/**
 * ENG-1245 — a clip made on the board (e.g. a Cyber casting clip) is saved at `{uid}/{job}.mp4`,
 * but reference videos must sit in `{uid}/uploads/` (`ownAiVideoStoragePath`). Copy the person's
 * own finished clip there once, under a name fixed per job, and reuse that copy on every later Run.
 */

const BUCKET = 'ai_videos'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type CopyOwnVideoResult =
  | { ok: true; path: string; durationSec: number | null }
  | { ok: false; status: 400 | 404 | 500 | 503; error: string }

export function uploadsCopyPath(userId: string, generationId: string, sourcePath: string): string {
  const ext = sourcePath.toLowerCase().endsWith('.mov') ? 'mov' : 'mp4'
  return `${userId}/uploads/from-${generationId}.${ext}`
}

export async function copyOwnVideoToUploads(args: {
  supabase: SupabaseClient
  service: SupabaseClient
  userId: string
  generationId: string
}): Promise<CopyOwnVideoResult> {
  const { supabase, service, userId, generationId } = args
  if (!UUID.test(generationId)) return { ok: false, status: 400, error: 'Invalid source video' }

  const { data: row, error } = await supabase
    .from('ai_video_generations')
    .select('storage_path, status, options')
    .eq('id', generationId)
    .eq('publisher_id', userId)
    .maybeSingle()
  if (error) return { ok: false, status: 500, error: 'Failed to load source video' }

  if (!row || row.status !== 'completed') return { ok: false, status: 404, error: 'Source video not found' }
  const sourcePath = typeof row.storage_path === 'string' ? row.storage_path.trim() : ''
  // A finished clip is copied off the provider shortly after it completes.
  if (!sourcePath) return { ok: false, status: 404, error: 'This clip is still being saved. Try again in a minute.' }
  if (!ownedStoragePath(userId, sourcePath)) return { ok: false, status: 404, error: 'Source video not found' }
  const guest = await checkGuestGeneration(service, userId, 'ai_video_generations', generationId)
  if (guest === 'unknown') return { ok: false, status: 503, error: ACCESS_CHECK_UNAVAILABLE_MESSAGE }
  if (guest === 'refused') return { ok: false, status: 404, error: 'Source video not found' }

  const duration = (row.options as Record<string, unknown> | null)?.duration
  const durationSec = typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : null

  const path = uploadsCopyPath(userId, generationId, sourcePath)
  const bucket = service.storage.from(BUCKET)
  const { data: exists } = await bucket.exists(path)
  if (!exists) {
    const { error: copyError } = await bucket.copy(sourcePath, path)
    // Two Runs at once: the other one already made the copy.
    if (copyError && !(await bucket.exists(path)).data) {
      return { ok: false, status: 500, error: 'Failed to prepare the clip' }
    }
  }
  return { ok: true, path, durationSec }
}
