/**
 * Helpers for AI image DELETE cleanup: resolve the owned storage object and
 * scrub sibling `reference_image_url` JSON that pointed at it.
 */

import { STORAGE_BUCKET, parseReferenceImageUrls } from '@/lib/ai/ai-image-models'
import { ownAiImageStoragePath } from '@/lib/ai/upload-url-guard'
import { studioDurablePointer, studioPublicObjectUrl } from '@/lib/storage/studio-signed-playback'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

/** Prefer stored path when it belongs to the caller; otherwise derive from image_url. */
export function resolveOwnAiImageDeletePath(opts: {
  userId: string
  storagePath: string | null | undefined
  imageUrl: string | null | undefined
}): string | null {
  const stored = typeof opts.storagePath === 'string' ? opts.storagePath.trim() : ''
  if (ownedStoragePath(opts.userId, stored) && stored.length > opts.userId.length + 1) {
    return stored
  }
  if (opts.imageUrl) {
    return ownAiImageStoragePath(opts.imageUrl, opts.userId)
  }
  return null
}

/** Public + durable URL forms that siblings may have stored for this object. */
export function deletedAiImageReferencePointers(opts: {
  userId: string
  storagePath: string | null
  imageUrl: string | null | undefined
}): Set<string> {
  const pointers = new Set<string>()
  if (opts.imageUrl) {
    pointers.add(opts.imageUrl)
    try {
      pointers.add(studioDurablePointer(opts.imageUrl))
    } catch {
      // ignore unparseable
    }
  }
  if (opts.storagePath) {
    try {
      pointers.add(studioPublicObjectUrl(STORAGE_BUCKET, opts.storagePath))
    } catch {
      // NEXT_PUBLIC_SUPABASE_URL missing in odd test envs
    }
  }
  return pointers
}

/** True when a reference URL points at the deleted object path / public URL. */
export function referencePointsAtDeletedAiImage(
  refUrl: string,
  opts: { userId: string; deletedPath: string | null; deletedPointers: ReadonlySet<string> },
): boolean {
  if (opts.deletedPointers.has(refUrl)) return true
  try {
    if (opts.deletedPointers.has(studioDurablePointer(refUrl))) return true
  } catch {
    // ignore
  }
  if (!opts.deletedPath) return false
  return ownAiImageStoragePath(refUrl, opts.userId) === opts.deletedPath
}

/**
 * Drop deleted-object URLs from a persisted reference_image_url value.
 * Returns null when unchanged; otherwise the next column value (JSON array or null).
 */
export function scrubReferenceImageUrlColumn(
  raw: string | null | undefined,
  opts: { userId: string; deletedPath: string | null; deletedPointers: ReadonlySet<string> },
): string | null | undefined {
  const urls = parseReferenceImageUrls(raw)
  if (urls.length === 0) return undefined

  const kept = urls.filter((url) => !referencePointsAtDeletedAiImage(url, opts))
  if (kept.length === urls.length) return undefined
  if (kept.length === 0) return null
  return JSON.stringify(kept)
}
