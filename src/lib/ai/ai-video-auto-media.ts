import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { z } from 'zod'
import { createAutoReferenceThumbnail } from '@/lib/ai/ai-image-auto-references'
import {
  MAX_VIDEO_ROUTER_THUMBNAIL_CHARS,
  autoVideoInputsSchema,
  type AutoVideoReference,
} from '@/lib/ai/ai-video-auto-contracts'
import type { AutoVideoRouterImage } from '@/lib/ai/ai-video-auto-router'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import {
  HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES,
  HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB,
  HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_PX,
  HAPPYHORSE_R2V_MIN_REFERENCE_IMAGE_PX,
} from '@/lib/ai/ai-video-models'

export { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'

/** Shared with the Seedance signed upload. A picture that uploads must pass Auto configure. */
export const AUTO_VIDEO_IMAGE_MAX_BYTES = 10 * 1024 * 1024

const LIMITS = {
  image: { maxBytes: AUTO_VIDEO_IMAGE_MAX_BYTES, mime: ['image/jpeg', 'image/png', 'image/webp'] },
  video: { maxBytes: 50 * 1024 * 1024, mime: ['video/mp4', 'video/quicktime'] },
  audio: { maxBytes: 15 * 1024 * 1024, mime: ['audio/mpeg', 'audio/wav', 'audio/x-wav'] },
} as const
const IMAGE_FORMATS = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' } as const
const VIDEO_PREFIX_BYTES = 64 * 1024
const DOWNLOAD_TIMEOUT_MS = 5_000
const MAX_THUMBNAIL_CHARS = 256_000
const MAX_IMAGE_PIXELS = 16_777_216
const thumbnailsSchema = z.array(z.object({
  referenceId: z.string().uuid(),
  dataUrl: z.string().max(MAX_THUMBNAIL_CHARS),
}).strict()).max(3)

type StorageClient = Pick<SupabaseClient, 'storage'>
type StorageBucket = ReturnType<StorageClient['storage']['from']>
type MediaFailure = {
  ok: false
  reason: 'invalid_references' | 'unsafe_reference' | 'metadata_failed' | 'invalid_metadata' |
    'download_failed' | 'invalid_video' | 'invalid_image' | 'invalid_thumbnail' | 'media_limit' | 'analysis_failed'
}
export type VerifiedAutoVideoReference = Omit<AutoVideoReference, 'durationSec' | 'width' | 'height'> & {
  storagePath: string
  mimeType: string
  sizeBytes: number
  /** Browser observations for routing only; not verified dimensions, duration, or billing inputs. */
  advisoryDurationSec?: number
  advisoryWidth?: number
  advisoryHeight?: number
}
type VerifiedUploads = { ok: true; references: VerifiedAutoVideoReference[] } | MediaFailure
type PreparedRouterMedia = { ok: true; references: VerifiedAutoVideoReference[]; media: AutoVideoRouterImage[] } | MediaFailure
type VerifiedHappyHorseImages = { ok: true } | MediaFailure

function parseReferences(references: unknown) {
  if (!Array.isArray(references) || references.length > 12 || references.some(ref =>
    ref && typeof ref.url === 'string' && ref.url.length > 4_096,
  )) return autoVideoInputsSchema.safeParse({})
  return autoVideoInputsSchema.safeParse({ prompt: '_', references })
}

/** The Storage SDK stream avoids buffering a whole video even if range requests are ignored. */
async function downloadBytes(bucket: StorageBucket, path: string, maxBytes: number, prefixOnly = false): Promise<Buffer> {
  const { data, error } = await bucket.download(path, {}, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    cache: 'no-store',
  }).asStream()
  if (error || !data) throw new Error('Storage download failed')
  const reader = data.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!prefixOnly && size + value.byteLength > maxBytes) throw new Error('Download exceeds limit')
      const take = Math.min(value.byteLength, maxBytes - size)
      chunks.push(Buffer.from(value.subarray(0, take)))
      size += take
      if (prefixOnly && size === maxBytes) break
    }
  } finally {
    try { await reader.cancel() } finally { reader.releaseLock() }
  }
  return Buffer.concat(chunks, size)
}

function hasVideoSignature(bytes: Buffer, mimeType: string): boolean {
  for (let offset = 0; offset + 8 <= bytes.length;) {
    let boxSize = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    let headerSize = 8
    if (boxSize === 1) {
      if (offset + 16 > bytes.length) return false
      const extendedSize = bytes.readBigUInt64BE(offset + 8)
      if (extendedSize > BigInt(bytes.length - offset)) return false
      boxSize = Number(extendedSize)
      headerSize = 16
    }
    if (boxSize < headerSize || boxSize > bytes.length - offset) return false
    if (type === 'ftyp') {
      if (boxSize < headerSize + 8 || (boxSize - headerSize) % 4 !== 0) return false
      const majorBrand = bytes.toString('latin1', offset + headerSize, offset + headerSize + 4)
      // An image container can also carry ftyp, so matching the box name alone is insufficient.
      return mimeType === 'video/quicktime'
        ? majorBrand === 'qt  '
        : /^(isom|iso[2-9]|mp4[12]|avc1|M4V |M4VH|M4VP|MSNV|dash)$/.test(majorBrand)
    }
    if (!['free', 'skip', 'wide'].includes(type)) return false
    offset += boxSize
  }
  return false
}

