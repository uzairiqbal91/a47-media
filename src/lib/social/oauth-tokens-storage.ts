import type { SupabaseClient } from "@supabase/supabase-js"
import { postingPlatformLabel } from "./post-helpers"

/**
 * Storage bucket for OAuth tokens (YouTube, TikTok, X, Facebook, Instagram, LinkedIn).
 * Path pattern: {publisher_id}/{platform}/token.json
 * Private bucket; only service role can read/write.
 */
export const OAUTH_TOKENS_BUCKET = "oauth_tokens"

/**
 * A token file could not be read (ENG-2389). `message` is the raw storage error, with an address in it: server logs
 * only. `userMessage` is the sentence a person sees.
 */
export class TokenDownloadError extends Error {
  readonly userMessage: string

  constructor(platform: string, rawStorageError: string, notConnected: boolean) {
    super(`Token download failed for ${platform}: ${rawStorageError}`)
    this.name = "TokenDownloadError"
    const label = postingPlatformLabel(platform) ?? platform
    // Social accounts are connected per brand: staff see the page as Connectors, a brand's owner as Channels.
    // Settings has no social accounts.
    this.userMessage = notConnected
      ? `Connect ${label} on the brand's Connectors or Channels page, then try again.`
      : `Your ${label} connection could not be read just now. Try again.`
  }
}

/** Storage answers 400 (sometimes 404) for a file that is not there. `download` hands back that raw response. */
function isMissingFile(error: unknown): boolean {
  const { status, originalError } = error as { status?: number; originalError?: { status?: number } }
  const code = status ?? originalError?.status
  return code === 400 || code === 404
}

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
    throw new TokenDownloadError(platform, error?.message ?? "not found", !error || isMissingFile(error))
  }

  return JSON.parse(await data.text())
}
