import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { createServiceClient } from '@/lib/supabase/server'
import { handleCreatorVideoSocialWebhook } from '@/lib/social/creator-video-social-settlement'
import {
  markPostCompleted,
  markPostFailed,
  matchesAuthPattern,
  notifyPublisher,
  type SocialPlatform,
} from '@/lib/social/post-helpers'

const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X',
  twitter: 'X',
}

/**
 * Allowed hosts for published post URLs per platform.
 * Used to guard against an attacker (if they bypass webhook auth)
 * injecting a phishing URL that we then surface to users as
 * "View on <Platform>".
 */
const ALLOWED_URL_HOSTS: Record<string, string[]> = {
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com'],
  facebook: ['facebook.com', 'fb.com', 'fb.watch'],
  instagram: ['instagram.com'],
  linkedin: ['linkedin.com'],
  x: ['x.com', 'twitter.com', 't.co'],
}

function isUrlAllowedForPlatform(url: string, platform: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    const allowed = ALLOWED_URL_HOSTS[platform]
    if (!allowed) return false
    return allowed.some(h => host === h || host.endsWith('.' + h))
  } catch {
    return false
  }
}

/**
 * Verify a Svix-format webhook signature.
 *
 * Post for Me uses Svix (https://svix.com) to sign webhook deliveries. Svix
 * sends three headers on every request:
 *   - svix-id:         unique delivery id
 *   - svix-timestamp:  unix seconds when the event was signed
 *   - svix-signature:  one or more space-separated signatures in the form
 *                      "v1,<base64-hmac-sha256>"
 *
 * The signing secret is prefixed with `whsec_` and, after stripping the
 * prefix, is a base64-encoded symmetric key. The signed payload is the
 * literal string `{svix-id}.{svix-timestamp}.{raw-body}`.
 *
 * Returns true when at least one signature in the header matches the
 * computed HMAC within the freshness window. Constant-time compare throughout.
 */
function verifySvixSignature(
  secret: string,
  svixId: string,
  svixTimestamp: string,
  rawBody: string,
  svixSignatureHeader: string
): boolean {
  // Reject replayed deliveries — 5-minute window on either side of now.
  const ts = Number(svixTimestamp)
  if (!Number.isFinite(ts)) return false
  const nowSec = Math.floor(Date.now() / 1000)
  const SKEW_SEC = 5 * 60
  if (Math.abs(nowSec - ts) > SKEW_SEC) return false

  // whsec_ prefix → base64 raw key
  const keyB64 = secret.replace(/^whsec_/, '')
  let keyBytes: Buffer
  try {
    keyBytes = Buffer.from(keyB64, 'base64')
  } catch {
    return false
  }
  if (keyBytes.length === 0) return false

  const toSign = `${svixId}.${svixTimestamp}.${rawBody}`
  const expectedB64 = createHmac('sha256', keyBytes).update(toSign).digest('base64')
  const expectedBuf = Buffer.from(expectedB64, 'base64')

  // Header may contain multiple signatures separated by spaces, each prefixed `v1,`
  for (const part of svixSignatureHeader.split(/\s+/).filter(Boolean)) {
    const sig = part.startsWith('v1,') ? part.slice(3) : part
    try {
      const sigBuf = Buffer.from(sig, 'base64')
      if (sigBuf.length === expectedBuf.length && timingSafeEqual(sigBuf, expectedBuf)) {
        return true
      }
    } catch {
      continue
    }
  }
  return false
}

/** Post for Me's current documented webhook authentication header. */
function verifySharedSecret(expected: string, actual: string | null): boolean {
  if (!actual) return false
  const expectedBuffer = Buffer.from(expected, 'utf8')
  const actualBuffer = Buffer.from(actual, 'utf8')
  return (
    expectedBuffer.length === actualBuffer.length &&
    timingSafeEqual(expectedBuffer, actualBuffer)
  )
}

/**
 * POST /api/social/webhook
 *
 * Receives webhook events from Post for Me.
 * Primary status resolution mechanism for social posts.
 *
 * Key events:
 *   social.post.result.created — per-platform result (published URL or error)
 *   social.post.updated        — post status changed
 *   social.account.updated     — account connection status changed
 */
