/**
 * ENG-1862 — "Take back approval": a person approved a post by accident and wants it back waiting for
 * a check, not cancelled ("Drop this one" cancels).
 *
 * Andre's rules (3 Nov 2026): the finished piece is kept (nothing is remade, nothing is charged); it
 * never posts until a person approves it again; if its time has passed by then it posts at once; the
 * button is there until posting starts and gone after; anyone who may approve may take it back; the
 * card says who took it back and when; nobody is messaged.
 *
 * ── What it does, by where the story is ──
 *
 * - No Today story behind the piece (a chat or Library piece): its `review_status` goes back to
 *   `pending_review`. Nothing posts such a piece on its own, so that is the whole of it.
 * - A story being made (`queued` / `making`), or held for something other than an approval (no usage
 *   left, a slide to look at): the story is marked (`approval_taken_back_*`) and keeps its status. The
 *   plan's approval stamp skips a marked story, the making step holds it once made, the publish sweep
 *   holds it at its slot, and the publish claim refuses it — so neither a piece that lands after the
 *   take-back nor a hold that lifts on its own posts it behind the person's back.
 * - A story made and waiting for its slot (`made`): held at once (`approval_taken_back`), with the
 *   same "Looks right — post it" / "Drop this one" a held piece has.
 * - A video: the video card's own take-back (`withdrawVideoApproval`), which a made video now also
 *   accepts — a video is approved only on its own "Approve video".
 * - A video carousel posts in its carousel's slot (ENG-1234), so its story is the carousel's.
 *
 * `publishing` and later are refused: the post may already be on the account, and nothing here can
 * pull it back (`IN_FLIGHT_EXECUTION_STATUSES`). A hand post ("Post now anyway") re-reads the approval
 * after it claims its slot (`publish-headless.ts`), so a take-back that lands first stops it.
 *
 * Every write is a CAS on the state that was read, so a take-back that loses a race with the sweep's
 * claim says so instead of claiming a post was stopped that is going out.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { VIDEO_CAROUSEL_KIND } from '@/lib/content/agent-media-kinds'
import type { DailyPlanItemRow } from '@/types/database'

import { REOPENABLE_TODAY, localToday } from './outlet-trust'
import { recordEvent, transitionItemExecution } from './plan-store'
import { HELD_REASONS, isTakeBackable, needsFinishedVideoApproval } from './types'
import { VideoReviewRefusedError, withdrawVideoApproval } from './video-review'

export type TakeBackRefusal = 'not_found' | 'not_approved' | 'already_going' | 'regulated' | 'changed'

export class TakeBackRefusedError extends Error {
  constructor(public readonly code: TakeBackRefusal, message: string) {
    super(message)
    this.name = 'TakeBackRefusedError'
  }
}

/** The story has been handed to the account, or is done. */
const GONE: readonly string[] = ['publishing', 'published']

const ALREADY_GOING = 'This one is already going out, so its approval can no longer be taken back. If it should not stay up, delete it on the account.'
const NOT_APPROVED = 'This one is not approved, so there is nothing to take back.'
const MOVED = 'This story moved on while you answered. Reload the card to see where it stands.'

type Item = Pick<DailyPlanItemRow, 'id' | 'plan_id' | 'client_workspace_id' | 'headline' | 'format' | 'execution_status' | 'held_reason' | 'content_output_id' | 'approval_taken_back_at'>
const ITEM_SELECT = 'id, plan_id, client_workspace_id, headline, format, execution_status, held_reason, content_output_id, approval_taken_back_at'

export interface TakeBackResult {
  /** The story now waits for a person on the Today card (held, or marked while it is being made). */
  storyHeld: boolean
  /** The piece's own review went back to "waiting for review". */
  pieceReset: boolean
  /**
   * A post of this piece by hand had already claimed its slot, past its last approval read, so it may
   * still go out. Its approval is taken back all the same; the person is told.
   */
  mayStillPost: boolean
}

/**
 * Take back the approval of ONE Today story (`itemId`) or ONE piece (`contentOutputId`). The workspace
 * comes from the persisted rows, never the request: a row in another workspace is "not found".
 */
