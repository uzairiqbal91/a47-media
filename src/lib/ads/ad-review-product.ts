/**
 * ENG-2260 — the product photos the product match check compares the video against: the reference
 * images the video was made from (make_ad and start_video save the product photo as one).
 *
 * Only this publisher's own `ai_videos` storage is read, never a URL fetched from the web. A captioned
 * copy has no references of its own, so its source generation (`options.adCaptions.sourceGenerationId`,
 * one hop, same publisher) is read instead. Anything that goes wrong gives no photos, and the check is
 * then skipped: loading a photo never fails or delays the paid check for long.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import { productPhotoFits } from '@/lib/mcp/product-reference'
import { fullyDecodePath, ownedStoragePath } from '@/lib/storage/owned-storage-path'

const VIDEO_BUCKET = 'ai_videos'
/** Two angles at most. Each one is a few hundred tokens once shrunk. */
export const PRODUCT_PHOTOS_MAX = 2
const PHOTO_EDGE = 1024
const PHOTO_TIMEOUT_MS = 10_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** One photo as the model is given it. */
export interface ProductPhoto {
  base64: string
  mimeType: string
}

export interface LoadedProductPhotos {
  photos: ProductPhoto[]
  /** Their storage paths, for the trace (`AdCheckRunInput.productPhotos`). */
  paths: string[]
}

export const NO_PRODUCT_PHOTOS: LoadedProductPhotos = { photos: [], paths: [] }

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null)

/** This publisher's `ai_videos` object path for a public or signed storage URL, or null. */
export function ownedVideoBucketPath(publisherId: string, url: string, supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL): string | null {
  if (!supabaseUrl) return null
  let parsed: URL
  let expected: URL
  try {
    parsed = new URL(url)
    expected = new URL(supabaseUrl)
  } catch {
    return null
  }
  if (parsed.origin !== expected.origin || parsed.username || parsed.password) return null
  const decoded = fullyDecodePath(parsed.pathname)
  if (decoded == null) return null
  for (const prefix of [`/storage/v1/object/public/${VIDEO_BUCKET}/`, `/storage/v1/object/sign/${VIDEO_BUCKET}/`]) {
    if (decoded.startsWith(prefix)) return ownedStoragePath(publisherId, decoded.slice(prefix.length))
  }
  return null
}

/**
 * The product photo paths a generation's options name: `references` with the `reference_image` role
 * (Seedance, MiniMax), then `referenceImageUrls` (other models). A face scan, first frame, video, audio
 * or `asset://` reference is not a product photo.
 */
export function productPhotoPaths(publisherId: string, options: unknown, supabaseUrl?: string): string[] {
  const o = rec(options)
  if (!o) return []
  const urls: string[] = []
  for (const ref of Array.isArray(o.references) ? o.references : []) {
    const r = rec(ref)
    if (r?.role === 'reference_image' && (r.type == null || r.type === 'image') && typeof r.url === 'string') urls.push(r.url)
  }
  for (const url of Array.isArray(o.referenceImageUrls) ? o.referenceImageUrls : []) {
    if (typeof url === 'string') urls.push(url)
  }
  const paths = urls.flatMap((url) => {
    const path = ownedVideoBucketPath(publisherId, url, supabaseUrl)
    return path ? [path] : []
  })
  return [...new Set(paths)].slice(0, PRODUCT_PHOTOS_MAX)
}

/** The generation a captioned copy was burned from, or null. */
export function sourceGenerationIdOf(options: unknown): string | null {
  const id = rec(rec(options)?.adCaptions)?.sourceGenerationId
  return typeof id === 'string' && UUID.test(id) ? id : null
}

/** A generation's `options`, only when it is this publisher's. Null when missing or unreadable. */
export async function generationOptions(client: SupabaseClient, publisherId: string, id: string): Promise<unknown> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('options')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error || !data) return null
  return (data as { options?: unknown }).options ?? null
}

async function photoFrom(client: SupabaseClient, path: string): Promise<ProductPhoto | null> {
  const downloaded = await client.storage.from(VIDEO_BUCKET).download(path)
  if (downloaded.error || !downloaded.data) return null
  const bytes = new Uint8Array(await downloaded.data.arrayBuffer())
  if (!(await productPhotoFits(bytes))) return null
  const jpeg = await sharp(Buffer.from(bytes), { limitInputPixels: 8192 * 8192 })
    .rotate()
    .resize(PHOTO_EDGE, PHOTO_EDGE, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .jpeg({ quality: 85 })
    .toBuffer()
  return { base64: jpeg.toString('base64'), mimeType: 'image/jpeg' }
}

async function load(client: SupabaseClient, publisherId: string, generationId: string): Promise<LoadedProductPhotos> {
  const options = await generationOptions(client, publisherId, generationId)
  let paths = productPhotoPaths(publisherId, options)
  if (paths.length === 0) {
    const sourceId = sourceGenerationIdOf(options)
    if (sourceId && sourceId !== generationId) paths = productPhotoPaths(publisherId, await generationOptions(client, publisherId, sourceId))
  }
  const loaded: LoadedProductPhotos = { photos: [], paths: [] }
  for (const path of paths) {
    const photo = await photoFrom(client, path).catch(() => null)
    if (!photo) continue
    loaded.photos.push(photo)
    loaded.paths.push(path)
  }
  return loaded
}

/** The product photos for one of this publisher's generations. Never throws; none on any error or after 10 s. */
export async function loadProductPhotos(
  client: SupabaseClient,
  publisherId: string,
  generationId: string,
  timeoutMs: number = PHOTO_TIMEOUT_MS,
): Promise<LoadedProductPhotos> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<LoadedProductPhotos>((resolve) => {
    timer = setTimeout(() => resolve(NO_PRODUCT_PHOTOS), timeoutMs)
  })
  try {
    return await Promise.race([load(client, publisherId, generationId).catch(() => NO_PRODUCT_PHOTOS), timeout])
  } finally {
    clearTimeout(timer)
  }
}
