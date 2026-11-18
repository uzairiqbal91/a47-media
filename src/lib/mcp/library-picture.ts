/**
 * ENG-2173 — the bytes of one picture in the caller's own library (`ai_image_generations`), for a chat
 * tool that keeps a copy (my_brand's `addReferenceImage` with `referenceChoice` or `photoToken`).
 *
 * The row is read with the same owned-image read the image tools use (`imageReferenceLibraryFrom`:
 * `publisher_id` is the caller), must be finished and not deleted, and its file must sit in the caller's
 * own folder of the private library bucket (`ownedImagePath`). It is read server-side with the service
 * client: no link is handed out or fetched. The caller checks the bytes are a picture.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import {
  IMAGE_REFERENCE_NOT_IN_LIBRARY,
  imageReferenceLibraryFrom,
  ownedImagePath,
  REFERENCE_NOT_READY,
} from '@/lib/mcp/image-references'

export const LIBRARY_PICTURE_UNREADABLE = 'That library picture could not be read. Try again.'

export function tooLargeText(maxBytes: number): string {
  return `That picture is over ${Math.round(maxBytes / (1024 * 1024))} MB.`
}

export async function readOwnedLibraryPicture(
  service: SupabaseClient,
  publisherId: string,
  imageId: string,
  maxBytes: number,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; message: string; tooLarge?: boolean }> {
  const rows = await imageReferenceLibraryFrom(service as Parameters<typeof imageReferenceLibraryFrom>[0]).images(publisherId, [imageId])
  if (rows === 'error') return { ok: false, message: LIBRARY_PICTURE_UNREADABLE }
  const row = rows.find((candidate) => candidate.id === imageId)
  if (!row || row.deleted) return { ok: false, message: IMAGE_REFERENCE_NOT_IN_LIBRARY }
  const path = row.status === 'completed' ? ownedImagePath(publisherId, row.storagePath) : null
  if (!path) return { ok: false, message: REFERENCE_NOT_READY }
  const download = await service.storage.from(AI_IMAGE_BUCKET).download(path)
  if (download.error || !download.data) return { ok: false, message: LIBRARY_PICTURE_UNREADABLE }
  if (download.data.size > maxBytes) return { ok: false, message: tooLargeText(maxBytes), tooLarge: true }
  const bytes = Buffer.from(await download.data.arrayBuffer())
  if (bytes.byteLength > maxBytes) return { ok: false, message: tooLargeText(maxBytes), tooLarge: true }
  return { ok: true, bytes }
}
