/**
 * ENG-1667 (Andre, 25 Oct) — a morning reel story's video carousel, made from that one creator's
 * clip, follows the SAME rule as the reel: it posts once a person approves it. Its research may find
 * no outside source (the clip is the story), which made it `factual_unverified` — a class that never
 * publishes — while the reel of the very same clip is `creative` (`prepare-reel`).
 *
 * Narrow on purpose: only a one-video carousel whose request the morning offer started, proven from
 * server-written records at both ends — the request's `chat_request.morningItemId` names the plan
 * item, and that item (a `clip_reel` story in the same workspace) names this request on
 * `material.video_carousel`. Chat-made and research-based carousels keep the existing rules.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isContentClass, type ContentClass } from '@/lib/content/content-class'
import { isReelStory, reelCarouselRequestOf } from '@/lib/editorial/video-carousel-swap'

/** The class the reel's own piece always gets (`prepare-reel`: no news sources, the creator credited). */
const REEL_CLASS: ContentClass = 'creative'

/**
 * The content class of the morning reel this request's video carousel stands in for, or null when
 * the request is not a morning reel's video carousel (or a read failed: the existing rules then
 * apply, which block rather than wrongly allow). Never throws.
 */
export async function morningReelCarouselClass(
  service: SupabaseClient,
  row: { id: string; client_workspace_id: string; chat_request: object | null },
): Promise<ContentClass | null> {
  const itemId = (row.chat_request as { morningItemId?: unknown } | null)?.morningItemId
  if (typeof itemId !== 'string' || !itemId) return null
  try {
    const { data: itemRow, error } = await service
      .from('daily_plan_items')
      .select('id, client_workspace_id, format, format_delivered, material, content_output_id')
      .eq('id', itemId)
      .eq('client_workspace_id', row.client_workspace_id)
      .maybeSingle()
    const item = itemRow as { format: string | null; format_delivered: string | null; material: unknown; content_output_id: string | null } | null
    if (error || !item || !isReelStory(item) || reelCarouselRequestOf(item.material) !== row.id) return null
    if (!item.content_output_id) return REEL_CLASS
    const { data: reel, error: reelError } = await service
      .from('content_outputs')
      .select('content_class')
      .eq('id', item.content_output_id)
      .eq('client_workspace_id', row.client_workspace_id)
      .maybeSingle()
    if (reelError) return null
    const reelClass = (reel as { content_class?: unknown } | null)?.content_class
    return isContentClass(reelClass) ? reelClass : REEL_CLASS
  } catch {
    return null
  }
}
