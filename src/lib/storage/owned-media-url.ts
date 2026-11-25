/**
 * ENG-2367 — whose stored file a media row names.
 *
 * A person can edit their own picture and video rows straight in the database (`image_url`,
 * `storage_path`, `video_url`, `options`), and the server reads, signs, copies and removes files with the
 * service key. So a path or address from a row is trusted only after the WHOLE of it is checked: a signed or
 * downloaded path is put in a URL, where `<me>/../<them>` and `<me>/%2e%2e/<them>` become `<them>`.
 */
import { mcImageObjectOf } from './mc-image-object'
import { ownedStoragePath, plainStoragePath } from './owned-storage-path'
import { parseSupabaseVideoUrl } from './parseSupabaseVideoUrl'

const VIDEO_BUCKET = 'ai_videos'
const IMAGE_BUCKET = 'ai-generated-images'

/** The path when it is this owner's file in a Studio bucket, else null. */
export function ownedMediaPath(ownerId: string, bucket: string, path: string | null | undefined): string | null {
  const own = ownedStoragePath(ownerId, path)
  if (own) return own
  // The retired UGC reels kept a product picture at `reel-products/<owner>/…`; old rows still name it.
  const legacy = bucket === IMAGE_BUCKET && path?.startsWith('reel-products/') ? path.slice('reel-products/'.length) : null
  const ownLegacy = legacy ? ownedStoragePath(ownerId, legacy) : null
  return ownLegacy ? `reel-products/${ownLegacy}` : null
}

/**
 * Whether `url` names one of our private files that is not this owner's: another person's Studio file, or a
 * Mission Control picture (a media row never names one). The same parsing as `studioUrlForVendorFetch`, which
 * signs what it names. Any other address (a provider's, a public bucket's, `asset://`) is not ours to sign.
 */
export function namesForeignObject(url: string | null | undefined, ownerId: string): boolean {
  if (!url) return false
  if (mcImageObjectOf(url)) return true
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (path === url || (bucket !== VIDEO_BUCKET && bucket !== IMAGE_BUCKET)) return false
  return ownedMediaPath(ownerId, bucket, path) === null
}

/** The first address in `value` (a row's `options`, at any depth) that names a file of somebody else, or null. */
export function foreignObjectIn(value: unknown, ownerId: string, depth = 0): string | null {
  if (typeof value === 'string') return namesForeignObject(value, ownerId) ? value : null
  if (!value || typeof value !== 'object' || depth > 8) return null
  for (const nested of Object.values(value)) {
    const found = foreignObjectIn(nested, ownerId, depth + 1)
    if (found) return found
  }
  return null
}

/** The buckets a content piece's pictures are stored in, other than the by-person one. */
const PIECE_PICTURE_BUCKETS = new Set(['A47', 'hero-images', 'figma_templates'])

/**
 * The checked path of a content piece's picture, when it may be read with the service key for its maker: in a
 * picture bucket, and in the by-person one only the maker's own folder. Else null. The piece's row is its
 * maker's to edit, so never, for example, the private bucket that holds connected accounts' tokens.
 */
export function piecePicturePath(makerId: string, bucket: string, path: string): string | null {
  if (PIECE_PICTURE_BUCKETS.has(bucket)) return plainStoragePath(path)
  return bucket === IMAGE_BUCKET ? ownedMediaPath(makerId, bucket, path) : null
}

/** Whether a content piece's link names a Studio file that is not its maker's (or the piece's own stitched video). */
export function isForeignPieceLink(url: string, makerId: string | null, outputId: string): boolean {
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (path === url || (bucket !== VIDEO_BUCKET && bucket !== IMAGE_BUCKET)) return false
  if (bucket === VIDEO_BUCKET && path === `agent-stitched/${outputId}.mp4`) return false
  return !makerId || ownedMediaPath(makerId, bucket, path) === null
}