/** Verify the entire ownership list before contacting storage; never accept client MIME or size. */
export async function verifyAutoVideoUploads(
  supabase: StorageClient,
  userId: string,
  rawReferences: unknown,
): Promise<VerifiedUploads> {
  const parsed = parseReferences(rawReferences)
  if (!parsed.success) return { ok: false, reason: 'invalid_references' }
  const paths = parsed.data.references.map(ref => ownAiVideoStoragePath(ref.url, userId))
  if (paths.some(path => path === null)) return { ok: false, reason: 'unsafe_reference' }
  const bucket = supabase.storage.from('ai_videos')
  const references: VerifiedAutoVideoReference[] = []
  for (const [index, reference] of parsed.data.references.entries()) {
    const storagePath = paths[index]!
    let info
    try { info = await bucket.info(storagePath) } catch { return { ok: false, reason: 'metadata_failed' } }
    if (info.error || !info.data) return { ok: false, reason: 'metadata_failed' }
    const object = info.data
    const sizeBytes: unknown = object.size ?? object.metadata?.size
    const mimeType: unknown = object.contentType ?? object.metadata?.mimetype
    const limits = LIMITS[reference.type]
    if (object.name !== storagePath || object.bucketId !== 'ai_videos' ||
      typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > limits.maxBytes ||
      typeof mimeType !== 'string' || !(limits.mime as readonly string[]).includes(mimeType)) {
      return { ok: false, reason: 'invalid_metadata' }
    }
    const { durationSec, width, height, ...identity } = reference
    references.push({ ...identity, storagePath, mimeType, sizeBytes,
      ...(durationSec !== undefined && { advisoryDurationSec: durationSec }),
      ...(width !== undefined && { advisoryWidth: width }),
      ...(height !== undefined && { advisoryHeight: height }),
    })
  }
  for (const reference of references) {
    if (reference.type !== 'video') continue
    let prefix: Buffer
    try {
      prefix = await downloadBytes(bucket, reference.storagePath, Math.min(reference.sizeBytes, VIDEO_PREFIX_BYTES), true)
    } catch { return { ok: false, reason: 'download_failed' } }
    if (prefix.length < Math.min(reference.sizeBytes, VIDEO_PREFIX_BYTES) || !hasVideoSignature(prefix, reference.mimeType)) {
      return { ok: false, reason: 'invalid_video' }
    }
  }
  return { ok: true, references }
}

async function validateImage(
  bytes: Buffer,
  mime: string,
  thumbnail = false,
  bounds?: { minPx: number; maxPx: number },
): Promise<boolean> {
  const limitInputPixels = bounds ? bounds.maxPx * bounds.maxPx : MAX_IMAGE_PIXELS
  const image = sharp(bytes, { limitInputPixels })
  const metadata = await image.metadata()
  const valid = metadata.format === IMAGE_FORMATS[mime as keyof typeof IMAGE_FORMATS] &&
    !!metadata.width && !!metadata.height && (metadata.pages ?? 1) === 1 &&
    (!bounds || (metadata.width >= bounds.minPx && metadata.height >= bounds.minPx &&
      metadata.width <= bounds.maxPx && metadata.height <= bounds.maxPx)) &&
    (!thumbnail || (metadata.width <= 512 && metadata.height <= 512))
  if (!valid) return false
  // Decode the pixels too: a valid header alone cannot authorize an analysis fallback.
  await image.stats()
  return true
}

