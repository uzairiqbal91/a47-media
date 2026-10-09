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

/** ENG-1198 — what `material.video_carousel` records: the morning's paired clip a person accepted. */
const acceptedVideoCarouselSchema = z.object({
  accepted_by: z.string(),
  accepted_at: z.string(),
  candidate_id: z.string(),
  started_at: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
}).loose()

export type AcceptedVideoCarousel = z.infer<typeof acceptedVideoCarouselSchema>

export function readAcceptedVideoCarousel(material: unknown): AcceptedVideoCarousel | null {
  const parsed = acceptedVideoCarouselSchema.safeParse((material as { video_carousel?: unknown } | null)?.video_carousel)
  return parsed.success ? parsed.data : null
}