export async function takeBackApproval(
  service: SupabaseClient,
  params: { workspaceId: string; actorUserId: string; now: Date; itemId?: string; contentOutputId?: string },
): Promise<TakeBackResult> {
  if (await isRegulatedWorkspace(service, params.workspaceId)) {
    throw new TakeBackRefusedError('regulated', 'This client’s pieces are approved by their compliance approver, so it is taken back there.')
  }

  const item = params.itemId
    ? await readItem(service, params.workspaceId, { id: params.itemId })
    : await readStoryForPiece(service, params.workspaceId, params.contentOutputId!)
  if (params.itemId && !item) throw new TakeBackRefusedError('not_found', 'That story is not on this newsroom’s card.')
  // The piece asked about (a video carousel posts in its carousel's slot), else the story's own.
  const contentOutputId = params.contentOutputId ?? item?.content_output_id ?? null

  if (item && GONE.includes(item.execution_status)) throw new TakeBackRefusedError('already_going', ALREADY_GOING)

  // A video is approved and taken back on its own card (ENG-1039): one path, whichever page asked.
  if (item && needsFinishedVideoApproval(item.format) && !['cancelled', 'failed'].includes(item.execution_status)) {
    if (contentOutputId && (await pieceIsGoingOut(service, contentOutputId))) throw new TakeBackRefusedError('already_going', ALREADY_GOING)
    try {
      await withdrawVideoApproval(service, { workspaceId: params.workspaceId, itemId: item.id, actorUserId: params.actorUserId })
    } catch (error) {
      if (error instanceof VideoReviewRefusedError) {
        throw new TakeBackRefusedError(error.code === 'not_approved' ? 'not_approved' : 'changed', error.message)
      }
      throw error
    }
    // Who and when, for the card's line. "Approve video" clears it.
    await service
      .from('daily_plan_items')
      .update({ approval_taken_back_at: params.now.toISOString(), approval_taken_back_by: params.actorUserId })
      .eq('id', item.id)
    return { storyHeld: true, pieceReset: true, mayStillPost: contentOutputId ? await pieceIsGoingOut(service, contentOutputId) : false }
  }

  if (item?.approval_taken_back_at) {
    throw new TakeBackRefusedError('not_approved', 'Its approval was already taken back. It waits for a person to approve it again.')
  }
  const live = item && isTakeBackable(item) ? item : null

  if (!live) {
    // No story will post this piece on its own: only its review goes back.
    if (!contentOutputId) throw new TakeBackRefusedError('not_approved', NOT_APPROVED)
    if (await pieceIsGoingOut(service, contentOutputId)) throw new TakeBackRefusedError('already_going', ALREADY_GOING)
    if (!(await resetPiece(service, params.workspaceId, contentOutputId))) throw new TakeBackRefusedError('not_approved', NOT_APPROVED)
    return { storyHeld: false, pieceReset: true, mayStillPost: await pieceIsGoingOut(service, contentOutputId) }
  }

  // ENG-1666 — the piece may already have gone out by hand ("Post now anyway") while its story waits.
  if (contentOutputId && (await pieceIsGoingOut(service, contentOutputId))) throw new TakeBackRefusedError('already_going', ALREADY_GOING)
  // A made piece nobody approved (its checks failed, or a person rejected it) has no approval to take
  // back: its slot already holds or drops it.
  if (contentOutputId && (await pieceStatus(service, params.workspaceId, contentOutputId)) !== 'approved') {
    throw new TakeBackRefusedError('not_approved', NOT_APPROVED)
  }

  // The story first: it is what stops the post.
  const marker = { approval_taken_back_at: params.now.toISOString(), approval_taken_back_by: params.actorUserId }
  let story = live
  if (!(await markStory(service, story, marker))) {
    // Moved between the read and the write (made while it was being made, most often): once more.
    const fresh = await readItem(service, params.workspaceId, { id: story.id })
    if (fresh && GONE.includes(fresh.execution_status)) throw new TakeBackRefusedError('already_going', ALREADY_GOING)
    if (!fresh || !isTakeBackable(fresh) || !(await markStory(service, fresh, marker))) throw new TakeBackRefusedError('changed', MOVED)
    story = fresh
  }

  // The retry may have found the piece the story was made with since the first read.
  const pieceId = params.contentOutputId ?? story.content_output_id ?? null
  const pieceReset = pieceId ? await resetPiece(service, params.workspaceId, pieceId) : false
  // A plan stamp written just before the story was made (no marker yet to stop it) goes too.
  if (pieceId && !pieceReset) await undoPlanStampForTakenBack(service, pieceId)
  // A hand post that claimed its slot between the check above and the reset is past its last read.
  const mayStillPost = pieceId ? await pieceIsGoingOut(service, pieceId) : false
  await recordEvent(service, {
    planId: story.plan_id,
    itemId: story.id,
    workspaceId: params.workspaceId,
    eventType: 'approval_taken_back',
    actorKind: 'human',
    actorUserId: params.actorUserId,
    payload: {
      from: story.execution_status,
      held_reason: story.held_reason,
      piece_reset: pieceReset,
      content_output_id: pieceId,
      may_still_post: mayStillPost,
      headline: story.headline,
    },
  })
  return { storyHeld: true, pieceReset, mayStillPost }
}

