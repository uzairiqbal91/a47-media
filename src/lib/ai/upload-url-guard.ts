/**
 * Ownership guards for user-supplied storage URLs handed to media and analysis providers.
 *
 * `isOwnSupabaseUpload` is the STRICT, parse-based check: a raw `startsWith` prefix test is
 * bypassable — `.../{me}/uploads/../../{victim}/uploads/x` (or a percent-encoded variant)
 * passes the prefix but `fetch()` normalizes the traversal into another user's path. So we
 * parse the URL, pin the exact Supabase origin, forbid userinfo / non-https, decode the path,
 * and reject any `..` / `//` before confirming the `{userId}/uploads/` prefix. Extracted here
 * (from the AI-videos route) so the security boundary is independently unit-testable.
 */

import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

const MAX_PATH_DECODE_PASSES = 10

function rawPathname(url: string): string | null {
  const schemeEnd = url.indexOf('://')
  if (schemeEnd < 0) return null
  const pathStart = url.indexOf('/', schemeEnd + 3)
  if (pathStart < 0) return '/'
  const queryStart = url.indexOf('?', pathStart)
  const hashStart = url.indexOf('#', pathStart)
  const end = [queryStart, hashStart]
    .filter(index => index >= 0)
    .reduce((lowest, index) => Math.min(lowest, index), url.length)
  return url.slice(pathStart, end)
}

function fullyDecodedPath(rawPath: string): string | null {
  let decoded = rawPath
  try {
    for (let attempt = 0; attempt < MAX_PATH_DECODE_PASSES; attempt += 1) {
      const next = decodeURIComponent(decoded)
      if (next === decoded) return decoded
      decoded = next
    }
  } catch {
    return null
  }

  // Still changing at the cap means a deeper decoder could reveal different path semantics.
  return null
}

/**
 * Accept an AI-image reference only when it resolves to this project's configured image bucket
 * and the object path is rooted at the authenticated user's exact path segment.
 */
export function isOwnAiImageReferenceUrl(url: string, userId: string): boolean {
  if (!userId || userId.includes('/') || userId.includes('\\')) return false

  let expectedOrigin: string
  try {
    expectedOrigin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').origin
  } catch {
    return false
  }

  let parsed: URL
  try { parsed = new URL(url) } catch { return false }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.origin !== expectedOrigin) {
    return false
  }

  const rawPath = rawPathname(url)
  if (!rawPath) return false
  const decodedRawPath = fullyDecodedPath(rawPath)
  const decodedPath = fullyDecodedPath(parsed.pathname)
  if (!decodedRawPath || !decodedPath ||
    decodedRawPath.includes('\\') || decodedPath.includes('\\') ||
    decodedRawPath.includes('//') || decodedPath.includes('//')) return false

  const rawSegments = decodedRawPath.split('/')
  const normalizedSegments = decodedPath.split('/')
  if ([...rawSegments, ...normalizedSegments].some(segment => segment === '.' || segment === '..')) return false

  const publicPrefix = `/storage/v1/object/public/${AI_IMAGE_BUCKET}/`
  const signedPrefix = `/storage/v1/object/sign/${AI_IMAGE_BUCKET}/`
  const storagePrefix = decodedPath.startsWith(publicPrefix)
    ? publicPrefix
    : decodedPath.startsWith(signedPrefix)
      ? signedPrefix
      : null
  if (!storagePrefix) return false

  const objectPath = decodedPath.slice(storagePrefix.length)
  return ownedStoragePath(userId, objectPath) !== null
}

/** Where the user's own AI-video uploads live: public or signed `ai_videos/<uid>/uploads/`. */
export function isOwnSupabaseUpload(url: string, userId: string): boolean {
  return ownAiVideoStoragePath(url, userId) !== null
}

const VIDEO_BUCKET_IMAGE_EXT = /\.(?:jpe?g|png|webp)$/i

/**
 * An image reference the caller owns. AI Images live in the image bucket. A UGC product photo
 * saved from a page link lives in that person's video uploads (ENG-1194), and the Scale chart
 * has to send it as an image reference (ENG-1191). Clips in the same folder stay out.
 */
export function isOwnStudioImageReferenceUrl(url: string, userId: string): boolean {
  if (isOwnAiImageReferenceUrl(url, userId)) return true
  const path = ownAiVideoStoragePath(url, userId)
  return path !== null && VIDEO_BUCKET_IMAGE_EXT.test(path)
}

/** Resolve only an exact object in the authenticated user's AI-video upload directory. */
export function ownAiVideoStoragePath(url: string, userId: string): string | null {
  if (!userId || userId.includes('/') || userId.includes('\\') || userId.includes('..')) return null
  // Resolve the expected origin at call time (mirrors the original in-route behaviour, and
  // keeps the guard honest if NEXT_PUBLIC_SUPABASE_URL is unset/malformed → reject).
  let expectedOrigin: string
  try {
    expectedOrigin = new URL(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/`).origin
  } catch {
    return null
  }

  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
  if (parsed.origin !== expectedOrigin) return null

  let decodedPath: string
  try { decodedPath = decodeURIComponent(parsed.pathname) } catch { return null }
  const rawPath = rawPathname(url)
  const decodedRawPath = rawPath && fullyDecodedPath(rawPath)
  if (!decodedRawPath || decodedRawPath !== decodedPath ||
    decodedPath.includes('..') || decodedPath.includes('//') || decodedPath.includes('\\') ||
    /[\u0000-\u001f\u007f?#]/.test(decodedPath) || decodedPath.split('/').includes('.')) return null

  const publicPrefix = '/storage/v1/object/public/ai_videos/'
  const signedPrefix = '/storage/v1/object/sign/ai_videos/'
  const bucketPrefix = decodedPath.startsWith(publicPrefix)
    ? publicPrefix
    : decodedPath.startsWith(signedPrefix)
      ? signedPrefix
      : null
  if (!bucketPrefix) return null
  const ownerPrefix = `${bucketPrefix}${userId}/uploads/`
  return decodedPath.startsWith(ownerPrefix) && decodedPath.length > ownerPrefix.length && !decodedPath.endsWith('/')
    ? ownedStoragePath(userId, decodedPath.slice(bucketPrefix.length))
    : null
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

  const publicPrefix = `/storage/v1/object/public/${AI_IMAGE_BUCKET}/`
  const signedPrefix = `/storage/v1/object/sign/${AI_IMAGE_BUCKET}/`
  const bucketPrefix = decodedPath.startsWith(publicPrefix)
    ? publicPrefix
    : decodedPath.startsWith(signedPrefix)
      ? signedPrefix
      : null
  if (!bucketPrefix) return null
  const objectPath = decodedPath.slice(bucketPrefix.length)
  // ENG-2367: decoded until nothing changes. One decode left `%2e%2e`, which a storage URL folds into `..`.
  return ownedStoragePath(userId, objectPath)
}
