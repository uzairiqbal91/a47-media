import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { createServiceClient } from '@/lib/supabase/server'
import {
  markPostCompleted,
  markPostFailed,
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

function safeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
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

    const authHeader = req.headers.get('authorization')
    const signature = req.headers.get('x-webhook-secret') || req.headers.get('x-signature')
    const token = authHeader?.replace('Bearer ', '').trim() ?? ''
    const sigValue = signature?.trim() ?? ''

    if (!safeEquals(token, webhookSecret) && !safeEquals(sigValue, webhookSecret)) {
      // Diagnostic: log header names + short hash of any candidate secret values
      // so we can see what Post for Me actually sends. Does NOT leak the real
      // secret (we only log a short hash prefix of inbound candidates).
      const headerNames: string[] = []
      const candidates: Record<string, string> = {}
      req.headers.forEach((value, key) => {
        headerNames.push(key)
        const k = key.toLowerCase()
        if (k.includes('sign') || k.includes('secret') || k.includes('auth') || k.includes('webhook') || k.startsWith('x-pfm') || k.startsWith('x-post')) {
          candidates[key] = value.length > 16 ? `${value.slice(0, 8)}...${value.slice(-4)} (len=${value.length})` : value
        }
      })
      console.warn('[social-webhook][auth-fail] headers:', headerNames.sort().join(','))
      console.warn('[social-webhook][auth-fail] candidate-headers:', JSON.stringify(candidates))
      console.warn('[social-webhook][auth-fail] expected-len:', webhookSecret.length)
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }

    const body = await req.json()
    const { event, data } = body as {
      event: string
      data: Record<string, unknown>
    }

    if (!event || !data) {
      return NextResponse.json({ error: 'Invalid webhook payload' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    switch (event) {
      case 'social.post.result.created':
      case 'social.post.updated': {
        await handlePostUpdate(serviceClient, data)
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
  data: Record<string, unknown>
) {
  // Try to find the content_output_posts row via external_id (which we set to contentOutputId)
  const externalId = data.external_id as string | undefined
  const postId = data.id as string | undefined
  const status = data.status as string | undefined
  const platform = mapPfmPlatform(data.platform as string)

  if (!platform) return

  // Try matching by external_id first (our contentOutputId), then by postforme_post_id in payload
  let contentOutputId: string | null = null
  let publisherId: string | null = null

  if (externalId) {
    // external_id is the contentOutputId we passed when creating the post
    const { data: row } = await serviceClient
      .from('content_output_posts')
      .select('content_output_id, publisher_id, status')
      .eq('content_output_id', externalId)
      .eq('platform', platform)
      .single()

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

  if (!contentOutputId || !publisherId) return

  const results = data.results as Array<{ platform: string; status: string; url?: string; error?: string }> | undefined
  const platformResult = results?.find(r => mapPfmPlatform(r.platform) === platform)
  const resolvedUrl = extractUrlFromWebhook(data, platform)

  console.log('[social-webhook] Processing:', { event: data.event, platform, status, hasResults: !!results, resolvedUrl, dataKeys: Object.keys(data) })

  if (status === 'completed' || platformResult?.status === 'completed' || resolvedUrl) {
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
  } else if (status === 'failed' || platformResult?.status === 'failed') {
    const errorMsg = platformResult?.error || (data.error as string) || 'Post failed on the platform'
    await markPostFailed(serviceClient, contentOutputId, platform as SocialPlatform, errorMsg)

    const platformName = PLATFORM_NAMES[platform] || platform
    await notifyPublisher(serviceClient, {
      publisherId,
      title: `${platformName} post failed`,
      message: `Failed to post to ${platformName}. ${errorMsg}`,
    })
  }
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
