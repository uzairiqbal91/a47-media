import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Storage bucket for OAuth tokens (YouTube, TikTok, X, Facebook, Instagram, LinkedIn).
 * Path pattern: {publisher_id}/{platform}/token.json
 * Private bucket; only service role can read/write.
 */
export const OAUTH_TOKENS_BUCKET = "oauth_tokens"

/**
 * Download a person's OAuth token file. Only the private `oauth_tokens` bucket is ever read: the public `videos`
 * bucket, where tokens were once kept, is not a place a token may come from (ENG-2378). No file there means the
 * account is not connected, and this throws.
 */
export async function downloadTokenData(
  serviceClient: SupabaseClient,
  userId: string,
  platform: string
): Promise<Record<string, unknown>> {
  const { data, error } = await serviceClient.storage
    .from(OAUTH_TOKENS_BUCKET)
    .download(`${userId}/${platform}/token.json`)

  if (error || !data) {
    throw new Error(`Token download failed for ${platform}: ${error?.message ?? "not found"}`)
  }

  return JSON.parse(await data.text())
}
