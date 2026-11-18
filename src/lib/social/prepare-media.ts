/**
 * Media URL preparation for the posting vendor.
 *
 * The vendor accepts media via URL. Our media can live in:
 * 1. Supabase Storage. Needs a signed URL minted at confirm time.
 * 2. BytePlus CDN (24h TTL). Pass through, acceptable for immediate posting.
 *
 * A public pointer for our own buckets is never returned. Those buckets answer
 * `/object/public/` with "Bucket not found" once they are private.
 *
 * Signing uses the service role, so the object has to be this project's own
 * storage, in a bucket publishing actually sends, with no path traversal.
 * `new URL` collapses `..` before a bucket is chosen, so the raw string is
 * checked first. A content slide or hero names a run folder
 * (`CarouselVariants/{runId}/...`, `Graphic/{runId}/...`, or `{runId}/...`).
 * That run is allowed when it is this output's run, or when the caller has
 * loaded it and it belongs to the same publisher. Studio files are
 * `{publisherId}/...`. An ad passes the publisher who owns the file.
 */

import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { createServiceClient } from '@/lib/supabase/server'
import { MC_IMAGE_BUCKETS, projectOrigin, validPath } from '@/lib/storage/durable-display-links'
import { repairSupabaseObjectUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { isOurPublicStorageUrl, isSignedVendorUrl, VENDOR_MEDIA_TTL_SECONDS } from '@/lib/social/vendor-media'

const AI_VIDEO_BUCKET = 'ai_videos'
const MAX_PATH_DECODE_PASSES = 10
const VENDOR_BUCKETS = new Set<string>([...MC_IMAGE_BUCKETS, AI_VIDEO_BUCKET, AI_IMAGE_BUCKET])
const OWNER_PREFIX_BUCKETS = new Set<string>([AI_VIDEO_BUCKET, AI_IMAGE_BUCKET])
const STORAGE_SHAPE = /\/storage\/v1\/object\/|\/object\/(?:public|sign|authenticated)\//

export type VendorMediaOwner = {
  publisherId?: string | null
  runId?: string | null
  /** Content posts. The run folder and the publisher folder are required. */
  content?: boolean
  /** Run folders loaded for this post that belong to the output's publisher. */
  allowedRunIds?: ReadonlySet<string>
}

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
  return null
}

function pathIsSafe(path: string | null): path is string {
  if (!path || path.includes('\\') || path.includes('//')) return false
  return path.split('/').every(segment => segment !== '.' && segment !== '..')
}

function idIsSafe(value: string | null | undefined): value is string {
  return typeof value === 'string'
    && value.length > 0
    && !value.includes('/')
    && !value.includes('\\')
    && !value.includes('..')
}

/**
 * The run id in a hero folder or an A47 renderer folder.
 * The id must be one whole segment, with a file after it, so `run` does not
 * match `run-evil`. Matching is case sensitive.
 */
export function contentFolderRunId(bucket: string, path: string): string | null {
  if (bucket === 'hero-images') return idBeforeSlash(path)
  if (bucket !== 'A47') return null
  if (path.startsWith('CarouselVariants/')) return idBeforeSlash(path.slice('CarouselVariants/'.length))
  if (path.startsWith('Graphic/')) return idBeforeSlash(path.slice('Graphic/'.length))
  return null
}

function idBeforeSlash(rest: string): string | null {
  const slash = rest.indexOf('/')
  if (slash <= 0 || slash === rest.length - 1) return null
  const id = rest.slice(0, slash)
  return idIsSafe(id) ? id : null
}

function contentObjectAllowed(bucket: string, path: string, owner: VendorMediaOwner): boolean {
  if (bucket === 'hero-images' || bucket === 'A47') {
    const folder = contentFolderRunId(bucket, path)
    if (!folder) return false
    if (idIsSafe(owner.runId) && folder === owner.runId) return true
    return owner.allowedRunIds?.has(folder) === true
  }
  if (OWNER_PREFIX_BUCKETS.has(bucket)) {
    return idIsSafe(owner.publisherId) && path.startsWith(`${owner.publisherId}/`)
  }
  return false
}

