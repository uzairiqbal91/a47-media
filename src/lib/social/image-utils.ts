import sharp from 'sharp'
import { createServiceClient } from '@/lib/supabase/server'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'

/**
 * Download an image from a URL and return it as a Buffer.
 * Used by social posting routes that need raw binary data (e.g. LinkedIn).
 */
export async function downloadImageBuffer(imageUrl: string): Promise<Buffer> {
  const res = await fetch(imageUrl)
  if (!res.ok) {
    throw new Error(`Failed to download image: ${res.status} ${res.statusText}`)
  }

  const arrayBuffer = await res.arrayBuffer()
  return Buffer.from(arrayBuffer)
}

/**
 * Ensure the given image URL resolves to JPEG bytes.
 *
 * - If the source is already JPEG, returns the original buffer.
 * - If PNG/WebP/etc, converts to high-quality JPEG via sharp.
 */
export async function ensureJpeg(imageUrl: string): Promise<Buffer> {
  const buffer = await downloadImageBuffer(imageUrl)
  const image = sharp(buffer)
  const metadata = await image.metadata()

  if (metadata.format === 'jpeg' || metadata.format === 'jpg') {
    return buffer
  }

  return image.jpeg({ quality: 90 }).toBuffer()
}

/**
 * Generate a short-lived signed URL for a Supabase-hosted image so that
 * external platforms (Instagram, Facebook, etc.) can fetch it.
 *
 * - If the URL is not a Supabase Storage URL, returns it unchanged.
 * - If signing fails for any reason, falls back to the original URL.
 */
export async function getSignedImageUrl(imageUrl: string): Promise<string> {
  try {
    if (!imageUrl.includes('/storage/v1/object/')) return imageUrl

    const { bucket, path } = parseSupabaseVideoUrl(imageUrl)
    const serviceClient = await createServiceClient()
    const { data, error } = await serviceClient.storage
      .from(bucket)
      .createSignedUrl(path, 3600)

    if (error || !data?.signedUrl) {
      return imageUrl
    }

    return data.signedUrl
  } catch {
    return imageUrl
  }
}


