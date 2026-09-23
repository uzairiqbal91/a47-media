/**
 * Media URL preparation for Post for Me.
 *
 * Post for Me accepts media via URL. Our media can live in:
 * 1. Supabase Storage — needs a signed URL
 * 2. BytePlus CDN (24h TTL) — pass through, acceptable for immediate posting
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
 * - CDN URLs → returned unchanged
 * - Fail closed if a Storage object cannot be signed (never post the public pointer)
 */
export async function prepareMediaForPostForMe(mediaUrl: string): Promise<string> {
  if (!mediaUrl.includes('/storage/v1/object/')) {
    return mediaUrl
  }

  const { bucket, path } = parseSupabaseVideoUrl(mediaUrl)
  if (!bucket || !path || path === mediaUrl) {
    throw new Error('Cannot prepare media: storage path is missing')
  }

  const serviceClient = await createServiceClient()
  const { data, error } = await serviceClient.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_EXPIRY_SECONDS)

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Failed to sign media URL for posting')
  }

  return data.signedUrl
}

/**
 * Prepare multiple media URLs in parallel.
 */
export async function prepareMediaBatch(urls: string[]): Promise<string[]> {
  return Promise.all(urls.map(prepareMediaForPostForMe))
}
