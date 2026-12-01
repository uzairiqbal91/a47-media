import { notifyRoutine } from '@/lib/editorial/notify'
import { recordEvent, rejectedPieceIds, transitionItemExecution } from '@/lib/editorial/plan-store'
import {
  FAILURE_REASONS,
  HELD_REASONS,
  failureReason,
  isPublishReviewHold,
  type HeldReason,
} from '@/lib/editorial/types'
import {
  publishContentOutputHeadless,
  type PublishHeadlessResult,
  type PublishRefusalCode,
} from '@/lib/social/publish-headless'

import { ROUTINE_PLATFORM, ownPieceAlreadyOut } from '@/lib/editorial/scheduled-slot'
import { undoPlanStampForTakenBack } from '@/lib/editorial/take-back-approval'
import { approvedVideoCarouselFor, fallsBackToCarousel, isCarouselStory, reelCarouselAtSlot, writePostedPiece } from '@/lib/editorial/video-carousel-swap'
import { approverFor, checksHoldAtSlot } from './approve-from-plan'
import {
  loadSweepItems,
  sliceSpent,
  type SweepContext,
  type SweepItem,
} from './sweep-context'
import { heldLine, publishFailedMessage } from './sweep-copy'

/**
 * ENG-534 (ENG-529 U4/U5 wiring) — hand each made piece to the publisher at its slot time.
 *
 * ── Why the sweep owns the clock and Post for Me does not ──
 * `createPost` accepts a `scheduled_at` and this unit deliberately never sends one. A post handed to
 * the vendor with a schedule goes out AFTER a pause, because the pause is a row in our database and
 * the vendor never sees it. Sweeping our own slot times is the only thing that makes "pausing the
 * routine stops publishing" true, and it is re-checked every tick — a routine paused at 12:59 posts
 * nothing at 13:00.
 *
 * ── There is exactly ONE gate stack, and it is not here ──
 * Every gate — the workspace and onboarding gate, the format matrix, the carousel QA gate, the
 * source-provenance gate, the claim check, the approval gate, the connection lookup and the
 * compliance chokepoint — lives in `publishContentOutputHeadless`. This file starts a compare-and-set
 * and then translates that function's refusal into a state on the plan row and a sentence for the
 * client. It deliberately runs NO pre-checks of its own, not even "is Instagram connected": a second
 * connection lookup here could disagree with the publisher's, which is exactly the shape that
 * authorises against one account and posts through another.
 *
 * ── The three refusals that must NOT become a failure ──
 *   `already_in_flight`   another writer holds the `uploading` claim. Leave it publishing.
 *   `connection_ambiguous` the lookup matched more than one row. "We could not tell" is not "not
 *                          connected"; the piece is HELD for a person, never guessed at.
 *   `provider_error` + `submitted: 'unknown'`
 *                          the request went out and no HTTP status came back. INDETERMINATE, not
 *                          failed. Nothing here retries, refunds, or marks it — `reconcileLostSubmissions`
 *                          asks Post for Me by our `external_id` and settles it.
 */

const MAX_DUE_SCANNED = 100

export interface PublishDispatchDeps {
  publish?: typeof publishContentOutputHeadless
  /** ENG-1234 — the approved video carousel that replaces a carousel at its slot. Test seam. */
  videoCarouselFor?: typeof approvedVideoCarouselFor
  /** ENG-1373 — the approved video carousel of a reel story's own clip that replaces the reel. Test seam. */
  reelCarouselFor?: typeof reelCarouselAtSlot
}

export interface PublishDispatchSummary {
  due: number
  dispatched: number
  held: number
  failed: number
  /** Left `publishing` for an observer to settle: in flight, ambiguous, or an unknown submission. */
  observing: number
  /** ENG-1356 — taken off the schedule because a person rejected the piece. Nothing was sent. */
  dropped: number
}

const EMPTY: PublishDispatchSummary = { due: 0, dispatched: 0, held: 0, failed: 0, observing: 0, dropped: 0 }

/** The one platform this routine publishes to. D1: Instagram only. */
const PLATFORM = ROUTINE_PLATFORM

type RefusalAction =
  | { kind: 'held'; reason: HeldReason }
  | { kind: 'failed'; code: (typeof FAILURE_REASONS)[keyof typeof FAILURE_REASONS] }
  /** Leave the item `publishing`. Something outside this tick decides what happened. */
  | { kind: 'observe' }

/**
 * What a refusal means for the plan row.
 *
 * Spelled out per code rather than defaulted, so a new refusal code added to
 * `PublishRefusalCode` fails to compile here instead of silently falling into "failed" — the
 * direction that tells a client their piece is dead when it may only be waiting.
 */
