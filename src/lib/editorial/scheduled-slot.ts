/**
 * ENG-1666 — a piece still booked to post from Today, looked up before anyone posts it by hand.
 *
 * 25 Oct, A47 social posts: a morning reel was approved at 12:42 pm and posted to Instagram by hand
 * at 12:43 pm, an hour before its 1:45 pm slot. The video carousel chosen for the same story was then
 * approved, but the slot could no longer post it: the reel was already out. A hand post skips the
 * slot's rule — the video carousel or the reel, never both — so it is checked here first.
 *
 * Every link is a server-written record: the item's own piece (`content_output_id`), a one-clip video
 * carousel's request (`content.styled_reel_id` ↔ `material.video_carousel.styled_reel_id`) and a
 * carousel's video carousel (`content.video_carousel_of`). An approved morning slideshow is NOT an
 * alternative: it gets its own later item and both post (ENG-1224), so it is found by its own piece.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { formatDateInTimezone } from '@/lib/ai/recency-window'
import { STYLED_VIDEO_KIND, VIDEO_CAROUSEL_KIND } from '@/lib/content/agent-media-kinds'

import { readAcceptedVideoCarousel } from './morning-slideshow-state'
import { isAnswerable } from './outlet-trust'
import { HELD_REASONS } from './types'

/** The one platform a Today slot posts to (D1: Instagram only). The publish sweep posts with this. */
export const ROUTINE_PLATFORM = 'instagram'

/**
 * The pieces among these that already have an Instagram post going out or out (by hand or by the
 * slot), or null when the read failed (a caller then refuses: a second post is the worse mistake).
 */
export async function piecesOutOnInstagram(service: SupabaseClient, contentOutputIds: readonly string[]): Promise<Set<string> | null> {
  if (contentOutputIds.length === 0) return new Set()
  const { data, error } = await service
    .from('content_output_posts')
    .select('content_output_id')
    .in('content_output_id', [...new Set(contentOutputIds)])
    .eq('platform', ROUTINE_PLATFORM)
    .in('status', ['uploading', 'completed'])
  if (error) return null
  return new Set(((data ?? []) as Array<{ content_output_id: string }>).map((row) => row.content_output_id))
}

/** Whether this one piece is already out (or going out) on Instagram; null when unread. */
export async function ownPieceAlreadyOut(service: SupabaseClient, contentOutputId: string): Promise<boolean | null> {
  const out = await piecesOutOnInstagram(service, [contentOutputId])
  return out === null ? null : out.has(contentOutputId)
}

/**
 * Still on their way to the slot whatever `slot_at` says: the sweep posts any `made` item whose slot
 * has come. A HELD one does so only once a person releases it, which only today's card allows
 * (`isAnswerable`), so a story held on last week's card is not booked.
 */
const ON_THEIR_WAY = new Set(['queued', 'making', 'made'])
/** Not yet on their way: booked only while their slot is ahead. */
const AHEAD_ONLY = new Set(['pending', 'scheduled'])
const BOOKED_STATUSES = ['held', ...ON_THEIR_WAY, ...AHEAD_ONLY]
const ITEM_SELECT = 'id, content_output_id, execution_status, held_reason, slot_at, material, daily_plans!inner (timezone, status, plan_date)'

export interface ScheduledSlot {
  itemId: string
  slotAt: string
  timezone: string | null
  /** The slot has already come (the story was held, or is still being made): it posts as soon as it can. */
  passed: boolean
  /**
   * The story has a video carousel chosen, or this piece IS that video carousel: the slot posts one
   * or the other, so posting either by hand could post both.
   */
  alternative: boolean
}

type PlanJoin = { timezone: string | null; status: string | null; plan_date?: string | null }
type ItemRow = { id: string; content_output_id: string | null; execution_status: string; held_reason?: string | null; slot_at: string | null; material: unknown; daily_plans: PlanJoin | PlanJoin[] }

/** Whether this item still posts at (or after) its slot. PURE. */
export function isBooked(item: { execution_status: string; held_reason?: string | null; slot_at: string | null }, plan: PlanJoin | null, now: Date): boolean {
  if (!item.slot_at || !plan || plan.status === 'cancelled') return false
  if (ON_THEIR_WAY.has(item.execution_status)) return true
  const ahead = Date.parse(item.slot_at) > now.getTime()
  if (item.execution_status === 'held') {
    // ENG-2344 — nothing on the card releases this hold, so its slot never posts it: a person does.
    if (item.held_reason === HELD_REASONS.captionHasBlank) return false
    return ahead || isAnswerable({ status: plan.status ?? '', plan_date: plan.plan_date ?? '', timezone: plan.timezone }, now)
  }
  return AHEAD_ONLY.has(item.execution_status) && ahead
}

/**
 * Whether this story has a video carousel a person chose that may still take its slot: not one whose
 * request failed or was skipped, nor a claim whose charge was given back before it started. A failed
 * read counts as chosen.
 */
