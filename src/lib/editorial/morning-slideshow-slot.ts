/**
 * ENG-1224 — an approved morning slideshow posts by itself in the next free video slot.
 *
 * A morning slideshow (ENG-1197: made from a carousel story's slideshow offer a person accepted, and
 * marked `content.morning_plan_item_id` when it is made) used to sit in the feed once approved:
 * nothing gave it a plan item, so nothing posted it (production, 10 Oct, d690ea19).
 *
 * Once a PERSON has approved it (`review_status = 'approved'` with `reviewed_by` set), it becomes a
 * plan item of its own, shaped like a morning video that has been made and approved:
 * `format = 'clip_reel'`, `execution_status = 'made'`, `format_delivered = 'clip_reel'`,
 * `content_output_id` = the slideshow, `video_approved_at/by` = that person's approval. From there
 * the ordinary publish sweep posts it at its slot through `publishContentOutputHeadless`, as the same
 * human actor a morning video posts as (`approverFor`), with every gate that path runs (the
 * approval gate refuses a piece no longer approved). Nothing here posts anything.
 *
 *  - Its slot is the next VIDEO slot (each slot + 45 minutes, `videoSlotTimes`) still to come that no
 *    video of THAT day's plan holds. The item always sits on the plan of the day it posts, so that
 *    day's card shows it (and can stop it), a pause of that day cancels it, and that day's hunt has
 *    already placed its own videos.
 *  - With none free on the carousel's day, the next day's: only once that day's plan exists and its
 *    video hunt is done (its own videos chosen first). Until then it waits, and the per-minute
 *    catch-up tries again.
 *  - It already counted against the day's three videos when it was offered (the offer took one of
 *    the places left), so nothing is counted again here.
 *  - One item per slideshow: a unique index on the item's `material.slideshow_piece` slideshow id
 *    (20261010_02) makes a second approval, the cron catch-up and a race all land on one row.
 *  - A slideshow made by hand from a carousel's button carries no `morning_plan_item_id` and is never
 *    touched here. Nor is one approved more than a day after its carousel's day.
 *
 * Known limit: two DIFFERENT slideshows approved in the same instant can read the same free slot and
 * both take it; both still post (once each), a minute apart at worst.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { SLIDESHOW_REEL_KIND } from '@/lib/content/agent-media-kinds'

import { VIDEO_DAILY_MAX, videoSlotTimes } from './morning-videos'
import { readAcceptedSlideshow } from './morning-slideshow-state'
import { recordEvent } from './plan-store'
import { addDaysToPlanDate, localDateFor, slotAtFor } from './time'

/** The `material` key that makes a plan item a morning slideshow's slot. */
export const SLIDESHOW_PIECE_KEY = 'slideshow_piece'

/** Days looked at for a free video slot, counting the first. */
const SLOT_SEARCH_DAYS = 2

/** Video items in these states no longer hold their slot. */
const SLOT_FREEING_STATUSES = ['cancelled', 'failed']

/** Days a slideshow may be added to: confirmed and running (a finished day is reopened). */
const OPEN_PLAN_STATUSES = ['confirmed', 'executing', 'completed']

export interface FreeVideoSlot {
  date: string
  /** `HH:MM`, local to the routine. */
  slotTime: string
  slotAt: Date
}

/**
 * The first video slot on `date` still to come that no video holds. PURE.
 * Null when the routine has no slots or all of that day's are past or taken.
 */
export function freeVideoSlotOn(params: {
  slotTimes: readonly string[]
  timezone: string | null | undefined
  date: string
  /** Instants already held by a video, in any ISO form. */
  taken: readonly string[]
  now: Date
  /** ENG-1235 — only a slot strictly after this instant (its carousel's slot): it posts after its carousel. */
  notBefore?: Date | null
}): FreeVideoSlot | null {
  const held = new Set(params.taken.map((at) => new Date(at).getTime()))
  const times = [...new Set(videoSlotTimes(params.slotTimes.map((t) => t.slice(0, 5)), VIDEO_DAILY_MAX).filter((t): t is string => Boolean(t)))]
  for (const slotTime of times) {
    const slotAt = slotAtFor({ timezone: params.timezone ?? undefined }, params.date, slotTime)
    if (!slotAt || slotAt.getTime() <= params.now.getTime() || held.has(slotAt.getTime())) continue
    if (params.notBefore && slotAt.getTime() <= params.notBefore.getTime()) continue
    return { date: params.date, slotTime, slotAt }
  }
  return null
}

type Refusal =
  | 'not_morning_slideshow'
  | 'not_approved'
  | 'no_video'
  | 'no_carousel_item'
  | 'day_stopped'
  | 'too_late'
  | 'routine_not_active'
  /** No slot free yet: the next day's plan is not made (or its videos not chosen) yet. Tried again. */
  | 'waiting_for_next_day'
  | 'no_free_slot'
  | 'read_failed'
  | 'write_failed'

