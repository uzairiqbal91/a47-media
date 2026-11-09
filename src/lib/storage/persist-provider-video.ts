/**
 * Copy a finished provider video into our own storage.
 *
 * The provider link dies after about a day. The reupload cron does this copy on the
 * live site, but that timer does not run on staging, so a clip finished there never
 * gets a lasting file. The status check saves the one clip it just finished, and
 * saves it again on the next open while the provider link is still alive.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { burnStoredAdCaptions } from '@/lib/ads/burn-ad-captions'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
import { releaseVirtualPortraits } from '@/lib/ai/byteplus-library'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'
import { REUPLOAD_CLAIM_STALE_MS, REUPLOAD_UPLOADING } from '@/lib/storage/reupload-claim'
import { deleteVideoFromStorage, downloadAndUploadVideo, type DownloadAndUploadResult } from '@/lib/storage/upload-video'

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
  /** BytePlus account that holds the job's portraits. Null for other vendors (position 0). */
  account_index: number | null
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

/**
 * Another request stored this clip while we held the claim, so our own upload hit
 * "already exists". When the row already plays our file, the save
 * is done: finish our claim as completed instead of putting the clip back in the queue, where
 * every later try would hit the same file (ENG-1497). Returns the stored link, or null.
 */
export async function adoptStoredCopy(
  serviceClient: SupabaseClient,
  rowId: string,
  publisherId: string,
): Promise<string | null> {
  const { data } = await serviceClient
    .from('ai_video_generations')
    .select('storage_path, video_url, provider_video_url, reupload_status, reupload_completed_at')
    .eq('id', rowId)
    .maybeSingle()
  if (!data) return null
  if (data.storage_path !== `${publisherId}/${rowId}.mp4`) return null
  if (!data.video_url || data.video_url === data.provider_video_url) return null
  if (data.reupload_status === 'completed') return data.video_url
  const { data: adopted } = await serviceClient
    .from('ai_video_generations')
    .update({
      reupload_status: 'completed',
      reupload_completed_at: data.reupload_completed_at ?? new Date().toISOString(),
    })
    .eq('id', rowId)
    .eq('reupload_status', REUPLOAD_UPLOADING)
    .select('id')
    .maybeSingle()
  return adopted ? data.video_url : null
}

/**
 * Fill a video's length from its stored file (ENG-1730). A length already saved, such as the one
 * BytePlus reports at completion, is kept. Best-effort: a miss leaves the length empty.
 */
export async function saveMeasuredDuration(
  serviceClient: SupabaseClient,
  rowId: string,
  durationSec: number | null | undefined,
): Promise<void> {
  if (!durationSec) return
  try {
    const { error } = await serviceClient
      .from('ai_video_generations')
      .update({ duration_sec: durationSec })
      .eq('id', rowId)
      .is('duration_sec', null)
    if (error) console.warn('[persist-video] length not saved', rowId, error.message)
  } catch (error) {
    console.warn('[persist-video] length not saved', rowId, error instanceof Error ? error.message : error)
  }
}

export type HeldClipUpload =
  | { kind: 'adopted'; videoUrl: string }
  | { kind: 'uploaded'; result: DownloadAndUploadResult }

/**
 * Copy a clip while holding its 'uploading' claim. A file already at the clip's own path is
 * either another request's finished copy, which is adopted, or a leftover from a copy that died
 * before its row update, which is replaced with the clip just downloaded. Every copy of a clip
 * is the same render, so replacing a file another request is still writing is harmless.
 */
export async function uploadHeldClip(
  serviceClient: SupabaseClient,
  params: { videoUrl: string; publisherId: string; rowId: string },
): Promise<HeldClipUpload> {
  let adopted: string | null = null
  try {
    const result = await downloadAndUploadVideo({
      ...params,
      serviceClient,
      replaceExisting: async () => {
        adopted = await adoptStoredCopy(serviceClient, params.rowId, params.publisherId)
        return adopted === null
      },
    })
    return { kind: 'uploaded', result }
  } catch (error) {
    if (adopted) return { kind: 'adopted', videoUrl: adopted }
    throw error
  }
}

/** Captions ride along after the file is ours. A miss still leaves the uncaptioned file. */
async function captionedPlayback(client: SupabaseClient, rowId: string, fallback: string): Promise<string> {
  try {
    const burned = await burnStoredAdCaptions(client, rowId)
    if (burned.state === 'ready' && burned.videoUrl) return burned.videoUrl
    return fallback
  } catch (error) {
    console.error('[persist-video] captions', rowId, error instanceof Error ? error.message : 'unknown')
    return fallback
  }
}

/** The feed card and any held virtual portraits follow a clip once its file is ours. */
async function finishSave(serviceClient: SupabaseClient, row: PersistRow): Promise<void> {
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
  await releaseVirtualPortraits(serviceClient, row.publisher_id, row.id, row.options, row.account_index ?? 0)
    .catch((error) => {
      console.error('[persist-video] virtual portrait release failed', row.id, error instanceof Error ? error.message : error)
    })
}

