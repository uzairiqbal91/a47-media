/**
 * Shared image upload utility for AI image generation.
 * Used by both Seedream (post-download) and GPT Image 2 (post-base64-decode) paths.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export async function uploadImageToStorage(
  buffer: Buffer,
  contentType: string,
  storagePath: string,
  serviceClient: SupabaseClient,
  bucket: string,
): Promise<string> {
  const { error } = await serviceClient.storage
    .from(bucket)
    .upload(storagePath, buffer, { contentType, upsert: false })

  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`)
  }

  const { data: publicUrlData } = serviceClient.storage
    .from(bucket)
    .getPublicUrl(storagePath)

  return publicUrlData.publicUrl
}
