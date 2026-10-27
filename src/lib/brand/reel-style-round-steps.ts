/**
 * ENG-1548 — durable steps of a reel style round. Node work (the database, the reader, ffmpeg) stays inside a step.
 */
import { createServiceClient } from '@/lib/supabase/service'
import type { StyleLetter } from '@/lib/brand/style-generation-contract'
import type { StyleGenerationJob } from '@/lib/brand/style-generation-run'
import { finishReelRound, planReelLooks, readReelExamples, renderReelLook, stopReelRound } from '@/lib/brand/reel-style-round'

export async function readReelExamplesStep(job: StyleGenerationJob) {
  'use step'
  return readReelExamples(await createServiceClient(), job)
}
// Each read downloads the examples (Apify): a failed read stops the round rather than paying twice.
readReelExamplesStep.maxRetries = 0

export async function planReelLooksStep(job: StyleGenerationJob) {
  'use step'
  return planReelLooks(await createServiceClient(), job)
}
planReelLooksStep.maxRetries = 1

export async function renderReelLookStep(job: StyleGenerationJob & { letter: StyleLetter }) {
  'use step'
  await renderReelLook(await createServiceClient(), job, job.letter)
}
// A second attempt replays the stored hold and renders again over the same files.
renderReelLookStep.maxRetries = 1

export async function finishReelRoundStep(job: StyleGenerationJob) {
  'use step'
  await finishReelRound(await createServiceClient(), job)
}

export async function stopReelRoundStep(job: StyleGenerationJob) {
  'use step'
  await stopReelRound(await createServiceClient(), job)
}