/** Verify HappyHorse's stored image contract; signed-upload request claims are never authority. */
export async function verifyHappyHorseR2VImages(
  supabase: StorageClient,
  userId: string,
  rawMedia: unknown,
): Promise<VerifiedHappyHorseImages> {
  if (!Array.isArray(rawMedia) || rawMedia.length < 1
    || rawMedia.length > HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES) {
    return { ok: false, reason: 'invalid_references' }
  }
  const media = rawMedia as Array<Record<string, unknown>>
  if (media.some(item => !item || typeof item !== 'object' || Array.isArray(item)
    || (item.type !== 'image' && item.type !== 'reference_image')
    || typeof item.url !== 'string' || item.url.length > 4_096)) {
    return { ok: false, reason: 'invalid_references' }
  }
  const paths = media.map(item => ownAiVideoStoragePath(item.url as string, userId))
  if (paths.some(path => path === null)) return { ok: false, reason: 'unsafe_reference' }

  const bucket = supabase.storage.from('ai_videos')
  const maxBytes = HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB * 1024 * 1024
  const verifiedPaths = new Set<string>()
  for (const path of paths as string[]) {
    if (verifiedPaths.has(path)) continue
    let info
    try { info = await bucket.info(path) } catch { return { ok: false, reason: 'metadata_failed' } }
    if (info.error || !info.data) return { ok: false, reason: 'metadata_failed' }
    const object = info.data
    const sizeBytes: unknown = object.size ?? object.metadata?.size
    const mimeType: unknown = object.contentType ?? object.metadata?.mimetype
    if (object.name !== path || object.bucketId !== 'ai_videos'
      || typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes)
      || sizeBytes <= 0 || sizeBytes > maxBytes
      || typeof mimeType !== 'string' || !(LIMITS.image.mime as readonly string[]).includes(mimeType)) {
      return { ok: false, reason: 'invalid_metadata' }
    }
    let bytes: Buffer
    try { bytes = await downloadBytes(bucket, path, maxBytes) }
    catch { return { ok: false, reason: 'download_failed' } }
    try {
      if (bytes.length !== sizeBytes || !await validateImage(bytes, mimeType, false, {
        minPx: HAPPYHORSE_R2V_MIN_REFERENCE_IMAGE_PX,
        maxPx: HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_PX,
      })) {
        return { ok: false, reason: 'invalid_image' }
      }
    } catch { return { ok: false, reason: 'invalid_image' } }
    verifiedPaths.add(path)
  }
  return { ok: true }
}

/**
 * Only the thumbnail's reference ID is verified as video-bound. Its client-supplied pixels
 * are decoded and reencoded as recommendation context, not proof of the video's contents.
 */
export async function prepareAutoVideoRouterMedia(
  supabase: StorageClient,
  userId: string,
  rawReferences: unknown,
  rawThumbnails: unknown = [],
): Promise<PreparedRouterMedia> {
  const parsed = parseReferences(rawReferences)
  if (!parsed.success) return { ok: false, reason: 'invalid_references' }
  if (!Array.isArray(rawThumbnails) || rawThumbnails.length > 3) return { ok: false, reason: 'invalid_thumbnail' }
  const thumbnails = thumbnailsSchema.safeParse(rawThumbnails)
  if (!thumbnails.success) return { ok: false, reason: 'invalid_thumbnail' }
  if (thumbnails.data.reduce((total, thumbnail) => total + thumbnail.dataUrl.length, 0) > MAX_VIDEO_ROUTER_THUMBNAIL_CHARS) {
    return { ok: false, reason: 'media_limit' }
  }
  const thumbnailReferences = new Set<string>()
  for (const thumbnail of thumbnails.data) {
    if (thumbnailReferences.has(thumbnail.referenceId) || !parsed.data.references.some(ref => ref.id === thumbnail.referenceId && ref.type === 'video')) {
      return { ok: false, reason: 'invalid_thumbnail' }
    }
    thumbnailReferences.add(thumbnail.referenceId)
  }
  const verified = await verifyAutoVideoUploads(supabase, userId, parsed.data.references)
  if (!verified.ok) return verified

  const verifiedImages = new Map<string, Buffer>()
  for (const thumbnail of thumbnails.data) {
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(thumbnail.dataUrl)
    if (!match) return { ok: false, reason: 'invalid_thumbnail' }
    const bytes = Buffer.from(match[2], 'base64')
    if (bytes.toString('base64') !== match[2]) return { ok: false, reason: 'invalid_thumbnail' }
    try {
      if (!await validateImage(bytes, match[1], true)) return { ok: false, reason: 'invalid_thumbnail' }
      verifiedImages.set(thumbnail.referenceId, bytes)
    } catch { return { ok: false, reason: 'invalid_thumbnail' } }
  }
  const bucket = supabase.storage.from('ai_videos')
  for (const reference of verified.references) {
    if (reference.type === 'image') {
      let bytes: Buffer
      try { bytes = await downloadBytes(bucket, reference.storagePath, LIMITS.image.maxBytes) }
      catch { return { ok: false, reason: 'download_failed' } }
      try {
        if (bytes.length !== reference.sizeBytes || !await validateImage(bytes, reference.mimeType)) return { ok: false, reason: 'invalid_image' }
        verifiedImages.set(reference.id, bytes)
      } catch { return { ok: false, reason: 'invalid_image' } }
    }
  }

  const media: AutoVideoRouterImage[] = []
  let totalChars = 0
  // Only this phase can fail as analysis: all objects, signatures, and image pixels passed validation.
  for (const reference of verified.references) {
    const bytes = verifiedImages.get(reference.id)
    if (!bytes) continue
    let thumbnail: Buffer
    try { thumbnail = await createAutoReferenceThumbnail(bytes) }
    catch { return { ok: false, reason: 'analysis_failed' } }
    const base64 = thumbnail.toString('base64')
    totalChars += base64.length
    if (base64.length > MAX_THUMBNAIL_CHARS || totalChars > MAX_VIDEO_ROUTER_THUMBNAIL_CHARS) return { ok: false, reason: 'media_limit' }
    media.push({ base64, mimeType: 'image/jpeg' })
  }
  return { ok: true, references: verified.references, media }
}
