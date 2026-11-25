import type { SupabaseClient } from '@supabase/supabase-js'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { imageThumbnailPath } from './image-thumbnail-path'
import { mcImageLinksDisabled, mcImageObjectOf } from './mc-image-object'
import { durableDisplayLinks, projectOrigin, setOwn } from './durable-display-links'
import { ownedStoragePath } from './owned-storage-path'
import { ownedMediaPath } from './owned-media-url'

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
  // ENG-2367: the whole path, not only its first folder.
  return ownedStoragePath(ownerId, path) ? path : null
}

export function videoObjectPathForSign(row: {
  publisher_id: string
  storage_path?: string | null
  storage_provider?: string | null
  video_url?: string | null
}): string | null {
  if (row.storage_provider === 'tos') return null
  const stored = row.storage_path?.trim()
  if (stored) return ownedStoragePath(row.publisher_id, stored)
  const fromUrl = studioObjectPathFromPublicUrl(row.video_url, AI_VIDEO_BUCKET, row.publisher_id)
  return fromUrl ? ownedStoragePath(row.publisher_id, fromUrl) : null
}

export function imageObjectPathForSign(row: {
  publisher_id: string
  storage_path?: string | null
  image_url?: string | null
}): string | null {
  const stored = row.storage_path?.trim()
  if (stored && ownedStoragePath(row.publisher_id, stored)) return stored
  return studioObjectPathFromPublicUrl(row.image_url, AI_IMAGE_BUCKET, row.publisher_id)
}

/** Only files of the row's owner: `options` is theirs to edit, and everything returned here is signed for them. */
function extractOptionStoragePaths(options: unknown, ownerId: string): { bucket: string; path: string }[] {
  if (!options || typeof options !== 'object') return []
  const opts = options as Record<string, unknown>
  const urls: string[] = []
  if (typeof opts.videoUrl === 'string') urls.push(opts.videoUrl)
  if (typeof opts.sourceVideoUrl === 'string') urls.push(opts.sourceVideoUrl)
  if (typeof opts.inputVideoUrl === 'string') urls.push(opts.inputVideoUrl)
  if (typeof opts.source_video_url === 'string') urls.push(opts.source_video_url)
  if (typeof opts.input_video_url === 'string') urls.push(opts.input_video_url)
  if (typeof opts.editVideoUrl === 'string') urls.push(opts.editVideoUrl)
  if (typeof opts.motionVideoUrl === 'string') urls.push(opts.motionVideoUrl)
  if (typeof opts.motionImageUrl === 'string') urls.push(opts.motionImageUrl)
  if (typeof opts.firstFrameUrl === 'string') urls.push(opts.firstFrameUrl)
  if (typeof opts.lastFrameUrl === 'string') urls.push(opts.lastFrameUrl)
  if (typeof opts.imageUrl === 'string') urls.push(opts.imageUrl)
  if (typeof opts.inputImageUrl === 'string') urls.push(opts.inputImageUrl)
  if (typeof opts.referenceImageUrl === 'string') urls.push(opts.referenceImageUrl)
  if (typeof opts.reference_image_url === 'string') urls.push(opts.reference_image_url)
  if (typeof opts.imgUrl === 'string') urls.push(opts.imgUrl)
  if (typeof opts.img_url === 'string') urls.push(opts.img_url)
  if (Array.isArray(opts.imageUrls)) {
    for (const u of opts.imageUrls) if (typeof u === 'string') urls.push(u)
  }
  if (Array.isArray(opts.referenceImageUrls)) {
    for (const u of opts.referenceImageUrls) if (typeof u === 'string') urls.push(u)
  }
  if (Array.isArray(opts.references)) {
    for (const r of opts.references) {
      if (r && typeof r === 'object') {
        const u = (r as Record<string, unknown>).url
        if (typeof u === 'string') urls.push(u)
      }
    }
  }

  const items: { bucket: string; path: string }[] = []
  for (const url of urls) {
    if (url.includes('/storage/v1/object/sign/')) continue
    const { bucket, path } = parseSupabaseVideoUrl(url)
    if (path && path !== url && (bucket === AI_VIDEO_BUCKET || bucket === AI_IMAGE_BUCKET) && ownedMediaPath(ownerId, bucket, path)) {
      items.push({ bucket, path })
    }
  }
  return items
}

