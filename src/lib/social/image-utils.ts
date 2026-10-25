import sharp from 'sharp'
import { createServiceClient } from '@/lib/supabase/server'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { downloadMcImage, storedPictureObject } from '@/lib/storage/stored-picture-fetch'

/** Maximum image download size (20 MB). */
const MAX_IMAGE_BYTES = 20 * 1024 * 1024
/** Service read of a stored picture: hero pictures run 10–15 MB, so more than the 12 s default. */
const STORED_PICTURE_READ_TIMEOUT_MS = 60_000

/**
 * Hostnames allowed for server-side image downloads.
 * Uses suffix matching so `*.supabase.co` is covered.
 */
const ALLOWED_IMAGE_HOSTS: string[] = [
  'supabase.co',
]

function isAllowedImageHost(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    const hostname = parsed.hostname
    return ALLOWED_IMAGE_HOSTS.some(
      (h) => hostname === h || hostname.endsWith('.' + h)
    )
  } catch {
    return false
  }
}

/**
 * Download an image from a URL and return it as a Buffer.
 * Used by social posting routes that need raw binary data (e.g. LinkedIn).
 *
 * ENG-588 step 3 — callers pass a link from the piece's OWN row (`hero_image`,
 * `generated_image_urls`), after their ownership and workspace checks. A Mission Control picture
 * (`A47` / `hero-images` of this project) is read with the service client, never by its public link,
 * which dies when those buckets go private. It throws when the object cannot be read: there is no
 * fallback to the public link.
 *
 * Any other link: only HTTPS URLs from trusted hosts (Supabase storage), to prevent SSRF.
 */
export async function downloadImageBuffer(imageUrl: string): Promise<Buffer> {
  const stored = storedPictureObject(imageUrl)
  if (stored) {
    const downloaded = await downloadMcImage(stored, { timeoutMs: STORED_PICTURE_READ_TIMEOUT_MS })
    if (!downloaded) throw new Error('Could not read the picture from storage')
    if (downloaded.bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('Image exceeds maximum allowed size')
    return downloaded.bytes
  }

  if (!isAllowedImageHost(imageUrl)) {
    throw new Error('Image URL is not from an allowed host')
  }

  const res = await fetch(imageUrl)
  if (!res.ok) {
    throw new Error(`Failed to download image: ${res.status} ${res.statusText}`)
  }

  const contentLength = res.headers.get('content-length')
  if (contentLength && parseInt(contentLength, 10) > MAX_IMAGE_BYTES) {
    throw new Error('Image exceeds maximum allowed size')
  }

  const arrayBuffer = await res.arrayBuffer()
  if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('Image exceeds maximum allowed size')
  }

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


