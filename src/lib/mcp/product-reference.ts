/**
 * Copies one product photo from a page into this publisher's image library
 * so Seedance can take it as a reference. A new id every call. Nothing is reused
 * from a previous product.
 */

import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { SEEDREAM_MODEL, STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { safeFetch } from '@/lib/net/safe-fetch'
import { withoutCredentials } from '@/lib/studio/product-size'
import { createServiceClient } from '@/lib/supabase/server'

const MAX_PHOTO_BYTES = 10 * 1024 * 1024
/** A shop photo is far smaller. Past this, sharp is looking at a decompression bomb. */
export const PRODUCT_IMAGE_MAX_EDGE = 8192
const PHOTO_TIMEOUT_MS = 15_000

export const PRODUCT_IMAGE_SAVE_ERROR = 'The product image from this page could not be saved, so the ad was not started. Nothing was charged.'

type Saved = { ok: true; id: string } | { ok: false; message: string }

function imageType(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { mime: 'image/png', ext: 'png' }
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return { mime: 'image/webp', ext: 'webp' }
  }
  return null
}

async function downloadPhoto(imageUrl: string): Promise<{ bytes: Uint8Array; mime: string; ext: string } | null> {
  const target = withoutCredentials(imageUrl)
  if (!target) return null
  let response: Response
  try {
    response = await safeFetch(target, {
      headers: { Accept: 'image/jpeg,image/png,image/webp' },
      signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS),
    }, { connectTimeIpCheck: true })
  } catch {
    return null
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined)
    return null
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_PHOTO_BYTES) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  if (total === 0) return null
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  const detected = imageType(bytes)
  if (!detected || !(await withinPixelCap(bytes))) return null
  return { bytes, ...detected }
}

/** Header dimensions only, with sharp's pixel ceiling so a huge claimed size never decodes. */
async function withinPixelCap(bytes: Uint8Array): Promise<boolean> {
  try {
    const meta = await sharp(Buffer.from(bytes), {
      limitInputPixels: PRODUCT_IMAGE_MAX_EDGE * PRODUCT_IMAGE_MAX_EDGE,
    }).metadata()
    return Boolean(
      meta.width && meta.height
      && meta.width <= PRODUCT_IMAGE_MAX_EDGE
      && meta.height <= PRODUCT_IMAGE_MAX_EDGE,
    )
  } catch {
    return false
  }
}

/** Byte cap, image type, and pixel cap. Used before a photo is stored. */
export async function productPhotoFits(bytes: Uint8Array): Promise<boolean> {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) return false
  if (!imageType(bytes)) return false
  return withinPixelCap(bytes)
}

/**
 * Copies one product/brand photo into this publisher's image library so Seedance can take it
 * as a reference.
 *
 * ENG-2426: pass `stableKey` (e.g. brand_kit_assets.id) to reuse the same library row and
 * storage path across retries. Without it, every call still makes a new id (ad product photos).
 */
export async function saveProductReference(
  publisherId: string,
  imageUrl: string,
  options?: { stableKey?: string },
): Promise<Saved> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(publisherId)) {
    return { ok: false, message: PRODUCT_IMAGE_SAVE_ERROR }
  }
  const stableKey = options?.stableKey?.trim()
  if (stableKey && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(stableKey)) {
    return { ok: false, message: PRODUCT_IMAGE_SAVE_ERROR }
  }
  const service = await createServiceClient()
  if (stableKey) {
    const pathPrefix = `${publisherId}/product-references/brand-${stableKey}.`
    const { data: existing, error: existingError } = await service
      .from('ai_image_generations')
      .select('id, storage_path')
      .eq('publisher_id', publisherId)
      .eq('source', 'mcp-brand-story-photo')
      .like('storage_path', `${pathPrefix}%`)
      .eq('status', 'completed')
      // A photo the person deleted from their library is never reused (resolve refuses it).
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle()
    if (existingError) return { ok: false, message: PRODUCT_IMAGE_SAVE_ERROR }
    if (existing && typeof existing.id === 'string') return { ok: true, id: existing.id }
  }
  const photo = await downloadPhoto(imageUrl)
  if (!photo) return { ok: false, message: PRODUCT_IMAGE_SAVE_ERROR }
  const id = randomUUID()
  const storagePath = stableKey
    ? `${publisherId}/product-references/brand-${stableKey}.${photo.ext}`
    : `${publisherId}/product-references/${id}.${photo.ext}`
  const uploaded = await service.storage.from(AI_IMAGE_BUCKET).upload(storagePath, photo.bytes, {
    contentType: photo.mime,
    upsert: Boolean(stableKey),
  })
  if (uploaded.error) return { ok: false, message: PRODUCT_IMAGE_SAVE_ERROR }
  const inserted = await service.from('ai_image_generations').insert({
    id,
    publisher_id: publisherId,
    prompt: stableKey ? 'Brand story photo' : 'Product photo',
    model: SEEDREAM_MODEL,
    size: '1:1',
    status: 'completed',
    source: stableKey ? 'mcp-brand-story-photo' : 'mcp-product-photo',
    storage_path: storagePath,
  })
  if (inserted.error) {
    // A parallel retry may have inserted the stable path first — reuse that row.
    if (stableKey) {
      const { data: raced } = await service
        .from('ai_image_generations')
        .select('id')
        .eq('publisher_id', publisherId)
        .eq('source', 'mcp-brand-story-photo')
        .like('storage_path', `${publisherId}/product-references/brand-${stableKey}.%`)
        .eq('status', 'completed')
        .is('deleted_at', null)
        .limit(1)
        .maybeSingle()
      if (raced && typeof raced.id === 'string') return { ok: true, id: raced.id }
    } else {
      await service.storage.from(AI_IMAGE_BUCKET).remove([storagePath])
    }
    return { ok: false, message: PRODUCT_IMAGE_SAVE_ERROR }
  }
  return { ok: true, id }
}
