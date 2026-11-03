/**
 * ENG-1712 — a person looked at a piece its slot held for them ("the words painted on one slide do
 * not match its copy — have a look before it goes out") and says it can go.
 *
 * Before this, nothing released such a hold: the publish sweep never retries it, and the piece the
 * card sends them to was already "Approved" by the plan's stamp, so it had no Approve to press.
 *
 * Releasing puts the story back to `made` and approves the piece AS that person (`reviewed_by`),
 * which is what the publish gate reads to let the slide check, the invented-figure check and the
 * lesson check pass. Only the piece that was held: one re-rendered since (back to draft), or whose
 * slides failed their check, is refused. The publish sweep then posts it at its slot, or on its next tick when the slot has
 * passed. Only today's card: last Monday's piece is never posted on Wednesday.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { carouselQaHasHardBlocker, carouselRequiresQaEvidence, readCarouselQaFromCarouselCopy } from '@/lib/content/carousel-qa-snapshot'
import type { DailyPlanItemRow } from '@/types/database'

import { REOPENABLE_TODAY, localToday } from './outlet-trust'
import { recordEvent, transitionItemExecution } from './plan-store'
import { HELD_REASONS, isReleasableHold } from './types'

export type HoldReleaseRefusal = 'not_found' | 'not_releasable' | 'too_late' | 'paused' | 'regulated' | 'changed' | 'slides_failed'

export class HoldReleaseRefusedError extends Error {
  constructor(public readonly code: HoldReleaseRefusal, message: string) {
    super(message)
    this.name = 'HoldReleaseRefusedError'
  }
}

type PlanRow = { id: string; client_workspace_id: string; status: string; plan_date: string; timezone: string | null; routine_id: string }

export async function releaseHeldPiece(
  service: SupabaseClient,
  params: { workspaceId: string; itemId: string; actorUserId: string; now: Date },
): Promise<{ slotAt: string | null; postsNow: boolean }> {
  const { data: itemRow, error } = await service
    .from('daily_plan_items')
    .select('id, plan_id, headline, format, execution_status, held_reason, content_output_id, slot_at, approval_taken_back_at, approval_taken_back_by')
    .eq('id', params.itemId)
    .maybeSingle()
  if (error) throw new Error(`daily_plan_items read failed: ${error.message}`)
  const item = itemRow as Pick<DailyPlanItemRow, 'id' | 'plan_id' | 'headline' | 'format' | 'execution_status' | 'held_reason' | 'content_output_id' | 'slot_at' | 'approval_taken_back_at' | 'approval_taken_back_by'> | null
  const { data: planRow, error: planError } = item
    ? await service.from('daily_plans').select('id, client_workspace_id, status, plan_date, timezone, routine_id').eq('id', item.plan_id).maybeSingle()
    : { data: null, error: null }
  if (planError) throw new Error(`daily_plans read failed: ${planError.message}`)
  const plan = planRow as PlanRow | null
  // The workspace comes from the persisted plan, never the request.
  if (!item || !plan || plan.client_workspace_id !== params.workspaceId) {
    throw new HoldReleaseRefusedError('not_found', 'That story is not on this newsroom’s card.')
  }
  if (!isReleasableHold(item)) {
    throw new HoldReleaseRefusedError('not_releasable', 'This story is not waiting for you to look at it.')
  }
  if (plan.status === 'cancelled' || plan.plan_date !== localToday(plan.timezone, params.now)) {
    throw new HoldReleaseRefusedError('too_late', 'This day has passed, so its piece no longer posts from here. Post it from the Content Feed instead.')
  }
  const { data: routine } = await service.from('editorial_routines').select('status').eq('id', plan.routine_id).maybeSingle()
  if ((routine as { status?: string } | null)?.status !== 'active') {
    throw new HoldReleaseRefusedError('paused', 'The daily routine is paused, so nothing posts from this card until it is turned back on.')
  }
  // A regulated client's piece is approved by its compliance approver, never from here.
  if (await isRegulatedWorkspace(service, params.workspaceId)) {
    throw new HoldReleaseRefusedError('regulated', 'This client’s pieces are approved by their compliance approver.')
  }

  // The piece as it was held: still the plan's approval. A new render resets it to draft, and a person
  // must then look at THAT one on its page (review of ENG-1712); a failed slide check never posts.
  const { data: pieceRow, error: pieceError } = await service
    .from('content_outputs')
    .select('review_status, carousel_copy')
    .eq('id', item.content_output_id!)
    .eq('client_workspace_id', params.workspaceId)
    .maybeSingle()
  if (pieceError) throw new Error(`content_outputs read failed: ${pieceError.message}`)
  const piece = pieceRow as { review_status: string | null; carousel_copy: unknown } | null
  // ENG-1862 — a story whose approval a person took back waits with its piece back in review: this
  // is that person's (or another's) yes, so a piece still waiting for review is approved here.
  const takenBack = item.held_reason === HELD_REASONS.approvalTakenBack || Boolean(item.approval_taken_back_at)
  const approvableFrom = takenBack ? ['approved', 'pending_review'] : ['approved']
  if (!piece || !approvableFrom.includes(piece.review_status ?? '')) {
    throw new HoldReleaseRefusedError('changed', piece?.review_status === 'rejected'
      ? 'This piece was turned down, so it does not post.'
      : 'This piece changed after it was held. Open it and approve the new version there.')
  }
  if (carouselRequiresQaEvidence(piece.carousel_copy)) {
    const qa = readCarouselQaFromCarouselCopy(piece.carousel_copy)
    if (!qa || carouselQaHasHardBlocker(qa)) {
      throw new HoldReleaseRefusedError('slides_failed', 'Some slides failed their check, so it cannot post. Open the piece and fix those slides first.')
    }
  }

  const at = params.now.toISOString()
  const approvePiece = () => service
    .from('content_outputs')
    .update({ review_status: 'approved', reviewed_by: params.actorUserId, reviewed_at: at })
    .eq('id', item.content_output_id!)
    .eq('client_workspace_id', params.workspaceId)
    .eq('review_status', piece.review_status!)
    .select('id')
    .maybeSingle()
  const releaseStory = () => service
    .from('daily_plan_items')
    .update({ execution_status: 'made', held_reason: null, approval_taken_back_at: null, approval_taken_back_by: null })
    .eq('id', item.id)
    .eq('execution_status', 'held')
    .eq('held_reason', item.held_reason!)
    .select('id')
    .maybeSingle()
  const changed = () => new HoldReleaseRefusedError('changed', 'This piece changed after it was held. Open it and approve the new version there.')
  const storyChanged = () => new HoldReleaseRefusedError('not_releasable', 'This story changed while you answered. Reload the card.')

  if (piece.review_status !== 'approved') {
    // ENG-1862 — the piece first here: a story released before its piece is approved could be claimed
    // at a passed slot in between, and refused as a red failure. A story that moved meanwhile gets
    // its piece put back as it was.
    const { data: approved, error: approveError } = await approvePiece()
    if (approveError) throw new Error(`piece approval failed: ${approveError.message}`)
    if (!approved) throw changed()
    const { data: released, error: releaseError } = await releaseStory()
    if (releaseError || !released) {
      await service
        .from('content_outputs')
        .update({ review_status: piece.review_status, reviewed_by: null, reviewed_at: null })
        .eq('id', item.content_output_id!)
        .eq('review_status', 'approved')
        .eq('reviewed_by', params.actorUserId)
      if (releaseError) throw new Error(`daily_plan_items release failed: ${releaseError.message}`)
      throw storyChanged()
    }
  } else {
    // The story first, so a story dropped or answered meanwhile gets no person's approval.
    const { data: released, error: releaseError } = await releaseStory()
    if (releaseError) throw new Error(`daily_plan_items release failed: ${releaseError.message}`)
    if (!released) throw storyChanged()

    const { data: approved, error: approveError } = await approvePiece()
    if (approveError || !approved) {
      // The piece changed between the read and this write: the story waits again, as it was.
      await transitionItemExecution(service, {
        itemId: item.id,
        from: ['made'],
        to: 'held',
        patch: { held_reason: item.held_reason, approval_taken_back_at: item.approval_taken_back_at, approval_taken_back_by: item.approval_taken_back_by },
      })
      if (approveError) throw new Error(`piece approval failed: ${approveError.message}`)
      throw changed()
    }
  }
  if (REOPENABLE_TODAY.has(plan.status)) {
    await service.from('daily_plans').update({ status: 'executing' }).eq('id', plan.id).in('status', [...REOPENABLE_TODAY])
  }

  await recordEvent(service, {
    planId: plan.id,
    itemId: item.id,
    workspaceId: params.workspaceId,
    eventType: 'hold_released',
    actorKind: 'human',
    actorUserId: params.actorUserId,
    payload: { held_reason: item.held_reason, content_output_id: item.content_output_id, headline: item.headline },
  })
  const slotAt = item.slot_at ?? null
  return { slotAt, postsNow: !slotAt || Date.parse(slotAt) <= params.now.getTime() }
}
