import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'

/** Private buckets. Home signs a short-lived URL. The browser never gets the source clip. */
export const SHOWCASE_VIDEO_BUCKET = 'ai_videos'
export const SHOWCASE_POSTER_BUCKET = 'ai-generated-images'
export const SHOWCASE_STORAGE_OWNER = 'showcase'

const SHOWCASE_BUCKETS = new Set([SHOWCASE_VIDEO_BUCKET, SHOWCASE_POSTER_BUCKET])

export function showcaseStorageTarget(url: string | null | undefined): { bucket: string; path: string } | null {
  if (!url || !url.startsWith('https://')) return null
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (!SHOWCASE_BUCKETS.has(bucket) || !path || path === url || path.includes('..')) return null
  return { bucket, path }
}

export type ShowcaseVideoCodec = 'h264' | 'hevc' | 'unknown'

const H264_BRANDS = new Set(['avc1', 'avc3'])
const HEVC_BRANDS = new Set(['hvc1', 'hev1'])

/** Read the MP4 `ftyp` brands. `avc1` is the H.264 copy browsers can play. */
export function showcaseVideoCodecFromHeader(bytes: Uint8Array): ShowcaseVideoCodec {
  const buffer = Buffer.from(bytes)
  const brands: string[] = []
  let offset = 0
  while (offset + 8 <= buffer.length) {
    let size = buffer.readUInt32BE(offset)
    const type = buffer.toString('latin1', offset + 4, offset + 8)
    let header = 8
    if (size === 1) {
      if (offset + 16 > buffer.length) break
      size = Number(buffer.readBigUInt64BE(offset + 8))
      header = 16
    }
    if (size < header) break
    const boxEnd = offset + size
    const readableEnd = Math.min(boxEnd, buffer.length)
    if (type === 'ftyp') {
      const majorStart = offset + header
      if (majorStart + 4 <= readableEnd) brands.push(buffer.toString('latin1', majorStart, majorStart + 4))
      for (let index = majorStart + 8; index + 4 <= readableEnd; index += 4) {
        brands.push(buffer.toString('latin1', index, index + 4))
      }
      break
    }
    if (boxEnd > buffer.length || !['free', 'skip', 'wide'].includes(type)) break
    offset = boxEnd
  }
  const h264 = brands.some((brand) => H264_BRANDS.has(brand))
  const hevc = brands.some((brand) => HEVC_BRANDS.has(brand))
  if (h264 && !hevc) return 'h264'
  if (hevc && !h264) return 'hevc'
  return 'unknown'
}

function codecRank(codec: ShowcaseVideoCodec): number {
  switch (codec) {
    case 'h264':
      return 0
    case 'unknown':
      return 1
    case 'hevc':
      return 2
    default: {
      const neverCodec: never = codec
      return neverCodec
    }
  }
}

/**
 * Home playback order. An H.264 copy wins over an HEVC original stored beside it.
 * Two files of the same kind keep the order they were given (final cut, then our copy).
 */
export function preferredShowcaseVideoUrl(
  candidates: readonly { url: string; codec: ShowcaseVideoCodec }[],
): string | null {
  let best: { url: string; codec: ShowcaseVideoCodec } | null = null
  let bestRank = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    if (!candidate.url) continue
    const rank = codecRank(candidate.codec)
    if (rank < bestRank) {
      best = candidate
      bestRank = rank
    }
  }
  return best?.url ?? null
}

/** Our files only, final cut first. A source-community URL is not a customer playback target. */
export function ownedShowcaseVideoCandidates(row: {
  final_video_url?: string | null
  owned_video_url?: string | null
}): string[] {
  const seen = new Set<string>()
  const urls: string[] = []
  for (const candidate of [row.final_video_url, row.owned_video_url]) {
    if (!candidate || seen.has(candidate)) continue
    if (showcaseStorageTarget(candidate)?.bucket !== SHOWCASE_VIDEO_BUCKET) continue
    seen.add(candidate)
    urls.push(candidate)
  }
  return urls
}

export function ownedShowcaseVideoUrl(row: {
  final_video_url?: string | null
  owned_video_url?: string | null
}): string | null {
  return ownedShowcaseVideoCandidates(row)[0] ?? null
}

const SHOWCASE_IMAGE_EXT = /\.(?:jpe?g|png|webp|gif|avif)$/i

/** A still we stored, including a JPEG written into the private video bucket. */
export function ownedShowcasePosterUrl(url: string | null | undefined): string | null {
  const target = showcaseStorageTarget(url)
  if (!target || !SHOWCASE_IMAGE_EXT.test(target.path)) return null
  return url ?? null
}

/**
 * Home poster. Prefer the signed still. A private storage URL that did not sign
 * is omitted so the card can show a frame instead of a blocked public object.
 */
export function customerShowcasePoster(stored: string | null | undefined, signed: string | null): string {
  if (signed) return signed
  if (showcaseStorageTarget(stored)) return ''
  return stored ?? ''
}