export async function POST(req: NextRequest) {
  try {
    // Fail-closed: the webhook can mutate post status and disconnect accounts
    // via service_role, so it must be authenticated. If the secret is not
    // configured, reject all requests rather than silently allowing them.
    const webhookSecret = process.env.POSTFORME_WEBHOOK_SECRET?.trim()
    if (!webhookSecret) {
      console.error('[social-webhook] POSTFORME_WEBHOOK_SECRET is not configured — rejecting request')
      return NextResponse.json({ error: 'Webhook not configured' }, { status: 503 })
    }

    // Read raw body first — the Svix HMAC is computed over the exact bytes,
    // so we can't pre-parse as JSON (that would reserialise and break the
    // signature). We parse manually below after verification.
    const rawBody = await req.text()

    const documentedSecret = req.headers.get('post-for-me-webhook-secret')
    const sharedSecretValid = verifySharedSecret(webhookSecret, documentedSecret)

    // Backward compatibility for projects whose older webhook registration
    // still delivers Svix signatures.
    const svixId = req.headers.get('svix-id')
    const svixTimestamp = req.headers.get('svix-timestamp')
    const svixSignature = req.headers.get('svix-signature')
    const svixValid =
      !!svixId &&
      !!svixTimestamp &&
      !!svixSignature &&
      verifySvixSignature(webhookSecret, svixId, svixTimestamp, rawBody, svixSignature)

    if (!sharedSecretValid && !svixValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }

    let body: unknown
    try {
      body = JSON.parse(rawBody)
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }
    const { event, event_type: eventType, data } = body as {
      event?: string
      event_type?: string
      data: Record<string, unknown>
    }
    const resolvedEvent = eventType || event

    if (!resolvedEvent || !data) {
      return NextResponse.json({ error: 'Invalid webhook payload' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    switch (resolvedEvent) {
      case 'social.post.result.created':
      case 'social.post.updated': {
        if (await handleCreatorVideoSocialWebhook(serviceClient, data, resolvedEvent)) break
        await handlePostUpdate(serviceClient, data, resolvedEvent)
        break
      }
      case 'social.account.updated': {
        await handleAccountUpdate(serviceClient, data)
        break
      }
      default:
        // Acknowledge unknown events without failing, but log so we can
        // notice schema drift or new Post for Me event types in telemetry.
        console.warn('[social-webhook] Unknown event', {
          event,
          resolvedEvent,
          dataKeys: Object.keys(data),
        })
        break
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error('[social-webhook] Error processing webhook:', error)
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 })
  }
}

async function handlePostUpdate(
  serviceClient: ReturnType<typeof createServiceClient> extends Promise<infer T> ? T : never,
  data: Record<string, unknown>,
  eventType: string,
) {
  // Try to find the content_output_posts row via external_id (which we set to contentOutputId)
  const externalId = data.external_id as string | undefined
  const postId = (
    data.social_post_id ||
    data.post_id ||
    data.id
  ) as string | undefined
  const status = data.status as string | undefined
  const nestedAccount = data.social_account as Record<string, unknown> | undefined
  let platform = mapPfmPlatform(
    (data.platform || nestedAccount?.platform) as string | undefined,
  )
  const socialAccountId = (
    data.social_account_id ||
    nestedAccount?.id
  ) as string | undefined
  if (!platform && socialAccountId) {
    // ENG-2382: two staff workspaces may hold one account, and `maybeSingle` fails on two rows.
    const { data: connections } = await serviceClient
      .from('social_connections')
      .select('platform')
      .eq('postforme_account_id', socialAccountId)
      .limit(10)
    const platforms = new Set((connections ?? []).map((row) => row.platform))
    platform = platforms.size === 1 ? [...platforms][0] : null
  }

  // Try matching by external_id first (our contentOutputId), then by postforme_post_id in payload
  let contentOutputId: string | null = null
  let publisherId: string | null = null

  if (externalId && platform) {
    // external_id is the contentOutputId we passed when creating the post
    const { data: row } = await serviceClient
      .from('content_output_posts')
      .select('content_output_id, publisher_id, status, external_id')
      .eq('content_output_id', externalId)
      .eq('platform', platform)
      .single()

    // Cross-attempt guard. This path correlates on OUR contentOutputId, which is
    // stable across retries, so a late or redelivered result for a PREVIOUS
    // attempt would otherwise settle the row that is currently in flight for a
    // NEW one — writing the old post's id and permalink over the live attempt.
    // The row's external_id is the id of the attempt it belongs to; a mismatch
    // means this event is about a submission we have already replaced.
    // A null external_id means the current attempt has not been assigned one
    // yet, so we cannot rule the event out and fall through as before.
    if (row && postId && row.external_id && row.external_id !== postId) {
      console.warn('[social-webhook] Ignoring result for a superseded attempt', {
        contentOutputId: row.content_output_id,
        platform,
        eventPostId: postId,
        currentPostId: row.external_id,
      })
      return
    }

    if (row) {
      contentOutputId = row.content_output_id
      publisherId = row.publisher_id

      // Idempotency: if already completed, only proceed to backfill URL
      if (row.status === 'completed') {
        const webhookUrl = extractUrlFromWebhook(data, platform)
        if (webhookUrl) {
          await serviceClient
            .from('content_output_posts')
            .update({ url: webhookUrl })
            .eq('content_output_id', contentOutputId)
            .eq('platform', platform)
          console.log(`[social-webhook] Backfilled URL for ${platform}:`, webhookUrl)
        }
        return
      }
    }
  }

  // The documented `social.post.result.created` entity is a Post Result. Its
  // correlation key may be `social_post_id` rather than our custom external_id.
  // We stored the parent Post for Me id in content_output_posts.external_id at
  // submission time, so this path resolves both the output and platform safely.
  if ((!contentOutputId || !publisherId) && postId) {
    let rowQuery = serviceClient
      .from('content_output_posts')
      .select('content_output_id, publisher_id, platform, status')
      .eq('external_id', postId)
    if (platform) rowQuery = rowQuery.eq('platform', platform)
    const { data: row } = await rowQuery.maybeSingle()
    if (row) {
      contentOutputId = row.content_output_id
      publisherId = row.publisher_id
      platform = row.platform

      // Same idempotency guard as the external_id path above. Without it a
      // redelivery (or a webhook arriving after the poll cron already settled
      // the row) re-runs markPostCompleted — which writes `url: opts.url ?? null`
      // unconditionally, so a result payload carrying no URL would erase the
      // stored permalink — and re-notifies the publisher a second time.
      if (row.status === 'completed' && platform) {
        const webhookUrl = extractUrlFromWebhook(data, platform)
        if (webhookUrl) {
          await serviceClient
            .from('content_output_posts')
            .update({ url: webhookUrl })
            .eq('content_output_id', contentOutputId)
            .eq('platform', platform)
          console.log(`[social-webhook] Backfilled URL for ${platform}:`, webhookUrl)
        }
        return
      }
    }
  }

  if (!contentOutputId || !publisherId) return
  if (!platform) return

  const results = data.results as Array<{ platform: string; status: string; url?: string; error?: string }> | undefined
  const platformResult = results?.find(r => mapPfmPlatform(r.platform) === platform)
  const resolvedUrl = extractUrlFromWebhook(data, platform)
  const success = typeof data.success === 'boolean' ? data.success : undefined

  console.log('[social-webhook] Processing:', {
    event: eventType,
    platform,
    status,
    success,
    hasResults: !!results,
    resolvedUrl,
    dataKeys: Object.keys(data),
  })

  // ENG-1498 — the parent post's `processed` status means every account FINISHED, failures
  // included (the creator-video settlement reads it the same way). On 20 Oct an Instagram post
  // failed with OAuth 190 and this `processed` event two seconds later turned the failed row into
  // "Posted to Instagram!". Only an account result's own success, or a permalink, is a success.
  if (success === true || platformResult?.status === 'completed' || resolvedUrl) {
    await markPostCompleted(serviceClient, {
      contentOutputId,
      platform: platform as SocialPlatform,
      externalId: postId,
      url: resolvedUrl,
      payload: postId ? { postforme_post_id: postId } : undefined,
    })

    const platformName = PLATFORM_NAMES[platform] || platform
    await notifyPublisher(serviceClient, {
      publisherId,
      title: `${platformName} post published`,
      message: `Your content was successfully posted to ${platformName}.`,
      previewData: resolvedUrl ? { url: resolvedUrl } : null,
    })
  } else if (success === false || status === 'failed' || platformResult?.status === 'failed') {
    const errorMsg = platformResult?.error || errorText(data.error) || 'Post failed on the platform'
    await markPostFailed(serviceClient, contentOutputId, platform as SocialPlatform, errorMsg)

    // A dead login fails every post until someone reconnects, while Post for Me keeps listing the
    // account as connected. Take this one account offline so Connectors and Today say so. Scoped
    // to the exact Post for Me account, because the auth patterns are loose substrings.
    if (socialAccountId && matchesAuthPattern(platform as SocialPlatform, errorMsg)) {
      await serviceClient
        .from('social_connections')
        .update({ connected: false, connected_at: null })
        .eq('postforme_account_id', socialAccountId)
    }

    const platformName = PLATFORM_NAMES[platform] || platform
    await notifyPublisher(serviceClient, {
      publisherId,
      title: `${platformName} post failed`,
      message: `Failed to post to ${platformName}. ${errorMsg}`,
    })
  }
}

/** Post for Me sends `error` as a string on some events and as `{ message }` on others. */
function errorText(error: unknown): string | null {
  if (typeof error === 'string') return error || null
  if (error && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message
    if (typeof message === 'string' && message) return message
  }
  return null
}

async function handleAccountUpdate(
  serviceClient: ReturnType<typeof createServiceClient> extends Promise<infer T> ? T : never,
  data: Record<string, unknown>
) {
  const accountId = data.id as string | undefined
  const accountStatus = data.status as string | undefined

  if (!accountId) return

  // If account was disconnected/revoked on the platform side, update our records
  if (accountStatus === 'disconnected' || accountStatus === 'revoked') {
    await serviceClient
      .from('social_connections')
      .update({ connected: false, connected_at: null })
      .eq('postforme_account_id', accountId)
  }
}

/**
 * Extract the published URL from a webhook payload.
 * Post for Me may place the URL in different locations depending on the event type:
 *   - data.url (top-level, common for social.post.result.created)
 *   - data.results[].url (nested, common for social.post.updated)
 */
function extractUrlFromWebhook(data: Record<string, unknown>, platform: string): string | null {
  const candidate = pickUrlCandidate(data, platform)
  if (!candidate) return null

  // Defence-in-depth: only accept URLs on the platform's own host.
  // Protects users from phishing if the webhook auth is ever bypassed
  // or Post for Me misattributes a URL.
  if (!isUrlAllowedForPlatform(candidate, platform)) {
    console.warn('[social-webhook] Rejecting URL outside platform allowlist', { platform, url: candidate })
    return null
  }
  return candidate
}

function pickUrlCandidate(data: Record<string, unknown>, platform: string): string | null {
  // Check top-level url first (social.post.result.created often puts it here)
  if (typeof data.url === 'string' && data.url) return data.url

  // Check results array
  const results = data.results as Array<{ platform: string; status: string; url?: string }> | undefined
  if (results) {
    const match = results.find(r => mapPfmPlatform(r.platform) === platform)
    if (match?.url) return match.url
    // If there's only one result, use it regardless of platform match
    if (results.length === 1 && results[0].url) return results[0].url
  }

  // Check nested result object (some webhook shapes use data.result instead of data.results)
  const result = data.result as { url?: string } | undefined
  if (result?.url) return result.url

  const details = data.details as { url?: string } | undefined
  if (details?.url) return details.url

  const platformData = data.platform_data as { url?: string } | undefined
  if (platformData?.url) return platformData.url

  return null
}

function mapPfmPlatform(pfmPlatform: string | undefined): string | null {
  if (!pfmPlatform) return null
  const map: Record<string, string> = {
    youtube: 'youtube',
    tiktok: 'tiktok',
    facebook: 'facebook',
    instagram: 'instagram',
    linkedin: 'linkedin',
    twitter: 'x',
    x: 'x',
  }
  return map[pfmPlatform.toLowerCase()] ?? null
}
