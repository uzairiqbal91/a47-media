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
import { STYLED_VIDEO_KIND, VIDEO_CAROUSEL_KIND } from '@/lib/content/agent-media-kinds'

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

/** ENG-1373 — whether this item is a reel story (what was made decides): a video carousel of its own clip may take its slot. PURE. */
export function isReelStory(item: { format: string | null; format_delivered?: string | null }): boolean {
  return (item.format_delivered ?? item.format) === 'clip_reel'
}

/** ENG-1373 — the one-video request a person chose for this reel story (`material.video_carousel.styled_reel_id`), or null. PURE. */
export function reelCarouselRequestOf(material: unknown): string | null {
  const chosen = (material as { video_carousel?: { styled_reel_id?: unknown } } | null | undefined)?.video_carousel
  return typeof chosen?.styled_reel_id === 'string' && chosen.styled_reel_id ? chosen.styled_reel_id : null
}

/**
 * ENG-1373 — the video carousel of a reel story's own clip that replaces the reel at its slot, or
 * null: the piece its recorded request made, in this workspace, finished as a carousel and approved
 * by a PERSON (`reviewed_by` set). Never throws: a read that fails leaves the reel to post.
 */
export async function approvedReelCarouselFor(service: SupabaseClient, workspaceId: string, item: { material?: unknown }): Promise<string | null> {
  const requestId = reelCarouselRequestOf(item.material)
  if (!requestId) return null
  try {
    const { data, error } = await service
      .from('content_outputs')
      .select('id, video_status, content')
      .eq('client_workspace_id', workspaceId)
      .eq('content->>styled_reel_id', requestId)
      .eq('content->>kind', STYLED_VIDEO_KIND)
      .eq('review_status', 'approved')
      .not('reviewed_by', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
    if (error || !Array.isArray(data) || data.length === 0) return null
    const piece = data[0] as { id: string; video_status: string | null; content: { format?: unknown; plan_status?: unknown } | null }
    if (piece.video_status !== 'completed' || piece.content?.format !== 'carousel' || piece.content?.plan_status !== 'made') return null
    return piece.id
  } catch {
    return null
  }
}

/** ENG-1373 — what a reel story's slot posts: its approved video carousel, and whether its own reel may post instead. */
export interface ReelSlot {
  replacement: string | null
  /** False only on a story with a video carousel chosen whose own reel no person approved: it never posts in its place. */
  ownApproved: boolean
}

/**
 * ENG-1373 — a reel story whose video carousel a person approved posts that INSTEAD (never both).
 * When one was chosen but is not approved by the slot, the reel posts only if a person approved the
 * reel itself (the story was released by the video carousel's approval, which may since have been
 * taken back). A story with no video carousel chosen is untouched, with no read. Never throws.
 */
export async function reelCarouselAtSlot(
  service: SupabaseClient,
  workspaceId: string,
  item: { content_output_id: string | null; format: string | null; format_delivered?: string | null; material?: unknown },
): Promise<ReelSlot> {
  if (!isReelStory(item) || !reelCarouselRequestOf(item.material)) return { replacement: null, ownApproved: true }
  const replacement = await approvedReelCarouselFor(service, workspaceId, item)
  if (!item.content_output_id) return { replacement, ownApproved: true }
  try {
    const { data, error } = await service.from('content_outputs').select('review_status').eq('id', item.content_output_id).maybeSingle()
    // A failed read is not a "no": the publish gate still refuses a reel nobody approved.
    if (error) return { replacement, ownApproved: true }
    const status = (data as { review_status?: string } | null)?.review_status
    return { replacement, ownApproved: status === 'approved' || status === 'published' }
  } catch {
    return { replacement, ownApproved: true }
  }
}

/**
 * Review of #1597 — the refusals that mean the VIDEO CAROUSEL itself cannot go out, decided before
 * anything is sent: then the plain carousel posts instead. Never after a provider error (the video
 * carousel may have been created) or `already_in_flight` (it is already going out).
 */
// ENG-2492 — `media_not_own` / `media_unverified` are what the send used to report as `media_error`, now named earlier.
const FALLBACK_REFUSALS = new Set(['not_postable', 'approval_gate', 'qa_gate', 'media_error', 'media_not_own', 'media_unverified', 'caption_too_long', 'caption_required', 'sources_required', 'claim_check', 'not_found', 'wrong_workspace'])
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