export type ScheduleSlideshowOutcome =
  | { scheduled: true; itemId: string; slotAt: string | null; slotTime: string | null; slotDate: string | null; created: boolean; carouselItemId: string; planDate?: string }
  | {
      scheduled: false
      reason: Refusal
      /** The carousel story, once it is known to be the one a person accepted the offer on. */
      carouselItemId?: string
    }

interface SlideshowRow {
  id: string
  client_workspace_id: string | null
  review_status: string | null
  reviewed_by: string | null
  reviewed_at: string | null
  video_url: string | null
  video_status: string | null
  content: { kind?: unknown; morning_plan_item_id?: unknown; headline?: unknown } | null
}

interface PlanRow { id: string; routine_id: string; client_workspace_id: string; status: string; plan_date: string; timezone: string | null }

/**
 * ENG-1235 (Andre, 11 Oct) — a morning slideshow posts AFTER its own carousel: production, 11 Oct, the
 * Phantom slideshow took the 13:45 video slot and went out before its 17:00 carousel. Waited for only
 * while that carousel is still to post at a known slot; one posted, cancelled, held or failed is not. PURE.
 */
export function carouselStillToPost(carousel: { slot_at?: string | null; execution_status?: string | null; published_at?: string | null }): boolean {
  if (!carousel.slot_at || carousel.published_at) return false
  if (Number.isNaN(new Date(carousel.slot_at).getTime())) return false
  return !['cancelled', 'failed', 'held', 'published'].includes(carousel.execution_status ?? '')
}

/** The carousel item a slideshow was offered on, when it is a morning slideshow. PURE. */
export function morningSlideshowCarouselItem(content: unknown): string | null {
  if (!content || typeof content !== 'object') return null
  const c = content as { kind?: unknown; morning_plan_item_id?: unknown }
  return c.kind === SLIDESHOW_REEL_KIND && typeof c.morning_plan_item_id === 'string' && c.morning_plan_item_id ? c.morning_plan_item_id : null
}

/**
 * Give an approved morning slideshow its plan item and slot. Idempotent; never posts.
 * Throws only on an unexpected database error (callers catch).
 */