async function loadRow(serviceClient: SupabaseClient, rowId: string): Promise<PersistRow | null> {
  const { data, error } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, provider_video_url, video_url, reupload_status, storage_path, storage_provider, completed_at, updated_at, client_workspace_id, options, account_index')
    .eq('id', rowId)
    .maybeSingle()
  if (error || !data) return null
  return data as PersistRow
}

/** A provider URL this process is allowed to download. */
function providerSourceUrl(row: PersistRow, pastWindow: boolean): string | null {
  if (row.provider_video_url && isAllowedVideoUrl(row.provider_video_url)) return row.provider_video_url
  if (!pastWindow || !row.video_url || !isAllowedVideoUrl(row.video_url)) return null
  return row.video_url
}

export type PersistProviderVideoOptions = {
  /**
   * Download even after the usual save window, including a row the reupload cron
   * has already marked failed. A fresh copy stays in progress. A link that no
   * longer downloads still fails, with the download's own reason.
   */
  pastWindow?: boolean
}

/** Pending is always copyable. Past the window, anything except saved or in progress is too. */
function canCopyStatus(status: string | null, pastWindow: boolean): boolean {
  if (status === 'pending') return true
  if (!pastWindow) return false
  return status !== 'completed' && status !== REUPLOAD_UPLOADING
}

/**
 * Save one completed video into Supabase storage and point video_url at that file.
 * Safe to call more than once. A copy already in progress is left alone.
 */
export async function persistProviderVideo(
  serviceClient: SupabaseClient,
  rowId: string,
  options: PersistProviderVideoOptions = {},
): Promise<PersistProviderVideoResult> {
  const row = await loadRow(serviceClient, rowId)
  if (!row) return { ok: false, reason: 'missing' }

  const pastWindow = options.pastWindow === true
  if (row.reupload_status === 'completed' && row.storage_path && row.video_url) {
    return { ok: true, videoUrl: await captionedPlayback(serviceClient, rowId, row.video_url), alreadyStored: true }
  }

  let claimStatus = row.reupload_status
  if (row.reupload_status === REUPLOAD_UPLOADING) {
    const updatedMs = row.updated_at ? new Date(row.updated_at).getTime() : 0
    if (Date.now() - updatedMs < REUPLOAD_CLAIM_STALE_MS) {
      return { ok: false, reason: 'in progress' }
    }
    await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: 'pending' })
      .eq('id', rowId)
      .eq('reupload_status', REUPLOAD_UPLOADING)
    claimStatus = 'pending'
  } else if (!canCopyStatus(row.reupload_status, pastWindow)) {
    return { ok: false, reason: row.reupload_status === 'completed' ? 'saved without a file' : 'not pending' }
  }

  if (!pastWindow && !providerVideoStillSaveable(row.completed_at)) {
    return { ok: false, reason: 'provider link expired' }
  }

  const source = providerSourceUrl(row, pastWindow)
  if (!source) {
    await serviceClient
      .from('ai_video_generations')
      .update({ reupload_status: 'failed' })
      .eq('id', rowId)
      .eq('reupload_status', 'pending')
    return { ok: false, reason: 'no provider video' }
  }

  const claim = serviceClient
    .from('ai_video_generations')
    .update({ reupload_status: REUPLOAD_UPLOADING, updated_at: new Date().toISOString() })
    .eq('id', rowId)
  const { data: claimed } = claimStatus == null
    ? await claim.is('reupload_status', null).select('id').maybeSingle()
    : await claim.eq('reupload_status', claimStatus).select('id').maybeSingle()

  if (!claimed) return { ok: false, reason: 'in progress' }

  try {
    const upload = await uploadHeldClip(serviceClient, {
      videoUrl: source,
      publisherId: row.publisher_id,
      rowId: row.id,
    })
    if (upload.kind === 'adopted') {
      await finishSave(serviceClient, row)
      return { ok: true, videoUrl: upload.videoUrl, alreadyStored: true }
    }
    const result = upload.result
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
      // Every copy of this clip writes the same path, so the row may already play this file.
      const { data: current } = await serviceClient
        .from('ai_video_generations')
        .select('storage_path')
        .eq('id', rowId)
        .maybeSingle()
      if (current?.storage_path !== result.storagePath) {
        await deleteVideoFromStorage(result.storagePath, result.storageProvider, serviceClient)
      }
      return { ok: false, reason: 'lost claim' }
    }
    await saveMeasuredDuration(serviceClient, rowId, result.durationSec)

    await finishSave(serviceClient, row)

    console.log(`[persist-video] saved ${row.id}`)
    return { ok: true, videoUrl: await captionedPlayback(serviceClient, rowId, result.videoUrl), alreadyStored: false }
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
