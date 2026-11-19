/**
 * Thin Post for Me API client.
 *
 * Post for Me (postforme.dev) is our unified social posting provider.
 * We use their Quickstart mode (managed app) — they provide pre-approved
 * developer apps on each platform, so we don't need our own OAuth credentials.
 *
 * Auth: Bearer API key via POSTFORME_API_KEY env var.
 * Docs: https://api.postforme.dev/docs
 *
 * Endpoints discovered via source code + spike testing (2026-04-16):
 *   POST /v1/social-accounts/auth-url      → generate OAuth URL
 *   GET  /v1/social-accounts               → list connected accounts
 *   GET  /v1/social-accounts/:id           → get account details
 *   POST /v1/social-accounts/:id/disconnect → disconnect account
 *   POST /v1/social-posts                  → create post
 *   GET  /v1/social-posts/:id              → get post status
 *   GET  /v1/social-posts?external_id=…    → find posts by OUR correlation id (ENG-536)
 *   POST /v1/webhooks                      → register webhook
 *   GET  /v1/webhooks                      → list webhooks
 *
 * Quickstart redirect: Cannot override per-request — must set project-level
 * redirect URL in the Post for Me dashboard. After OAuth, Post for Me redirects
 * to that URL with account info as query params.
 */

const POSTFORME_BASE_URL = 'https://api.postforme.dev/v1'

/** ENG-1816: thrown before any request when the key is missing. Nothing was sent, so a caller may fail the post. */
export const POSTFORME_KEY_MISSING = 'POSTFORME_API_KEY is not configured'

/** ENG-1816: what a person is told when a post was not sent because the key is missing. */
export const POSTFORME_NOT_SET_UP_MESSAGE = 'Post for Me is not set up on this server, so this post was not sent.'

/** The one test for "the key was missing, so no request left the server". Every caller uses this, not its own string compare. */
export function isPostformeKeyMissing(error: unknown): boolean {
  return error instanceof Error && error.message === POSTFORME_KEY_MISSING
}

function getApiKey(): string {
  const key = process.env.POSTFORME_API_KEY?.trim()
  if (!key) throw new Error(POSTFORME_KEY_MISSING)
  return key
}

function isNonRetryable(status: number): boolean {
  return status >= 400 && status < 500
}

const SECRET_ASSIGNMENT = /((?:api[_-]?key|authorization|x-amz-signature|x-amz-credential|x-amz-security-token|signature|token)(?:\\"|")?\s*(?:%3d|[:=])\s*)("(?:\\.|[^"\\])*"|\\"(?:\\.|[^"\\])*\\"|'[^']*'|(?:Bearer\s+)?[^&\s,;"'<>[\]{}]+)/gi
const BEARER_TOKEN = /Bearer\s+(?!\[redacted\])(?:"[^"]*"|'[^']*'|[^\s<"'&]+)/gi

function redactAssignments(value: string): string {
  SECRET_ASSIGNMENT.lastIndex = 0
  const assigned = value.replace(SECRET_ASSIGNMENT, (match, prefix: string, secret: string) => {
    if (secret === '[redacted]' || /^Bearer$/i.test(secret)) return match
    const bearer = /^Bearer\s+/i.exec(secret)
    if (bearer) return `${prefix}${bearer[0]}[redacted]`
    return `${prefix}[redacted]`
  })
  BEARER_TOKEN.lastIndex = 0
  return assigned.replace(BEARER_TOKEN, (match) => {
    const bearer = /^Bearer\s+/i.exec(match)
    return `${bearer?.[0] ?? 'Bearer '}[redacted]`
  })
}

