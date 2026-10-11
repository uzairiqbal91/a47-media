/**
 * ENG-1234 — an approved video carousel replaces its plain carousel at the morning slot.
 *
 * Found in the review of ENG-1215 (11 Oct): a morning carousel story whose video carousel a person
 * approved would post TWICE — the plain carousel at its slot, and the video carousel from the feed.
 * Andre, 11 Oct: the video carousel replaces it; nothing waits for one that is not approved by the slot
 * (the plain carousel posts on time), and a rejected or stale one leaves the plain carousel to post.
 *
 * The plan item keeps the carousel as its `content_output_id` (the card, the extras and the approval
 * stamp all read it); the piece actually posted is recorded on `material.posted_piece` when the slot
 * claims it, and the publish settlement reads that.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { staleVideoCarouselReason } from '@/lib/clip-reel/video-carousel-source'
import { VIDEO_CAROUSEL_KIND } from '@/lib/content/agent-media-kinds'

/** The `material` key naming the piece the slot posted, when it is not the item's own. */
export const POSTED_PIECE_KEY = 'posted_piece'

/** The piece this item posts (or posted): its video carousel when the slot chose one, else its own. PURE. */
export function postedPieceOf(item: { content_output_id: string | null; material?: unknown }): string | null {
  const recorded = (item.material as Record<string, unknown> | null | undefined)?.[POSTED_PIECE_KEY]
  return typeof recorded === 'string' && recorded ? recorded : item.content_output_id
}

/** Whether this item is a carousel story (the only kind a video carousel can replace). PURE. */
export function isCarouselStory(item: { format: string | null; format_delivered?: string | null }): boolean {
  return (item.format_delivered ?? item.format) === 'carousel'
}

/**
 * The video carousel that replaces this carousel at its slot, or null: one a PERSON approved
 * (`reviewed_by` set), finished, and not stale (its carousel still approved, with the same slides).
 * Never throws: a read that fails leaves the plain carousel to post.
 */
export async function approvedVideoCarouselFor(service: SupabaseClient, workspaceId: string, carouselId: string): Promise<string | null> {
  try {
    const { data, error } = await service
      .from('content_outputs')
      .select('id, review_status, reviewed_by, video_status, video_url, content, generated_image_urls')
      .eq('client_workspace_id', workspaceId)
      .eq('content->>video_carousel_of', carouselId)
      .eq('content->>kind', VIDEO_CAROUSEL_KIND)
      .eq('review_status', 'approved')
      .not('reviewed_by', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return null
    const piece = data[0] as { id: string; video_status: string | null; video_url: string | null; content: unknown; generated_image_urls: string[] | null }
    if (piece.video_status !== 'completed' || !piece.video_url) return null
    return (await staleVideoCarouselReason(service, piece)) === null ? piece.id : null
  } catch {
    return null
  }
}

/**
 * Review of #1597 — the refusals that mean the VIDEO CAROUSEL itself cannot go out, decided before
 * anything is sent: then the plain carousel posts instead. Never after a provider error (the video
 * carousel may have been created) or `already_in_flight` (it is already going out).
 */
const FALLBACK_REFUSALS = new Set(['not_postable', 'approval_gate', 'qa_gate', 'media_error', 'caption_too_long', 'caption_required', 'sources_required', 'claim_check', 'not_found', 'wrong_workspace'])
export function fallsBackToCarousel(code: string, submitted?: string): boolean {
  return !submitted && FALLBACK_REFUSALS.has(code)
}

/**
 * Write (or clear) `material.posted_piece` from the row as it is NOW, compare-and-swap on `updated_at`
 * (the extras' own writes use the same guard), so no concurrent write to `material` is undone (review of
 * #1597). True when the row says `pieceId` afterwards.
 */
export async function writePostedPiece(service: SupabaseClient, itemId: string, pieceId: string | null): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, error } = await service.from('daily_plan_items').select('material, updated_at').eq('id', itemId).maybeSingle()
    if (error || !data) return false
    const row = data as { material: unknown; updated_at: string }
    const next = materialWithPostedPiece(row.material, pieceId)
    if (!next) return true
    const { data: written, error: writeError } = await service
      .from('daily_plan_items')
      .update({ material: next })
      .eq('id', itemId)
      .eq('updated_at', row.updated_at)
      .select('id')
      .maybeSingle()
    if (writeError) return false
    if (written) return true
  }
  return false
}

/** The item's `material` with the posted piece set (or cleared): null when nothing would change. PURE. */
export function materialWithPostedPiece(material: unknown, pieceId: string | null): Record<string, unknown> | null {
  const current = material && typeof material === 'object' ? material as Record<string, unknown> : {}
  const had = typeof current[POSTED_PIECE_KEY] === 'string' ? current[POSTED_PIECE_KEY] : null
  if (had === pieceId) return null
  const next = { ...current }
  if (pieceId) next[POSTED_PIECE_KEY] = pieceId
  else delete next[POSTED_PIECE_KEY]
  return next
}
