/**
 * ENG-536 — the server-side observer for a submission whose provider response was lost.
 *
 * ─── The hole this closes ───
 *
 * `submitPublish` calls `createPost`. If that call comes back with no HTTP status — a timeout, an
 * aborted socket, a function frozen mid-flight — the post may well have been accepted. The
 * durable-effect rule says that outcome is INDETERMINATE, not failed, so the row is left at
 * `uploading` with `external_id` NULL and nothing retries.
 *
 * That was only half a design. Nothing on the server ever looked at those rows:
 *
 *   - `/api/cron/poll-postforme-posts` filters `.not('external_id','is',null)` — it keys on the
 *     provider post id, which is exactly the thing a lost response deprived us of.
 *   - `cleanupStalePosts` (now deleted) ran from a `useEffect` in the consumer dashboard's
 *     PublishModal — a browser, holding no Post for Me key — and flipped every `uploading` row
 *     older than 30 minutes to `failed` WITHOUT ASKING THE PROVIDER. A `failed` row is one
 *     `try_claim_post_upload` away from being re-claimed, so that blind flip re-armed a SECOND
 *     `createPost` for a post that may already be live. Two posts on a client's account, from a
 *     timeout.
 *   - A regulated piece sat in `publishing` forever, because `rollupFromPosts` no-ops while any
 *     channel is still `uploading`.
 *
 * ─── What this does instead ───
 *
 * ASK THE PROVIDER. We still hold the correlation id we sent — `external_id` is the
 * `content_outputs.id` — so {@link findPostsByExternalId} answers the only question that matters.
 *
 *   found        → adopt the provider post id onto the row and let the ORDINARY settlement path
 *                  (webhook, or the poll cron on its next tick) decide published vs failed.
 *   absent, old  → the provider denies the post exists. Only now is `failed` a fact rather than a
 *                  guess: mark it, notify the publisher, and settle the regulated rollup.
 *   absent, new  → too early to conclude anything. Leave it; the next tick asks again.
 *   lookup error → we learned NOTHING. Never fail a row on our own outage. Past the deadline this
 *                  escalates to `ops_alerts` so a person sees a piece whose fate is unknown.
 *
 * The asymmetry is the whole point: adopting is cheap and reversible, failing is neither. A row is
 * only ever failed on a provider ANSWER, never on our silence.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { findPostsByExternalId } from '@/lib/social/postforme-client'
import { isPostizPostPayload } from '@/lib/social/social-post-payload'
import {
  markPostFailed,
  notifyPublisher,
  getErrorMessage,
  type SocialPlatform,
} from '@/lib/social/post-helpers'
import { rollupFromPosts } from '@/lib/compliance/publish-state'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

/**
 * How long a row may sit with no provider id before we go looking. Long enough that a healthy
 * `createPost` (which writes its id immediately after the call returns) is never chased.
 */
export const LOST_SUBMISSION_LOOKUP_AFTER_MS = 2 * 60 * 1000

/**
 * How long the provider must keep denying the post before `failed` is a fact. Matches the 30-minute
 * window the deleted `cleanupStalePosts` used, so nothing waits longer than it used to — the
 * difference is that the verdict is now the provider's rather than a stopwatch's.
 */
export const LOST_SUBMISSION_GIVE_UP_AFTER_MS = 30 * 60 * 1000

/** Rows older than this are past Post for Me's useful retention; leave them for a human. */
const LOST_SUBMISSION_MAX_AGE_MS = 24 * 60 * 60 * 1000

const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X',
}

export interface LostSubmissionSummary {
  scanned: number
  /** Found at the provider; the row now carries its post id and settles normally. */
  adopted: number
  /** The provider denied the post past the deadline; marked failed. */
  confirmedAbsent: number
  /** Not found yet, still inside the deadline. Left alone. */
  stillUnknown: number
  /** We could not ask. Never a verdict; escalated once past the deadline. */
  lookupErrors: number
  escalated: number
}

const EMPTY: LostSubmissionSummary = {
  scanned: 0,
  adopted: 0,
  confirmedAbsent: 0,
  stillUnknown: 0,
  lookupErrors: 0,
  escalated: 0,
}

interface LostRow {
  content_output_id: string
  publisher_id: string
  platform: string
  updated_at: string
  payload?: Record<string, unknown> | null
}

/**
 * Resolve every `uploading` row that carries no provider post id.
 *
 * Called from `/api/cron/poll-postforme-posts`, BEFORE that cron's compliance rollup sweep, so a
 * piece this pass settles is rolled up in the same run.
 */
