import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Storage bucket for OAuth tokens (YouTube, TikTok, X, Facebook, Instagram, LinkedIn).
 * Path pattern: {publisher_id}/{platform}/token.json
 * Private bucket; only service role can read/write.
 */
export const OAUTH_TOKENS_BUCKET = "oauth_tokens"

/** Legacy bucket where tokens were stored before the oauth_tokens migration. */
const LEGACY_TOKENS_BUCKET = "videos"

/**
 * Download an OAuth token file with dual-read fallback.
 *
 * Tries the new `oauth_tokens` bucket first. If not found, falls back to the
 * legacy `videos` bucket so existing connections keep working during migration.
 * New writes always go to `oauth_tokens`.
 */
export async function downloadTokenData(
  serviceClient: SupabaseClient,
  userId: string,
  platform: string
): Promise<Record<string, unknown>> {
  const path = `${userId}/${platform}/token.json`

  // Try new bucket first
  const { data, error } = await serviceClient.storage
    .from(OAUTH_TOKENS_BUCKET)
    .download(path)

  if (!error && data) {
    return JSON.parse(await data.text())
  }

  // Fallback to legacy bucket for pre-migration tokens
  const { data: legacyData, error: legacyError } = await serviceClient.storage
    .from(LEGACY_TOKENS_BUCKET)
    .download(path)

  if (legacyError || !legacyData) {
    throw new Error(`Token download failed for ${platform}: ${error?.message ?? legacyError?.message ?? "not found"}`)
  }

  return JSON.parse(await legacyData.text())
}
