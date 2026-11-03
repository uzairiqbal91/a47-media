import type { SupabaseClient } from '@supabase/supabase-js'

import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { carouselQaHasHardBlocker, readCarouselQaFromCarouselCopy } from '@/lib/content/carousel-qa-snapshot'
import { isRefusingGuidelineVerdict } from '@/lib/content/guideline-verdict'
import { recordEvent } from '@/lib/editorial/plan-store'
import { HELD_REASONS, needsFinishedVideoApproval } from '@/lib/editorial/types'
import { INVENTED_NUMBERS_HOLD, inventedNumbersSentence, numberCheckHold } from '@/lib/content/source-numbers'
import { READER_NOTES_HOLD, readerNoteHold, readerNotesSentence } from '@/lib/content/reader-notes'
import { activeLessonFindings, lessonCheckBlocksAutoApproval, lessonCheckHold } from '@/lib/learning/lesson-check'
import { isMissingLessonColumnError, loadActiveLessonIds } from '@/lib/learning/lessons'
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
 * ENG-1030 narrows it for every VIDEO: a video is approved only by a person watching the finished
 * video, so it is never stamped here, whatever the story decision was.
 *
 * ENG-893 narrows it once more: a piece of the client's own copy with a claim no source supports
 * (`content_class = 'own_copy_unsupported'`) is not stamped either. The publish sweep holds it at its
 * slot (`own_copy_claims_need_review`) until a person approves it.
 *
 * ── The CAS is on the review status ──
 * Only `draft` and `pending_review` are stamped. A piece a person REJECTED must stay rejected — its
 * slot then drops it without sending anything (ENG-1356, `publish-dispatch.ts`), and the card says it
 * was rejected. A piece already `approved` or `published` is left alone so a re-run cannot rewrite
 * whose approval it was.
 *
 * ── ENG-892: the stamp is not a review ──
 * Nobody read the finished piece — the plan decided the STORY hours before it existed. So the stamp
 * writes `reviewed_by = NULL`: a person's id there reads as "approved by <them>", which is how
 * factually wrong morning pieces showed as approved by the workspace owner. Who decided the story
 * stays on the `approved_from_plan` event, and the review panel says "auto-approved" from that
 * event (`isPlanStampedApproval`). And a piece whose own checks failed is NOT stamped: it waits in
 * `pending_review` for a person, with the reasons on the event and in the review panel, and the
 * publish dispatch holds it at its slot (`checks_need_review`) instead of failing it.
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
  /** ENG-892 — the piece's own checks failed; a person decides. */
  | 'checks_failed'
  /**
   * ENG-1030 — a video. Its approval is a person watching the FINISHED video ("Approve video" on the
   * card), never the story decision, so the plan never stamps it.
   */
  | 'video_needs_person'
  /** ENG-1862 — a person took this story's approval back: only a person approves it again. */
  | 'approval_taken_back'

export type ApprovalOutcome =
  | { stamped: true; decidedBy: string }
  | { stamped: false; reason: ApprovalSkipReason; currentStatus?: string | null; blockers?: AutoApprovalBlocker[] }

/** One failed check that stops an unattended approval (ENG-892). */
export interface AutoApprovalBlocker {
  /** `lesson_review` (ENG-989): a lesson still broken. `lesson_check`: lessons that could not be checked. */
  check: 'lesson_check' | typeof HELD_REASONS.lessonReview | 'guideline' | 'carousel_qa' | typeof INVENTED_NUMBERS_HOLD | typeof READER_NOTES_HOLD
  detail: string
}

/** The columns the stamp and the publish hold read — all server-written, none client-supplied. */
const AUTO_APPROVAL_CHECK_COLUMNS = 'id, client_workspace_id, review_status, content_class, content, carousel_copy, guideline_verdict, lesson_check'
const PRE_ENG892_CHECK_COLUMNS = 'id, client_workspace_id, review_status, content_class, content, carousel_copy, guideline_verdict'