/**
 * A person approved a piece again (Library Approve): its story's take-back is cleared, and a story
 * held for it goes back to `made`, so the sweep posts it at its slot, or on its next tick when the
 * slot has passed. ("Looks right — post it" does the same in `releaseHeldPiece`.) Best effort for the
 * caller — the approval itself has already landed — and every write is a CAS.
 *
 * Only today's card is released, and only on a running routine (the rules `releaseHeldPiece` keeps):
 * last Monday's story never posts on Wednesday. Such a story keeps its hold, and its piece stays
 * approved for a person to post by hand.
 */
export async function clearTakenBackOnApprove(
  service: SupabaseClient,
  params: { workspaceId: string; contentOutputId: string; actorUserId: string; now: Date },
): Promise<{ released: boolean }> {
  const item = await readStoryForPiece(service, params.workspaceId, params.contentOutputId)
  if (!item?.approval_taken_back_at) {
    // The making step may have held it a moment after a clear: a held story with no marker left.
    return item && isHeldForTakeBack(item) ? releaseTakenBack(service, item, params) : { released: false }
  }
  if (isHeldForTakeBack(item)) return releaseTakenBack(service, item, params)

  // Being made, or held for something else: clear the marker; that hold keeps its own course.
  const { error } = await service
    .from('daily_plan_items')
    .update({ approval_taken_back_at: null, approval_taken_back_by: null })
    .eq('id', item.id)
    .eq('approval_taken_back_at', item.approval_taken_back_at)
  if (error) throw new Error(`daily_plan_items take-back clear failed: ${error.message}`)
  const after = await readItem(service, params.workspaceId, { id: item.id })
  return after && isHeldForTakeBack(after) ? releaseTakenBack(service, after, params) : { released: false }
}

/**
 * ENG-1862 — undo the PLAN's approval stamp on a piece whose story was taken back: the stamp can race
 * a take-back that lands while the piece is being made. Only the stamp (`reviewed_by` NULL): a
 * person's own later approval is never undone here.
 */
export async function undoPlanStampForTakenBack(service: SupabaseClient, contentOutputId: string): Promise<void> {
  const { error } = await service
    .from('content_outputs')
    .update({ review_status: 'pending_review', reviewed_at: null })
    .eq('id', contentOutputId)
    .eq('review_status', 'approved')
    .is('reviewed_by', null)
  if (error) throw new Error(`content_outputs stamp undo failed: ${error.message}`)
}

function isHeldForTakeBack(item: Item): boolean {
  return item.execution_status === 'held' && item.held_reason === HELD_REASONS.approvalTakenBack
}

async function releaseTakenBack(
  service: SupabaseClient,
  item: Item,
  params: { workspaceId: string; actorUserId: string; now: Date },
): Promise<{ released: boolean }> {
  if (!(await postsFromTodayCard(service, item.plan_id, params.now))) return { released: false }
  const released = await service
    .from('daily_plan_items')
    .update({ execution_status: 'made', held_reason: null, approval_taken_back_at: null, approval_taken_back_by: null })
    .eq('id', item.id)
    .eq('execution_status', 'held')
    .eq('held_reason', HELD_REASONS.approvalTakenBack)
    .select('id')
    .maybeSingle()
  if (released.error) throw new Error(`daily_plan_items take-back release failed: ${released.error.message}`)
  if (!released.data) return { released: false }
  await recordEvent(service, {
    planId: item.plan_id,
    itemId: item.id,
    workspaceId: params.workspaceId,
    eventType: 'hold_released',
    actorKind: 'human',
    actorUserId: params.actorUserId,
    payload: { held_reason: HELD_REASONS.approvalTakenBack, content_output_id: item.content_output_id, headline: item.headline, via: 'library_approve' },
  })
  return { released: true }
}

