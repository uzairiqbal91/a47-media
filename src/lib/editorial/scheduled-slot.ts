/**
 * ENG-1666 — a piece still booked to post from Today, looked up before anyone posts it by hand.
 *
 * 25 Oct, A47 social posts: a morning reel was approved at 12:42 pm and posted to Instagram by hand
 * at 12:43 pm, an hour before its 1:45 pm slot. The video carousel chosen for the same story was then
 * approved, but the slot could no longer post it: the reel was already out. A hand post skips the
 * slot's rules — the video carousel or the reel, never both — so it is checked here first.
 *
 * Every link is a server-written record: the item's own piece (`content_output_id`), a one-clip video
 * carousel's request (`content.styled_reel_id` ↔ `material.video_carousel.styled_reel_id`), a
 * carousel's video carousel (`content.video_carousel_of`) and a morning slideshow
 * (`material.slideshow_piece`).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { STYLED_VIDEO_KIND, VIDEO_CAROUSEL_KIND } from '@/lib/content/agent-media-kinds'

import { readAcceptedSlideshow, readAcceptedVideoCarousel } from './morning-slideshow-state'

/** A story in these states still posts at its slot. */
const BOOKED_STATUSES = ['pending', 'held', 'queued', 'making', 'made', 'scheduled']
const ITEM_SELECT = 'id, content_output_id, slot_at, material, daily_plans!inner (timezone)'

export interface ScheduledSlot {
  itemId: string
  slotAt: string
  timezone: string | null
  /**
   * The story has an alternative chosen (a video carousel or a slideshow), or this piece IS that
   * alternative: the slot posts one or the other, so posting either by hand could post both.
   */
  alternative: boolean
}

type ItemRow = { id: string; content_output_id: string | null; slot_at: string | null; material: unknown; daily_plans: { timezone: string | null } | Array<{ timezone: string | null }> }

/**
 * Whether this story has an alternative a person chose that may still take its slot: a slideshow, or
 * a video carousel whose request has not failed or been skipped. A failed read counts as chosen.
 */
export async function hasLiveAlternative(service: SupabaseClient, workspaceId: string, material: unknown): Promise<boolean> {
  if (readAcceptedSlideshow(material) !== null) return true
  const chosen = readAcceptedVideoCarousel(material)
  if (!chosen) return false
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
 * The Today slot this piece is still booked to post at, after `now`, or null. Read in the piece's own
 * workspace only. A failed read is not a "no": it returns a slot marked as an alternative, so the
 * caller refuses rather than risk a second post.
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
    .gt('slot_at', now.toISOString())
    .limit(1)

  const lookups: Array<{ alternative: boolean; run: () => PromiseLike<{ data: unknown; error: unknown }> }> = [
    { alternative: false, run: () => booked().eq('content_output_id', piece.id) },
    { alternative: true, run: () => booked().eq('material->slideshow_piece->>content_output_id', piece.id) },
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
    if (error) return { itemId: '', slotAt: now.toISOString(), timezone: null, alternative: true }
    const row = (Array.isArray(data) ? data[0] : null) as ItemRow | null | undefined
    if (!row?.slot_at) continue
    const plan = Array.isArray(row.daily_plans) ? row.daily_plans[0] : row.daily_plans
    const alternative = lookup.alternative
      || await hasLiveAlternative(service, workspaceId, row.material)
      || (row.content_output_id !== null && await hasVideoCarouselOf(service, workspaceId, row.content_output_id))
    return { itemId: row.id, slotAt: row.slot_at, timezone: plan?.timezone ?? null, alternative }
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

/** "1:45 pm" in the plan's own time zone (the zone Today shows), or the ISO time when it has none. PURE. */
export function slotClock(slotAt: string, timezone: string | null): string {
  const at = new Date(slotAt)
  if (Number.isNaN(at.getTime())) return slotAt
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: timezone ?? 'UTC', hour: 'numeric', minute: '2-digit', hour12: true }).format(at)
  } catch {
    return at.toISOString()
  }
}

/** What a person is told when they post a piece Today still has booked. PURE. */
export function scheduledSlotMessage(slot: ScheduledSlot): string {
  const when = slot.itemId ? `at ${slotClock(slot.slotAt, slot.timezone)}` : 'later today'
  return slot.alternative
    ? `This story is booked to post from Today ${when}, and a video carousel or slideshow was chosen for it. The slot posts one or the other, never both, so it can't be posted by hand now. Wait for the slot, or take the story off Today first.`
    : `This is booked to post from Today ${when}. Post it now instead? The slot will then not post it again.`
}
