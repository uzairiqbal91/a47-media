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
 * A saved connection could not be used (ENG-2389). `message` is for server logs; `userMessage` is the sentence a
 * person sees. `signsOut` says whether the connection row is marked signed out; left out, the message decides, as
 * for any other error.
 */
export class SocialConnectionError extends Error {
  constructor(message: string, readonly userMessage: string, readonly signsOut?: boolean) {
    super(message)
    this.name = "SocialConnectionError"
  }
}

const GENERIC_POST_ERROR = "An unexpected error occurred. Please try again."
const POSTING_PLATFORM_LABELS: Record<string, string> = {
  youtube: "YouTube",
  instagram: "Instagram",
  facebook: "Facebook",
  tiktok: "TikTok",
  x: "X",
  linkedin: "LinkedIn",
}

export function postingPlatformLabel(platform?: string | null): string | null {
  if (!platform) return null
  return POSTING_PLATFORM_LABELS[platform.toLowerCase()] ?? null
}

function withoutProviderPrefix(rawError: string): string {
  return rawError.replace(/^Post for Me API error:\s*/i, "").trim()
}

function mentionsYouTube(rawError: string, platform?: string | null): boolean {
  return platform?.toLowerCase() === "youtube" || /\byoutube\b/i.test(rawError)
}

/** YouTube's shared daily upload cap, including a 429 that names the platform. */
function isYouTubeUploadLimit(rawError: string, platform?: string | null): boolean {
  if (!mentionsYouTube(rawError, platform)) return false
  const text = rawError.toLowerCase()
  return /\b429\b/.test(rawError) || text.includes("too many requests") || text.includes("video uploads per day")
}

const PACIFIC_QUOTA_ZONE = "America/Los_Angeles"
const QUOTA_LEAD = "YouTube's daily upload limit was reached."

/** Stored sentence. The sheet rewrites the reset into the viewer's local time. */
export const YOUTUBE_DAILY_LIMIT_MESSAGE = `${QUOTA_LEAD} It resets at midnight Pacific Time.`

export const POST_VALIDATION_MESSAGE = "Check the caption and video, then try again."

/**
 * The provider said this login is gone: not found, revoked, or disconnected.
 * A bare "Invalid Request" is not enough. Post for Me uses that for caption and media checks too.
 */
export function providerSaysAccountMissing(rawError: string, status?: number): boolean {
  if (status === 404) return true
  const text = withoutProviderPrefix(rawError).toLowerCase()
  if (text.includes("account not found") || text.includes("social account not found")) return true
  if (/\bnot found\b/.test(text) && (text.includes("account") || text.includes("social"))) return true
  if (text.trim() === "not found") return true
  if (/\brevoked\b/.test(text) && /\b(account|token|access)\b/.test(text)) return true
  if (/\baccount\b/.test(text) && /\b(removed|deleted)\b/.test(text)) return true
  return text.includes("disconnected") && text.includes("account")
}

/** Caption, media, or other Invalid Request that does not say the account is gone. */
function isPostValidationError(rawError: string): boolean {
  if (providerSaysAccountMissing(rawError)) return false
  const text = withoutProviderPrefix(rawError).toLowerCase()
  if (text.includes("invalid request")) return true
  const namesField = /\b(caption|media|thumbnail|title)\b/.test(text)
  const namesProblem = /\b(invalid|required|missing|too long|exceeds|exceed|unsupported|empty|validation)\b/.test(text)
  return namesField && namesProblem
}

function containsProjectNumber(rawError: string): boolean {
  return /project_number\s*:?\s*\d+/i.test(rawError)
}

/**
 * Plain sentence for a creator posting failure we can name.
 * Runs before the length cutoff so a long provider body can still be classified.
 * Returns null when the text should stay on the generic sanitizer path.
 */
export function creatorPostingErrorForUser(rawError: string, platform?: string | null): string | null {
  if (isYouTubeUploadLimit(rawError, platform)) return YOUTUBE_DAILY_LIMIT_MESSAGE
  const label = postingPlatformLabel(platform)
  if (label && providerSaysAccountMissing(rawError)) {
    return `This ${label} account is no longer connected. Reconnect it, then try again.`
  }
  if (isPostValidationError(rawError)) return POST_VALIDATION_MESSAGE
  return null
}

function pacificParts(instant: Date): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PACIFIC_QUOTA_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant)
  const read = (type: Intl.DateTimeFormatPartTypes) => {
    const value = Number.parseInt(parts.find((part) => part.type === type)?.value ?? "0", 10)
    return Number.isFinite(value) ? value : 0
  }
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour") % 24,
    minute: read("minute"),
    second: read("second"),
  }
}

function pacificOffsetMs(instant: Date): number {
  const parts = pacificParts(instant)
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000
}