export interface AutoApprovalCheckRow {
  client_workspace_id?: string | null
  review_status?: string | null
  content_class?: string | null
  /** ENG-990 — a text piece's payload: its reader-note record rides on `quality_checks`. */
  content?: unknown
  carousel_copy?: unknown
  guideline_verdict?: unknown
  lesson_check?: unknown
}

/**
 * Why an unattended approval must wait for a person. Reads only records the pipeline wrote on the
 * piece. A check with no record contributes nothing: silence is not a failure, and it is not a pass.
 *
 * HOOK for other checks: a new per-piece quality record adds one arm here, and the stamp and the
 * publish hold both follow it. The ENG-326 structure flag and the ENG-371 sentence-cap count are
 * deliberately absent — their contract (KTD1) is advisory-only and they must never hold a piece.
 */
export function autoApprovalBlockers(
  row: AutoApprovalCheckRow,
  activeLessonIds: ReadonlySet<string> | null = null,
): AutoApprovalBlocker[] {
  const blockers: AutoApprovalBlocker[] = []
  if (lessonCheckBlocksAutoApproval(row.lesson_check, activeLessonIds)) {
    // Only lessons still active are named or counted: an undone lesson is never the reason given.
    const { violations, uncheckedCount } = activeLessonFindings(row.lesson_check, activeLessonIds)
    const lesson = violations[0]?.lesson ?? null
    blockers.push({
      // ENG-989 — a lesson still broken is its own hold reason; one that could not be checked is not.
      check: lessonCheckHold(row.lesson_check, activeLessonIds).broken ? HELD_REASONS.lessonReview : 'lesson_check',
      detail: lesson
        ? `It broke a lesson from this client's rejections: "${lesson}"`
        : uncheckedCount > 0
          ? `${uncheckedCount === 1 ? "1 of this client's lessons" : `${uncheckedCount} of this client's lessons`} could not be checked on this piece, so it is not approved unattended.`
          : "This client's lessons could not be checked on this piece, so it is not approved unattended.",
    })
  }
  if (typeof row.guideline_verdict === 'string' && isRefusingGuidelineVerdict(row.guideline_verdict)) {
    blockers.push({ check: 'guideline', detail: "It broke one of this publication's standing rules." })
  }
  // ENG-987 — a figure on the CURRENT copy that its sources (or the operator's words) do not hold.
  const invented = numberCheckHold(row.carousel_copy)
  if (invented && invented.length > 0) {
    blockers.push({ check: INVENTED_NUMBERS_HOLD, detail: inventedNumbersSentence(invented) })
  }
  // ENG-990 — a note about its sources, meant for the reviewer, still on the CURRENT copy.
  const notes = readerNoteHold(row)
  if (notes && notes.length > 0) {
    blockers.push({ check: READER_NOTES_HOLD, detail: readerNotesSentence(notes) })
  }
  // A render still in progress is not a failed one (its counts are short by construction).
  const qa = readCarouselQaFromCarouselCopy(row.carousel_copy)
  if (qa && qa.status !== 'rendering' && carouselQaHasHardBlocker(qa)) {
    blockers.push({ check: 'carousel_qa', detail: 'A slide failed its copy or render check.' })
  }
  return blockers
}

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
    /**
     * The format actually MADE, when it differs from the plan's: a clip reel whose clip failed is
     * made as a carousel, and that carousel is approved like any carousel. Defaults to `item.format`.
     */
    deliveredFormat?: string | null
  },
): Promise<ApprovalOutcome> {
  const { plan, item, routine, contentOutputId } = params

  if (needsFinishedVideoApproval(params.deliveredFormat ?? item.format)) {
    await recordApproval(service, params, { stamped: false, reason: 'video_needs_person' })
    return { stamped: false, reason: 'video_needs_person' }
  }

  if (await isRegulatedWorkspace(service, plan.client_workspace_id)) {
    await recordApproval(service, params, { stamped: false, reason: 'regulated' })
    return { stamped: false, reason: 'regulated' }
  }

  // ENG-1862 — read now, not from the item the caller loaded: a take-back lands while it is made.
  if (await storyApprovalTakenBack(service, item.id)) {
    // Surfaced for a person, as a failed check is: a draft nobody is asked about is never approved.
    await service.from('content_outputs').update({ review_status: 'pending_review' }).eq('id', contentOutputId).eq('review_status', 'draft')
    await recordApproval(service, params, { stamped: false, reason: 'approval_taken_back' })
    return { stamped: false, reason: 'approval_taken_back' }
  }

  // One read for both refusals below. ENG-893 — the class is server-managed (the trigger refuses a
  // client write to it), never the per-slide flags on `carousel_copy`, which the browser edits. Only
  // a piece the CAS below would stamp is skipped; an already-decided one keeps its own, truer reason.
  const checked = await readAutoApprovalChecks(service, contentOutputId)
  const undecided = checked?.review_status === 'draft' || checked?.review_status === 'pending_review'
  if (undecided && checked?.content_class === 'own_copy_unsupported') {
    await recordApproval(service, params, { stamped: false, reason: 'claims_need_review' })
    return { stamped: false, reason: 'claims_need_review' }
  }

  const decidedBy = approverFor(item, plan, routine)

  // Read against the lessons active NOW, so a lesson undone since the check no longer holds the piece.
  const activeLessonIds = checked?.lesson_check ? await loadActiveLessonIds(service, plan.client_workspace_id) : null
  const blockers = checked ? autoApprovalBlockers(checked, activeLessonIds) : []
  if (checked && blockers.length > 0 && undecided) {
    // Surfaced for a person rather than left as a draft nobody is asked about.
    await service
      .from('content_outputs')
      .update({ review_status: 'pending_review' })
      .eq('id', contentOutputId)
      .eq('review_status', 'draft')
    const outcome = { stamped: false as const, reason: 'checks_failed' as const, currentStatus: 'pending_review', blockers }
    await recordApproval(service, params, outcome)
    return outcome
  }

  const { data, error } = await service
    .from('content_outputs')
    .update({
      review_status: 'approved',
      // ENG-892 — no person reviewed this piece; see the file header.
      reviewed_by: null,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', contentOutputId)
    .in('review_status', ['draft', 'pending_review'])
    .select('id, review_status')
    .maybeSingle()

  if (error) throw new Error(`content_outputs approval write failed: ${error.message}`)

  if (data) {
    await recordApproval(service, params, { stamped: true, decidedBy })
    return { stamped: true, decidedBy }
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

/**
 * The piece's class and check records, for the stamp and the publish hold alike. `lesson_check`
 * rides a hand-applied migration (ENG-892), so a database without it is read without it rather than
 * failing the stamp. Null only when the row is missing.
 */
export async function readAutoApprovalChecks(
  service: SupabaseClient,
  contentOutputId: string,
): Promise<AutoApprovalCheckRow | null> {
  const read = (columns: string) =>
    service.from('content_outputs').select(columns).eq('id', contentOutputId).maybeSingle()
  let { data, error } = await read(AUTO_APPROVAL_CHECK_COLUMNS)
  if (error && isMissingLessonColumnError(error, ['lesson_check'])) {
    ;({ data, error } = await read(PRE_ENG892_CHECK_COLUMNS))
  }
  if (error) throw new Error(`content_outputs check read failed: ${error.message}`)
  return (data as AutoApprovalCheckRow | null) ?? null
}

/**
 * ENG-892 — the checks hold at the SLOT, after the gate's own classifications.
 *
 * A regulated piece waits for its compliance approver (the compliance chokepoint holds it) and own
 * copy with an unsupported claim waits for ENG-893's hold — the publish gate says each of those, so
 * neither is re-labelled here. Everything else the plan withheld its approval for is HELD here for a
 * person: a broken (still active) lesson, a lesson check that could not run, a broken standing rule
 * (`guideline_verdict` violated — there is no publish-time guideline refusal in this codebase, so
 * without this hold the approval gate would call the piece "refused" when nobody refused it), and a
 * failed slide check. A piece the plan withheld its approval from only for checks that have since
 * cleared — a lesson undone — is stamped now, so the undo lifts the hold before its slot.
 *
 * @returns the blockers to hold on, or null to go on to the publish gate.
 */
export async function checksHoldAtSlot(
  service: SupabaseClient,
  params: { plan: DailyPlanRow; item: DailyPlanItemRow; routine: EditorialRoutineRow; contentOutputId: string },
): Promise<AutoApprovalBlocker[] | null> {
  const row = await readAutoApprovalChecks(service, params.contentOutputId).catch(() => null)
  if (!row || (row.review_status !== 'draft' && row.review_status !== 'pending_review')) return null
  if (await isRegulatedWorkspace(service, params.plan.client_workspace_id)) return null
  if (row.content_class === 'own_copy_unsupported') return null

  const activeLessonIds = row.lesson_check ? await loadActiveLessonIds(service, params.plan.client_workspace_id) : null
  const blockers = autoApprovalBlockers(row, activeLessonIds)
  if (blockers.length > 0) return blockers
  if (await planWithheldForChecks(service, params.item.id)) {
    await stampApprovalFromPlan(service, params)
  }
  return null
}

/** Was the plan's last word on this item "not stamped: checks failed"? */
async function planWithheldForChecks(service: SupabaseClient, itemId: string): Promise<boolean> {
  const { data, error } = await service
    .from('daily_plan_events')
    .select('payload, created_at')
    .eq('item_id', itemId)
    .eq('event_type', 'approved_from_plan')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error || !data) return false
  return (data as { payload?: { skip_reason?: unknown } }).payload?.skip_reason === 'checks_failed'
}

/**
 * ENG-892 — is this piece's approval the plan's stamp, with no person's approval after it? The
 * review panel says "auto-approved" from this, so it covers stamps written before `reviewed_by`
 * stopped naming the owner.
 */
export async function isPlanStampedApproval(
  service: SupabaseClient,
  params: { contentOutputId: string; reviewStatus: string | null; reviewedAt: string | null },
): Promise<boolean> {
  if (params.reviewStatus !== 'approved') return false
  const { data: item, error } = await service
    .from('daily_plan_items')
    .select('id')
    .eq('content_output_id', params.contentOutputId)
    .limit(1)
    .maybeSingle()
  if (error || !item) return false
  return isStillPlanStampedApproval(service, {
    itemId: String((item as { id: string }).id),
    contentOutputId: params.contentOutputId,
    reviewStatus: params.reviewStatus,
    reviewedAt: params.reviewedAt,
  })
}

/** The audit row. Written on EVERY outcome, including the ones that stamped nothing. */
async function recordApproval(
  service: SupabaseClient,
  params: { plan: DailyPlanRow; item: DailyPlanItemRow; contentOutputId: string },
  outcome: ApprovalOutcome,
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
    actorUserId: outcome.stamped ? outcome.decidedBy : null,
    payload: {
      content_output_id: contentOutputId,
      stamped: outcome.stamped,
      // The two numbers §7 said would tell us whether D5 was wrong.
      decision_kind: plan.confirmation_kind,
      auto_approved: item.auto_approved,
      ...(outcome.stamped
        ? { decided_by: outcome.decidedBy, reviewed_by: null }
        : {
            skip_reason: outcome.reason,
            current_review_status: outcome.currentStatus ?? null,
            ...(outcome.blockers ? { blockers: outcome.blockers } : {}),
          }),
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

/** ENG-1862 — did a person take this story's approval back (and not approve it again since)? */
export async function storyApprovalTakenBack(service: SupabaseClient, itemId: string): Promise<boolean> {
  const { data, error } = await service.from('daily_plan_items').select('approval_taken_back_at').eq('id', itemId).maybeSingle()
  if (error) throw new Error(`daily_plan_items take-back read failed: ${error.message}`)
  return Boolean((data as { approval_taken_back_at?: string | null } | null)?.approval_taken_back_at)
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
