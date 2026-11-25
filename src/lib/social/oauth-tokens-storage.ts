import type { SupabaseClient } from "@supabase/supabase-js"
import { getErrorMessage, matchesAuthPattern, postingPlatformLabel, SocialConnectionError, type SocialPlatform } from "./post-helpers"

/**
 * Storage bucket for OAuth tokens (YouTube, TikTok, X, Facebook, Instagram, LinkedIn).
 * Path pattern: {publisher_id}/{platform}/token.json
 * Private bucket; only service role can read/write.
 */
export const OAUTH_TOKENS_BUCKET = "oauth_tokens"

/**
 * Only the old LinkedIn and X post routes post with these files. Connecting an account on a brand goes through the
 * posting vendor and never writes one, so a person is pointed at the Publish button, which uses that connection
 * (the brand's Content Feed, and a run's history page). Not every reader has the button, so the sentence says "if".
 */
const USE_PUBLISH = "If the piece has a Publish button, use that instead."

/** Thrown by the old LinkedIn routes. "expired" in the text is what marks the connection row signed out. */
export const LINKEDIN_CONNECTION_EXPIRED = `The LinkedIn connection for this way of posting has expired. ${USE_PUBLISH}`
export const LINKEDIN_CONNECTION_INCOMPLETE = `The LinkedIn connection for this way of posting is incomplete or has expired. ${USE_PUBLISH}`

function notConnected(platform: string, rawError: string, signsOut?: boolean): SocialConnectionError {
  const label = postingPlatformLabel(platform) ?? platform
  return new SocialConnectionError(rawError, `${label} is not connected for this way of posting. ${USE_PUBLISH}`, signsOut)
}

/** The read itself failed, so nothing is known about the login: nothing is signed out. */
function notReadable(platform: string, reason: string): SocialConnectionError {
  const label = postingPlatformLabel(platform) ?? platform
  return new SocialConnectionError(
    `Token download failed for ${platform}: ${reason}`,
    `Your ${label} connection could not be read just now. Try again.`,
    false,
  )
}

/**
 * Storage answers HTTP 400 for nearly every failure and puts the true code in the body. `download` hands back the
 * unread response, so only a body that says the object is not there counts as "not connected".
 */
async function readStorageFailure(error: unknown): Promise<{ missing: boolean; detail: string }> {
  try {
    const response = (error as { originalError?: Response }).originalError
    const body = (await response!.clone().json()) as { statusCode?: unknown; error?: unknown; message?: unknown }
    return {
      missing: String(body.statusCode) === "404" && body.error === "not_found",
      detail: ` (${String(body.statusCode)} ${String(body.message ?? body.error)})`,
    }
  } catch {
    return { missing: false, detail: "" }
  }
}

/**
 * Download a person's OAuth token file. Only the private `oauth_tokens` bucket is ever read: the public `videos`
 * bucket, where tokens were once kept, is not a place a token may come from (ENG-2378). No file there means the
 * account is not connected, and this throws a `SocialConnectionError`.
 */
export async function downloadTokenData(
  serviceClient: SupabaseClient,
  userId: string,
  platform: string
): Promise<Record<string, unknown>> {
  // A download cut off half way throws instead of returning an error.
  const { data, error } = await serviceClient.storage
    .from(OAUTH_TOKENS_BUCKET)
    .download(`${userId}/${platform}/token.json`)
    .catch((thrown: unknown) => { throw notReadable(platform, getErrorMessage(thrown)) })

  if (error || !data) {
    const { missing, detail } = await readStorageFailure(error)
    const reason = `${error?.message ?? "no data"}${detail}`
    throw missing ? notConnected(platform, `Token download failed for ${platform}: ${reason}`) : notReadable(platform, reason)
  }

  const text = await data.text()
  try {
    return JSON.parse(text)
  } catch (parseError) {
    // JSON.parse's message quotes the start of the file, which is the token: it must not reach a person or the log.
    // It still decides whether the row is signed out, as it always has.
    throw notConnected(
      platform,
      `Token file for ${platform} is not valid`,
      matchesAuthPattern(platform as SocialPlatform, getErrorMessage(parseError)),
    )
  }
}
