import type { SupabaseClient } from "@supabase/supabase-js"

export type SocialPlatform = "instagram" | "facebook" | "x" | "linkedin" | "youtube" | "tiktok"

/** Graph API base URL — all Meta platform routes should use this. */
export const META_GRAPH_API = "https://graph.facebook.com/v22.0"

/** Safely extract an error message from an unknown throw. */
export function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/**
 * Sanitize an error message for storage in the database / display to users.
 * Strips internal API paths, token fragments, and excessive detail.
 * Raw errors should be logged server-side only.
 */
export function sanitizeErrorForUser(rawError: string): string {
  // If it looks like a raw JSON blob or API path, return generic message
  if (rawError.startsWith("{") || rawError.startsWith("https://") || rawError.length > 300) {
    return "An unexpected error occurred. Please try again."
  }
  // Strip potential token fragments (anything that looks like a long hex/base64 string)
  const sanitized = rawError.replace(/[A-Za-z0-9_-]{40,}/g, "[REDACTED]")
  return sanitized.length > 200 ? sanitized.slice(0, 200) + "..." : sanitized
}

/**
 * Download the platform-specific OAuth token JSON from Supabase storage.
 * Stored at `{userId}/{platform}/token.json` in the `videos` bucket.
 */
export async function downloadTokenData(
  serviceClient: SupabaseClient,
  userId: string,
  platform: SocialPlatform
): Promise<Record<string, unknown>> {
  const { data, error } = await serviceClient.storage
    .from("videos")
    .download(`${userId}/${platform}/token.json`)

  if (error) throw new Error(`Token download failed: ${error.message}`)
  return JSON.parse(await data.text())
}

/**
 * Check if a post is already in-progress for this content output + platform.
 * Returns true if an upload is already running (caller should return 409).
 */
export async function isPostAlreadyInProgress(
  serviceClient: SupabaseClient,
  contentOutputId: string,
  platform: SocialPlatform
): Promise<boolean> {
  const { data } = await serviceClient
    .from("content_output_posts")
    .select("status")
    .eq("content_output_id", contentOutputId)
    .eq("platform", platform)
    .in("status", ["uploading"])
    .maybeSingle()

  return data !== null
}

/**
 * Insert or update a content_output_posts row to "uploading" status.
 */
export async function markPostUploading(
  serviceClient: SupabaseClient,
  opts: {
    publisherId: string
    contentOutputId: string
    platform: SocialPlatform
    postType?: string
    payload?: Record<string, unknown>
  }
): Promise<void> {
  await serviceClient
    .from("content_output_posts")
    .upsert(
      {
        publisher_id: opts.publisherId,
        content_output_id: opts.contentOutputId,
        platform: opts.platform,
        method: "api",
        status: "uploading",
        error_message: null,
        ...(opts.postType ? { post_type: opts.postType } : {}),
        ...(opts.payload ? { payload: opts.payload } : {}),
      },
      { onConflict: "content_output_id,platform" }
    )
}

/**
 * Mark a content_output_posts row as completed.
 */
export async function markPostCompleted(
  serviceClient: SupabaseClient,
  opts: {
    contentOutputId: string
    platform: SocialPlatform
    externalId?: string | null
    url?: string | null
    postType?: string
    payload?: Record<string, unknown>
  }
): Promise<void> {
  const update: Record<string, unknown> = {
    status: "completed",
    external_id: opts.externalId ?? null,
    url: opts.url ?? null,
    error_message: null,
  }
  if (opts.postType) update.post_type = opts.postType
  if (opts.payload) update.payload = opts.payload

  await serviceClient
    .from("content_output_posts")
    .update(update)
    .eq("content_output_id", opts.contentOutputId)
    .eq("platform", opts.platform)
}

/**
 * Mark a content_output_posts row as failed with a sanitized error message.
 */
export async function markPostFailed(
  serviceClient: SupabaseClient,
  contentOutputId: string,
  platform: SocialPlatform,
  errorMessage: string
): Promise<void> {
  await serviceClient
    .from("content_output_posts")
    .update({ status: "failed", error_message: sanitizeErrorForUser(errorMessage) })
    .eq("content_output_id", contentOutputId)
    .eq("platform", platform)
}

/**
 * Insert a notification for the publisher.
 */
export async function notifyPublisher(
  serviceClient: SupabaseClient,
  opts: {
    publisherId: string
    title: string
    message: string
    previewData?: Record<string, unknown> | null
  }
): Promise<void> {
  await serviceClient.from("notifications").insert({
    publisher_id: opts.publisherId,
    type: "system",
    title: opts.title,
    message: opts.message,
    preview_data: opts.previewData ?? null,
    is_read: false,
  })
}

/**
 * Keyword patterns that indicate an OAuth token has expired or been revoked.
 * When matched, the social_connections row should be marked as disconnected.
 */
const AUTH_ERROR_PATTERNS: Record<SocialPlatform, string[]> = {
  facebook: ["oauthexception", "token has expired", "session has expired", "invalid oauth"],
  instagram: ["token", "oauth", "expired"],
  x: ["unauthorized", "expired", "invalid", "token"],
  linkedin: ["expired", "reconnect"],
  youtube: ["invalid_grant", "token has been expired", "token has been revoked"],
  tiktok: ["expired", "token", "unauthorized"],
}

/**
 * If the error message suggests an expired/revoked OAuth token, mark the
 * social connection as disconnected so the user is prompted to reconnect.
 */
export async function disconnectOnAuthError(
  serviceClient: SupabaseClient,
  userId: string,
  platform: SocialPlatform,
  errorMessage: string
): Promise<void> {
  const patterns = AUTH_ERROR_PATTERNS[platform] ?? []
  const lower = errorMessage.toLowerCase()
  const isAuthError = patterns.some((p) => lower.includes(p))

  if (isAuthError) {
    await serviceClient
      .from("social_connections")
      .update({ connected: false, connected_at: null })
      .eq("publisher_id", userId)
      .eq("platform", platform)
  }
}

/**
 * Convenience: full error handling flow for a failed social post.
 * Marks the post as failed (with sanitized message in DB), sends a notification,
 * and disconnects if auth error. Raw error is logged server-side only.
 */
export async function handlePostFailure(
  serviceClient: SupabaseClient,
  opts: {
    userId: string
    contentOutputId: string
    platform: SocialPlatform
    error: unknown
    notificationTitle: string
    notificationMessage: string
    logPrefix?: string
  }
): Promise<void> {
  const rawError = getErrorMessage(opts.error)

  // Log raw error server-side for debugging
  console.error(`[${opts.logPrefix ?? opts.platform}] Post failed:`, rawError)

  // Store sanitized message in DB and notifications
  await markPostFailed(serviceClient, opts.contentOutputId, opts.platform, rawError)

  await notifyPublisher(serviceClient, {
    publisherId: opts.userId,
    title: opts.notificationTitle,
    message: `${opts.notificationMessage} ${sanitizeErrorForUser(rawError)}`,
  })

  await disconnectOnAuthError(serviceClient, opts.userId, opts.platform, rawError)
}

/**
 * Run an async function over an array with bounded concurrency, preserving
 * input order in the result array. Useful for parallel image uploads.
 */
export async function boundedParallel<T, R>(
  items: T[],
  fn: (item: T, index: number) => Promise<R>,
  concurrency: number
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let nextIndex = 0

  const worker = async () => {
    while (nextIndex < items.length) {
      const i = nextIndex++
      results[i] = await fn(items[i], i)
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => worker()
  )
  await Promise.all(workers)
  return results
}