export async function reconcileLostSubmissions(
  serviceClient: SupabaseClient,
  platforms: readonly SocialPlatform[],
  now: number = Date.now(),
): Promise<LostSubmissionSummary> {
  const lookupBefore = new Date(now - LOST_SUBMISSION_LOOKUP_AFTER_MS).toISOString()
  const maxAge = new Date(now - LOST_SUBMISSION_MAX_AGE_MS).toISOString()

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
    console.error('[reconcile-lost-submissions] query failed:', error.message)
    return { ...EMPTY }
  }

  const rows = (data ?? []) as LostRow[]
  const summary: LostSubmissionSummary = { ...EMPTY, scanned: rows.length }

  for (const row of rows) {
    if (isPostizPostPayload(row.payload)) continue
    const platform = row.platform as SocialPlatform
    const platformName = PLATFORM_NAMES[platform] ?? platform
    const ageMs = now - Date.parse(row.updated_at)
    const pastDeadline = Number.isFinite(ageMs) && ageMs >= LOST_SUBMISSION_GIVE_UP_AFTER_MS

    let found
    try {
      const posts = await findPostsByExternalId(row.content_output_id)
      found = posts[0] ?? null
    } catch (err) {
      // We learned nothing. A provider outage must never become a verdict on a client's post.
      summary.lookupErrors++
      console.error('[reconcile-lost-submissions] provider lookup failed', {
        contentOutputId: row.content_output_id,
        platform,
        error: getErrorMessage(err),
      })
      if (pastDeadline) {
        summary.escalated++
        await reportOpsAlert(serviceClient, {
          kind: 'social_submission_unknown',
          dedupeKey: `${row.content_output_id}:${platform}`,
          message:
            `A ${platformName} submission has been unresolved for over 30 minutes and Post for Me `
            + 'cannot be reached to confirm whether it published. The row is deliberately still '
            + '"uploading" — do NOT re-publish until the account has been checked by hand.',
          context: {
            contentOutputId: row.content_output_id,
            platform,
            publisherId: row.publisher_id,
            updatedAt: row.updated_at,
            lookupError: getErrorMessage(err),
          },
        })
      }
      continue
    }

    if (found) {
      // Adopt the provider's post id. From here the row is indistinguishable from one whose
      // `createPost` returned normally, and the webhook / poll cron settle it.
      //
      // `.eq('status','uploading')` and `.is('external_id', null)` scope the write to the row as we
      // read it: a webhook that settled it in the meantime must not have its result overwritten,
      // and a re-claim that already acquired a NEW post id must not be pointed back at this one.
      const { error: adoptError } = await serviceClient
        .from('content_output_posts')
        .update({ external_id: found.id, payload: { postforme_post_id: found.id, reconciled_by: 'lost-submission-observer' } })
        .eq('content_output_id', row.content_output_id)
        .eq('platform', platform)
        .eq('status', 'uploading')
        .is('external_id', null)
      if (adoptError) {
        summary.lookupErrors++
        console.error('[reconcile-lost-submissions] failed to adopt provider post id:', adoptError.message)
        continue
      }
      summary.adopted++
      console.log('[reconcile-lost-submissions] adopted a lost submission', {
        contentOutputId: row.content_output_id,
        platform,
        postformePostId: found.id,
      })
      continue
    }

    if (!pastDeadline) {
      // Absent, but young. Post for Me may simply not have indexed it yet.
      summary.stillUnknown++
      continue
    }

    // The provider ANSWERED and has no such post. Only now is `failed` a fact.
    await markPostFailed(
      serviceClient,
      row.content_output_id,
      platform,
      'The provider has no record of this submission — it never reached the platform.',
    )
    await notifyPublisher(serviceClient, {
      publisherId: row.publisher_id,
      title: `${platformName} post failed`,
      message: `The ${platformName} post never reached the platform. Nothing was published — you can publish it again.`,
    })
    summary.confirmedAbsent++

    // Settle the piece-level compliance rollup so a regulated piece does not sit in `publishing`.
    // Idempotent: `rollupFromPosts` no-ops while any channel is still uploading, and the cron's own
    // sweep is the backstop for anything this misses.
    try {
      await rollupFromPosts(serviceClient, row.content_output_id, null)
    } catch (err) {
      console.error('[reconcile-lost-submissions] compliance rollup failed:', getErrorMessage(err))
    }
  }

  return summary
}
