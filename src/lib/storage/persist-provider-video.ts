/**
 * Copy a finished provider video into our own storage.
 *
 * The provider link dies after about a day. The reupload cron does this copy on the
 * live site, but that timer does not run on staging, so a clip finished there never
 * gets a lasting file. The status check saves the one clip it just finished, and
 * a link or gallery open can save it again. Both stop after the same 12 hour
 * retry window the cron uses. Past that, the row is failed and no download starts.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { burnStoredAdCaptions } from '@/lib/ads/burn-ad-captions'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
import { readCaptionRecord } from '@/lib/ads/burn-ad-captions'
import { releaseVirtualPortraits } from '@/lib/ai/byteplus-library'
import { requestCaptionBurn } from '@/lib/storage/kick-owned-video'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'
import {
  bindReuploadOwner,
  claimIsFresh,
  commitReuploadRun,
  dropOwnUpload,
  openReuploadRun,
  releaseObservedStaleClaim,
  releaseReuploadRun,
  reuploadClaimFields,
  reuploadRetryOpen,
  REUPLOAD_COMPLETED,
  REUPLOAD_UPLOADING,
  type ReuploadRun,
} from '@/lib/storage/reupload-claim'
import { downloadAndUploadVideo, type DownloadAndUploadResult } from '@/lib/storage/upload-video'

/** Provider links last 24h. Stop trying once that window is gone. */
export const PROVIDER_VIDEO_SAVE_WINDOW_MS = 23 * 60 * 60 * 1000

type PersistRow = {
  id: string
  publisher_id: string
  provider_video_url: string | null
  video_url: string | null
  reupload_status: string | null
  reupload_claim_token: string | null
  error_message: string | null
  storage_path: string | null
  storage_provider: string | null
  completed_at: string | null
  updated_at: string | null
  client_workspace_id: string | null
  options: unknown
  /** BytePlus account that holds the job's portraits. Null for other vendors (position 0). */
  account_index: number | null
}

/** A gone source (or the saved marker) means the provider link is dead. Do not download it again. */
export const SOURCE_EXPIRED = 'source expired'

/** Stored once the shared retry window has passed. The link text uses the same words. */
export const COPY_NOT_SAVED = 'The video could not be saved.'

