import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

// Bucket bridge (plan B8): story images live in ai-generated-images/{uid}/,
// but the video pipeline's URL allowlists only accept
// ai_videos/{uid}/uploads/... — so approved keyframes and reference images
// are copied server-side before submission. Idempotent (upsert) so
// credit-free retries never die on the copy step; shared refs are deduped
// per episode (copied once, reused by every shot).
//
// The copy ALSO downscales + JPEG-compresses. Source keyframes/refs are 2.5K
// PNGs (4–7MB each) and one R2V render ships up to 5 of them (~20MB). DashScope
// (cross-region) intermittently FAILED to download that payload mid-generation
// → "Field required: input.media" (InvalidParameter). For 720p output a 1280px
// JPEG carries the full conditioning signal at ~5–15× smaller size, making the
// provider-side download fast and reliable.

const SOURCE_BUCKET = 'ai-generated-images'
const DEST_BUCKET = 'ai_videos'
const BRIDGE_MAX_DIM = 1280
const BRIDGE_JPEG_QUALITY = 82
// Only fall back to shipping the RAW source when it's already provider-safe-small.
// A 4MB+ raw PNG reference makes DashScope reject the whole render with a cryptic
// InvalidParameter — the exact failure this bridge exists to prevent.
const MAX_RAW_FALLBACK_BYTES = 1_500_000

export class BridgeError extends Error {}

/** Copy one object from the image bucket into the video-uploads path. Returns the public URL. */
export async function bridgeImage(
  serviceClient: SupabaseClient,
  userId: string,
  sourcePath: string, // path within ai-generated-images; MUST be user-scoped
  destName: string,   // filename within ai_videos/{uid}/uploads/story/{episodeId}/
  episodeId: string
): Promise<string> {
  // never trust stored paths in a service-role path: re-assert user scoping
  if (!ownedStoragePath(userId, sourcePath)) {
    throw new BridgeError('Invalid source path')
  }
  if (!/^[a-z0-9-]+\.(png|jpg|jpeg)$/i.test(destName) || !/^[0-9a-f-]{36}$/i.test(episodeId)) {
    throw new BridgeError('Invalid destination')
  }

  const { data: file, error: downloadError } = await serviceClient.storage
    .from(SOURCE_BUCKET)
    .download(sourcePath)
  if (downloadError || !file) {
    throw new BridgeError(`Failed to read source image: ${downloadError?.message ?? 'not found'}`)
  }

  // Downscale + JPEG-compress for a small, download-reliable reference. sharp can
  // throw TRANSIENTLY under concurrent-render memory pressure on large (4MB+) source
  // PNGs (it processes them fine in isolation), so RETRY before giving up. A
  // reference must NEVER ship as a large raw image — DashScope rejects oversized
  // references with a cryptic InvalidParameter — so only fall back to the original
  // bytes when they're already small; otherwise fail clearly so a retry can succeed.
  const original = Buffer.from(await file.arrayBuffer())
  let body: Buffer | null = null
  for (let attempt = 0; attempt < 3 && !body; attempt++) {
    try {
      body = await sharp(original, { failOn: 'none', limitInputPixels: false })
        .resize(BRIDGE_MAX_DIM, BRIDGE_MAX_DIM, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: BRIDGE_JPEG_QUALITY })
        .toBuffer()
    } catch (e) {
      console.error(`[story-studio] bridge downscale attempt ${attempt + 1}/3 failed:`, e)
    }
  }
  let contentType = 'image/jpeg'
  if (!body) {
    if (original.length <= MAX_RAW_FALLBACK_BYTES) {
      body = original // small enough to ship as-is
      contentType = file.type || 'image/png'
    } else {
      throw new BridgeError('Could not prepare a reference image for rendering — please retry')
    }
  }

  const destPath = `${userId}/uploads/story/${episodeId}/${destName}`
  const { error: uploadError } = await serviceClient.storage
    .from(DEST_BUCKET)
    .upload(destPath, body, { upsert: true, contentType })
  if (uploadError) {
    throw new BridgeError(`Failed to copy image: ${uploadError.message}`)
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  return `${supabaseUrl}/storage/v1/object/public/${DEST_BUCKET}/${destPath}`
}
