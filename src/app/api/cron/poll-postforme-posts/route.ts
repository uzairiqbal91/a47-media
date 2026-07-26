/**
 * Post for Me reconciliation cron.
 *
 * Webhook-primary, poll-fallback: /api/social/webhook is the normal path for
 * status updates, but we've seen Post for Me's webhook dispatcher silently
 * drop deliveries (five confirmed YouTube publishes with zero webhook hits).
 * This cron is the correctness guarantee — it scans every `uploading` row
 * with a Post for Me post id and asks Post for Me directly whether a result
 * has landed yet. It runs every minute.
 *
 * Idempotent: if the webhook beat us to it, the row is already `completed`
 * and we skip. If we beat the webhook, the webhook's own idempotency guard
 * (src/app/api/social/webhook/route.ts handlePostUpdate) handles the replay.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { rollupFromPosts } from '@/lib/compliance/publish-state'
import {
  markPostCompleted,
  markPostFailed,
  notifyPublisher,
  type SocialPlatform,
} from '@/lib/social/post-helpers'

export const maxDuration = 60

/**
 * Only reconcile posts whose status transitions are driven by Post for Me.
 *
 * As of ENG-89 that is ALL SIX destinations. LinkedIn and X used to be direct
 * integrations that settled `content_output_posts` synchronously in-request, so
 * this cron deliberately skipped them. They are now submitted to Post for Me
 * like every other platform, and their only settlement path is the async
 * webhook — so they need this fallback MORE than the original four, not less.
 * Keep this list in sync with VALID_SOCIAL_PLATFORMS minus `wordpress`.
 */
const PFM_PLATFORMS: SocialPlatform[] = [
  'youtube',
  'tiktok',
  'facebook',
  'instagram',
  'linkedin',
  'x',
]

const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X',
}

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

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const pfmApiKey = process.env.POSTFORME_API_KEY?.trim()
  if (!pfmApiKey) {
    return NextResponse.json({ error: 'POSTFORME_API_KEY is not configured' }, { status: 503 })
  }

  const serviceClient = await createServiceClient()
  const startedAt = Date.now()

  // Find rows stuck at `uploading` with a Post for Me post id to query.
  // Skip rows not touched in 24h — Post for Me's retention may not cover those,
  // and the 30-min staleness cleanup will mark them failed anyway.
  //
  // Freshness is measured on `updated_at`, NOT `created_at`: `try_claim_post_upload`
  // re-claims an existing (content_output_id, platform) row on retry rather than
  // inserting a new one, so `created_at` still holds the FIRST-EVER attempt's
  // timestamp. Keying on created_at would give a re-post of any older piece zero
  // poll recovery — exactly the gap this cron exists to close.
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { data: rows, error } = await serviceClient
    .from('content_output_posts')
    .select('content_output_id, publisher_id, platform, external_id, payload')
    .eq('status', 'uploading')
    .in('platform', PFM_PLATFORMS)
    .gte('updated_at', twentyFourHoursAgo)
    .not('external_id', 'is', null)
    .order('updated_at', { ascending: true })
    .limit(50)

  if (error) {
    console.error('[poll-postforme] Failed to query content_output_posts:', error.message)
    return NextResponse.json({ error: 'Database query failed' }, { status: 500 })
  }

  if (!rows || rows.length === 0) {
    return NextResponse.json({ success: true, polled: 0 })
  }

  let completed = 0
  let failed = 0
  let stillWaiting = 0
  let errors = 0

  // Sequential to keep Post for Me happy (each iteration ~1 HTTP call)
  for (const row of rows) {
    const platform = row.platform as SocialPlatform
    const postId = row.external_id as string | null
    if (!postId) {
      stillWaiting++
      continue
    }

    try {
      const resp = await fetch(
        `https://api.postforme.dev/v1/social-post-results?post_id=${encodeURIComponent(postId)}`,
        {
          headers: { Authorization: `Bearer ${pfmApiKey}` },
          signal: AbortSignal.timeout(10_000),
        }
      )

      if (!resp.ok) {
        errors++
        if (resp.status === 404) continue // no result yet — normal
        console.warn(`[poll-postforme] PFM ${resp.status} for post ${postId}`)
        continue
      }

      const json = (await resp.json()) as {
        data?: Array<{
          success: boolean
          error: string | null
          platform_data?: { url?: string } | null
        }>
      }

      const results = json.data ?? []
      const platformResult = results[0] // PFM returns one result per (post, account)

      if (!platformResult) {
        stillWaiting++
        continue
      }

      if (platformResult.success) {
        const rawUrl = platformResult.platform_data?.url ?? null
        const url = rawUrl && isUrlAllowedForPlatform(rawUrl, platform) ? rawUrl : null

        await markPostCompleted(serviceClient, {
          contentOutputId: row.content_output_id,
          platform,
          externalId: postId,
          url,
          payload: { postforme_post_id: postId, reconciled_by: 'poll-postforme' },
        })

        await notifyPublisher(serviceClient, {
          publisherId: row.publisher_id,
          title: `${PLATFORM_NAMES[platform] ?? platform} post published`,
          message: `Your content was successfully posted to ${PLATFORM_NAMES[platform] ?? platform}.`,
          previewData: url ? { url } : null,
        })
        completed++
      } else {
        const errorMsg = platformResult.error || 'Post failed on the platform'
        await markPostFailed(serviceClient, row.content_output_id, platform, errorMsg)
        await notifyPublisher(serviceClient, {
          publisherId: row.publisher_id,
          title: `${PLATFORM_NAMES[platform] ?? platform} post failed`,
          message: `Failed to post to ${PLATFORM_NAMES[platform] ?? platform}. ${errorMsg}`,
        })
        failed++
      }
    } catch (err) {
      errors++
      console.error(`[poll-postforme] Error polling ${postId}:`, err instanceof Error ? err.message : err)
    }
  }

  // Settle the piece-level compliance rollup (U6/R9) for any regulated piece now in `publishing`
  // — covers both PostForMe and the LinkedIn/X direct routes, whose posts settle here too.
  // rollupFromPosts no-ops while any channel is still uploading. System actor (null).
  let rolledUp = 0
  try {
    const { data: publishingPieces } = await serviceClient
      .from('compliance_pieces')
      .select('content_output_id')
      .eq('status', 'publishing')
      .not('content_output_id', 'is', null)
      .limit(100)
    for (const p of publishingPieces ?? []) {
      try {
        const r = await rollupFromPosts(serviceClient, p.content_output_id as string, null)
        if (r.applied) rolledUp++
      } catch (e) {
        console.error('[poll-postforme] compliance rollup error:', (e as Error).message)
      }
    }
  } catch (e) {
    console.error('[poll-postforme] compliance rollup scan error:', (e as Error).message)
  }

  const elapsedMs = Date.now() - startedAt
  console.log('[poll-postforme] Cron finished', {
    scanned: rows.length,
    completed,
    failed,
    stillWaiting,
    errors,
    elapsedMs,
  })

  return NextResponse.json({
    success: true,
    scanned: rows.length,
    completed,
    failed,
    stillWaiting,
    errors,
    elapsedMs,
  })
}