export function actionForRefusal(code: PublishRefusalCode, submitted?: 'unknown'): RefusalAction {
  // ENG-615 / ENG-712 / ENG-889 slide checks, ENG-987 invented figures, ENG-989 broken lessons — the piece waits for a
  // person. The publisher's code IS the held reason (ENG-1005), so the card names the real problem
  // rather than one shared stand-in.
  if (isPublishReviewHold(code)) return { kind: 'held', reason: code }
  switch (code) {
    case 'no_connection':
      return { kind: 'held', reason: HELD_REASONS.noConnection }
    case 'connection_ambiguous':
      return { kind: 'held', reason: HELD_REASONS.connectionAmbiguous }
    case 'compliance_blocked':
      // A regulated client's piece needs its independent approver. Not broken — waiting.
      return { kind: 'held', reason: HELD_REASONS.complianceApprovalRequired }
    case 'claims_review':
      // ENG-893 — the client's own copy with a claim no source supports; a person approves it first.
      return { kind: 'held', reason: HELD_REASONS.ownCopyClaimsNeedReview }
    case 'pictures_pending':
      // ENG-859 — an article's pictures were still being made at the slot. Not broken — waiting.
      // The routine makes carousels and single cards today, which never carry pending article
      // pictures, so this is a guard for the day it makes articles rather than a live path.
      return { kind: 'held', reason: HELD_REASONS.picturesPending }
    case 'caption_has_blank':
      // ENG-2344 — a person finishes the caption and publishes it. Not broken — waiting.
      return { kind: 'held', reason: HELD_REASONS.captionHasBlank }
    case 'already_in_flight':
      return { kind: 'observe' }
    case 'scheduled_in_plan':
      // ENG-1666 — a hand post's refusal; the routine's own publish IS the slot and never meets it.
      return { kind: 'failed', code: FAILURE_REASONS.publishRefused }
    case 'provider_error':
      return submitted === 'unknown' ? { kind: 'observe' } : { kind: 'failed', code: FAILURE_REASONS.publishFailed }
    case 'media_error':
    // ENG-2492 — the same two outcomes the send used to report as `media_error`, now named before anything
    // is claimed. The slot treats them as it always has.
    case 'media_not_own':
    case 'media_unverified':
      return { kind: 'failed', code: FAILURE_REASONS.publishFailed }
    case 'qa_gate':
      return { kind: 'failed', code: FAILURE_REASONS.carouselQa }
    case 'not_found':
    case 'wrong_workspace':
    case 'not_onboarded':
    case 'approval_gate':
    case 'sources_required':
    case 'claim_check':
    case 'caption_too_long':
    case 'caption_required':
    // ENG-2325 — the publisher already started over once with the new caption (`preparePublish`).
    case 'caption_changed':
    case 'not_postable':
      return { kind: 'failed', code: FAILURE_REASONS.publishRefused }
  }
}

export async function runPublishDispatch(
  ctx: SweepContext,
  deps: PublishDispatchDeps = {},
): Promise<PublishDispatchSummary> {
  const summary = { ...EMPTY }
  const publish = deps.publish ?? publishContentOutputHeadless

  const due = await loadSweepItems(ctx, {
    statuses: ['made'],
    slotAtOnOrBefore: ctx.now,
    orderBy: { column: 'slot_at', ascending: true },
    limit: MAX_DUE_SCANNED,
  })
  summary.due = due.length
  const rejected = await rejectedPieces(ctx, due)
  const reelCarouselFor = deps.reelCarouselFor ?? reelCarouselAtSlot

  for (const entry of due) {
    if (sliceSpent(ctx, 'publish')) break
    // Re-read for the one piece before dropping it: it may have been approved again while the tick ran.
    // ENG-1373 — a reel and the video carousel of its clip are alternatives: a person who rejected the
    // reel and approved the video carousel gets the video carousel at the slot.
    const ownRejected = rejected.has(entry.item.content_output_id ?? '') && (await rejectedPieces(ctx, [entry])).size > 0
    const outcome = ownRejected && !(await reelCarouselFor(ctx.service, entry.plan.client_workspace_id, entry.item)).replacement
      ? await dropRejected(ctx, entry, ['made'])
      : await dispatchOne(ctx, entry, publish, deps.videoCarouselFor ?? approvedVideoCarouselFor, reelCarouselFor)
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

    if (outcome === 'dispatched') summary.dispatched += 1
    else if (outcome === 'held') summary.held += 1
    else if (outcome === 'failed') summary.failed += 1
    else if (outcome === 'observing') summary.observing += 1
    else if (outcome === 'dropped') summary.dropped += 1
  }

  return summary
}

