/**
 * ENG-535 U4v — put the finished reel where the publishing path can already find it.
 *
 * The MP4 goes into the `ai_videos` bucket through {@link uploadVideoToStorage}, the SAME helper the
 * AI-video pipeline uses, so the path convention (`<publisherId>/<rowId>.mp4`), the storage-provider
 * switch (`VIDEO_STORAGE_PROVIDER`, Supabase or BytePlus TOS) and the returned public URL shape are
 * one implementation rather than two that drift. That URL shape matters downstream:
 * `prepareMediaForPostForMe` signs anything containing `/storage/v1/object/` and passes everything
 * else through, so a Supabase-hosted reel reaches Post for Me as a 1-hour signed URL for free.
 *
 * ─── The base URL is read at CALL time, not at import ───
 *
 * A module-level `process.env.NEXT_PUBLIC_SUPABASE_URL` snapshot with no guard produces the string
 * `"undefined/storage/v1/object/public/..."` whenever the variable is unset — and because the poster
 * URL is only ever fetched later, by something else, that string persists into the row and fails far
 * from here. Read it when it is needed and refuse in words.
 *
 * ─── Why the MP4 is read whole, and why that is bounded ───
 *
 * `uploadVideoToStorage` takes a Buffer, and the Supabase storage client's `upload()` has no Node
 * `Readable` body path — handing it one would mean either a signature nobody else uses or a
 * `duplex: 'half'` fetch the client does not set. So the file is read into memory, and the thing
 * that makes that safe is not this module: `composeSeventyThirty` refuses any output over
 * `REEL_MAX_OUTPUT_BYTES` (45 MB) before it ever gets here, and the encoder's `-maxrate` keeps a
 * full-length reel near 30 MB. The bound is enforced upstream, on purpose, where it can be reported
 * to a client in words.
 *
 * ─── A local stack cannot exercise the paste path ───
 *
 * `safeFetch` blocks `127.0.0.1` and every RFC1918 address, by design. So a supplied clip whose URL
 * points at a local Supabase is refused before it is fetched: the paste/upload branch is only
 * testable against a real project, and the smoke script's synthetic-clip path exists for that
 * reason.
 */
import { readFile } from 'node:fs/promises'
import type { SupabaseClient } from '@supabase/supabase-js'
import { deleteVideoFromStorage, uploadVideoToStorage, type StorageProvider } from '@/lib/storage/upload-video'

const STILL_BUCKET = 'ai_videos'

export interface StoreReelParams {
  serviceClient: SupabaseClient
  /** The credit/publisher account the routine acts as — the first path segment, as elsewhere. */
  ownerUserId: string
  /** A UUID minted by the caller; it names the files. */
  reelId: string
  /** Path to the composed MP4 on disk. Read whole — see the size bound in the docblock. */
  videoPath: string
  stillBytes?: Buffer | null
}

export interface StoredReel {
  videoUrl: string
  storagePath: string
  storageProvider: StorageProvider
  thumbnailUrl: string | null
  thumbnailPath: string | null
}

export class StoreReelError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StoreReelError'
  }
}

function supabaseBaseUrl(): string {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  if (!url) throw new StoreReelError('Storage is not configured (NEXT_PUBLIC_SUPABASE_URL is unset).')
  return url.replace(/\/$/, '')
}

/**
 * Upload the MP4 (and the still, when supplied).
 *
 * Throws on a video-upload failure — a reel with no durable URL is not a reel — and swallows a
 * thumbnail failure with a warning, because the reel is the deliverable and a missing poster is a
 * cosmetic loss. The two uploads run concurrently: they are independent objects and the second does
 * not depend on the first's URL.
 */
export async function storeClipReel(params: StoreReelParams): Promise<StoredReel> {
  const { serviceClient, ownerUserId, reelId, videoPath, stillBytes } = params
  // Read the base URL before either upload, so a misconfiguration fails before it writes anything.
  const baseUrl = supabaseBaseUrl()

  const thumbnailPath = stillBytes?.length ? `${ownerUserId}/${reelId}-still.png` : null
  const videoBytes = await readFile(videoPath)

  // The two objects are independent and the second does not need the first's URL, so they overlap.
  const [uploaded, thumbnailError] = await Promise.all([
    uploadVideoToStorage(videoBytes, ownerUserId, reelId, serviceClient),
    thumbnailPath && stillBytes
      ? serviceClient.storage
          .from(STILL_BUCKET)
          .upload(thumbnailPath, stillBytes, { contentType: 'image/png', upsert: true })
          .then(({ error }) => error)
      : Promise.resolve(null),
  ])

  if (thumbnailError) {
    console.warn('[clip-reel] thumbnail upload failed (the reel itself is stored):', thumbnailError.message)
  }

  return {
    videoUrl: uploaded.videoUrl,
    storagePath: uploaded.storagePath,
    storageProvider: uploaded.storageProvider,
    thumbnailUrl: thumbnailError || !thumbnailPath
      ? null
      : `${baseUrl}/storage/v1/object/public/${STILL_BUCKET}/${thumbnailPath}`,
    thumbnailPath: thumbnailError ? null : thumbnailPath,
  }
}

export type DeleteStoredReelResult = { ok: true } | { ok: false; reason: string; paths: string[] }

/**
 * Remove a stored reel's files after a later step failed.
 *
 * Returns its outcome rather than swallowing it. A delete that fails silently, followed by the
 * caller discarding the paths, is an orphan in a bucket that nobody can find again — the caller
 * reports this one through `reportOpsAlert` WITH the paths for exactly that reason.
 */
export async function deleteStoredReel(
  serviceClient: SupabaseClient,
  stored: Pick<StoredReel, 'storagePath' | 'thumbnailPath' | 'storageProvider'>,
): Promise<DeleteStoredReelResult> {
  const paths = [stored.storagePath, stored.thumbnailPath].filter((p): p is string => Boolean(p))
  try {
    await deleteVideoFromStorage(stored.storagePath, stored.storageProvider, serviceClient)
    if (stored.thumbnailPath) {
      const { error } = await serviceClient.storage.from(STILL_BUCKET).remove([stored.thumbnailPath])
      if (error) return { ok: false, reason: error.message, paths }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'unknown', paths }
  }
}
