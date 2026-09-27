import { z } from 'zod'
import {
  claimArticlePicturesStep,
  paintArticleBodyImagesStep,
  paintArticleCoverStep,
} from '@/lib/content/article-pictures-workflow-steps'

const inputSchema = z.strictObject({
  contentOutputId: z.string().uuid(),
  claimToken: z.string().uuid(),
  bodyImages: z.boolean(),
})

/**
 * ENG-859 — an article's cover picture, then the pictures inside it, made after the article is saved
 * so the chat reply no longer waits for them. Keyed on the content id; see `article-pictures.ts` for
 * why a second run for the same piece never paints.
 */
export async function articlePicturesWorkflow(input: z.infer<typeof inputSchema>) {
  'use workflow'
  const job = inputSchema.parse(input)
  const claim = await claimArticlePicturesStep(job)
  if (!claim.owned) return { contentOutputId: job.contentOutputId, cover: 'not_owned' as const, reason: claim.reason }
  const cover = await paintArticleCoverStep(job)
  if (cover.status === 'skipped' || !job.bodyImages) {
    return { contentOutputId: job.contentOutputId, cover: cover.status }
  }
  const body = await paintArticleBodyImagesStep(job)
  return { contentOutputId: job.contentOutputId, cover: cover.status, body: body.status }
}