type DispatchOutcome = 'dispatched' | 'held' | 'failed' | 'observing' | 'dropped' | 'lost_claim'

async function dispatchOne(
  ctx: SweepContext,
  entry: SweepItem,
  publish: typeof publishContentOutputHeadless,
  videoCarouselFor: typeof approvedVideoCarouselFor,
  reelCarouselFor: typeof reelCarouselAtSlot,
): Promise<DispatchOutcome> {
  const { item, plan, routine } = entry

  // Publishing switched off, or a routine pointed at some platform this unit does not publish to.
  // The piece is MADE and stays made — held, visible, and takeable forward by a person.
  const platforms = Array.isArray(routine.platforms) ? routine.platforms : []
  if (!routine.publish_enabled || !platforms.includes(PLATFORM)) {
    return holdItem(ctx, entry, HELD_REASONS.publishingDisabled, ['made'], {
      publish_enabled: routine.publish_enabled,
      platforms,
    })
  }

  // ENG-1862 — a person took this story's approval back: it waits for them, whatever else is true.
  // The claim below also refuses a marked row, for a take-back that lands after this read.
  if (item.approval_taken_back_at) {
    if (item.content_output_id) await undoPlanStampForTakenBack(ctx.service, item.content_output_id)
    // Only while still taken back: a person who approved it again since this read has the last word.
    return holdItem(ctx, entry, HELD_REASONS.approvalTakenBack, ['made'], { taken_back_at: item.approval_taken_back_at }, ['approval_taken_back_at'])
  }

  if (!item.content_output_id) {
    // `made` is only ever written with a `content_output_id`, by this unit's two settlement paths.
    // A row without one is a state nothing produces; failing it beats publishing something else.
    return failItem(ctx, entry, FAILURE_REASONS.publishRefused,
      'the piece was marked made but no content was attached to it', ['made'])
  }

  // ENG-892 — a piece the plan would not approve because its own checks failed (a broken client
  // lesson, a lesson check that could not run, a failed slide check) waits for a person: held, not
  // failed. After the gate's own classifications — see `checksHoldAtSlot`.
  const checksHold = await checksHoldAtSlot(ctx.service, {
    plan,
    item,
    routine,
    contentOutputId: item.content_output_id,
  })
  if (checksHold) {
    // ENG-987 — a figure the sources do not hold, and ENG-989 — a client lesson still broken, are
    // each named as their own reason (figures first); the full list rides along.
    const reason = checksHold.some((blocker) => blocker.check === HELD_REASONS.inventedNumbers)
      ? HELD_REASONS.inventedNumbers
      : checksHold.some((blocker) => blocker.check === HELD_REASONS.lessonReview)
        ? HELD_REASONS.lessonReview
        : HELD_REASONS.checksNeedReview
    return holdItem(ctx, entry, reason, ['made'], { blockers: checksHold })
  }

  // ENG-1234 — a video carousel a person approved for this carousel story posts INSTEAD of it, at its
  // slot (never both). Not approved by now, or stale: the plain carousel posts on time.
  // ENG-1373 — likewise a video carousel of a reel story's own clip, approved by a person, posts
  // instead of the reel. Chosen but not approved by now: the reel posts only if a person approved it.
  const reelSlot = isCarouselStory(item) ? null : await reelCarouselFor(ctx.service, plan.client_workspace_id, item)
  if (reelSlot && !reelSlot.replacement && !reelSlot.ownApproved) {
    return holdItem(ctx, entry, HELD_REASONS.videoNotWatched, ['made'], {
      reason: 'the video carousel chosen for this slot is not approved, and the reel was not approved either',
    })
  }
  const chosen = isCarouselStory(item)
    ? await videoCarouselFor(ctx.service, plan.client_workspace_id, item.content_output_id)
    : reelSlot?.replacement ?? null
  // ENG-1666 — the story's own piece already went out by hand ("Post now anyway"): its alternative
  // never posts as well. The own piece's claim below then finds it in flight and the settlement
  // records it. A read that fails decides nothing: the next tick asks again.
  const ownOut = chosen ? await ownPieceAlreadyOut(ctx.service, item.content_output_id) : false
  if (ownOut === null) return 'lost_claim'
  const replacement = ownOut ? null : chosen
  // A video carousel is a carousel wherever it posts; only the item's own reel goes to reels.
  const placementOf = (contentOutputId: string): 'reels' | 'timeline' =>
    contentOutputId === item.content_output_id && item.format_delivered === 'clip_reel' ? 'reels' : 'timeline'
  const claimed = await transitionItemExecution(ctx.service, {
    itemId: item.id,
    from: ['made'],
    to: 'publishing',
    patch: { publish_scheduled_at: ctx.now.toISOString() },
    whereNull: ['approval_taken_back_at'],
  })
  if (!claimed) return 'lost_claim'
  // The piece posted is recorded (or an old record cleared) before anything is sent: the settlement
  // reads it. A write that cannot land puts the item back for the next tick rather than risk a mismatch.
  if (!(await writePostedPiece(ctx.service, item.id, replacement))) {
    await transitionItemExecution(ctx.service, { itemId: item.id, from: ['publishing'], to: 'made', patch: { publish_scheduled_at: null } })
    return 'lost_claim'
  }

  const publishPiece = (contentOutputId: string) => publish(ctx.service, {
    contentOutputId,
    workspaceId: plan.client_workspace_id,
    platform: PLATFORM,
    // The HUMAN whose decision authorises this: the client who answered this pick, else whoever
    // confirmed the day, else — for a silence confirmation — the routine's owner. The same
    // resolution the approval stamp used, from the same helper, so the two can never disagree.
    actorUserId: approverFor(item, plan, routine),
    // The account the post is BOOKED to. Always the routine owner: a client who confirms someone
    // else's plan must not become the publisher of record.
    publisherUserId: routine.owner_user_id,
    placement: placementOf(contentOutputId),
    reason: {
      kind: 'daily_routine',
      planId: plan.id,
      planItemId: item.id,
      // ENG-1072 — a piece a person approved on its own (a refreshed story) is a human decision.
      decisionKind: item.decided_by ? 'human' : plan.confirmation_kind ?? 'silence',
    },
  })

  let result: PublishHeadlessResult
  let replacementRefused: string | null = null
  try {
    result = await publishPiece(replacement ?? item.content_output_id)
    // ENG-1373 — a reel never posts in place of its video carousel unless a person approved the reel:
    // the video carousel's own refusal then stands (the card says why), never a reel nobody watched.
    if (replacement && !result.ok && fallsBackToCarousel(result.refusal.code, result.submitted) && (reelSlot?.ownApproved ?? true)) {
      // ENG-1234 — the video carousel itself was refused before anything was sent: the plain carousel
      // posts. Only if the record is cleared first (else the item waits as refused below).
      replacementRefused = result.refusal.code
      if (await writePostedPiece(ctx.service, item.id, null)) result = await publishPiece(item.content_output_id)
    }
  } catch (error) {
    // A THROW is not a refusal. We do not know whether `createPost` was reached, so the row stays
    // `publishing` and the lost-submission observer decides. Never retry here.
    console.error('[editorial-sweep] publish threw; leaving the piece in flight', {
      itemId: item.id,
      error: error instanceof Error ? error.message : 'unknown error',
    })
    await recordEvent(ctx.service, {
      planId: plan.id,
      itemId: item.id,
      workspaceId: plan.client_workspace_id,
      eventType: 'publish_dispatched',
      actorKind: 'system',
      payload: { outcome: 'threw', headline: item.headline },
    })
    return 'observing'
  }

  if (result.ok) {
    await transitionItemExecution(ctx.service, {
      itemId: item.id,
      from: ['publishing'],
      to: 'publishing',
      patch: { post_id: result.postRowId, failure_reason: null },
    })
    await recordEvent(ctx.service, {
      planId: plan.id,
      itemId: item.id,
      workspaceId: plan.client_workspace_id,
      eventType: 'publish_dispatched',
      actorKind: 'system',
      payload: {
        post_id: result.postRowId,
        external_id: result.externalId,
        placement: placementOf(replacement && !replacementRefused ? replacement : item.content_output_id),
        decision_kind: plan.confirmation_kind,
        sources_omitted: result.sourcesOmitted,
        headline: item.headline,
        // ENG-1234 — which piece went out, and why a video carousel did not.
        ...(replacement && !replacementRefused ? { posted_piece: replacement } : {}),
        ...(replacementRefused ? { video_carousel_refused: replacementRefused } : {}),
      },
    })
    return 'dispatched'
  }

  const action = actionForRefusal(result.refusal.code, result.submitted)
  if (action.kind === 'observe') {
    // NOT a `publish_stalled` event: that type is the publish settlement's "already told the client"
    // marker, and writing it here would silence the notice a genuinely stuck submission needs.
    await recordEvent(ctx.service, {
      planId: plan.id,
      itemId: item.id,
      workspaceId: plan.client_workspace_id,
      eventType: 'publish_dispatched',
      actorKind: 'system',
      payload: {
        outcome: 'observing',
        code: result.refusal.code,
        reason: result.refusal.reason,
        submitted: result.submitted ?? null,
        headline: item.headline,
      },
    })
    return 'observing'
  }

  if (action.kind === 'held') {
    return holdItem(ctx, entry, action.reason, ['publishing'], {
      code: result.refusal.code,
      gate: result.refusal.gate,
      reason: result.refusal.reason,
    })
  }

  // ENG-1356 — rejected between the read before the loop and the send: the approval gate refused it
  // for that, so it is dropped as rejected rather than failed. Nothing was sent.
  if (result.refusal.code === 'approval_gate' && (await rejectedPieces(ctx, [entry])).size > 0) {
    return dropRejected(ctx, entry, ['publishing'])
  }

  return failItem(ctx, entry, action.code, result.refusal.reason, ['publishing'])
}

