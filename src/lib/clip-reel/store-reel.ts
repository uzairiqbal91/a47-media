/**
 * ENG-535 U4v — put the finished reel where the publishing path can already find it.
 *
 * The MP4 goes into the `ai_videos` bucket through {@link uploadVideoToStorage}, the SAME helper
 * the AI-video pipeline uses, so the path convention (`<publisherId>/<rowId>.mp4`), the storage
 * provider switch (`VIDEO_STORAGE_PROVIDER`, Supabase or BytePlus TOS), and the returned public URL
 * shape are one implementation rather than two that drift. That URL shape matters downstream:
 * `prepareMediaForPostForMe` signs anything containing `/storage/v1/object/` and passes everything
 * else through, so a Supabase-hosted reel is handed to Post for Me as a 1-hour signed URL without
 * this module doing anything special.
 *
 * The still is uploaded beside it as `<publisherId>/<rowId>-still.png` and used as the feed
 * thumbnail. It is best-effort: the reel is the deliverable, and a thumbnail miss must not lose a
 * composed video.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { deleteVideoFromStorage, uploadVideoToStorage, type StorageProvider } from '@/lib/storage/upload-video'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const STILL_BUCKET = 'ai_videos'

export interface StoreReelParams {
  serviceClient: SupabaseClient
  /** The credit/publisher account the routine acts as — the first path segment, as elsewhere. */
  ownerUserId: string
  /** A UUID minted by the caller; it names the file and is reused as the ledger's idempotency key. */
  reelId: string
  videoBytes: Buffer
  stillBytes?: Buffer | null
}

export interface StoredReel {
  videoUrl: string
  storagePath: string
  storageProvider: StorageProvider
  thumbnailUrl: string | null
  thumbnailPath: string | null
}

/**
 * Upload the MP4 (and the still, when supplied). Throws on a video-upload failure — a reel with no
 * durable URL is not a reel — and swallows a thumbnail failure with a warning.
 */
export async function storeClipReel(params: StoreReelParams): Promise<StoredReel> {
  const { serviceClient, ownerUserId, reelId, videoBytes, stillBytes } = params

  const uploaded = await uploadVideoToStorage(videoBytes, ownerUserId, reelId, serviceClient)

  let thumbnailUrl: string | null = null
  let thumbnailPath: string | null = null
  if (stillBytes?.length) {
    const path = `${ownerUserId}/${reelId}-still.png`
    const { error } = await serviceClient.storage
      .from(STILL_BUCKET)
      .upload(path, stillBytes, { contentType: 'image/png', upsert: true })
    if (error) {
      console.warn('[clip-reel] thumbnail upload failed (the reel itself is stored):', error.message)
    } else {
      thumbnailPath = path
      thumbnailUrl = `${SUPABASE_URL}/storage/v1/object/public/${STILL_BUCKET}/${path}`
    }
  }

  return {
    videoUrl: uploaded.videoUrl,
    storagePath: uploaded.storagePath,
    storageProvider: uploaded.storageProvider,
    thumbnailUrl,
    thumbnailPath,
  }
}

/**
 * Remove a stored reel's files. Used by the orchestrator's cleanup when a later step fails after the
 * upload landed, so a half-made reel does not leave an orphan in the bucket.
 *
 * The video goes through {@link deleteVideoFromStorage} because it may live on either provider; the
 * still is always in the Supabase bucket, whatever `VIDEO_STORAGE_PROVIDER` says, so it is removed
 * directly. Two calls because they are genuinely two stores, not one with a branch.
 */
export async function deleteStoredReel(
  serviceClient: SupabaseClient,
  stored: Pick<StoredReel, 'storagePath' | 'thumbnailPath' | 'storageProvider'>,
): Promise<void> {
  await deleteVideoFromStorage(stored.storagePath, stored.storageProvider, serviceClient)
  if (stored.thumbnailPath) {
    await serviceClient.storage.from(STILL_BUCKET).remove([stored.thumbnailPath])
  }
}
