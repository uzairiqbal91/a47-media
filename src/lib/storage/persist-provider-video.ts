/**
 * Copy a finished provider video into our own storage.
 *
 * The provider link dies after about a day. The reupload cron does this copy on the
 * live site, but that timer does not run on staging, so a clip finished there never
 * gets a lasting file. The status check saves the one clip it just finished, and
 * saves it again on the next open while the provider link is still alive.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
import { releaseVirtualPortraits } from '@/lib/ai/byteplus-library'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'
import { deleteVideoFromStorage, downloadAndUploadVideo } from '@/lib/storage/upload-video'

const REUPLOAD_UPLOADING = 'uploading' as const

/** A second request must not start another download while the first is still copying. */
const FRESH_UPLOAD_MS = 2 * 60 * 1000

/** Provider links last 24h. Stop trying once that window is gone. */
export const PROVIDER_VIDEO_SAVE_WINDOW_MS = 23 * 60 * 60 * 1000

type PersistRow = {
  id: string
  publisher_id: string
  provider_video_url: string | null
  video_url: string | null
  reupload_status: string | null
  storage_path: string | null
  storage_provider: string | null
  completed_at: string | null
  updated_at: string | null
  client_workspace_id: string | null
  options: unknown
}

export type PersistProviderVideoResult =
  | { ok: true; videoUrl: string; alreadyStored: boolean }
  | { ok: false; reason: string }

export function providerVideoStillSaveable(completedAt: string | null, now = Date.now()): boolean {
  if (!completedAt) return true
  const completedMs = new Date(completedAt).getTime()
  if (Number.isNaN(completedMs)) return true
  return now - completedMs < PROVIDER_VIDEO_SAVE_WINDOW_MS
}

async function loadRow(serviceClient: SupabaseClient, rowId: string): Promise<PersistRow | null> {
  const { data, error } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, provider_video_url, video_url, reupload_status, storage_path, storage_provider, completed_at, updated_at, client_workspace_id, options')
    .eq('id', rowId)
    .maybeSingle()
  if (error || !data) return null
  return data as PersistRow
}

/**
 * Save one completed video into Supabase storage and point video_url at that file.
 * Safe to call more than once. A copy already in progress is left alone.
 */
export async function persistProviderVideo(
  serviceClient: SupabaseClient,
  rowId: string,
): Promise<PersistProviderVideoResult> {
  const row = await loadRow(serviceClient, rowId)
  if (!row) return { ok: false, reason: 'missing' }

  if (row.reupload_status === 'completed' && row.storage_path && row.video_url) {
    return { ok: true, videoUrl: row.video_url, alreadyStored: true }
  }

  if (row.reupload_status === REUPLOAD_UPLOADING) {
    const updatedMs = row.updated_at ? new Date(row.updated_at).getTime() : 0
    if (Date.now() - updatedMs < FRESH_UPLOAD_MS) {
      return { ok: false, reason: 'in progress' }
    }
    await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: 'pending' })
      .eq('id', rowId)
      .eq('reupload_status', REUPLOAD_UPLOADING)
  } else if (row.reupload_status !== 'pending') {
    return { ok: false, reason: 'not pending' }
  }

  if (!providerVideoStillSaveable(row.completed_at)) {
    return { ok: false, reason: 'provider link expired' }
  }

  if (!row.provider_video_url || !isAllowedVideoUrl(row.provider_video_url)) {
    await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: 'failed' })
      .eq('id', rowId)
      .eq('reupload_status', 'pending')
    return { ok: false, reason: 'no provider video' }
  }

  const { data: claimed } = await serviceClient
    .from('ai_video_generations')
    .update({ reupload_status: REUPLOAD_UPLOADING })
    .eq('id', rowId)
    .eq('reupload_status', 'pending')
    .select('id')
    .maybeSingle()

  if (!claimed) return { ok: false, reason: 'in progress' }

  try {
    const result = await downloadAndUploadVideo({
      videoUrl: row.provider_video_url,
      publisherId: row.publisher_id,
      rowId: row.id,
      serviceClient,
    })
    if (!result.ok) {
      await serviceClient
        .from('ai_video_generations')
        .update({ reupload_status: 'pending' })
        .eq('id', rowId)
        .eq('reupload_status', REUPLOAD_UPLOADING)
      return { ok: false, reason: result.reason }
    }

    const { data: saved } = await serviceClient
      .from('ai_video_generations')
      .update({
        video_url: result.videoUrl,
        storage_path: result.storagePath,
        storage_provider: result.storageProvider,
        reupload_status: 'completed',
        reupload_completed_at: new Date().toISOString(),
      })
      .eq('id', rowId)
      .eq('reupload_status', REUPLOAD_UPLOADING)
      .select('id')
      .maybeSingle()

    if (!saved) {
      await deleteVideoFromStorage(result.storagePath, result.storageProvider, serviceClient)
      return { ok: false, reason: 'lost claim' }
    }

    if (row.client_workspace_id) {
      await syncGenerationFeedRow(serviceClient, {
        table: 'ai_video_generations',
        id: row.id,
        workspaceId: row.client_workspace_id,
        actorUserId: row.publisher_id,
      }).catch((error) => {
        console.warn('[persist-video] feed sync miss', row.id, error instanceof Error ? error.message : error)
      })
    }
    await releaseVirtualPortraits(serviceClient, row.publisher_id, row.id, row.options)
      .catch((error) => {
        console.error('[persist-video] virtual portrait release failed', row.id, error instanceof Error ? error.message : error)
      })

    console.log(`[persist-video] saved ${row.id}`)
    return { ok: true, videoUrl: result.videoUrl, alreadyStored: false }
  } catch (error) {
    await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: 'pending' })
      .eq('id', rowId)
      .eq('reupload_status', REUPLOAD_UPLOADING)
    const message = error instanceof Error ? error.message : 'upload failed'
    console.error(`[persist-video] failed ${rowId}:`, message)
    return { ok: false, reason: message }
  }
}