function replaceOptionStorageUrls(options: unknown, signedUrls: Map<string, string>): unknown {
  if (!options || typeof options !== 'object') return options
  const opts = { ...(options as Record<string, unknown>) }
  const swap = (url: unknown): unknown => {
    if (typeof url !== 'string') return url
    const { path } = parseSupabaseVideoUrl(url)
    return signedUrls.get(path) ?? url
  }

  if (typeof opts.videoUrl === 'string') opts.videoUrl = swap(opts.videoUrl)
  if (typeof opts.sourceVideoUrl === 'string') opts.sourceVideoUrl = swap(opts.sourceVideoUrl)
  if (typeof opts.inputVideoUrl === 'string') opts.inputVideoUrl = swap(opts.inputVideoUrl)
  if (typeof opts.source_video_url === 'string') opts.source_video_url = swap(opts.source_video_url)
  if (typeof opts.input_video_url === 'string') opts.input_video_url = swap(opts.input_video_url)
  if (typeof opts.editVideoUrl === 'string') opts.editVideoUrl = swap(opts.editVideoUrl)
  if (typeof opts.motionVideoUrl === 'string') opts.motionVideoUrl = swap(opts.motionVideoUrl)
  if (typeof opts.motionImageUrl === 'string') opts.motionImageUrl = swap(opts.motionImageUrl)
  if (typeof opts.firstFrameUrl === 'string') opts.firstFrameUrl = swap(opts.firstFrameUrl)
  if (typeof opts.lastFrameUrl === 'string') opts.lastFrameUrl = swap(opts.lastFrameUrl)
  if (typeof opts.imageUrl === 'string') opts.imageUrl = swap(opts.imageUrl)
  if (typeof opts.inputImageUrl === 'string') opts.inputImageUrl = swap(opts.inputImageUrl)
  if (typeof opts.referenceImageUrl === 'string') opts.referenceImageUrl = swap(opts.referenceImageUrl)
  if (typeof opts.reference_image_url === 'string') opts.reference_image_url = swap(opts.reference_image_url)
  if (typeof opts.imgUrl === 'string') opts.imgUrl = swap(opts.imgUrl)
  if (typeof opts.img_url === 'string') opts.img_url = swap(opts.img_url)
  if (Array.isArray(opts.imageUrls)) opts.imageUrls = opts.imageUrls.map(swap)
  if (Array.isArray(opts.referenceImageUrls)) opts.referenceImageUrls = opts.referenceImageUrls.map(swap)
  if (Array.isArray(opts.references)) {
    opts.references = opts.references.map((r) => {
      if (!r || typeof r !== 'object') return r
      const rec = { ...(r as Record<string, unknown>) }
      if (typeof rec.url === 'string') rec.url = swap(rec.url)
      return rec
    })
  }
  return opts
}

