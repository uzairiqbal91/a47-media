import { createServiceClient } from '@/lib/supabase/service'
import {
  claimArticlePictures,
  paintArticleBodyImages,
  paintArticleCover,
  type ArticlePicturesJob,
} from './article-pictures'

/**
 * ENG-859 — the durable steps of `articlePicturesWorkflow`. The logic lives in `article-pictures.ts`;
 * these only open a service client inside the step, which is where Node work belongs.
 */

export async function claimArticlePicturesStep(job: ArticlePicturesJob) {
  'use step'
  // Reads and one compare-and-set, no paid call: safe to retry with the default policy.
  return claimArticlePictures(await createServiceClient(), job)
}

export async function paintArticleCoverStep(job: ArticlePicturesJob) {
  'use step'
  return paintArticleCover(await createServiceClient(), job)
}
// The cover is a paid picture call with no idempotency key on the provider side: never retry it.
paintArticleCoverStep.maxRetries = 0

export async function paintArticleBodyImagesStep(job: ArticlePicturesJob) {
  'use step'
  return paintArticleBodyImages(await createServiceClient(), job)
}
// The same, for the in-body pictures (each AI fallback is a paid call).
paintArticleBodyImagesStep.maxRetries = 0