export async function scheduleApprovedMorningSlideshow(
  service: SupabaseClient,
  contentOutputId: string,
  now: Date = new Date(),
): Promise<ScheduleSlideshowOutcome> {
  const { data: pieceRow, error: pieceError } = await service
    .from('content_outputs')
    .select('id, client_workspace_id, review_status, reviewed_by, reviewed_at, video_url, video_status, content')
    .eq('id', contentOutputId)
    .maybeSingle()
  if (pieceError) return { scheduled: false, reason: 'read_failed' }
  const piece = pieceRow as SlideshowRow | null
  const carouselItemId = piece ? morningSlideshowCarouselItem(piece.content) : null
  if (!piece || !carouselItemId || !piece.client_workspace_id) return { scheduled: false, reason: 'not_morning_slideshow' }
  // A PERSON's approval, never the plan's stamp (which writes no reviewer) and never silence.
  if (piece.review_status !== 'approved' || !piece.reviewed_by) return { scheduled: false, reason: 'not_approved' }
  if (piece.video_status !== 'completed' || !piece.video_url) return { scheduled: false, reason: 'no_video' }
  const workspaceId = piece.client_workspace_id

  const existing = await findSlideshowItem(service, workspaceId, contentOutputId)
  if (existing === 'error') return { scheduled: false, reason: 'read_failed' }
  if (existing) return { scheduled: true, itemId: existing.id, slotAt: existing.slot_at, slotTime: existing.slot_time, slotDate: null, created: false, carouselItemId }

  // The carousel story it was offered on: the same client's, and a person accepted the offer there.
  const { data: carouselRow, error: carouselError } = await service
    .from('daily_plan_items')
    .select('id, plan_id, client_workspace_id, headline, bucket, sources, material, slot_at, execution_status, published_at')
    .eq('id', carouselItemId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (carouselError) return { scheduled: false, reason: 'read_failed' }
  const carousel = carouselRow as { id: string; plan_id: string; headline: string; bucket: string | null; sources: unknown; material: Record<string, unknown> | null; slot_at?: string | null; execution_status?: string | null; published_at?: string | null } | null
  if (!carousel || !readAcceptedSlideshow(carousel.material)) return { scheduled: false, reason: 'no_carousel_item' }

  const { data: planRow, error: planError } = await service
    .from('daily_plans')
    .select('id, routine_id, client_workspace_id, status, plan_date, timezone')
    .eq('id', carousel.plan_id)
    .maybeSingle()
  if (planError) return { scheduled: false, reason: 'read_failed' }
  const plan = planRow as PlanRow | null
  if (!plan || plan.client_workspace_id !== workspaceId) return { scheduled: false, reason: 'day_stopped', carouselItemId }

  const { data: routineRow, error: routineError } = await service
    .from('editorial_routines')
    .select('id, status, timezone, slot_times')
    .eq('id', plan.routine_id)
    .maybeSingle()
  if (routineError) return { scheduled: false, reason: 'read_failed' }
  const routine = routineRow as { id: string; status: string; timezone: string | null; slot_times: string[] | null } | null
  // A paused routine posts nothing (its made pieces are cancelled); the catch-up looks again once it resumes.
  if (!routine || routine.status !== 'active') return { scheduled: false, reason: 'routine_not_active', carouselItemId }
  const { data: workspace, error: workspaceError } = await service.from('client_workspaces').select('archived_at').eq('id', workspaceId).maybeSingle()
  if (workspaceError) return { scheduled: false, reason: 'read_failed' }
  if (!workspace || (workspace as { archived_at?: string | null }).archived_at) return { scheduled: false, reason: 'routine_not_active', carouselItemId }

  // Never a stale story: approved at the latest the day after its carousel's day.
  const today = localDateFor({ timezone: plan.timezone ?? routine.timezone ?? undefined }, now)
  const yesterday = addDaysToPlanDate(today, -1)
  if (yesterday && plan.plan_date < yesterday) return { scheduled: false, reason: 'too_late', carouselItemId }
  if (plan.status === 'proposed') return { scheduled: false, reason: 'waiting_for_next_day', carouselItemId }
  // A day that was stopped (paused, archived, failed) posts nothing more, on any day.
  if (!OPEN_PLAN_STATUSES.includes(plan.status)) return { scheduled: false, reason: 'day_stopped', carouselItemId }

  const fromDate = plan.plan_date > today ? plan.plan_date : today
  const notBefore = carouselStillToPost(carousel) ? new Date(carousel.slot_at as string) : null
  let target: { plan: PlanRow; slot: FreeVideoSlot } | null = null
  for (let day = 0; day < SLOT_SEARCH_DAYS && !target; day++) {
    const date = addDaysToPlanDate(fromDate, day)
    if (!date) break
    let dayPlan: PlanRow | null = date === plan.plan_date ? plan : null
    if (!dayPlan) {
      const { data, error } = await service
        .from('daily_plans')
        .select('id, routine_id, client_workspace_id, status, plan_date, timezone')
        .eq('routine_id', plan.routine_id)
        .eq('plan_date', date)
        .maybeSingle()
      if (error) return { scheduled: false, reason: 'read_failed' }
      dayPlan = data as PlanRow | null
      // That day's own videos are chosen first: until its plan exists and its hunt is done, wait.
      if (!dayPlan || dayPlan.status === 'planning' || dayPlan.status === 'proposed') return { scheduled: false, reason: 'waiting_for_next_day', carouselItemId }
      const { data: hunt, error: huntError } = await service.from('editorial_video_hunts').select('stage').eq('plan_id', dayPlan.id).maybeSingle()
      if (huntError) return { scheduled: false, reason: 'read_failed' }
      if (hunt && (hunt as { stage?: string }).stage !== 'done') return { scheduled: false, reason: 'waiting_for_next_day', carouselItemId }
    }
    if (!OPEN_PLAN_STATUSES.includes(dayPlan.status)) return { scheduled: false, reason: 'day_stopped', carouselItemId }
    // The slots that day's own videos hold.
    const { data: takenRows, error: takenError } = await service
      .from('daily_plan_items')
      .select('slot_at')
      .eq('plan_id', dayPlan.id)
      .eq('format', 'clip_reel')
      .not('execution_status', 'in', `(${SLOT_FREEING_STATUSES.join(',')})`)
    if (takenError) return { scheduled: false, reason: 'read_failed' }
    const slot = freeVideoSlotOn({
      slotTimes: routine.slot_times ?? [],
      timezone: dayPlan.timezone ?? routine.timezone,
      date,
      taken: ((takenRows ?? []) as Array<{ slot_at: string | null }>).flatMap((row) => (row.slot_at ? [row.slot_at] : [])),
      now,
      notBefore,
    })
    if (slot) target = { plan: dayPlan, slot }
  }
  if (!target) return { scheduled: false, reason: 'no_free_slot', carouselItemId }
  const { plan: dayPlan, slot } = target

  const { data: last } = await service
    .from('daily_plan_items')
    .select('position')
    .eq('plan_id', dayPlan.id)
    .order('position', { ascending: false })
    .limit(1)
  const position = (((last ?? []) as Array<{ position: number | null }>)[0]?.position ?? 0) + 1
  const approvedAt = piece.reviewed_at ?? now.toISOString()
  const headline = typeof piece.content?.headline === 'string' && piece.content.headline.trim() ? piece.content.headline : carousel.headline

  const { data: inserted, error: insertError } = await service
    .from('daily_plan_items')
    .insert({
      plan_id: dayPlan.id,
      client_workspace_id: workspaceId,
      kind: 'pick',
      position,
      headline: headline.slice(0, 500),
      angle: null,
      bucket: carousel.bucket,
      // A morning video, made and approved: the publish sweep posts it as a reel at its slot.
      format: 'clip_reel',
      slide_count: null,
      slot_time: slot.slotTime,
      slot_at: slot.slotAt.toISOString(),
      sources: Array.isArray(carousel.sources) ? carousel.sources : [],
      reason: `A photo slideshow of “${carousel.headline.slice(0, 200)}”, approved by a person.`,
      material: {
        [SLIDESHOW_PIECE_KEY]: {
          content_output_id: contentOutputId,
          carousel_item_id: carousel.id,
          slot_date: slot.date,
        },
      },
      execution_status: 'made',
      format_delivered: 'clip_reel',
      made_at: now.toISOString(),
      content_output_id: contentOutputId,
      // The person's approval of the finished video, as the card's "Approve video" records it.
      video_approved_at: approvedAt,
      video_approved_by: piece.reviewed_by,
    })
    .select('id, slot_at, slot_time')
    .maybeSingle()
  if (insertError) {
    // Another approval (or the catch-up) wrote it first: that row stands.
    if (insertError.code === '23505') {
      const winner = await findSlideshowItem(service, workspaceId, contentOutputId)
      if (winner && winner !== 'error') return { scheduled: true, itemId: winner.id, slotAt: winner.slot_at, slotTime: winner.slot_time, slotDate: null, created: false, carouselItemId }
    }
    console.error('[morning-slideshow-slot] item insert failed', { contentOutputId, error: insertError.message })
    return { scheduled: false, reason: 'write_failed', carouselItemId }
  }
  const item = inserted as { id: string; slot_at: string | null; slot_time: string | null }

  // A finished day takes in-flight work again, as a released video does (ENG-1039).
  if (dayPlan.status === 'completed') {
    await service.from('daily_plans').update({ status: 'executing' }).eq('id', dayPlan.id).eq('status', 'completed')
  }
  await recordEvent(service, {
    planId: dayPlan.id,
    itemId: item.id,
    workspaceId,
    eventType: 'made',
    actorKind: 'human',
    actorUserId: piece.reviewed_by,
    payload: {
      format_delivered: 'clip_reel',
      content_output_id: contentOutputId,
      slideshow_of_item: carousel.id,
      approved_by: piece.reviewed_by,
      slot_at: item.slot_at,
      headline,
    },
  })
  return { scheduled: true, itemId: item.id, slotAt: item.slot_at, slotTime: item.slot_time, slotDate: slot.date, created: true, carouselItemId, planDate: plan.plan_date }
}

async function findSlideshowItem(service: SupabaseClient, workspaceId: string, contentOutputId: string): Promise<{ id: string; slot_at: string | null; slot_time: string | null } | null | 'error'> {
  const { data, error } = await service
    .from('daily_plan_items')
    .select('id, slot_at, slot_time')
    .eq('client_workspace_id', workspaceId)
    .eq('content_output_id', contentOutputId)
    .limit(1)
    .maybeSingle()
  if (error) return 'error'
  return (data as { id: string; slot_at: string | null; slot_time: string | null } | null) ?? null
}

/** Recent approved morning slideshows with no plan item yet, for the per-minute catch-up. */
export async function recentApprovedMorningSlideshows(service: SupabaseClient, now: Date, limit = 100): Promise<string[]> {
  const { data, error } = await service
    .from('content_outputs')
    .select('id')
    .eq('content->>kind', SLIDESHOW_REEL_KIND)
    .not('content->>morning_plan_item_id', 'is', null)
    .eq('review_status', 'approved')
    // A person's approval: the plan's stamp writes no reviewer.
    .not('reviewed_by', 'is', null)
    .eq('video_status', 'completed')
    .not('client_workspace_id', 'is', null)
    .gte('created_at', new Date(now.getTime() - 3 * 24 * 60 * 60_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) return []
  const ids = ((data ?? []) as Array<{ id: string }>).map((row) => row.id)
  if (ids.length === 0) return []
  const { data: linked, error: linkedError } = await service.from('daily_plan_items').select('content_output_id').in('content_output_id', ids)
  if (linkedError) return []
  const done = new Set(((linked ?? []) as Array<{ content_output_id: string | null }>).map((row) => row.content_output_id))
  return ids.filter((id) => !done.has(id))
}
