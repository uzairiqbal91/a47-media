import { notifyRoutine } from '@/lib/editorial/notify'
import { recordEvent, transitionItemExecution } from '@/lib/editorial/plan-store'
import { FAILURE_REASONS, failureReason } from '@/lib/editorial/types'

import {
  loadSweepItems,
  sliceSpent,
  type SweepContext,
  type SweepItem,
} from './sweep-context'
import { publishFailedMessage, publishStalledMessage } from './sweep-copy'

/**
 * ENG-534 (ENG-529 U4) — settle the pieces that were handed to Post for Me.
 *
 * ── `content_output_posts.status` is the social truth ──
 * The webhook (`/api/social/webhook`) and the poll cron (`/api/cron/poll-postforme-posts`) move a
 * row `uploading → completed | failed`. Nothing in this file talks to Post for Me and nothing here
 * decides an outcome: it COPIES a settled one onto the plan row so the card can show it. Two writers
 * deciding whether a post published is how a client's card and their Instagram account disagree.
 *
 * ── Silence is never a failure ──
 * A row still `uploading` after forty minutes is TOLD ABOUT, once, and left exactly where it is. The
 * deleted `cleanupStalePosts` flipped such rows to `failed` without asking the provider, which
 * re-armed a second `createPost` for a post that may already have been live — two posts on a
 * client's account, from a timeout. `reconcileLostSubmissions` is the thing that asks; this sweep
 * waits for its answer.
 *
 * ── The one thing this file DOES decide ──
 * A piece in `publishing` with NO post row at all, past the stall window, goes back to `made`.
 * `try_claim_post_upload` writes that row BEFORE `createPost`, so its absence proves nothing was
 * ever submitted — the dispatch died between the CAS and the claim. Returning it to `made` lets the
 * slot sweep try again; leaving it would strand a piece that was never sent anywhere.
 */

/** How long a submission may sit unsettled before the client is told we are still checking. */
export const PUBLISH_STALL_MS = 40 * 60 * 1000

const MAX_IN_FLIGHT_SCANNED = 100
const PLATFORM = 'instagram'

interface PostProbe {
  id: string
  status: string
  url: string | null
  error_message: string | null
  external_id: string | null
  updated_at: string | null
}

export interface PublishSettlementSummary {
  inFlight: number
  published: number
  failed: number
  /** Told the client we are still checking. Once per piece. */
  stalled: number
  /** Returned to `made` because nothing was ever submitted. */
  reset: number
  waiting: number
}

const EMPTY: PublishSettlementSummary = {
  inFlight: 0,
  published: 0,
  failed: 0,
  stalled: 0,
  reset: 0,
  waiting: 0,
}

export async function runPublishSettlement(ctx: SweepContext): Promise<PublishSettlementSummary> {
  const summary = { ...EMPTY }

  const items = await loadSweepItems(ctx, {
    statuses: ['publishing'],
    orderBy: { column: 'updated_at', ascending: true },
    limit: MAX_IN_FLIGHT_SCANNED,
    // The ONE sweep that runs for a stopped routine. A piece handed to Post for Me before a pause is
    // deliberately left `publishing` by `cancelUnexecutedItems`; without this it would sit there for
    // good and the card would never learn whether it posted. Recording what the provider already did
    // is not doing work for a paused routine.
    includeStoppedRoutines: true,
  })
  summary.inFlight = items.length

  for (const entry of items) {
    if (sliceSpent(ctx, 'publishSettlement')) break
    const outcome = await settleOne(ctx, entry)
    // `waiting` is left out on purpose: a run row for every tick that merely looked at an in-flight
    // submission would bury the ticks where a post actually settled.
    if (outcome !== 'waiting') {
      await ctx.ledger.note(
        {
          routineId: entry.routine.id,
          workspaceId: entry.plan.client_workspace_id,
          planId: entry.plan.id,
          kind: 'publish',
        },
        outcome,
        { failed: outcome === 'failed' },
      )
    }
    if (outcome === 'published') summary.published += 1
    else if (outcome === 'failed') summary.failed += 1
    else if (outcome === 'stalled') summary.stalled += 1
    else if (outcome === 'reset') summary.reset += 1
    else summary.waiting += 1
  }

  return summary
}

type SettleOutcome = 'published' | 'failed' | 'stalled' | 'reset' | 'waiting'

