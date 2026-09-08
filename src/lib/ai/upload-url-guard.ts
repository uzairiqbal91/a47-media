/**
 * Ownership guards for user-supplied storage URLs handed to AI-video providers.
 *
 * `isOwnSupabaseUpload` is the STRICT, parse-based check: a raw `startsWith` prefix test is
 * bypassable — `.../{me}/uploads/../../{victim}/uploads/x` (or a percent-encoded variant)
 * passes the prefix but `fetch()` normalizes the traversal into another user's path. So we
 * parse the URL, pin the exact Supabase origin, forbid userinfo / non-https, decode the path,
 * and reject any `..` / `//` before confirming the `{userId}/uploads/` prefix. Extracted here
 * (from the AI-videos route) so the security boundary is independently unit-testable.
 */

import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'

/** Where the user's own AI-video uploads live: `<supabase>/storage/v1/object/public/ai_videos/<uid>/uploads/`. */
export function isOwnSupabaseUpload(url: string, userId: string): boolean {
  // Resolve the expected origin at call time (mirrors the original in-route behaviour, and
  // keeps the guard honest if NEXT_PUBLIC_SUPABASE_URL is unset/malformed → reject).
  let expectedOrigin: string
  try {
    expectedOrigin = new URL(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/`).origin
  } catch {
    return false
  }

  let parsed: URL
  try { parsed = new URL(url) } catch { return false }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false
  if (parsed.origin !== expectedOrigin) return false

  let decodedPath: string
  try { decodedPath = decodeURIComponent(parsed.pathname) } catch { return false }
  if (decodedPath.includes('..') || decodedPath.includes('//')) return false

  return decodedPath.startsWith(`/storage/v1/object/public/ai_videos/${userId}/uploads/`)
}

/** Resolve a persisted AI image to its bucket path only when it belongs to the caller. */
export function ownAiImageStoragePath(url: string, userId: string): string | null {
  let expectedOrigin: string
  try {
    expectedOrigin = new URL(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${AI_IMAGE_BUCKET}/`).origin
  } catch {
    return null
  }

  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.origin !== expectedOrigin) return null

  let decodedPath: string
  try { decodedPath = decodeURIComponent(parsed.pathname) } catch { return null }
  if (decodedPath.includes('..') || decodedPath.includes('//')) return null

  const bucketPrefix = `/storage/v1/object/public/${AI_IMAGE_BUCKET}/`
  const prefix = `${bucketPrefix}${userId}/`
  return decodedPath.startsWith(prefix) ? decodedPath.slice(bucketPrefix.length) : null
}