/** Midnight on a Pacific calendar date. The second offset pass follows a daylight-saving change. */
function pacificMidnight(year: number, month: number, day: number): Date {
  const asUtc = Date.UTC(year, month - 1, day, 0, 0, 0)
  const firstOffset = pacificOffsetMs(new Date(asUtc))
  const firstGuess = asUtc - firstOffset
  const secondOffset = pacificOffsetMs(new Date(firstGuess))
  return new Date(secondOffset === firstOffset ? firstGuess : asUtc - secondOffset)
}

/** The next YouTube upload reset: midnight in America/Los_Angeles, including daylight saving. */
export function nextYouTubeQuotaReset(now: Date): Date {
  const today = pacificParts(now)
  const tonight = pacificMidnight(today.year, today.month, today.day)
  if (tonight.getTime() > now.getTime()) return tonight
  const nextDay = pacificParts(new Date(tonight.getTime() + 36 * 60 * 60 * 1000))
  return pacificMidnight(nextDay.year, nextDay.month, nextDay.day)
}

/**
 * Quota copy for the person looking at the sheet. Other sentences stay as stored.
 * Pass the viewer's IANA zone. Without one, the Pacific sentence stays so a server
 * render never invents a local hour.
 */
export function postingErrorForViewer(message: string | null | undefined, now = new Date(), timeZone?: string | null): string | null {
  if (!message) return null
  if (!message.startsWith(QUOTA_LEAD)) return message
  if (!timeZone) return YOUTUBE_DAILY_LIMIT_MESSAGE
  let when: string
  try {
    when = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(nextYouTubeQuotaReset(now))
  } catch {
    return YOUTUBE_DAILY_LIMIT_MESSAGE
  }
  return `${QUOTA_LEAD} Try again after ${when}.`
}

/**
 * Sanitize an error message for storage in the database / display to users.
 * Strips internal API paths, token fragments, and excessive detail.
 * Raw errors should be logged server-side only.
 */
export function sanitizeErrorForUser(rawError: string, platform?: string | null): string {
  const classified = creatorPostingErrorForUser(rawError, platform)
  if (classified) return classified
  const visible = withoutProviderPrefix(rawError)
  if (containsProjectNumber(rawError) || visible.startsWith("{") || visible.startsWith("https://") || visible.length > 300) {
    return GENERIC_POST_ERROR
  }
  // Strip potential token fragments (anything that looks like a long hex/base64 string)
  const sanitized = visible.replace(/[A-Za-z0-9_-]{40,}/g, "[REDACTED]")
  if (!sanitized || containsProjectNumber(sanitized)) return GENERIC_POST_ERROR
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
  isAuthError = matchesAuthPattern(platform, errorMessage),
): Promise<void> {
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
 * Text a program wrote, never a sentence. Kept narrow on purpose: a platform's own message (help sites, "< 90
 * seconds", link names) must reach the person unchanged. When unsure, leave it out of this list.
 */
const RAW_OUTPUT = [
  // JSON, XML and HTML
  /\{\s*["}]/,
  /<(?:!doctype|\?xml|html|head|body)\b|<\/[a-z][a-z0-9]*>/i,
  // Our own storage and the servers we call, and any link that carries a secret
  /\b[a-z0-9-]+\.supabase\.(?:co|in)\b|storage\/v1\/|oauth_tokens\//i,
  /\bapi\.[a-z0-9-]+\.(?:com|co|dev|io)\b/i,
  /[?&](?:token|signature|x-amz-[a-z-]+)=/i,
  // Network and JavaScript errors
  /\b(?:ENOTFOUND|EAI_AGAIN|ECONN[A-Z]+|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|EPROTO|UND_ERR_\w+)\b/,
  /^(?:TypeError: )?(?:fetch failed|terminated|socket hang up)\.?$/i,
  /Cannot read propert(?:y|ies) of (?:undefined|null)/,
  /Unexpected end of JSON input|Unexpected token [\s\S]*JSON|^"[\s\S]*" is not valid JSON/,
]

/** What a person is told when a post fails. Raw output becomes the generic sentence (ENG-2389). */
function postFailureForPerson(error: unknown, rawError: string): string {
  if (error instanceof SocialConnectionError) return error.userMessage
  const plain = sanitizeErrorForUser(rawError)
  return RAW_OUTPUT.some((pattern) => pattern.test(plain)) ? GENERIC_POST_ERROR : plain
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

  // The row and the bell hold the plain sentence, never the raw error
  const forPerson = postFailureForPerson(opts.error, rawError)
  await markPostFailed(serviceClient, opts.contentOutputId, opts.platform, forPerson)

  await notifyPublisher(serviceClient, {
    publisherId: opts.userId,
    title: opts.notificationTitle,
    message: `${opts.notificationMessage} ${forPerson}`,
  })

  if (!opts.skipDisconnect) {
    await disconnectOnAuthError(
      serviceClient,
      opts.userId,
      opts.platform,
      rawError,
      opts.workspaceId,
      opts.error instanceof SocialConnectionError ? opts.error.signsOut : undefined,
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