/** Today's card, on a running routine: the rules `releaseHeldPiece` keeps. */
async function postsFromTodayCard(service: SupabaseClient, planId: string, now: Date): Promise<boolean> {
  const { data: planRow, error } = await service
    .from('daily_plans')
    .select('id, status, plan_date, timezone, routine_id')
    .eq('id', planId)
    .maybeSingle()
  if (error) throw new Error(`daily_plans read failed: ${error.message}`)
  const plan = planRow as { id: string; status: string; plan_date: string; timezone: string | null; routine_id: string } | null
  if (!plan || plan.status === 'cancelled' || plan.plan_date !== localToday(plan.timezone, now)) return false
  const { data: routine } = await service.from('editorial_routines').select('status').eq('id', plan.routine_id).maybeSingle()
  if ((routine as { status?: string } | null)?.status !== 'active') return false
  if (REOPENABLE_TODAY.has(plan.status)) {
    await service.from('daily_plans').update({ status: 'executing' }).eq('id', plan.id).in('status', [...REOPENABLE_TODAY])
  }
  return true
}

/**
 * Mark the story, over the status (and hold) that was read. A made story is held at once; one being
 * made keeps its status (the making step holds it once made); one held for something else keeps that
 * hold, and posts only after a person's yes once it lifts.
 */
async function markStory(service: SupabaseClient, item: Item, marker: Record<string, string>): Promise<boolean> {
  if (item.execution_status === 'made') {
    return Boolean(await transitionItemExecution(service, {
      itemId: item.id,
      from: ['made'],
      to: 'held',
      patch: { ...marker, held_reason: HELD_REASONS.approvalTakenBack },
      whereNull: ['approval_taken_back_at'],
    }))
  }
  let write = service
    .from('daily_plan_items')
    .update(marker)
    .eq('id', item.id)
    .eq('execution_status', item.execution_status)
    .is('approval_taken_back_at', null)
  write = item.held_reason === null ? write.is('held_reason', null) : write.eq('held_reason', item.held_reason)
  const { data, error } = await write.select('id').maybeSingle()
  if (error) throw new Error(`daily_plan_items take-back failed: ${error.message}`)
  return Boolean(data)
}

/** The story that posts this piece: its own, or — for a video carousel — its carousel's (ENG-1234). */
async function readStoryForPiece(service: SupabaseClient, workspaceId: string, contentOutputId: string): Promise<Item | null> {
  const own = await readItem(service, workspaceId, { contentOutputId })
  if (own) return own
  const { data, error } = await service
    .from('content_outputs')
    .select('content')
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`content_outputs read failed: ${error.message}`)
  const content = (data as { content?: { kind?: unknown; video_carousel_of?: unknown } | null } | null)?.content
  if (content?.kind !== VIDEO_CAROUSEL_KIND || typeof content.video_carousel_of !== 'string') return null
  return readItem(service, workspaceId, { contentOutputId: content.video_carousel_of })
}

async function readItem(
  service: SupabaseClient,
  workspaceId: string,
  by: { id: string } | { contentOutputId: string },
): Promise<Item | null> {
  let query = service.from('daily_plan_items').select(ITEM_SELECT).eq('client_workspace_id', workspaceId)
  query = 'id' in by ? query.eq('id', by.id) : query.eq('content_output_id', by.contentOutputId)
  // A piece is on one story; a re-run day may leave an older, closed one behind it. The newest decides.
  const { data, error } = await query.order('created_at', { ascending: false }).limit(1)
  if (error) throw new Error(`daily_plan_items read failed: ${error.message}`)
  return ((data ?? [])[0] as Item | undefined) ?? null
}

/** The piece's review back to waiting, over `approved` only (never a published or rejected piece). */
async function resetPiece(service: SupabaseClient, workspaceId: string, contentOutputId: string): Promise<boolean> {
  const { data, error } = await service
    .from('content_outputs')
    .update({ review_status: 'pending_review', reviewed_by: null, reviewed_at: null })
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
    .eq('review_status', 'approved')
    .select('id')
    .maybeSingle()
  if (error) throw new Error(`content_outputs take-back failed: ${error.message}`)
  return Boolean(data)
}

async function pieceStatus(service: SupabaseClient, workspaceId: string, contentOutputId: string): Promise<string | null> {
  const { data, error } = await service
    .from('content_outputs')
    .select('review_status')
    .eq('id', contentOutputId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`content_outputs read failed: ${error.message}`)
  return (data as { review_status?: string | null } | null)?.review_status ?? null
}

/** Sent to an account already, or being sent (`try_claim_post_upload` claims `uploading`). */
async function pieceIsGoingOut(service: SupabaseClient, contentOutputId: string): Promise<boolean> {
  const { data, error } = await service
    .from('content_output_posts')
    .select('id')
    .eq('content_output_id', contentOutputId)
    .in('status', ['uploading', 'completed'])
    .limit(1)
  if (error) throw new Error(`content_output_posts read failed: ${error.message}`)
  return (data ?? []).length > 0
}