/** 403, 404, and 410 are a dead file. A 5xx, a timeout, or a storage error is not. */
export function providerDownloadIsDead(reason: string): boolean {
  return /\bHTTP (403|404|410)\b/.test(reason)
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
  token: string,
): Promise<string | null> {
  const { data } = await serviceClient
    .from('ai_video_generations')
    .select('storage_path, video_url, provider_video_url, reupload_status, reupload_completed_at')
    .eq('id', rowId)
    .maybeSingle()
  if (!data) return null
  if (!ownedStoragePath(publisherId, data.storage_path)) return null
  if (!data.video_url || data.video_url === data.provider_video_url) return null
  if (data.reupload_status === REUPLOAD_COMPLETED) return data.video_url
  const { data: adopted } = await bindReuploadOwner(
    serviceClient
      .from('ai_video_generations')
      .update({
        reupload_status: REUPLOAD_COMPLETED,
        reupload_completed_at: data.reupload_completed_at ?? new Date().toISOString(),
        reupload_claim_token: null,
      })
      .eq('id', rowId),
    token,
  ).select('id').maybeSingle()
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
  params: { videoUrl: string; publisherId: string; rowId: string; run: ReuploadRun },
): Promise<HeldClipUpload> {
  let adopted: string | null = null
  try {
    const result = await downloadAndUploadVideo({
      videoUrl: params.videoUrl,
      publisherId: params.publisherId,
      rowId: params.rowId,
      objectName: params.run.objectName,
      serviceClient,
      replaceExisting: async () => {
        adopted = await adoptStoredCopy(serviceClient, params.rowId, params.publisherId, params.run.token)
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

/** Start the caption encode on its own route. This does not wait for ffmpeg. */
async function kickPendingCaptions(row: Pick<PersistRow, 'id' | 'options'>): Promise<void> {
  const record = readCaptionRecord(row.options)
  if (!record || record.status !== 'pending') return
  await requestCaptionBurn(row.id)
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
    .select('id, publisher_id, provider_video_url, video_url, reupload_status, reupload_claim_token, error_message, storage_path, storage_provider, completed_at, updated_at, client_workspace_id, options, account_index')
    .eq('id', rowId)
    .maybeSingle()
  if (error || !data) return null
  return data as PersistRow
}

/**
 * The retry window is over. Claim the row, then fail that claim, so a newer
 * run is left alone. No download.
 */
async function closeExpiredRetry(
  serviceClient: SupabaseClient,
  rowId: string,
  claimStatus: string | null,
): Promise<PersistProviderVideoResult> {
  const run = openReuploadRun(rowId)
  const claim = serviceClient
    .from('ai_video_generations')
    .update(reuploadClaimFields(run))
    .eq('id', rowId)
  const { data: claimed } = claimStatus == null
    ? await claim.is('reupload_status', null).select('id').maybeSingle()
    : await claim.eq('reupload_status', claimStatus).select('id').maybeSingle()
  if (!claimed) return { ok: false, reason: 'in progress' }
  const released = await releaseReuploadRun(serviceClient, rowId, run.token, 'failed', {
    error_message: COPY_NOT_SAVED,
  })
  if (!released) return { ok: false, reason: 'lost claim' }
  return { ok: false, reason: COPY_NOT_SAVED }
}

/** A provider URL this process is allowed to download. */
function providerSourceUrl(row: PersistRow, pastWindow: boolean): string | null {
  if (row.provider_video_url && isAllowedVideoUrl(row.provider_video_url)) return row.provider_video_url
  if (!pastWindow || !row.video_url || !isAllowedVideoUrl(row.video_url)) return null
  return row.video_url
}

export type PersistProviderVideoOptions = {
  /**
   * Copy a row the usual status check would skip, including one already marked
   * failed, and allow the playback url when the provider url is gone.
   * The 12 hour retry window still applies. A fresh copy stays in progress.
   * A link that no longer downloads still fails, with the download's own reason.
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
  if (row.reupload_status === 'failed' && row.error_message === SOURCE_EXPIRED) {
    return { ok: false, reason: SOURCE_EXPIRED }
  }

  let claimStatus = row.reupload_status
  if (row.reupload_status === REUPLOAD_UPLOADING) {
    if (claimIsFresh(row.updated_at)) return { ok: false, reason: 'in progress' }
    const released = await releaseObservedStaleClaim(serviceClient, {
      id: rowId,
      token: row.reupload_claim_token,
      claimedAt: row.updated_at ?? new Date(0).toISOString(),
    })
    if (!released) return { ok: false, reason: 'in progress' }
    claimStatus = 'pending'
  } else if (!canCopyStatus(row.reupload_status, pastWindow)) {
    return { ok: false, reason: row.reupload_status === 'completed' ? 'saved without a file' : 'not pending' }
  }

  if (!reuploadRetryOpen(row.completed_at)) {
    if (claimStatus === 'failed') return { ok: false, reason: COPY_NOT_SAVED }
    return closeExpiredRetry(serviceClient, rowId, claimStatus)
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

  const run = openReuploadRun(row.id)
  const claim = serviceClient
    .from('ai_video_generations')
    .update(reuploadClaimFields(run))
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
      run,
    })
    if (upload.kind === 'adopted') {
      await finishSave(serviceClient, row)
      await kickPendingCaptions(row)
      return { ok: true, videoUrl: upload.videoUrl, alreadyStored: true }
    }
    const result = upload.result
    if (!result.ok) {
      const dead = providerDownloadIsDead(result.reason)
      const released = await releaseReuploadRun(
        serviceClient,
        rowId,
        run.token,
        dead ? 'failed' : 'pending',
        dead ? { error_message: SOURCE_EXPIRED } : {},
      )
      if (!released) return { ok: false, reason: 'lost claim' }
      return { ok: false, reason: dead ? SOURCE_EXPIRED : result.reason }
    }

    const saved = await commitReuploadRun(serviceClient, rowId, run.token, {
      video_url: result.videoUrl,
      storage_path: result.storagePath,
      storage_provider: result.storageProvider,
    })

    if (!saved) {
      await dropOwnUpload(serviceClient, rowId, {
        storagePath: result.storagePath,
        storageProvider: result.storageProvider,
      })
      return { ok: false, reason: 'lost claim' }
    }
    await saveMeasuredDuration(serviceClient, rowId, result.durationSec)

    await finishSave(serviceClient, row)
    await kickPendingCaptions(row)

    console.log(`[persist-video] saved ${row.id}`)
    return { ok: true, videoUrl: await captionedPlayback(serviceClient, rowId, result.videoUrl), alreadyStored: false }
  } catch (error) {
    await releaseReuploadRun(serviceClient, rowId, run.token, 'pending')
    const message = error instanceof Error ? error.message : 'upload failed'
    console.error(`[persist-video] failed ${rowId}:`, message)
    return { ok: false, reason: message }
  }
}