/**
 * A signed download we are willing to read: this project's origin, a publishing bucket,
 * and no path traversal. A redirect to any other host fails this check.
 */
export function vendorSignedDownloadAllowed(url: string): boolean {
  if (!isSignedVendorUrl(url)) return false
  return parsedVendorObject(url) !== null
}

/** Run folder named by a slide or hero URL, after the same safety checks as signing. */
export function contentFolderRunIdFromUrl(url: string): string | null {
  const object = parsedVendorObject(url)
  if (!object) return null
  return contentFolderRunId(object.bucket, object.path)
}

function parsedVendorObject(url: string): { bucket: string; path: string } | null {
  if (url.includes('..') || url.includes('\\')) return null
  const decodedRaw = fullyDecodedPath(rawPathname(url) ?? '')
  if (!pathIsSafe(decodedRaw)) return null

  const origin = projectOrigin()
  if (!origin) return null
  let parsed: URL
  try {
    parsed = new URL(repairSupabaseObjectUrl(url))
  } catch {
    return null
  }
  if (parsed.username || parsed.password || parsed.origin !== origin) return null
  const decodedPath = fullyDecodedPath(parsed.pathname)
  if (!pathIsSafe(decodedPath)) return null

  const match = decodedPath.match(/^\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/)
  if (!match) return null
  const bucket = match[1]
  const path = match[2]
  if (!bucket || !path || !VENDOR_BUCKETS.has(bucket) || !validPath(path)) return null
  return { bucket, path }
}

function vendorStorageObject(
  url: string,
  owner?: VendorMediaOwner,
): { bucket: string; path: string } | null {
  const object = parsedVendorObject(url)
  if (!object) return null
  if (owner?.content) {
    return contentObjectAllowed(object.bucket, object.path, owner) ? object : null
  }
  const publisherId = owner?.publisherId
  if (
    publisherId
    && OWNER_PREFIX_BUCKETS.has(object.bucket)
    && (!idIsSafe(publisherId) || !object.path.startsWith(`${publisherId}/`))
  ) {
    return null
  }
  return object
}

function storageShaped(url: string): boolean {
  return STORAGE_SHAPE.test(url)
}

/**
 * Prepare a media URL for the vendor.
 *
 * Storage objects are signed with {@link VENDOR_MEDIA_TTL_SECONDS}, including a stored
 * link that was saved without `/storage/v1`. CDN URLs are returned unchanged.
 * Fail closed if a storage object cannot be signed.
 */
export async function prepareMediaForPostForMe(
  mediaUrl: string,
  owner?: VendorMediaOwner,
): Promise<string> {
  const trimmed = mediaUrl.trim()
  const repaired = repairSupabaseObjectUrl(trimmed)
  if (!storageShaped(trimmed) && !storageShaped(repaired)) return trimmed

  const object = vendorStorageObject(trimmed, owner)
  if (!object) {
    throw new Error('Cannot prepare media: storage path is missing')
  }

  const serviceClient = await createServiceClient()
  const { data, error } = await serviceClient.storage
    .from(object.bucket)
    .createSignedUrl(object.path, VENDOR_MEDIA_TTL_SECONDS)

  const signed = data?.signedUrl
  if (error || !signed || !isSignedVendorUrl(signed) || isOurPublicStorageUrl(signed)) {
    const detail = error?.message ? `: ${error.message}` : ''
    throw new Error(`Failed to sign media URL for posting${detail}`)
  }

  return signed
}

/**
 * Prepare multiple media URLs in parallel.
 */
export async function prepareMediaBatch(urls: string[], owner?: VendorMediaOwner): Promise<string[]> {
  return Promise.all(urls.map(url => prepareMediaForPostForMe(url, owner)))
}
