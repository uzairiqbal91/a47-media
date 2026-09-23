import type { SupabaseClient } from '@supabase/supabase-js'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'

export const AI_VIDEO_BUCKET = 'ai_videos'
export const VIDEO_SIGNED_TTL_SECONDS = 3600
export const IMAGE_SIGNED_TTL_SECONDS = 600

/** Set STUDIO_SIGNED_PLAYBACK=0 to keep stored public URLs (rollback). */
export function studioSignedPlaybackEnabled(user: { id: string; email?: string | null }): boolean {
  if (process.env.STUDIO_SIGNED_PLAYBACK === '0') return false
  return Boolean(user.id)
}

export function studioObjectPathFromPublicUrl(
  url: string | null | undefined,
  expectedBucket: string,
  ownerId: string,
): string | null {
  if (!url) return null
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (bucket !== expectedBucket) return null
  if (!path || path === url) return null
  const folder = path.split('/')[0]
  if (folder !== ownerId) return null
  return path
}

export function videoObjectPathForSign(row: {
  publisher_id: string
  storage_path?: string | null
  storage_provider?: string | null
  video_url?: string | null
}): string | null {
  if (row.storage_provider === 'tos') return null
  const stored = row.storage_path?.trim()
  if (stored && stored.split('/')[0] === row.publisher_id) return stored
  return studioObjectPathFromPublicUrl(row.video_url, AI_VIDEO_BUCKET, row.publisher_id)
}

export function imageObjectPathForSign(row: {
  publisher_id: string
  storage_path?: string | null
  image_url?: string | null
}): string | null {
  const stored = row.storage_path?.trim()
  if (stored && stored.split('/')[0] === row.publisher_id) return stored
  return studioObjectPathFromPublicUrl(row.image_url, AI_IMAGE_BUCKET, row.publisher_id)
}

export async function withStudioVideoPlayback<T extends {
  publisher_id: string
  storage_path?: string | null
  storage_provider?: string | null
  video_url?: string | null
}>(
  service: SupabaseClient,
  user: { id: string; email?: string | null },
  rows: T[],
): Promise<T[]> {
  if (!studioSignedPlaybackEnabled(user) || rows.length === 0) return rows
  const pathByIndex = rows.map((row) => videoObjectPathForSign(row))
  const signed = await signStudioObjectUrls(
    service,
    AI_VIDEO_BUCKET,
    pathByIndex.filter((path): path is string => Boolean(path)),
    VIDEO_SIGNED_TTL_SECONDS,
  )
  return rows.map((row, index) => {
    const path = pathByIndex[index]
    const signedUrl = path ? signed.get(path) : undefined
    return signedUrl ? { ...row, video_url: signedUrl } : row
  })
}

export async function withStudioImagePlayback<T extends {
  publisher_id: string
  storage_path?: string | null
  image_url?: string | null
}>(
  service: SupabaseClient,
  user: { id: string; email?: string | null },
  rows: T[],
): Promise<T[]> {
  if (!studioSignedPlaybackEnabled(user) || rows.length === 0) return rows
  const pathByIndex = rows.map((row) => imageObjectPathForSign(row))
  const signed = await signStudioObjectUrls(
    service,
    AI_IMAGE_BUCKET,
    pathByIndex.filter((path): path is string => Boolean(path)),
    IMAGE_SIGNED_TTL_SECONDS,
  )
  return rows.map((row, index) => {
    const path = pathByIndex[index]
    const signedUrl = path ? signed.get(path) : undefined
    return signedUrl ? { ...row, image_url: signedUrl } : row
  })
}

export function studioPublicObjectUrl(bucket: string, path: string): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')
  if (!base) throw new Error('NEXT_PUBLIC_SUPABASE_URL is not configured')
  return `${base}/storage/v1/object/public/${bucket}/${path}`
}

function isStudioBucket(bucket: string | null): bucket is typeof AI_VIDEO_BUCKET | typeof AI_IMAGE_BUCKET {
  return bucket === AI_VIDEO_BUCKET || bucket === AI_IMAGE_BUCKET
}

/** Persist this — never a `token=`. CDN / public / non-Studio URLs are unchanged. */
export function studioDurablePointer(url: string): string {
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (!isStudioBucket(bucket) || !path || path === url) return url
  try {
    const parsed = new URL(url)
    const isSigned = parsed.pathname.includes('/object/sign/') || parsed.searchParams.has('token')
    if (!isSigned) return url
  } catch {
    return url
  }
  return studioPublicObjectUrl(bucket, path)
}

export function studioDurableValue<T>(value: T): T {
  if (typeof value === 'string') return studioDurablePointer(value) as T
  if (Array.isArray(value)) return value.map((item) => studioDurableValue(item)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      out[key] = studioDurableValue(nested)
    }
    return out as T
  }
  return value
}

/**
 * Mint a 1h signed URL for a Studio object at vendor submit. Pass through CDN / other buckets.
 * Fail closed if the object is in a Studio bucket and signing fails.
 */
export async function studioUrlForVendorFetch(url: string): Promise<string> {
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (!isStudioBucket(bucket) || !path || path === url) return url
  if (process.env.STUDIO_SIGNED_PLAYBACK === '0') return studioPublicObjectUrl(bucket, path)
  const { createServiceClient } = await import('@/lib/supabase/service')
  return studioSignedResponseUrl(await createServiceClient(), bucket, path, VIDEO_SIGNED_TTL_SECONDS)
}

export async function studioUrlForVendorFetchOptional(url: string | undefined): Promise<string | undefined> {
  if (!url) return url
  return studioUrlForVendorFetch(url)
}

/** Signed URL for a new Studio HTTP response. Fail closed unless playback is rolled back. */
export async function studioSignedResponseUrl(
  service: SupabaseClient,
  bucket: string,
  path: string,
  ttlSeconds: number,
): Promise<string> {
  if (process.env.STUDIO_SIGNED_PLAYBACK === '0') return studioPublicObjectUrl(bucket, path)
  const signed = await signStudioObjectUrls(service, bucket, [path], ttlSeconds)
  const url = signed.get(path)
  if (!url) throw new Error(`Failed to sign ${bucket}/${path}`)
  return url
}

export async function signStudioObjectUrls(
  service: SupabaseClient,
  bucket: string,
  paths: string[],
  ttlSeconds: number,
): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))]
  const urlByPath = new Map<string, string>()
  if (unique.length === 0) return urlByPath
  const { data, error } = await service.storage.from(bucket).createSignedUrls(unique, ttlSeconds)
  if (error) {
    console.error('[studio-signed-playback] createSignedUrls failed', error.message)
    return urlByPath
  }
  for (const item of data ?? []) {
    if (item.path && item.signedUrl && !item.error) urlByPath.set(item.path, item.signedUrl)
  }
  return urlByPath
}
