/**
 * The WordPress featured picture: downloaded, downscaled and handed to `publishToWordPress` as bytes
 * for the site's media library (moved out of `api/social/wordpress/publish/route.ts` for ENG-588).
 */
import sharp from 'sharp'
import { safeFetch } from '@/lib/net/safe-fetch'
import { downloadMcImage, storedPictureObject } from '@/lib/storage/stored-picture-fetch'
import type { WordPressFeaturedImage } from '@/lib/social/wordpress/wordpress-client'

// Hero images are full-resolution PNGs and routinely run 10–15 MB — well over the
// 5 MB generic download cap. Use a generous ceiling so they aren't silently dropped
// before we downscale them.
const MAX_WP_IMAGE_SIZE = 30 * 1024 * 1024
// Featured images are downscaled to a web-appropriate size before upload so they
// publish reliably even over XML-RPC (base64) on hosts with a small post_max_size.
const WP_IMAGE_MAX_WIDTH = 1600
const WP_IMAGE_JPEG_QUALITY = 82
const FEATURED_IMAGE_TIMEOUT_MS = 30_000

export type FeaturedImageResult = { image: WordPressFeaturedImage; error?: undefined } | { image: null; error: string }

/** The featured picture's bytes and type: a stored Mission Control picture through the service client
 *  (ENG-588 — never its public link, which dies when `A47` / `hero-images` go private), anything else
 *  over the SSRF-guarded fetch as before. */
async function downloadFeaturedImage(imageUrl: string): Promise<{ bytes: Buffer; contentType: string; stored: boolean } | { error: string }> {
  const object = storedPictureObject(imageUrl)
  if (object) {
    const downloaded = await downloadMcImage(object, { timeoutMs: FEATURED_IMAGE_TIMEOUT_MS, maxBytes: MAX_WP_IMAGE_SIZE })
    if (!downloaded) return { error: 'the featured picture could not be read from storage' }
    if (!downloaded.mime.startsWith('image/')) return { error: 'the featured picture is not a picture' }
    return { bytes: downloaded.bytes, contentType: downloaded.mime, stored: true }
  }
  const res = await safeFetch(imageUrl, { signal: AbortSignal.timeout(FEATURED_IMAGE_TIMEOUT_MS) })
  if (!res.ok) return { error: `the featured picture download returned HTTP ${res.status}` }
  const contentType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim()
  if (!contentType.startsWith('image/')) return { error: 'the featured picture link is not a picture' }
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length === 0 || bytes.length > MAX_WP_IMAGE_SIZE) return { error: 'the featured picture is empty or too large' }
  return { bytes, contentType, stored: false }
}

/**
 * Download a story's hero image so it can be uploaded to the WordPress media
 * library. SSRF-guarded (our images are Supabase-hosted, but the URL is treated
 * as untrusted). Non-fatal: the post still publishes without a featured image, but the reason is
 * returned so the route can tell the operator (ENG-588 — it used to be dropped silently).
 */
export async function fetchFeaturedImage(imageUrl: string, title: string): Promise<FeaturedImageResult> {
  try {
    const downloaded = await downloadFeaturedImage(imageUrl)
    if ('error' in downloaded) return { image: null, error: downloaded.error }
    const { bytes: original, contentType, stored } = downloaded

    const base = (title || 'story').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'story'

    // Downscale + compress to a web-appropriate JPEG. Keeps the upload small enough
    // for XML-RPC/base64 on hosts with a tight post_max_size. Falls back to the
    // original bytes if sharp can't process it (e.g. an unusual format).
    try {
      const jpeg = await sharp(original)
        .rotate()
        .resize({ width: WP_IMAGE_MAX_WIDTH, withoutEnlargement: true })
        .jpeg({ quality: WP_IMAGE_JPEG_QUALITY, mozjpeg: true })
        .toBuffer()
      return {
        image: {
          bytes: new Uint8Array(jpeg),
          filename: `${base}.jpg`,
          contentType: 'image/jpeg',
          altText: title || undefined,
        },
      }
    } catch {
      // Our pipeline only stores pictures sharp can read: a stored object it cannot is not one.
      if (stored) return { image: null, error: 'the featured picture is not a picture' }
      const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg'
      return {
        image: {
          bytes: new Uint8Array(original),
          filename: `${base}.${ext}`,
          contentType,
          altText: title || undefined,
        },
      }
    }
  } catch {
    return { image: null, error: 'the featured picture could not be downloaded' }
  }
}
