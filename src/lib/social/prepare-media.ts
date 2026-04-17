/**
 * Media URL preparation for Post for Me.
 *
 * Post for Me accepts media via URL. Our media can live in:
 * 1. Supabase Storage (private buckets) — needs a signed URL
 * 2. BytePlus CDN (24h TTL) — pass through, acceptable for immediate posting
 * 3. Public URLs — pass through unchanged
 *
 * This adapter normalizes any media URL into one that Post for Me can fetch.
 */

import { createServiceClient } from '@/lib/supabase/server'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'

/** Signed URL expiry: 1 hour (plenty of time for Post for Me to fetch). */
const SIGNED_URL_EXPIRY_SECONDS = 3600

/**
 * Prepare a media URL for Post for Me consumption.
 *
 * - Supabase Storage URLs → generates a 1-hour signed URL
 * - CDN/public URLs → returned unchanged
 * - Falls back to the original URL on any error
 */
export async function prepareMediaForPostForMe(mediaUrl: string): Promise<string> {
  try {
    // Only sign Supabase Storage URLs (contain /storage/v1/object/)
    if (!mediaUrl.includes('/storage/v1/object/')) {
      return mediaUrl
    }

    const { bucket, path } = parseSupabaseVideoUrl(mediaUrl)
    const serviceClient = await createServiceClient()
    const { data, error } = await serviceClient.storage
      .from(bucket)
      .createSignedUrl(path, SIGNED_URL_EXPIRY_SECONDS)

    if (error || !data?.signedUrl) {
      console.error('Failed to sign media URL, using original:', error?.message)
      return mediaUrl
    }

    return data.signedUrl
  } catch {
    // Fall back to original URL on any error
    return mediaUrl
  }
}

/**
 * Prepare multiple media URLs in parallel.
 */
export async function prepareMediaBatch(urls: string[]): Promise<string[]> {
  return Promise.all(urls.map(prepareMediaForPostForMe))
}