/**
 * ENG-1356 — the due items' pieces a person REJECTED, in one read. Such a piece leaves the schedule at
 * its slot, quietly: nothing is sent and the card says it was rejected. Sending it only to have the
 * approval gate refuse it turned the client's own "no" into a red failure. The item's own piece
 * decides (a video carousel never posts in place of a rejected carousel), and it is read at the slot,
 * so a piece approved again before then still posts. A failed read says "none": the publish gate
 * still refuses a rejected piece, so going on is safe.
 */
async function rejectedPieces(ctx: SweepContext, entries: readonly SweepItem[]): Promise<Set<string>> {
  try {
    return await rejectedPieceIds(ctx.service, entries.map((entry) => entry.item.content_output_id ?? ''))
  } catch (error) {
    console.error('[editorial-sweep] review status read failed; the publish gate decides', {
      error: error instanceof Error ? error.message : 'unknown error',
    })
    return new Set()
  }
}

async function dropRejected(
  ctx: SweepContext,
  entry: SweepItem,
  from: Parameters<typeof transitionItemExecution>[1]['from'],
): Promise<DispatchOutcome> {
  const dropped = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from,
    to: 'cancelled',
    patch: { failure_reason: failureReason(FAILURE_REASONS.rejected, 'The piece was rejected, so it was not posted.') },
  })
  if (!dropped) return 'lost_claim'

  // No notification: the person who rejected it already knows.
  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: entry.item.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'cancelled',
    actorKind: 'system',
    payload: { from: from[0], reason: FAILURE_REASONS.rejected, headline: entry.item.headline },
  })
  return 'dropped'
}

