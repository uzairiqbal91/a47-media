/**
 * ENG-1179 — a video carousel carries a COPY of its carousel's slides and copy. It may post them only
 * while that carousel still stands as copied: approved (or posted), with the same slides. Rejected or
 * re-rendered since, the copy is stale. Light on purpose: the publisher imports it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-1215 — a carousel in these states can take a reel as slide 1: approved or posted, or still
 * waiting for review (approving the video carousel then approves it too).
 */
export const CAN_TAKE_VIDEO: readonly string[] = ['approved', 'published', 'pending_review', 'draft']

/**
 * Instagram takes at most 10 items: the video and up to 9 slides. Here, not in the maker, so the
 * morning hunt and the Today card can read it without loading the renderer (ENG-1699).
 */
export const VIDEO_CAROUSEL_MAX_SLIDES = 9

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The carousel a video carousel was made from (`content.video_carousel_of`), else null. PURE. */
export function videoCarouselOf(content: unknown): string | null {
  const carouselId = (content as { video_carousel_of?: unknown } | null)?.video_carousel_of
  return typeof carouselId === 'string' && UUID.test(carouselId) ? carouselId : null
}

/**
 * ENG-588 — a video carousel's slides are its carousel's pictures, stored in THAT carousel's run
 * folder. The runs of the carousels `carouselIds` (from the pieces' own `video_carousel_of`, never a
 * request) in `workspaceId` only, so a response may sign their pictures. A failed read gives none:
 * those links then stay as stored.
 */
export async function videoCarouselSourceRunIds(
  service: SupabaseClient,
  workspaceId: string,
  carouselIds: Iterable<string | null | undefined>,
): Promise<string[]> {
  const ids = [...new Set([...carouselIds].filter((id): id is string => typeof id === 'string' && UUID.test(id)))]
  if (ids.length === 0) return []
  try {
    const { data, error } = await service
      .from('content_outputs')
      .select('run_id')
      .in('id', ids)
      .eq('client_workspace_id', workspaceId)
    if (error) return []
    return ((data ?? []) as Array<{ run_id?: unknown }>)
      .map((row) => row.run_id)
      .filter((runId): runId is string => typeof runId === 'string')
  } catch {
    return []
  }
}

/** ENG-1215 — true when this video carousel's carousel is still waiting for review: approving it approves both. */
export async function videoCarouselSourceWaiting(service: SupabaseClient, output: { content?: unknown }): Promise<boolean> {
  const carouselId = (output.content as { video_carousel_of?: unknown } | null)?.video_carousel_of
  if (typeof carouselId !== 'string') return false
  const { data } = await service.from('content_outputs').select('review_status').eq('id', carouselId).maybeSingle()
  const status = (data as { review_status?: string } | null)?.review_status
  return status === 'pending_review' || status === 'draft'
}

/** Why this video carousel may not post now, or null when its carousel still stands as copied. */
export async function staleVideoCarouselReason(
  service: SupabaseClient,
  output: { content?: unknown; generated_image_urls?: string[] | null; carousel_copy?: unknown },
  /** ENG-1215 — before the video carousel is approved, a carousel still waiting for review is fine: one approval covers both. */
  options: { beforeApproval?: boolean } = {},
): Promise<string | null> {
  const carouselId = (output.content as { video_carousel_of?: unknown } | null)?.video_carousel_of
  if (typeof carouselId !== 'string') return 'This video carousel does not say which carousel its slides came from.'
  const { data, error } = await service
    .from('content_outputs')
    .select('review_status, generated_image_urls, carousel_copy')
    .eq('id', carouselId)
    .maybeSingle()
  if (error) return 'The carousel behind this video carousel could not be checked. Try again.'
  const carousel = data as { review_status?: string; generated_image_urls?: string[] | null; carousel_copy?: unknown } | null
  if (!carousel) return 'The carousel behind this video carousel no longer exists.'
  if (carousel.review_status === 'rejected') return 'The carousel behind this video carousel was rejected, so this video carousel will not post.'
  const waiting = carousel.review_status === 'pending_review' || carousel.review_status === 'draft'
  if (carousel.review_status !== 'approved' && carousel.review_status !== 'published' && !(options.beforeApproval && waiting)) {
    return 'The carousel behind this video carousel is no longer approved. Approve it again, then make a new video carousel.'
  }
  const now = carousel.generated_image_urls ?? []
  const copied = output.generated_image_urls ?? []
  if (now.length !== copied.length || now.some((url, i) => url !== copied[i])) {
    return 'The carousel\'s slides changed after this video carousel was made. Make a new one from the carousel.'
  }
  // ENG-1215 — before an approval that covers the carousel too, its words must be the ones this video
  // carousel shows: a person approves only what they saw (review of #1591).
  if (options.beforeApproval && carouselWords(carousel.carousel_copy) !== carouselWords(output.carousel_copy)) {
    return 'The carousel\'s words changed after this video carousel was made. Make a new one from the carousel.'
  }
  return null
}

/** A carousel's caption and slide words, as one comparable string. PURE. */
export function carouselWords(copy: unknown): string {
  const record = (copy ?? {}) as { caption?: unknown; slides?: Array<{ content?: Record<string, unknown> }> }
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  return JSON.stringify({
    caption: text(record.caption),
    slides: (Array.isArray(record.slides) ? record.slides : []).map((slide) => {
      const content = slide?.content ?? {}
      return [text(content.eyebrow), text(content.headline), text(content.body), text(content.secondary_body)]
    }),
  })
}