async function settleOne(ctx: SweepContext, entry: SweepItem): Promise<SettleOutcome> {
  const { item, plan, routine } = entry
  if (!item.content_output_id) return 'waiting'

  const post = await readPost(ctx, item.content_output_id)
  const ageMs = ctx.now.getTime() - new Date(item.updated_at).getTime()

  if (!post) {
    if (ageMs < PUBLISH_STALL_MS) return 'waiting'
    // No `content_output_posts` row exists, so `try_claim_post_upload` never ran and `createPost`
    // was never reached. Nothing is in flight; put the piece back where the slot sweep can find it.
    const reset = await transitionItemExecution(ctx.service, {
      itemId: item.id,
      from: ['publishing'],
      to: 'made',
      patch: { post_id: null, publish_scheduled_at: null },
    })
    if (!reset) return 'waiting'
    await recordEvent(ctx.service, {
      planId: plan.id,
      itemId: item.id,
      workspaceId: plan.client_workspace_id,
      // `publish_reset`, not `publish_stalled`: the latter is this file's own "already told the
      // client" marker, and a reset must not silence a later, real stall notice for the same piece.
      eventType: 'publish_reset',
      actorKind: 'system',
      payload: { outcome: 'never_submitted', age_minutes: Math.round(ageMs / 60_000), headline: item.headline },
    })
    return 'reset'
  }

  if (post.status === 'completed') {
    const published = await transitionItemExecution(ctx.service, {
      itemId: item.id,
      from: ['publishing'],
      to: 'published',
      patch: {
        post_id: post.id,
        published_at: post.updated_at ?? ctx.now.toISOString(),
        published_url: post.url,
        failure_reason: null,
      },
    })
    if (!published) return 'waiting'
    await recordEvent(ctx.service, {
      planId: plan.id,
      itemId: item.id,
      workspaceId: plan.client_workspace_id,
      eventType: 'published',
      actorKind: 'system',
      payload: {
        post_id: post.id,
        url: post.url,
        external_id: post.external_id,
        decision_kind: plan.confirmation_kind,
        auto_approved: item.auto_approved,
        headline: item.headline,
      },
    })
    return 'published'
  }

  if (post.status === 'failed') {
    const detail = post.error_message || 'Instagram refused the post'
    const failed = await transitionItemExecution(ctx.service, {
      itemId: item.id,
      from: ['publishing'],
      to: 'failed',
      patch: { post_id: post.id, failure_reason: failureReason(FAILURE_REASONS.publishFailed, detail) },
    })
    if (!failed) return 'waiting'
    await recordEvent(ctx.service, {
      planId: plan.id,
      itemId: item.id,
      workspaceId: plan.client_workspace_id,
      eventType: 'publish_failed',
      actorKind: 'system',
      payload: { post_id: post.id, reason: detail, headline: item.headline },
    })
    await notifyRoutine(ctx.service, {
      ownerUserId: routine.owner_user_id,
      type: 'system',
      title: 'A piece could not be posted',
      message: publishFailedMessage(item.headline, detail),
      href: `/w/${plan.client_workspace_id}/today`,
      planId: plan.id,
    })
    return 'failed'
  }

  // Still `uploading` or `queued`. Leave it — and say so ONCE, past the window.
  if (ageMs < PUBLISH_STALL_MS) return 'waiting'
  if (await alreadyToldAboutStall(ctx, item.id)) return 'waiting'

  await recordEvent(ctx.service, {
    planId: plan.id,
    itemId: item.id,
    workspaceId: plan.client_workspace_id,
    eventType: 'publish_stalled',
    actorKind: 'system',
    payload: {
      outcome: 'in_flight',
      post_status: post.status,
      external_id: post.external_id,
      age_minutes: Math.round(ageMs / 60_000),
      headline: item.headline,
    },
  })

  await notifyRoutine(ctx.service, {
    ownerUserId: routine.owner_user_id,
    type: 'system',
    title: 'Still checking on a post',
    message: publishStalledMessage(item.headline, Math.round(ageMs / 60_000)),
    href: `/w/${plan.client_workspace_id}/today`,
    planId: plan.id,
  })
  return 'stalled'
}

async function readPost(ctx: SweepContext, contentOutputId: string): Promise<PostProbe | null> {
  const { data, error } = await ctx.service
    .from('content_output_posts')
    .select('id, status, url, error_message, external_id, updated_at')
    .eq('content_output_id', contentOutputId)
    .eq('platform', PLATFORM)
    .maybeSingle()

  // A read failure is not "no post row". Treating it as one would send a live submission back to
  // `made` and publish the piece twice.
  if (error) throw new Error(`content_output_posts read failed: ${error.message}`)
  return (data as PostProbe | null) ?? null
}

/**
 * Have we already told the client about this stall?
 *
 * The audit trail is the marker: one `publish_stalled` event per piece is enough, and the alternative
 * — a column on the item, or a per-tick notification — is either a migration for one boolean or a
 * bell that rings every minute for forty minutes about a post that may be perfectly fine.
 */
async function alreadyToldAboutStall(ctx: SweepContext, itemId: string): Promise<boolean> {
  const { data, error } = await ctx.service
    .from('daily_plan_events')
    .select('id')
    .eq('item_id', itemId)
    .eq('event_type', 'publish_stalled')
    .limit(1)

  if (error) {
    // Never let an audit read decide the piece's fate. Not knowing means not notifying again — the
    // quiet direction, since a duplicate warning is worse than a missing one about a live post.
    console.error('[editorial-sweep] stall-notice lookup failed', { itemId, error: error.message })
    return true
  }
  return ((data ?? []) as unknown[]).length > 0
}
