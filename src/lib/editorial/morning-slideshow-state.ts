/**
 * ENG-1197 — what `daily_plan_items.material.slideshow` records about a morning slideshow offer a
 * person accepted. Light on purpose: the Today card (a client component) reads it.
 */
import { z } from 'zod'

const acceptedSchema = z.object({
  accepted_by: z.string(),
  accepted_at: z.string(),
  started_at: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
}).loose()

export type AcceptedSlideshow = z.infer<typeof acceptedSchema>

export function readAcceptedSlideshow(material: unknown): AcceptedSlideshow | null {
  const parsed = acceptedSchema.safeParse((material as { slideshow?: unknown } | null)?.slideshow)
  return parsed.success ? parsed.data : null
}

/**
 * ENG-1198 — what `material.video_carousel` records: the morning's paired clip a person accepted.
 * ENG-1373 — on a REEL story, the video carousel of that reel's own clip a person chose instead: the
 * one-video request it made (`styled_reel_id`) and its slides.
 */
const acceptedVideoCarouselSchema = z.object({
  accepted_by: z.string(),
  accepted_at: z.string(),
  candidate_id: z.string(),
  started_at: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  styled_reel_id: z.string().optional(),
  slides: z.number().optional(),
}).loose()

export type AcceptedVideoCarousel = z.infer<typeof acceptedVideoCarouselSchema>

export function readAcceptedVideoCarousel(material: unknown): AcceptedVideoCarousel | null {
  const parsed = acceptedVideoCarouselSchema.safeParse((material as { video_carousel?: unknown } | null)?.video_carousel)
  return parsed.success ? parsed.data : null
}

/**
 * ENG-1224 — what `material.slideshow_piece` records on the plan item an approved morning slideshow
 * posts from: the slideshow piece and the carousel story it was made from.
 */
const slideshowPieceSchema = z.object({
  content_output_id: z.string(),
  carousel_item_id: z.string(),
  slot_date: z.string().nullable().optional(),
}).loose()

export type SlideshowPiece = z.infer<typeof slideshowPieceSchema>

export function readSlideshowPiece(material: unknown): SlideshowPiece | null {
  const parsed = slideshowPieceSchema.safeParse((material as { slideshow_piece?: unknown } | null)?.slideshow_piece)
  return parsed.success ? parsed.data : null
}
