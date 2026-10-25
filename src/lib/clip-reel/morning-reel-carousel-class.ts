/**
 * ENG-1667 (Andre, 25 Oct) — a morning reel story's video carousel, made from that one creator's
 * clip, follows the SAME rule as the reel: it posts once a person approves it. Its research may find
 * no outside source (the clip is the story), which made it `factual_unverified` — a class that never
 * publishes — while the reel of the very same clip is `creative` (`prepare-reel`).
 *
 * Narrow on purpose: only a one-video carousel whose request the morning offer started, proven from
 * server-written records at both ends — the request's `chat_request.morningItemId` names the plan
 * item, and that item (a `clip_reel` story in the same workspace) names this request on
 * `material.video_carousel`. Chat-made and research-based carousels keep the existing rules, and the
 * maker applies the reel's class ONLY in place of `factual_unverified`: a carousel whose research
 * found an outside source stays `factual` and keeps its sources (`styledContentClass`).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isReelStory, reelCarouselRequestOf } from '@/lib/editorial/video-carousel-swap'

/** The reel's class (`prepare-reel`: no news sources, the creator credited); the only one a carousel takes. */
export const REEL_CAROUSEL_CLASS = 'creative' as const

export interface MorningReelCarouselClass {
  /** `creative` when this is a morning reel story's carousel whose reel is creative (or not made yet); else null. */
  klass: typeof REEL_CAROUSEL_CLASS | null
  /** A read failed: the existing rule applies (blocks rather than wrongly allows). */
  readFailed: boolean
}

const NONE: MorningReelCarouselClass = { klass: null, readFailed: false }
const FAILED: MorningReelCarouselClass = { klass: null, readFailed: true }

/** The class of the morning reel this request's video carousel stands in for. Never throws. */
export async function morningReelCarouselClass(
  service: SupabaseClient,
  row: { id: string; client_workspace_id: string; chat_request: object | null },
): Promise<MorningReelCarouselClass> {
  const itemId = (row.chat_request as { morningItemId?: unknown } | null)?.morningItemId
  if (typeof itemId !== 'string' || !itemId) return NONE
  try {
    const { data: itemRow, error } = await service
      .from('daily_plan_items')
      .select('id, client_workspace_id, format, format_delivered, material, content_output_id')
      .eq('id', itemId)
      .eq('client_workspace_id', row.client_workspace_id)
      .maybeSingle()
    if (error) return FAILED
    const item = itemRow as { format: string | null; format_delivered: string | null; material: unknown; content_output_id: string | null } | null
    if (!item || !isReelStory(item) || reelCarouselRequestOf(item.material) !== row.id) return NONE
    if (!item.content_output_id) return { klass: REEL_CAROUSEL_CLASS, readFailed: false }
    const { data: reel, error: reelError } = await service
      .from('content_outputs')
      .select('content_class')
      .eq('id', item.content_output_id)
      .eq('client_workspace_id', row.client_workspace_id)
      .maybeSingle()
    if (reelError) return FAILED
    const reelClass = (reel as { content_class?: unknown } | null)?.content_class
    // Only a creative reel (or one whose class is not recorded) lends its rule; any other class: the
    // carousel's own rule applies.
    return reelClass == null || reelClass === REEL_CAROUSEL_CLASS ? { klass: REEL_CAROUSEL_CLASS, readFailed: false } : NONE
  } catch {
    return FAILED
  }
}
