/**
 * ENG-1179 — a video carousel carries a COPY of its carousel's slides and copy. It may post them only
 * while that carousel still stands as copied: approved (or posted), with the same slides. Rejected or
 * re-rendered since, the copy is stale. Light on purpose: the publisher imports it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/** Why this video carousel may not post now, or null when its carousel still stands as copied. */
export async function staleVideoCarouselReason(
  service: SupabaseClient,
  output: { content?: unknown; generated_image_urls?: string[] | null },
): Promise<string | null> {
  const carouselId = (output.content as { video_carousel_of?: unknown } | null)?.video_carousel_of
  if (typeof carouselId !== 'string') return 'This video carousel does not say which carousel its slides came from.'
  const { data, error } = await service
    .from('content_outputs')
    .select('review_status, generated_image_urls')
    .eq('id', carouselId)
    .maybeSingle()
  if (error) return 'The carousel behind this video carousel could not be checked. Try again.'
  const carousel = data as { review_status?: string; generated_image_urls?: string[] | null } | null
  if (!carousel) return 'The carousel behind this video carousel no longer exists.'
  if (carousel.review_status !== 'approved' && carousel.review_status !== 'published') {
    return 'The carousel behind this video carousel is no longer approved. Approve it again, then make a new video carousel.'
  }
  const now = carousel.generated_image_urls ?? []
  const copied = output.generated_image_urls ?? []
  if (now.length !== copied.length || now.some((url, i) => url !== copied[i])) {
    return 'The carousel\'s slides changed after this video carousel was made. Make a new one from the carousel.'
  }
  return null
}
