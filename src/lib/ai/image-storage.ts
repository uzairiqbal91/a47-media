/**
 * Shared image upload utility for AI image generation.
 * Used by both Seedream (post-download) and GPT Image 2 (post-base64-decode) paths.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { STORAGE_BUCKET } from './ai-image-models'
import { imageThumbnailPath } from '@/lib/storage/image-thumbnail-path'

export async function createImageThumbnail(buffer: Buffer): Promise<Buffer | null> {
  if (!buffer.length || buffer.length > 30 * 1024 * 1024) return null
  const thumbnail = await sharp(buffer, { limitInputPixels: 50_000_000 })
    .timeout({ seconds: 5 })
    .rotate()
    .resize(640, 640, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75 })
    .toBuffer()
  return thumbnail.length < buffer.length && thumbnail.length <= 256 * 1024 ? thumbnail : null
}

export async function uploadImageThumbnail(buffer: Buffer, storagePath: string, serviceClient: SupabaseClient, bucket: string): Promise<boolean> {
  const thumbnailPath = imageThumbnailPath(storagePath)
  if (bucket !== STORAGE_BUCKET || !thumbnailPath) return false
  try {
    const thumbnail = await createImageThumbnail(buffer)
    if (!thumbnail) return false
    const { error } = await serviceClient.storage.from(bucket).upload(thumbnailPath, thumbnail, {
      contentType: 'image/webp', upsert: true, cacheControl: '600',
    })
    if (error) {
      console.warn('[image-thumbnail] upload failed; original retained')
      return false
    }
    return true
  } catch {
    // Optional previews must never turn a completed original into a failed/refunded generation.
    console.warn('[image-thumbnail] preview unavailable; original retained')
    return false
  }
}

export async function uploadImageToStorage(
  buffer: Buffer,
  contentType: string,
  storagePath: string,
  serviceClient: SupabaseClient,
  bucket: string,
): Promise<string> {
  const { error } = await serviceClient.storage
    .from(bucket)
    .upload(storagePath, buffer, { contentType, upsert: false })

  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`)
  }

  await uploadImageThumbnail(buffer, storagePath, serviceClient, bucket)

  const { data: publicUrlData } = serviceClient.storage
    .from(bucket)
    .getPublicUrl(storagePath)

  return publicUrlData.publicUrl
}
