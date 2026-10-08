import type { SupabaseClient } from '@supabase/supabase-js'

import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { AI_VIDEO_BUCKET, VIDEO_SIGNED_TTL_SECONDS, signStudioObjectUrls } from '@/lib/storage/studio-signed-playback'

/**
 * ENG-1149 — ENG-691 made `ai_videos` private (promoted 7 Oct), so a stored `/object/public/` link
 * there is only a pointer and opens as `400 Bucket not found`. Morning videos, their covers and the
 * library's clip-reel posters all live in that bucket.
 *
 * Given the links a response is about to send, returns a map from each `ai_videos` link to a 1-hour
 * signed one, in ONE storage call. Links outside the bucket, and any that could not be signed (the
 * helper logs those), are absent from the map — the caller keeps the original. Call it only after
 * the viewer's access is checked, with the service client. Never store what it returns.
 * `STUDIO_SIGNED_PLAYBACK=0` (ENG-691's switch) returns an empty map.
 */
export async function signAiVideoUrls(
  client: SupabaseClient,
  urls: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (process.env.STUDIO_SIGNED_PLAYBACK === '0') return out
  const pathByUrl = new Map<string, string>()
  for (const url of urls) {
    if (!url || pathByUrl.has(url)) continue
    const { bucket, path } = parseSupabaseVideoUrl(url)
    if (bucket === AI_VIDEO_BUCKET && path && path !== url) pathByUrl.set(url, path)
  }
  if (pathByUrl.size === 0) return out
  const signed = await signStudioObjectUrls(client, AI_VIDEO_BUCKET, [...pathByUrl.values()], VIDEO_SIGNED_TTL_SECONDS)
  for (const [url, path] of pathByUrl) {
    const signedUrl = signed.get(path)
    if (signedUrl) out.set(url, signedUrl)
  }
  return out
}

/** The signed link for `url` from {@link signAiVideoUrls}' map, else `url` unchanged. */
export function signedOr<T extends string | null | undefined>(signed: Map<string, string>, url: T): T | string {
  return url ? signed.get(url) ?? url : url
}
