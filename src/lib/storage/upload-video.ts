import { Readable } from 'stream'
import { getTosClient, buildTosPublicUrl } from './tos-client'
import { mp4DurationSeconds } from './mp4-duration'
import type { SupabaseClient } from '@supabase/supabase-js'

const SUPABASE_BUCKET = 'ai_videos'

// Read when a video is stored, not at import: studio, library and showcase code import this module
// through shared server actions, and a missing env var must not break loading them (ENG-1187).
function supabaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!url) throw new Error('NEXT_PUBLIC_SUPABASE_URL is not configured')
  return url
}

export type StorageProvider = 'supabase' | 'tos'

export function getStorageProvider(): StorageProvider {
  return process.env.VIDEO_STORAGE_PROVIDER === 'tos' ? 'tos' : 'supabase'
}

export interface UploadResult {
  storagePath: string
  videoUrl: string
  storageProvider: StorageProvider
}

export async function uploadVideoToStorage(
  videoBuffer: Buffer,
  publisherId: string,
  rowId: string,
  serviceClient: SupabaseClient,
  upsert = false,
  /** WebM keeps transparency (ENG-1495 background removal); everything else is MP4. */
  container: 'mp4' | 'webm' = 'mp4',
  /** Overrides the filename stem. A copy claim passes its own token so two runs do not share a key. */
  objectName?: string,
): Promise<UploadResult> {
  const provider = getStorageProvider()
  const storagePath = `${publisherId}/${objectName ?? rowId}.${container}`
  const contentType = container === 'webm' ? 'video/webm' : 'video/mp4'

  if (provider === 'tos') {
    const tos = getTosClient()
    await tos.putObject({
      key: storagePath,
      body: Readable.from(videoBuffer),
      contentType,
    })
    return {
      storagePath,
      videoUrl: buildTosPublicUrl(storagePath),
      storageProvider: 'tos',
    }
  }

  // Supabase path (default). Checked before the upload so a missing URL never leaves an orphan file.
  const baseUrl = supabaseUrl()
  const { error } = await serviceClient.storage
    .from(SUPABASE_BUCKET)
    .upload(storagePath, videoBuffer, {
      contentType,
      upsert,
    })
  if (error) throw error

  return {
    storagePath,
    videoUrl: `${baseUrl}/storage/v1/object/public/${SUPABASE_BUCKET}/${storagePath}`,
    storageProvider: 'supabase',
  }
}

/** Supabase storage refuses a second upload to the same path with this message. */
export function isAlreadyStoredError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return /already exists/i.test(message)
}

export async function deleteVideoFromStorage(
  storagePath: string,
  storageProvider: StorageProvider,
  serviceClient: SupabaseClient,
): Promise<void> {
  if (storageProvider === 'tos') {
    const tos = getTosClient()
    await tos.deleteObject({ key: storagePath })
  } else {
    await serviceClient.storage.from(SUPABASE_BUCKET).remove([storagePath])
  }
}

// The ai_videos bucket takes 500 MB; a 30 s showcase 1080p already reached 94.4 MB (ENG-1521).
const MAX_VIDEO_SIZE_MB = 200
const MAX_VIDEO_SIZE = MAX_VIDEO_SIZE_MB * 1024 * 1024
/** Why a video over the size limit is not stored. The same file is refused on every retry. */
export const VIDEO_TOO_LARGE_REASON = `Video file too large (>${MAX_VIDEO_SIZE_MB}MB)`

export interface DownloadAndUploadParams {
  videoUrl: string
  publisherId: string
  rowId: string
  serviceClient: SupabaseClient
  /** Replace the object for this same row. Off so a second caller cannot overwrite someone else's file. */
  upsert?: boolean
  /**
   * Asked when a file is already at this row's path. True replaces it with the clip just
   * downloaded, so the provider is never fetched twice (ENG-1497).
   */
  replaceExisting?: () => Promise<boolean>
  /** Filename stem. Defaults to `rowId`. A reupload claim passes a per-run name. */
  objectName?: string
}

export type DownloadAndUploadResult =
  | { ok: true; storagePath: string; videoUrl: string; storageProvider: StorageProvider; fileSizeBytes: number; durationSec?: number | null }
  | { ok: false; reason: string }

/**
 * Shared download+validate+upload pipeline used by both the poll route and webhook.
 * Validates content-type and size, then uploads to the active storage provider.
 */
export async function downloadAndUploadVideo(
  params: DownloadAndUploadParams,
): Promise<DownloadAndUploadResult> {
  const { videoUrl, publisherId, rowId, serviceClient } = params

  const videoResponse = await fetch(videoUrl, {
    signal: AbortSignal.timeout(120_000),
  })

  if (!videoResponse.ok) {
    return { ok: false, reason: `Failed to download video (HTTP ${videoResponse.status})` }
  }

  // Validate content-type before buffering
  const contentType = videoResponse.headers.get('content-type') ?? ''
  if (!contentType.startsWith('video/')) {
    return { ok: false, reason: 'Provider returned non-video content' }
  }

  // Size guard: reject before buffering if Content-Length is available
  const contentLength = Number(videoResponse.headers.get('content-length') ?? 0)
  if (contentLength > MAX_VIDEO_SIZE) {
    return { ok: false, reason: VIDEO_TOO_LARGE_REASON }
  }

  const videoBuffer = Buffer.from(await videoResponse.arrayBuffer())

  // Fallback size guard: Content-Length may be absent with chunked transfer encoding
  if (videoBuffer.byteLength > MAX_VIDEO_SIZE) {
    return { ok: false, reason: VIDEO_TOO_LARGE_REASON }
  }

  let result: UploadResult
  try {
    result = await uploadVideoToStorage(
      videoBuffer, publisherId, rowId, serviceClient, params.upsert === true, 'mp4', params.objectName,
    )
  } catch (error) {
    if (!params.replaceExisting || !isAlreadyStoredError(error) || !(await params.replaceExisting())) throw error
    result = await uploadVideoToStorage(
      videoBuffer, publisherId, rowId, serviceClient, true, 'mp4', params.objectName,
    )
  }
  return { ok: true, ...result, fileSizeBytes: videoBuffer.byteLength, durationSec: mp4DurationSeconds(videoBuffer) }
}