/** Drop secrets, including JSON keys, %3D, and Bearer tokens, then any leftover query string. */
export function redactVendorLog(value: string): string {
  const withoutSecrets = redactAssignments(value)
  const withoutQuery = withoutSecrets.replace(/https?:\/\/[^\s'")]+/gi, (match) => {
    try {
      const parsed = new URL(match)
      parsed.search = ''
      parsed.hash = ''
      return parsed.toString()
    } catch {
      const cut = match.search(/[?#]/)
      return cut === -1 ? match : match.slice(0, cut)
    }
  })
  return redactAssignments(withoutQuery)
}

const DETAIL_KEYS = ['message', 'error', 'errors', 'detail', 'reason'] as const

function pushDetail(value: string, into: string[]): void {
  const trimmed = value.trim()
  if (trimmed) into.push(redactVendorLog(trimmed))
}

function collectConstraintMessages(value: unknown, into: string[]): void {
  if (!value || typeof value !== 'object') return
  for (const message of Object.values(value as Record<string, unknown>)) {
    if (typeof message === 'string') pushDetail(message, into)
  }
}

function collectVendorMessages(value: unknown, into: string[]): void {
  if (typeof value === 'string') {
    pushDetail(value, into)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectVendorMessages(item, into)
    return
  }
  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  for (const key of DETAIL_KEYS) {
    if (key in record) collectVendorMessages(record[key], into)
  }
  collectConstraintMessages(record.constraints, into)
  if (Array.isArray(record.children)) {
    for (const child of record.children) collectVendorMessages(child, into)
  }
}

function vendorErrorDetails(data: Record<string, unknown>): string[] {
  const into: string[] = []
  if ('error' in data) collectVendorMessages(data.error, into)
  if ('errors' in data) collectVendorMessages(data.errors, into)
  if (data.message != null && typeof data.message !== 'string') collectVendorMessages(data.message, into)
  const seen = new Set<string>()
  return into.filter((item) => {
    if (seen.has(item)) return false
    seen.add(item)
    return true
  })
}

export interface PostForMeError {
  status: number
  message: string
  isAuthError: boolean
  /** Field errors from a 400 body. Redacted. The failure reason includes these when `message` hid them. */
  details?: string[]
}

/**
 * Make an authenticated request to Post for Me's API.
 * Retries up to 2 times on transient (5xx) failures.
 */
async function request<T>(
  method: string,
  path: string,
  body?: object,
  timeoutMs: number = 30_000,
  retry = true,
): Promise<T> {
  const maxRetries = retry ? 3 : 1
  let lastError: Error | null = null

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const headers: Record<string, string> = {
        'Authorization': `Bearer ${getApiKey()}`,
      }
      if (body) headers['Content-Type'] = 'application/json'

      const response = await fetch(`${POSTFORME_BASE_URL}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      })

      if (!response.ok) {
        let rawBody = ''
        try {
          rawBody = await response.text()
        } catch {
          const err: PostForMeError = {
            status: response.status,
            message: `HTTP ${response.status}`,
            isAuthError: response.status === 401 || response.status === 403,
          }
          console.error('[postforme] non-OK response', { status: response.status, body: '' })
          throw Object.assign(new Error(`Post for Me API error: ${err.message}`), { pfmError: err })
        }
        const redactedBody = redactVendorLog(rawBody)
        console.error('[postforme] non-OK response', {
          status: response.status,
          body: redactedBody.length > 8_000 ? `${redactedBody.slice(0, 8_000)} [truncated]` : redactedBody,
        })
        let errorData: Record<string, unknown> = {}
        try {
          const parsed = rawBody ? JSON.parse(rawBody) as unknown : {}
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) errorData = parsed as Record<string, unknown>
        } catch {
          errorData = {}
        }
        const details = vendorErrorDetails(errorData)
        const named = typeof errorData.message === 'string' ? redactVendorLog(errorData.message.trim()) : ''
        const err: PostForMeError = {
          status: response.status,
          message: named || details.join('; ') || `HTTP ${response.status}`,
          isAuthError: response.status === 401 || response.status === 403,
          ...(details.length > 0 ? { details } : {}),
        }
        throw Object.assign(new Error(`Post for Me API error: ${err.message}`), { pfmError: err })
      }

      if (response.status === 204) return {} as T
      return (await response.json()) as T
    } catch (error) {
      lastError = error as Error
      const pfmErr = (error as { pfmError?: PostForMeError }).pfmError
      if (pfmErr && isNonRetryable(pfmErr.status)) throw error

      if (attempt < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)))
      }
    }
  }

  throw lastError || new Error('Post for Me API request failed')
}

// ─── Account Connection ──────────────────────────────────────

export interface AuthUrlParams {
  platform: string
  /** Platform-specific data (e.g. Instagram connection_type, LinkedIn connection_type) */
  platform_data?: Record<string, Record<string, unknown>>
  /** Optional external ID to track this connection in your system */
  external_id?: string
}

export interface AuthUrlResponse {
  url: string
  platform: string
}

export type LinkedInConnectionType = 'personal' | 'organization'

/**
 * The live Quickstart project must send `organization`, even for a personal profile.
 * Our own LinkedIn app has no company-page product, so Preview sets
 * POSTFORME_LINKEDIN_CONNECTION=personal.
 */
export function linkedInConnectionType(): LinkedInConnectionType {
  return process.env.POSTFORME_LINKEDIN_CONNECTION?.trim().toLowerCase() === 'personal'
    ? 'personal'
    : 'organization'
}

/**
 * Generate an OAuth URL for the user to connect a social account.
 *
 * Quickstart mode: redirect URL is set project-wide in the Post for Me
 * dashboard (redirect_url_override is not allowed).
 *
 * Platform-specific data goes in `platform_data`:
 *   - Instagram: `{ instagram: { connection_type: 'facebook' | 'instagram' } }`
 *   - LinkedIn: `{ linkedin: { connection_type: 'personal' | 'organization' } }`
 *
 * After OAuth, Post for Me redirects to your project redirect URL with
 * the new social account info as query parameters.
 */
export async function getAuthUrl(params: AuthUrlParams): Promise<AuthUrlResponse> {
  return request<AuthUrlResponse>('POST', '/social-accounts/auth-url', params)
}

export interface SocialAccount {
  id: string
  platform: string
  platform_user_id?: string | null
  platform_username?: string | null
  /** Current Post for Me field names; the platform_* aliases remain for older responses. */
  user_id?: string | null
  username?: string | null
  status: string
  /**
   * Optional external identifier we supplied at auth-url creation
   * (we pass the user's publisher_id). Used in `/api/social/callback`
   * to scope the global account list to the user completing OAuth
   * — critical to prevent cross-tenant account hijacking.
   */
  external_id?: string | null
}

export interface PaginatedResponse<T> {
  data: T[]
  meta: {
    total: number
    offset: number
    limit: number
    next: string | null
  }
}

export type ProviderReadOptions = {
  timeoutMs?: number
  retry?: boolean
}

/** List connected social accounts, optionally scoped to one tenant/platform. */
export async function listAccounts(filters?: {
  externalId?: string
  platform?: string
}, options?: ProviderReadOptions): Promise<SocialAccount[]> {
  const params = new URLSearchParams()
  if (filters?.externalId) params.set('external_id', filters.externalId)
  if (filters?.platform) params.append('platform', filters.platform)
  params.set('limit', '100')
  const query = params.size > 0 ? `?${params.toString()}` : ''
  const result = await request<PaginatedResponse<SocialAccount>>(
    'GET',
    `/social-accounts${query}`,
    undefined,
    options?.timeoutMs ?? 30_000,
    options?.retry !== false,
  )
  return result.data
}

/** Get a specific social account by ID. */
export async function getAccount(accountId: string, options?: ProviderReadOptions): Promise<SocialAccount> {
  return request<SocialAccount>(
    'GET',
    `/social-accounts/${accountId}`,
    undefined,
    options?.timeoutMs ?? 30_000,
    options?.retry !== false,
  )
}

type AccountPresence = Pick<SocialAccount, 'id' | 'status'>

/**
 * A stored connection should offer Reconnect when a Post for Me list or status
 * says the account id is absent, or its status is not `connected`.
 * `observation === null` means we did not see the provider (no key, or the read failed).
 * An incomplete list must not treat a missing id as gone — pass `listComplete: false`.
 */
export function accountNeedsReconnect(
  accountId: string | null | undefined,
  observation: AccountPresence[] | AccountPresence | null,
  options?: { listComplete?: boolean },
): boolean {
  if (observation === null) return false
  const id = typeof accountId === 'string' ? accountId.trim() : ''
  const rows = Array.isArray(observation) ? observation : [observation]
  if (!id) return true
  const match = rows.find(row => row?.id === id)
  if (!match) return options?.listComplete === false ? false : true
  const status = typeof match.status === 'string' ? match.status.trim().toLowerCase() : ''
  return status !== '' && status !== 'connected'
}

/** Platforms whose stored account is missing from a provider list, or no longer connected. */
export async function collectStalePlatforms(
  rows: Array<{ platform: string; connected?: boolean | null; postforme_account_id?: string | null }>,
  accounts: AccountPresence[],
  lookup?: (accountId: string) => Promise<AccountPresence | null | undefined>,
): Promise<string[]> {
  const listComplete = accounts.length < 100
  const stale: string[] = []
  for (const row of rows) {
    if (row.connected === false || !row.platform) continue
    if (accountNeedsReconnect(row.postforme_account_id, accounts, { listComplete })) {
      stale.push(row.platform)
      continue
    }
    const id = typeof row.postforme_account_id === 'string' ? row.postforme_account_id.trim() : ''
    if (!lookup || listComplete || !id || accounts.some(account => account.id === id)) continue
    let observed: AccountPresence | null | undefined
    try {
      observed = await lookup(id)
    } catch {
      observed = undefined
    }
    if (observed === undefined) continue
    if (observed === null || accountNeedsReconnect(id, observed)) stale.push(row.platform)
  }
  return stale
}

/** Disconnect a social account. */
export async function disconnectAccount(accountId: string): Promise<void> {
  await request<unknown>('POST', `/social-accounts/${accountId}/disconnect`)
}

// ─── Posting ─────────────────────────────────────────────────

export interface PostMediaItem {
  url: string
  thumbnail_url?: string | null
  thumbnail_timestamp_ms?: number | null
  skip_processing?: boolean | null
}

/** Platform-specific configurations for posts. */
export interface PlatformConfigurations {
  youtube?: {
    title?: string
    privacy_status?: 'public' | 'private' | 'unlisted'
    made_for_kids?: boolean
  }
  tiktok?: {
    title?: string
    privacy_status?: string
    is_ai_generated?: boolean
    allow_comment?: boolean
    allow_duet?: boolean
    allow_stitch?: boolean
    auto_add_music?: boolean
  }
  facebook?: {
    placement?: 'reels' | 'stories' | 'timeline'
    caption?: string
  }
  instagram?: {
    placement?: 'reels' | 'stories' | 'timeline'
    caption?: string
    collaborators?: string[]
  }
  linkedin?: {
    caption?: string
  }
  x?: {
    caption?: string
    reply_settings?: 'following' | 'mentionedUsers' | 'subscribers' | 'verified'
  }
}

export interface CreatePostParams {
  caption: string
  social_accounts: string[]
  media?: PostMediaItem[] | null
  platform_configurations?: PlatformConfigurations | null
  scheduled_at?: string | null
  external_id?: string | null
}

export interface PostResult {
  id: string
  platform: string
  status: string
  url?: string | null
  error?: string | null
}

export interface SocialPost {
  id: string
  caption: string
  status: string
  social_accounts: string[]
  results?: PostResult[]
  /** OUR correlation id — we send `content_outputs.id` here on every create. */
  external_id?: string | null
}

export interface MediaUpload {
  media_url: string
  upload_url: string
}

const PUT_TIMEOUT_MS = 60_000

/**
 * Ask Post for Me for a place to put bytes. `media_url` is the public address
 * that goes on the post. `upload_url` is only for the PUT, and it is not sent as the post.
 * Their published schema has no request body, so a filename or content type is not sent.
 */
export async function createMediaUpload(): Promise<MediaUpload> {
  const row = await request<{ media_url?: unknown; upload_url?: unknown }>('POST', '/media/create-upload-url')
  if (typeof row.media_url !== 'string' || typeof row.upload_url !== 'string') {
    throw new Error('Cannot prepare media: storage path is missing')
  }
  return { media_url: row.media_url, upload_url: row.upload_url }
}

/** PUT bytes to the upload address Post for Me returned. Their key is not sent. */
export async function uploadToSignedUrl(uploadUrl: string, body: BodyInit, contentType: string): Promise<void> {
  let parsed: URL
  try {
    parsed = new URL(uploadUrl)
  } catch {
    throw new Error('Cannot prepare media: storage path is missing')
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('Cannot prepare media: storage path is missing')
  }
  const response = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(PUT_TIMEOUT_MS),
    duplex: 'half',
  } as RequestInit)
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error('Cannot prepare media: storage path is missing')
  }
  await response.body?.cancel().catch(() => undefined)
}

/** Create a social post via Post for Me. */
export async function createPost(params: CreatePostParams, options?: { retry?: boolean }): Promise<SocialPost> {
  return request<SocialPost>('POST', '/social-posts', params, 60_000, options?.retry ?? true)
}

/** Get the status of a post by ID. */
export async function getPost(postId: string): Promise<SocialPost> {
  return request<SocialPost>('GET', `/social-posts/${postId}`)
}

/**
 * Find posts by OUR `external_id` — the answer to "did that submission land?" (ENG-536).
 *
 * A `createPost` whose response is lost leaves us with no provider post id, so the only handle we
 * still hold is the `external_id` we sent, which is the `content_outputs.id`. Without this lookup an
 * indeterminate submission can never be resolved: the poll cron keys on the provider id we do not
 * have, and the only alternative is to guess — either mark it failed (and re-arm a second live post)
 * or leave it forever.
 *
 * THE FILTER IS RE-APPLIED CLIENT-SIDE, deliberately. Post for Me's list endpoints take
 * `external_id` (see {@link listAccounts}), but a server that IGNORED an unknown query parameter
 * would hand back somebody else's posts and this function's caller would adopt one — binding a
 * client's content_output row to a stranger's post id and settling it from the wrong submission.
 * Verifying the field we filtered on turns that failure into "found nothing", which is the safe
 * answer: the caller then waits rather than acting.
 */
export async function findPostsByExternalId(
  externalId: string,
  limit = 10,
): Promise<SocialPost[]> {
  const params = new URLSearchParams({ external_id: externalId, limit: String(limit) })
  const result = await request<PaginatedResponse<SocialPost>>('GET', `/social-posts?${params.toString()}`)
  return (result.data ?? []).filter((post) => post.external_id === externalId)
}

// ─── Webhooks ────────────────────────────────────────────────

/**
 * Available webhook event types:
 *   social.post.created        — post was submitted
 *   social.post.updated        — post status changed (e.g. published, failed)
 *   social.post.deleted        — post was deleted
 *   social.post.result.created — per-platform result available (published URL, error)
 *   social.account.created     — new social account connected
 *   social.account.updated     — social account status changed
 */
export type WebhookEventType =
  | 'social.post.created'
  | 'social.post.updated'
  | 'social.post.deleted'
  | 'social.post.result.created'
  | 'social.account.created'
  | 'social.account.updated'

export interface CreateWebhookParams {
  url: string
  event_types: WebhookEventType[]
}

export interface Webhook {
  id: string
  url: string
  event_types: string[]
}

/** Register a webhook endpoint. */
export async function createWebhook(params: CreateWebhookParams): Promise<Webhook> {
  return request<Webhook>('POST', '/webhooks', params)
}

/** List all registered webhooks. */
export async function listWebhooks(): Promise<Webhook[]> {
  const result = await request<PaginatedResponse<Webhook>>('GET', '/webhooks')
  return result.data
}

/** Delete a webhook. */
export async function deleteWebhook(webhookId: string): Promise<void> {
  await request<unknown>('DELETE', `/webhooks/${webhookId}`)
}

// ─── Error Helpers ───────────────────────────────────────────

/** Extract Post for Me error info from a caught error. */
export function extractPfmError(error: unknown): PostForMeError | null {
  return (error as { pfmError?: PostForMeError })?.pfmError ?? null
}

/** Check if an error indicates an expired/revoked social account token. */
export function isTokenExpiredError(error: unknown): boolean {
  const pfm = extractPfmError(error)
  if (!pfm) return false
  return pfm.isAuthError
    || pfm.message.toLowerCase().includes('token expired')
    || pfm.message.toLowerCase().includes('token revoked')
    || pfm.message.toLowerCase().includes('reconnect')
}
