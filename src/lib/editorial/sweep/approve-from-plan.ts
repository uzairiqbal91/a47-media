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
 * ── The CAS is on the review status ──
 * Only `draft` and `pending_review` are stamped. A piece a person REJECTED must stay rejected — it
 * then fails the approval gate at publish time and the client is told the piece was refused, which
 * is the truth. A piece already `approved` or `published` is left alone so a re-run cannot rewrite
 * whose approval it was.
 */

export type ApprovalSkipReason =
  /** A regulated client. Its approver is a person, through the compliance gate. */
  | 'regulated'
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