async function holdItem(
  ctx: SweepContext,
  entry: SweepItem,
  reason: HeldReason,
  from: Parameters<typeof transitionItemExecution>[1]['from'],
  payload: Record<string, unknown>,
  whereNotNull?: string[],
): Promise<DispatchOutcome> {
  const held = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from,
    to: 'held',
    patch: { held_reason: reason },
    ...(whereNotNull ? { whereNotNull } : {}),
  })
  if (!held) return 'lost_claim'

  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: entry.item.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'held',
    actorKind: 'system',
    payload: { held_reason: reason, headline: entry.item.headline, ...payload },
  })

  // ENG-1862 — a take-back is a person's own act, and nobody is messaged about it (Andre, 3 Nov).
  if (reason !== HELD_REASONS.approvalTakenBack) await notifyRoutine(ctx.service, {
    ownerUserId: entry.routine.owner_user_id,
    type: 'morning_card_held',
    title: 'A piece is waiting to be posted',
    message: heldLine(entry.item.headline, reason),
    href: `/w/${entry.plan.client_workspace_id}/today`,
    planId: entry.plan.id,
  })
  return 'held'
}

async function failItem(
  ctx: SweepContext,
  entry: SweepItem,
  code: (typeof FAILURE_REASONS)[keyof typeof FAILURE_REASONS],
  detail: string,
  from: Parameters<typeof transitionItemExecution>[1]['from'],
): Promise<DispatchOutcome> {
  const failed = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from,
    to: 'failed',
    patch: { failure_reason: failureReason(code, detail) },
  })
  if (!failed) return 'lost_claim'

  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: entry.item.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'publish_failed',
    actorKind: 'system',
    payload: { code, reason: detail, headline: entry.item.headline },
  })

  await notifyRoutine(ctx.service, {
    ownerUserId: entry.routine.owner_user_id,
    type: 'system',
    title: 'A piece could not be posted',
    message: publishFailedMessage(entry.item.headline, detail),
    href: `/w/${entry.plan.client_workspace_id}/today`,
    planId: entry.plan.id,
  })
  return 'failed'
}
