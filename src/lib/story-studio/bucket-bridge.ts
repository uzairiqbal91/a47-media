import type { SupabaseClient } from '@supabase/supabase-js'

// Bucket bridge (plan B8): story images live in ai-generated-images/{uid}/,
// but the video pipeline's URL allowlists only accept
// ai_videos/{uid}/uploads/... — so approved keyframes and reference images
// are copied server-side before submission. Idempotent (upsert) so
// credit-free retries never die on the copy step; shared refs are deduped
// per episode (copied once, reused by every shot).

const SOURCE_BUCKET = 'ai-generated-images'
const DEST_BUCKET = 'ai_videos'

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
  if (!sourcePath.startsWith(`${userId}/`) || sourcePath.includes('..')) {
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

  const destPath = `${userId}/uploads/story/${episodeId}/${destName}`
  const { error: uploadError } = await serviceClient.storage
    .from(DEST_BUCKET)
    .upload(destPath, file, { upsert: true, contentType: file.type || 'image/png' })
  if (uploadError) {
    throw new BridgeError(`Failed to copy image: ${uploadError.message}`)
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  return `${supabaseUrl}/storage/v1/object/public/${DEST_BUCKET}/${destPath}`
}
