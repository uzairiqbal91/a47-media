/**
 * Poll-first settlement for posts submitted through self-hosted Postiz.
 *
 * Postiz UI webhooks are success-only and unsigned, so they are not a source of
 * truth. `GET /posts` reports `PUBLISHED` / `ERROR` / `QUEUE` / `DRAFT`.
 *
 * Postiz has no `external_id`. A lost create response cannot be adopted by our
 * content_output id — those rows stay `uploading` and escalate (never auto-fail).
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import {
  markPostCompleted,
  markPostFailed,
  notifyPublisher,
  getErrorMessage,
  type SocialPlatform,
} from '@/lib/social/post-helpers'
import { listPosts } from '@/lib/social/postiz-client'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { isPostizPostPayload } from '@/lib/social/social-post-payload'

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
    return allowed.some((h) => host === h || host.endsWith('.' + h))
  } catch {
    return false
  }
}

export function postizPostIdFromRow(
  externalId: string | null,
  payload: Record<string, unknown> | null | undefined,
): string | null {
  if (typeof payload?.postiz_post_id === 'string' && payload.postiz_post_id) {
    return payload.postiz_post_id
  }
  if (isPostizPostPayload(payload) && externalId) return externalId
  return null
}

export interface PostizSettleSummary {
  scanned: number
  completed: number
  failed: number
  stillWaiting: number
  errors: number
}

const EMPTY: PostizSettleSummary = {
  scanned: 0,
  completed: 0,
  failed: 0,
  stillWaiting: 0,
  errors: 0,
}

export async function settlePostizPosts(
  serviceClient: SupabaseClient,
  platforms: readonly SocialPlatform[],
  now: number = Date.now(),
): Promise<PostizSettleSummary> {
  const twentyFourHoursAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await serviceClient
    .from('content_output_posts')
    .select('content_output_id, publisher_id, platform, external_id, payload')
    .eq('status', 'uploading')
    .in('platform', platforms as string[])
    .gte('updated_at', twentyFourHoursAgo)
    .not('external_id', 'is', null)
    .order('updated_at', { ascending: true })
    .limit(50)

  if (error) {
    console.error('[poll-postiz] query failed:', error.message)
    return { ...EMPTY }
  }

  const rows = (data ?? []).filter((row) =>
    postizPostIdFromRow(row.external_id as string | null, row.payload as Record<string, unknown> | null),
  )
  const summary: PostizSettleSummary = { ...EMPTY, scanned: rows.length }
  if (rows.length === 0) return summary

  // One list for the whole pass. Postiz's public API defaults to 30 requests an hour,
  // and this cron runs every minute, so a per-row lookup would burn the budget.
  let postsById: Map<string, Awaited<ReturnType<typeof listPosts>>[number]>
  try {
    const posts = await listPosts(new Date(now - 24 * 60 * 60 * 1000), new Date(now + 5 * 60 * 1000))
    postsById = new Map(posts.map((post) => [post.id, post]))
  } catch (err) {
    summary.errors += rows.length
    console.error('[poll-postiz] list posts failed:', getErrorMessage(err))
    return summary
  }

  for (const row of rows) {
    const platform = row.platform as SocialPlatform
    const postId = postizPostIdFromRow(
      row.external_id as string | null,
      row.payload as Record<string, unknown> | null,
    )
    if (!postId) {
      summary.stillWaiting++
      continue
    }

    try {
      const post = postsById.get(postId) ?? null
      if (!post) {
        summary.stillWaiting++
        continue
      }

      const state = (post.state ?? '').toUpperCase()
      if (state === 'QUEUE' || state === 'DRAFT') {
        summary.stillWaiting++
        continue
      }

      if (state === 'PUBLISHED') {
        const rawUrl = post.releaseURL ?? null
        const url = rawUrl && isUrlAllowedForPlatform(rawUrl, platform) ? rawUrl : null
        await markPostCompleted(serviceClient, {
          contentOutputId: row.content_output_id,
          platform,
          externalId: postId,
          url,
          payload: { provider: 'postiz', postiz_post_id: postId, reconciled_by: 'poll-postiz' },
        })
        await notifyPublisher(serviceClient, {
          publisherId: row.publisher_id,
          title: `${PLATFORM_NAMES[platform] ?? platform} post published`,
          message: `Your content was successfully posted to ${PLATFORM_NAMES[platform] ?? platform}.`,
          previewData: url ? { url } : null,
        })
        summary.completed++
        continue
      }

      if (state === 'ERROR') {
        const errorMsg = post.error || 'Post failed on the platform'
        await markPostFailed(serviceClient, row.content_output_id, platform, errorMsg)
        await notifyPublisher(serviceClient, {
          publisherId: row.publisher_id,
          title: `${PLATFORM_NAMES[platform] ?? platform} post failed`,
          message: `Failed to post to ${PLATFORM_NAMES[platform] ?? platform}. ${errorMsg}`,
        })
        summary.failed++
        continue
      }

      summary.stillWaiting++
    } catch (err) {
      summary.errors++
      console.error('[poll-postiz] Error polling', postId, getErrorMessage(err))
    }
  }

  return summary
}

/**
 * Lost Postiz creates cannot be looked up by our content_output id. Escalate
 * past 30 minutes; never mark failed (that would re-arm a second live post).
 */
export async function escalateLostPostizSubmissions(
  serviceClient: SupabaseClient,
  platforms: readonly SocialPlatform[],
  now: number = Date.now(),
): Promise<{ scanned: number; escalated: number }> {
  const lookupBefore = new Date(now - 30 * 60 * 1000).toISOString()
  const maxAge = new Date(now - 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await serviceClient
    .from('content_output_posts')
    .select('content_output_id, publisher_id, platform, updated_at, payload')
    .eq('status', 'uploading')
    .in('platform', platforms as string[])
    .is('external_id', null)
    .lt('updated_at', lookupBefore)
    .gte('updated_at', maxAge)
    .order('updated_at', { ascending: true })
    .limit(25)

  if (error) {
    console.error('[poll-postiz] lost-submission query failed:', error.message)
    return { scanned: 0, escalated: 0 }
  }

  const rows = (data ?? []).filter((row) =>
    isPostizPostPayload(row.payload as Record<string, unknown> | null),
  )

  let escalated = 0
  for (const row of rows) {
    const platform = row.platform as SocialPlatform
    await reportOpsAlert(serviceClient, {
      kind: 'social_submission_unknown',
      dedupeKey: `postiz:${row.content_output_id}:${platform}`,
      message:
        `A ${PLATFORM_NAMES[platform] ?? platform} submission has been unresolved for over 30 minutes `
        + 'and Postiz has no correlation id we can look up. The row is still "uploading" — '
        + 'do NOT re-publish until the account has been checked by hand.',
      context: {
        contentOutputId: row.content_output_id,
        platform,
        publisherId: row.publisher_id,
        updatedAt: row.updated_at,
        vendor: 'postiz',
      },
    })
    escalated++
  }
  return { scanned: rows.length, escalated }
}
