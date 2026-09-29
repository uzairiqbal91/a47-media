import type { SupabaseClient } from '@supabase/supabase-js'

import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { recordEvent } from '@/lib/editorial/plan-store'
import type { DailyPlanItemRow, DailyPlanRow, EditorialRoutineRow } from '@/types/database'

/**
 * ENG-534 — stamp `content_outputs.review_status = 'approved'` FROM THE DECISION ON THE PLAN ROW.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────────
 * THIS IS THE FILE THAT REVERSES "A HUMAN ALWAYS APPROVES". READ IT BEFORE CHANGING IT.
 * ─────────────────────────────────────────────────────────────────────────────────────────────────
 *
 * `review_status = 'approved'` is the exact value `blockedByApprovalGate` clears on, across every
 * publish surface. ENG-267 deleted the last thing that wrote it unattended, and
 * `src/lib/agent/__tests__/auto-approve-removed.test.ts` keeps it deleted. That test is untouched
 * by this unit and stays green, because what it forbids is a DIFFERENT act:
 *
 *   ENG-267's defect            the agent scored its own output and wrote `approved` from that
 *                               score. The input to the decision was the model's own opinion of the
 *                               model's own work, and no person was anywhere in it.
 *
 *   what this does              reads a decision a PERSON was given 2.5 hours to make on a card
 *                               that named the story, the angle, the sources and the risk — and
 *                               that they either answered or, by an agreed rule stated on that same
 *                               card, let stand. Nothing the model produced is an input.
 *
 * The distinction survives in the database rather than in this comment: `daily_plans.confirmation_kind`
 * is `human` or `silence` forever, `daily_plan_items.auto_approved` records it per piece, and the
 * `approved_from_plan` event written here carries both. If D5 turns out to be wrong, the number that
 * shows it is already being collected.
 *
 * ── The narrowing this file is responsible for ──
 * A REGULATED workspace is NOT stamped. Its approval must be an independent human approver through
 * the compliance gate — `/api/content-feed/[id]/review` refuses the same write for the same reason
 * ("a shadow approval with no separation-of-duties, on a different column than the compliance gate
 * reads"), and a routine that stamped it would be doing exactly that from a cron. The piece is made,
 * left unapproved, and then HELD at its slot with `compliance_approval_required`, which is what the
 * client is told. The routine's own decision authorises PUBLISHING, never compliance.
 *
 * ENG-893 narrows it once more: a piece of the client's own copy with a claim no source supports
 * (`content_class = 'own_copy_unsupported'`) is not stamped either. The publish sweep holds it at its
 * slot (`own_copy_claims_need_review`) until a person approves it.
 *
 * ── The CAS is on the review status ──
 * Only `draft` and `pending_review` are stamped. A piece a person REJECTED must stay rejected — it
 * then fails the approval gate at publish time and the client is told the piece was refused, which
 * is the truth. A piece already `approved` or `published` is left alone so a re-run cannot rewrite
 * whose approval it was.
 */

export type ApprovalSkipReason =
  /** A regulated client. Its approver is a person, through the compliance gate. */
  | 'regulated'
  /**
   * ENG-893 — the client's own copy makes a claim no source supports (`own_copy_unsupported`). The
   * plan decided which STORY runs, hours before anyone could see that claim, so a person approves it.
   */
  | 'claims_need_review'
  /** Already approved, already published, or explicitly rejected by a person. */
  | 'already_decided'
  | 'not_found'

export type ApprovalOutcome =
  | { stamped: true; reviewedBy: string }
  | { stamped: false; reason: ApprovalSkipReason; currentStatus?: string | null }

/**
 * Who the approval is recorded as.
 *
 * The person who actually decided, if there is one: the client who tapped Keep or Swap on this
 * pick, else whoever tapped Confirm for the day. Only when NOBODY touched it — a silence
 * confirmation — does it fall to the routine's owner, who is the account the routine publishes and
 * spends as. Recording the owner for a decision a different person made would erase the one fact
 * that makes a human confirmation different from silence.
 */
