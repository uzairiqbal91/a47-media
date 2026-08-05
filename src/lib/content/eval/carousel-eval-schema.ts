import { z } from 'zod'

export const carouselStyleReferenceSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('available'),
    postUrl: z.string().url(),
    capturedAt: z.string().datetime(),
    expectedSlideCount: z.number().int().positive(),
  }),
  z.object({
    status: z.literal('unavailable'),
    reasonCode: z.enum([
      'no_recent_carousel',
      'profile_unavailable',
      'provider_empty_result',
    ]),
    inspectedPostCount: z.number().int().nonnegative(),
  }),
])

export const carouselEvalCaseSchema = z.object({
  id: z.string().min(1),
  articleUrl: z.string().url(),
  articleTitle: z.string().min(1),
  articleSummary: z.string().min(1),
})

export const carouselEvalAccountSchema = z.object({
  id: z.string().min(1),
  instagramHandle: z.string().min(1),
  selectedStyle: carouselStyleReferenceSchema,
  cases: z.array(carouselEvalCaseSchema).min(1),
})

export const carouselEvalCorpusSchema = z.object({
  version: z.literal(1),
  capturedAt: z.string().datetime(),
  captureProvider: z.literal('apify/instagram-profile-scraper'),
  accounts: z.array(carouselEvalAccountSchema).min(1),
})

export type CarouselEvalCorpus = z.infer<typeof carouselEvalCorpusSchema>

export function parseCarouselEvalCorpus(input: unknown): CarouselEvalCorpus {
  return carouselEvalCorpusSchema.parse(input)
}