export async function withStudioVideoPlayback<T extends {
  publisher_id: string
  storage_path?: string | null
  storage_provider?: string | null
  video_url?: string | null
  options?: unknown
}>(
  service: SupabaseClient,
  user: { id: string; email?: string | null },
  rows: T[],
): Promise<T[]> {
  if (!studioSignedPlaybackEnabled(user) || rows.length === 0) return rows
  const pathByIndex = rows.map((row) => videoObjectPathForSign(row))
  const optionItems = rows.flatMap((row) => extractOptionStoragePaths(row.options, row.publisher_id))

  const videoPaths = [
    ...pathByIndex.filter((path): path is string => Boolean(path)),
    ...optionItems.filter((i) => i.bucket === AI_VIDEO_BUCKET).map((i) => i.path),
  ]
  const imagePaths = optionItems.filter((i) => i.bucket === AI_IMAGE_BUCKET).map((i) => i.path)

  const [signedVideos, signedImages] = await Promise.all([
    signStudioObjectUrls(service, AI_VIDEO_BUCKET, videoPaths, VIDEO_SIGNED_TTL_SECONDS),
    imagePaths.length > 0
      ? signStudioObjectUrls(service, AI_IMAGE_BUCKET, imagePaths, VIDEO_SIGNED_TTL_SECONDS)
      : Promise.resolve(new Map<string, string>()),
  ])

  const allSigned = new Map<string, string>([...signedVideos, ...signedImages])

  return rows.map((row, index) => {
    const path = pathByIndex[index]
    const signedUrl = path ? signedVideos.get(path) : undefined
    const signedOptions = row.options ? replaceOptionStorageUrls(row.options, allSigned) : row.options
    return {
      ...row,
      ...(signedUrl ? { video_url: signedUrl } : {}),
      ...(signedOptions ? { options: signedOptions } : {}),
    }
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
  const pathByIndex = rows.map((row) => row.publisher_id === user.id ? imageObjectPathForSign(row) : null)
  const thumbnailByIndex = pathByIndex.map(imageThumbnailPath)
  const signed = await signStudioObjectUrls(
    service,
    AI_IMAGE_BUCKET,
    [...pathByIndex, ...thumbnailByIndex].filter((path): path is string => Boolean(path)),
    IMAGE_SIGNED_TTL_SECONDS,
  )
  return rows.map((row, index) => {
    const path = pathByIndex[index]
    const signedUrl = path ? signed.get(path) : undefined
    const thumbnailPath = thumbnailByIndex[index]
    return { ...row, ...(signedUrl ? { image_url: signedUrl } : {}), thumbnail_url: thumbnailPath ? signed.get(thumbnailPath) ?? null : null }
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

function isSignedLink(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.pathname.includes('/object/sign/') || parsed.searchParams.has('token')
  } catch {
    return false
  }
}

/**
 * Persist this — never a `token=`. CDN / public / non-Studio URLs are unchanged.
 *
 * ENG-588 step 4 — a signed Mission Control picture (`A47`, `hero-images`) of this project goes back
 * to its stored public pointer too, so no save path that already strips Studio links (Power Studio
 * graph state, Studio options and references) can keep a short-lived MC signature.
 */
export function studioDurablePointer(url: string): string {
  const mcObject = mcImageObjectOf(url)
  if (mcObject) {
    const origin = projectOrigin()
    return origin && isSignedLink(url) ? `${origin}/storage/v1/object/public/${mcObject.bucket}/${mcObject.path}` : url
  }
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (!isStudioBucket(bucket) || !path || path === url) return url
  if (!isSignedLink(url)) return url
  return studioPublicObjectUrl(bucket, path)
}

/** Every string: a whole signed link becomes its pointer, and a signed MC link inside text is unsigned too. */
export function studioDurableValue<T>(value: T): T {
  if (typeof value === 'string') return durableDisplayLinks(studioDurablePointer(value)) as T
  if (Array.isArray(value)) return value.map((item) => studioDurableValue(item)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      setOwn(out, key, studioDurableValue(nested))
    }
    return out as T
  }
  return value
}

/**
 * Mint a 1h signed URL for a Studio object at vendor submit. Pass through CDN / other buckets.
 * Fail closed if the object is in a Studio bucket and signing fails.
 *
 * ENG-588 step 1b — Mission Control's `A47` / `hero-images` objects on this project's own host are
 * signed the same way (a signed link also opens while those buckets are still public), and fail
 * closed the same way: a vendor never gets a stored public link that dies at the flip. Not run-scoped:
 * each caller keeps its own ownership check on the link (or takes it from its own stored row).
 * `MC_IMAGE_SIGNED_LINKS=0` hands those back unchanged, as before.
 */
export async function studioUrlForVendorFetch(url: string): Promise<string> {
  const mcObject = mcImageObjectOf(url)
  if (mcObject) {
    if (mcImageLinksDisabled()) return url
    return mcImageUrlForVendorFetch(mcObject.bucket, mcObject.path)
  }
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (!isStudioBucket(bucket) || !path || path === url) return url
  if (process.env.STUDIO_SIGNED_PLAYBACK === '0') return studioPublicObjectUrl(bucket, path)
  const { createServiceClient } = await import('@/lib/supabase/service')
  return studioSignedResponseUrl(await createServiceClient(), bucket, path, VIDEO_SIGNED_TTL_SECONDS)
}

/**
 * ENG-588 — a Mission Control picture could not be signed for a vendor, so nothing was sent.
 * `missing`: storage says the object is not there, which no retry fixes (a caller holding a
 * reservation should release it). Otherwise the failure may pass on a retry.
 */
export class VendorLinkSigningError extends Error {
  constructor(message: string, readonly missing: boolean) {
    super(message)
    this.name = 'VendorLinkSigningError'
  }
}

/** Storage's per-object answer for a path that is not there ("Either the object does not exist…", "Object not found"). */
const OBJECT_MISSING = /does not exist|not found/i

async function mcImageUrlForVendorFetch(bucket: string, path: string): Promise<string> {
  const failed = (missing: boolean) => new VendorLinkSigningError(`Failed to sign ${bucket} picture for the vendor${missing ? ': it is not in storage' : ''}`, missing)
  let item: { error: string | null; path: string | null; signedUrl: string } | undefined
  try {
    const { createServiceClient } = await import('@/lib/supabase/service')
    const service = await createServiceClient()
    const { data, error } = await service.storage.from(bucket).createSignedUrls([path], VIDEO_SIGNED_TTL_SECONDS)
    if (error) {
      console.error('[studio-signed-playback] createSignedUrls failed', error.message)
      throw failed(false)
    }
    item = data?.find((entry) => entry.path === path) ?? data?.[0]
  } catch (error) {
    if (error instanceof VendorLinkSigningError) throw error
    throw failed(false)
  }
  if (item?.signedUrl && !item.error) return item.signedUrl
  throw failed(typeof item?.error === 'string' && OBJECT_MISSING.test(item.error))
}

export async function studioUrlForVendorFetchOptional(url: string | undefined): Promise<string | undefined> {
  if (!url) return url
  return studioUrlForVendorFetch(url)
}

/**
 * Signed life of a video file from get_generation_link and get_video_job_link.
 * One hour dies before the next chat session. Seven days covers that paste.
 * Every other caller keeps VIDEO_SIGNED_TTL_SECONDS.
 */
export const MCP_VIDEO_LINK_TTL_SECONDS = 7 * 24 * 60 * 60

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
