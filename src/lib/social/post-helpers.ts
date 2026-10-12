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
 * Check if a post is already in-progress for this content output + platform.
 * Returns true if an upload is already running.
 *
 * Prefer `tryClaimPostUpload` for new call sites — it does the CAS atomically.
 * This read-only check is kept for endpoints that want a fast 409 before
 * doing any expensive setup work (e.g. ownership lookups), but it must NOT
 * be relied on for concurrency safety: two concurrent callers can both
 * observe false. The atomic claim via `tryClaimPostUpload` is the source of truth.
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
 * Atomically claim the "uploading" slot for a (content_output_id, platform) pair.
 *
 * Returns true if the caller now owns the upload (row transitioned to
 * `uploading`), false if another request already owns it (row is already
 * `uploading` or `completed`).
 *
 * Race-safe: uses the `try_claim_post_upload` Postgres function, which does
 * INSERT ... ON CONFLICT DO UPDATE ... WHERE status NOT IN ('uploading','completed')
 * in a single statement. Two concurrent requests cannot both win.
 */
export async function tryClaimPostUpload(
  serviceClient: SupabaseClient,
  opts: {
    publisherId: string
    contentOutputId: string
    platform: SocialPlatform
    postType?: string
    payload?: Record<string, unknown>
  }
): Promise<boolean> {
  const { data, error } = await serviceClient.rpc("try_claim_post_upload", {
    p_publisher_id: opts.publisherId,
    p_content_output_id: opts.contentOutputId,
    p_platform: opts.platform,
    p_post_type: opts.postType ?? null,
    p_payload: opts.payload ?? null,
  })

  if (error) {
    console.error("[tryClaimPostUpload] RPC error:", error)
    throw error
  }
  return data === true
}

/**
 * Insert or update a content_output_posts row to "uploading" status.
 *
 * @deprecated prefer `tryClaimPostUpload` — this function is NOT race-safe
 *   (two concurrent callers both succeed, producing duplicate posts).
 *   Kept for migration; remove once all callers are updated.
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
    signal?: AbortSignal
  }
): Promise<void> {
  const query = serviceClient.from("notifications").insert({
    publisher_id: opts.publisherId,
    type: "system",
    title: opts.title,
    message: opts.message,
    preview_data: opts.previewData ?? null,
    is_read: false,
  })
  if (opts.signal) query.abortSignal(opts.signal)
  await query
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
/**
 * Does this error message carry a platform auth signature?
 *
 * Exported so a caller that owns its own disconnect can reuse the SAME table rather than
 * reproducing it. The patterns are loose on purpose (they have to match six vendors' wording), so
 * a caller applying this outside `disconnectOnAuthError` must gate it on the error genuinely
 * coming from the provider — see the call site in `social/post`.
 */
export function matchesAuthPattern(platform: SocialPlatform, errorMessage: string): boolean {
  const patterns = AUTH_ERROR_PATTERNS[platform] ?? []
  const lower = errorMessage.toLowerCase()
  return patterns.some((p) => lower.includes(p))
}

export async function disconnectOnAuthError(
  serviceClient: SupabaseClient,
  userId: string,
  platform: SocialPlatform,
  errorMessage: string,
  workspaceId?: string,
): Promise<void> {
  const isAuthError = matchesAuthPattern(platform, errorMessage)

  if (isAuthError) {
    let query = serviceClient
      .from("social_connections")
      .update({ connected: false, connected_at: null })
      .eq("platform", platform)
    query = workspaceId
      ? query.eq("client_workspace_id", workspaceId)
      : query.eq("publisher_id", userId).is("client_workspace_id", null)
    await query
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
    workspaceId?: string
    /**
     * Skip the auth-error auto-disconnect entirely.
     *
     * For a caller that already ran its own, stricter disconnect. `disconnectOnAuthError`
     * classifies by loose substring (`instagram: ['token','oauth','expired']`) and runs on EVERY
     * failure passed here, so a second pass can take a connection offline on an error that was
     * never about OAuth. Opting out is safer than choosing a wrong scope for it.
     */
    skipDisconnect?: boolean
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

  if (!opts.skipDisconnect) {
    await disconnectOnAuthError(
      serviceClient,
      opts.userId,
      opts.platform,
      rawError,
      opts.workspaceId,
    )
  }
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