export async function hasLiveAlternative(service: SupabaseClient, workspaceId: string, material: unknown): Promise<boolean> {
  const chosen = readAcceptedVideoCarousel(material)
  if (!chosen) return false
  if (!chosen.started_at && (chosen as { charge_refunded?: unknown }).charge_refunded === true) return false
  if (!chosen.styled_reel_id) return true
  const { data, error } = await service
    .from('editorial_reels')
    .select('status')
    .eq('id', chosen.styled_reel_id)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) return true
  const status = (data as { status?: string } | null)?.status
  return status !== 'failed' && status !== 'skipped'
}

/**
 * The Today slot this piece is still booked to post at, or null. Read in the piece's own workspace
 * only. A failed read is not a "no": it returns a slot marked as an alternative, so the caller
 * refuses rather than risk a second post.
 */
export async function scheduledSlotFor(
  service: SupabaseClient,
  workspaceId: string,
  piece: { id: string; content: unknown },
  now: Date,
): Promise<ScheduledSlot | null> {
  const content = (piece.content && typeof piece.content === 'object' ? piece.content : {}) as { kind?: unknown; styled_reel_id?: unknown; video_carousel_of?: unknown }
  const booked = () => service
    .from('daily_plan_items')
    .select(ITEM_SELECT)
    .eq('client_workspace_id', workspaceId)
    .in('execution_status', BOOKED_STATUSES)
    .not('slot_at', 'is', null)
    .limit(10)

  const lookups: Array<{ alternative: boolean; run: () => PromiseLike<{ data: unknown; error: unknown }> }> = [
    { alternative: false, run: () => booked().eq('content_output_id', piece.id) },
  ]
  if (content.kind === STYLED_VIDEO_KIND && typeof content.styled_reel_id === 'string' && content.styled_reel_id) {
    const requestId = content.styled_reel_id
    lookups.push({ alternative: true, run: () => booked().eq('material->video_carousel->>styled_reel_id', requestId) })
  }
  if (content.kind === VIDEO_CAROUSEL_KIND && typeof content.video_carousel_of === 'string' && content.video_carousel_of) {
    const carouselId = content.video_carousel_of
    lookups.push({ alternative: true, run: () => booked().eq('content_output_id', carouselId) })
  }

  for (const lookup of lookups) {
    const { data, error } = await lookup.run()
    if (error) return { itemId: '', slotAt: now.toISOString(), timezone: null, passed: false, alternative: true }
    const rows = (Array.isArray(data) ? data : []) as ItemRow[]
    const planOf = (row: ItemRow) => (Array.isArray(row.daily_plans) ? row.daily_plans[0] : row.daily_plans) ?? null
    const row = rows.find((candidate) => isBooked(candidate, planOf(candidate), now))
    if (!row?.slot_at) continue
    const alternative = lookup.alternative
      || await hasLiveAlternative(service, workspaceId, row.material)
      || (row.content_output_id !== null && await hasVideoCarouselOf(service, workspaceId, row.content_output_id))
    return { itemId: row.id, slotAt: row.slot_at, timezone: planOf(row)?.timezone ?? null, passed: Date.parse(row.slot_at) <= now.getTime(), alternative }
  }
  return null
}

/** ENG-1234 — a carousel story whose video carousel exists (not turned down) may post that instead. */
async function hasVideoCarouselOf(service: SupabaseClient, workspaceId: string, carouselId: string): Promise<boolean> {
  const { data, error } = await service
    .from('content_outputs')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('content->>video_carousel_of', carouselId)
    .eq('content->>kind', VIDEO_CAROUSEL_KIND)
    .neq('review_status', 'rejected')
    .limit(1)
  if (error) return true
  return Array.isArray(data) && data.length > 0
}

/**
 * "1:45 pm" in the plan's own time zone (the zone Today shows), with the date ("Sun 26 Oct, 1:45 pm")
 * when the slot is on another day there, or the ISO time when it cannot be read. PURE.
 */
export function slotClock(slotAt: string, timezone: string | null, now?: Date): string {
  const at = new Date(slotAt)
  if (Number.isNaN(at.getTime())) return slotAt
  const zone = timezone ?? 'UTC'
  try {
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true }).format(at)
    if (!now || formatDateInTimezone(at, zone) === formatDateInTimezone(now, zone)) return clock
    const day = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short' }).format(at)
    return `${day}, ${clock}`
  } catch {
    return at.toISOString()
  }
}

/** What a person is told when they post a piece Today still has booked. PURE. */
export function scheduledSlotMessage(slot: ScheduledSlot, now?: Date): string {
  if (slot.alternative) {
    const booked = !slot.itemId || slot.passed
      ? 'This story is booked on Today'
      : `This story is booked to post from Today at ${slotClock(slot.slotAt, slot.timezone, now)}`
    return `${booked}, and a video carousel was chosen for it. Today posts one or the other, never both, so it can't be posted by hand. Wait for its slot, or take the story off Today first.`
  }
  return slot.passed
    ? 'This is booked on Today and posts there as soon as it is ready. Post it now instead? Today will then not post it again.'
    : `This is booked to post from Today at ${slotClock(slot.slotAt, slot.timezone, now)}. Post it now instead? Today will then not post it again.`
}
