/**
 * ENG-2173 — the bytes of one picture in the caller's own library (`ai_image_generations`), for a chat
 * tool that keeps a copy (my_brand's `addReferenceImage` with `referenceChoice` or `photoToken`).
 *
 * The row must be the caller's (`publisher_id`), finished and not deleted, and its file must sit in the
 * caller's own folder of the private library bucket (`ownedImagePath`). It is read server-side with the
 * service client: no link is handed out or fetched. The caller checks the bytes are a picture.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { ownedImagePath } from '@/lib/mcp/image-references'

export const LIBRARY_PICTURE_NOT_YOURS = 'That picture is not in this account\'s library.'
export const LIBRARY_PICTURE_UNREADABLE = 'That library picture could not be read. Try again.'

export async function readOwnedLibraryPicture(
  service: SupabaseClient,
  publisherId: string,
  imageId: string,
  maxBytes: number,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; message: string; tooLarge?: boolean }> {
  const { data, error } = await service
    .from('ai_image_generations')
    .select('id, publisher_id, status, storage_path, deleted_at')
    .eq('id', imageId)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error) return { ok: false, message: LIBRARY_PICTURE_UNREADABLE }
  const row = data as { publisher_id?: string; status?: string; storage_path?: string | null; deleted_at?: string | null } | null
  // Checked again here, not only in the query: a picture is the caller's or it is not read at all.
  if (!row || row.publisher_id !== publisherId || row.deleted_at || row.status !== 'completed') {
    return { ok: false, message: LIBRARY_PICTURE_NOT_YOURS }
  }
  const path = ownedImagePath(publisherId, row.storage_path ?? null)
  if (!path) return { ok: false, message: LIBRARY_PICTURE_NOT_YOURS }
  const download = await service.storage.from(AI_IMAGE_BUCKET).download(path)
  if (download.error || !download.data) return { ok: false, message: LIBRARY_PICTURE_UNREADABLE }
  if (download.data.size > maxBytes) return { ok: false, message: 'That picture is over 10 MB.', tooLarge: true }
  const bytes = Buffer.from(await download.data.arrayBuffer())
  if (bytes.byteLength > maxBytes) return { ok: false, message: 'That picture is over 10 MB.', tooLarge: true }
  return { ok: true, bytes }
}