export function approverFor(
  item: Pick<DailyPlanItemRow, 'decided_by'>,
  plan: Pick<DailyPlanRow, 'confirmed_by'>,
  routine: Pick<EditorialRoutineRow, 'owner_user_id'>,
): string {
  return item.decided_by ?? plan.confirmed_by ?? routine.owner_user_id
}

export async function stampApprovalFromPlan(
  service: SupabaseClient,
  params: {
    plan: DailyPlanRow
    item: DailyPlanItemRow
    routine: EditorialRoutineRow
    contentOutputId: string
  },
): Promise<ApprovalOutcome> {
  const { plan, item, routine, contentOutputId } = params

  if (await isRegulatedWorkspace(service, plan.client_workspace_id)) {
    await recordApproval(service, params, { stamped: false, reason: 'regulated' })
    return { stamped: false, reason: 'regulated' }
  }

  // ENG-893 — read from the server-managed class (the trigger refuses a client write to it), never
  // from the per-slide flags on `carousel_copy`, which the browser edits. Only a piece the CAS below
  // would stamp is skipped for it; an already-decided one keeps its own, truer reason.
  const { data: classRow, error: classError } = await service
    .from('content_outputs')
    .select('content_class, review_status')
    .eq('id', contentOutputId)
    .maybeSingle()
  if (classError) throw new Error(`content_outputs class read failed: ${classError.message}`)
  const classed = classRow as { content_class?: string | null; review_status?: string | null } | null
  if (
    classed?.content_class === 'own_copy_unsupported'
    && (classed.review_status === 'draft' || classed.review_status === 'pending_review')
  ) {
    await recordApproval(service, params, { stamped: false, reason: 'claims_need_review' })
    return { stamped: false, reason: 'claims_need_review' }
  }

  const reviewedBy = approverFor(item, plan, routine)
  const { data, error } = await service
    .from('content_outputs')
    .update({
      review_status: 'approved',
      reviewed_by: reviewedBy,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', contentOutputId)
    .in('review_status', ['draft', 'pending_review'])
    .select('id, review_status')
    .maybeSingle()

  if (error) throw new Error(`content_outputs approval write failed: ${error.message}`)

  if (data) {
    await recordApproval(service, params, { stamped: true, reviewedBy })
    return { stamped: true, reviewedBy }
  }

  // The CAS matched nothing. Read back WHY, because "already approved" and "a person rejected it"
  // are different facts and only one of them is a problem — the publish gate refuses the second.
  const { data: current } = await service
    .from('content_outputs')
    .select('id, review_status')
    .eq('id', contentOutputId)
    .maybeSingle()

  const currentStatus = (current as { review_status?: string | null } | null)?.review_status ?? null
  const reason: ApprovalSkipReason = current ? 'already_decided' : 'not_found'
  await recordApproval(service, params, { stamped: false, reason, currentStatus })
  return { stamped: false, reason, currentStatus }
}

/** The audit row. Written on EVERY outcome, including the ones that stamped nothing. */
async function recordApproval(
  service: SupabaseClient,
  params: { plan: DailyPlanRow; item: DailyPlanItemRow; contentOutputId: string },
  outcome:
    | { stamped: true; reviewedBy: string }
    | { stamped: false; reason: ApprovalSkipReason; currentStatus?: string | null },
): Promise<void> {
  const { plan, item, contentOutputId } = params
  await recordEvent(service, {
    planId: plan.id,
    itemId: item.id,
    workspaceId: plan.client_workspace_id,
    eventType: 'approved_from_plan',
    // NOT `human` even for a human confirmation: the person decided which STORY runs, hours before
    // this piece existed. The act recorded here is the system carrying that decision forward.
    actorKind: 'system',
    actorUserId: outcome.stamped ? outcome.reviewedBy : null,
    payload: {
      content_output_id: contentOutputId,
      stamped: outcome.stamped,
      // The two numbers §7 said would tell us whether D5 was wrong.
      decision_kind: plan.confirmation_kind,
      auto_approved: item.auto_approved,
      ...(outcome.stamped
        ? { reviewed_by: outcome.reviewedBy }
        : { skip_reason: outcome.reason, current_review_status: outcome.currentStatus ?? null }),
    },
  })
}

/**
 * ENG-635 — take back a plan stamp when the client stops the piece on Today.
 *
 * Today stop WINS over `approved_from_plan`. It does NOT override a later explicit Library Approve
 * (`POST /api/content-feed/[id]/review`), which rewrites `reviewed_at` after the stamp event.
 * Never writes `rejected`. Never touches `published`. The CAS is `approved` → `draft` only.
 */
export type WithdrawSkipReason =
  | 'not_found'
  | 'already_left'
  | 'not_approved'
  | 'not_plan_stamped'
  | 'later_human_approve'
  | 'cas_miss'

export type WithdrawOutcome =
  | { withdrawn: true }
  | { withdrawn: false; reason: WithdrawSkipReason; currentStatus?: string | null }

export const PLAN_CANCELLED_PUBLISH_MESSAGE =
  'This piece was stopped on Today and is no longer approved to publish.'

interface PlanStamp {
  createdAt: string
}

/**
 * Latest `approved_from_plan` that actually stamped this output.
 *
 * A later `stamped: false` (re-run, already_decided) must not hide the stamp that wrote `approved`.
 * `payload->>stamped` is PostgREST's jsonb-as-text accessor — FakeSupabase models it the same way.
 */
async function latestStampedPlanApproval(
  service: SupabaseClient,
  params: { itemId: string; contentOutputId: string },
): Promise<PlanStamp | null> {
  const { data, error } = await service
    .from('daily_plan_events')
    .select('created_at, payload')
    .eq('item_id', params.itemId)
    .eq('event_type', 'approved_from_plan')
    .eq('payload->>stamped', 'true')
    .eq('payload->>content_output_id', params.contentOutputId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw new Error(`approved_from_plan lookup failed: ${error.message}`)
  const createdAt = (data as { created_at?: string } | null)?.created_at
  return createdAt ? { createdAt } : null
}

function isLaterHumanApprove(reviewedAt: string | null | undefined, stampCreatedAt: string): boolean {
  return Boolean(reviewedAt && reviewedAt > stampCreatedAt)
}

async function isStillPlanStampedApproval(
  service: SupabaseClient,
  params: {
    itemId: string
    contentOutputId: string
    reviewStatus: string | null
    reviewedAt: string | null
  },
): Promise<boolean> {
  if (params.reviewStatus !== 'approved') return false
  const stamp = await latestStampedPlanApproval(service, params)
  if (!stamp) return false
  if (isLaterHumanApprove(params.reviewedAt, stamp.createdAt)) return false
  return true
}

export async function withdrawApprovalFromPlan(
  service: SupabaseClient,
  params: {
    planId: string
    itemId: string
    workspaceId: string
    contentOutputId: string
    actorUserId?: string | null
  },
): Promise<WithdrawOutcome> {
  const { itemId, contentOutputId } = params

  const { data: output, error } = await service
    .from('content_outputs')
    .select('id, review_status, reviewed_at')
    .eq('id', contentOutputId)
    .maybeSingle()

  if (error) throw new Error(`content_outputs withdraw read failed: ${error.message}`)

  const current = output as { review_status?: string | null; reviewed_at?: string | null } | null
  const currentStatus = current?.review_status ?? null

  if (!current) {
    await recordWithdraw(service, params, { withdrawn: false, reason: 'not_found' })
    return { withdrawn: false, reason: 'not_found' }
  }

  if (currentStatus === 'published') {
    await recordWithdraw(service, params, { withdrawn: false, reason: 'already_left', currentStatus })
    return { withdrawn: false, reason: 'already_left', currentStatus }
  }

  if (currentStatus !== 'approved') {
    await recordWithdraw(service, params, { withdrawn: false, reason: 'not_approved', currentStatus })
    return { withdrawn: false, reason: 'not_approved', currentStatus }
  }

  const stamp = await latestStampedPlanApproval(service, { itemId, contentOutputId })
  if (!stamp) {
    await recordWithdraw(service, params, { withdrawn: false, reason: 'not_plan_stamped', currentStatus })
    return { withdrawn: false, reason: 'not_plan_stamped', currentStatus }
  }

  if (isLaterHumanApprove(current.reviewed_at, stamp.createdAt)) {
    await recordWithdraw(service, params, {
      withdrawn: false,
      reason: 'later_human_approve',
      currentStatus,
    })
    return { withdrawn: false, reason: 'later_human_approve', currentStatus }
  }

  const { data, error: casError } = await service
    .from('content_outputs')
    .update({ review_status: 'draft' })
    .eq('id', contentOutputId)
    .eq('review_status', 'approved')
    .select('id, review_status')
    .maybeSingle()

  if (casError) throw new Error(`content_outputs withdraw write failed: ${casError.message}`)

  if (data) {
    await recordWithdraw(service, params, { withdrawn: true })
    return { withdrawn: true }
  }

  await recordWithdraw(service, params, { withdrawn: false, reason: 'cas_miss', currentStatus })
  return { withdrawn: false, reason: 'cas_miss', currentStatus }
}

/**
 * Refuse a manual publish when the linked plan item is cancelled AND the approval is still the
 * plan stamp. A later Library Approve is allowed to publish. `published` has already left.
 *
 * Lives beside `blockedByApprovalGate`, not inside it: that helper is a pure `review_status` /
 * regulated check keyed on server-owned `client_workspace_id` and must stay that.
 */
export async function blockedByCancelledPlanItem(
  service: SupabaseClient,
  contentOutputId: string,
): Promise<string | null> {
  try {
    if (typeof service?.from !== 'function') return null

    const { data: cancelled, error } = await service
      .from('daily_plan_items')
      .select('id')
      .eq('content_output_id', contentOutputId)
      .eq('execution_status', 'cancelled')
      .maybeSingle()

    if (error) {
      console.error('[cancelled-plan-gate] item lookup failed', {
        contentOutputId,
        error: error.message,
      })
      return null
    }
    if (!cancelled) return null

    const { data: output, error: outputError } = await service
      .from('content_outputs')
      .select('id, review_status, reviewed_at')
      .eq('id', contentOutputId)
      .maybeSingle()

    if (outputError) {
      console.error('[cancelled-plan-gate] output lookup failed', {
        contentOutputId,
        error: outputError.message,
      })
      return null
    }

    const row = output as { review_status?: string | null; reviewed_at?: string | null } | null
    if (!row) return null
    if (row.review_status === 'published') return null
    if (row.review_status !== 'approved') return null

    const stillStamped = await isStillPlanStampedApproval(service, {
      itemId: String((cancelled as { id: string }).id),
      contentOutputId,
      reviewStatus: row.review_status,
      reviewedAt: row.reviewed_at ?? null,
    })
    return stillStamped ? PLAN_CANCELLED_PUBLISH_MESSAGE : null
  } catch (err) {
    console.error('[cancelled-plan-gate] lookup failed', { contentOutputId, err })
    return null
  }
}

async function recordWithdraw(
  service: SupabaseClient,
  params: { planId: string; itemId: string; workspaceId: string; contentOutputId: string; actorUserId?: string | null },
  outcome:
    | { withdrawn: true }
    | { withdrawn: false; reason: WithdrawSkipReason; currentStatus?: string | null },
): Promise<void> {
  await recordEvent(service, {
    planId: params.planId,
    itemId: params.itemId,
    workspaceId: params.workspaceId,
    eventType: 'withdrawn_from_plan',
    actorKind: 'system',
    actorUserId: params.actorUserId ?? null,
    payload: {
      content_output_id: params.contentOutputId,
      withdrawn: outcome.withdrawn,
      ...(outcome.withdrawn
        ? {}
        : { skip_reason: outcome.reason, current_review_status: outcome.currentStatus ?? null }),
    },
  })
}
