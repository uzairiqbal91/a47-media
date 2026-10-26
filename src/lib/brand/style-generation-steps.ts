/**
 * ENG-1543 — durable steps. Node work (the database, the painter) stays inside a step.
 */
import { createServiceClient } from '@/lib/supabase/service'
import type { StyleLetter } from '@/lib/brand/style-generation-contract'
import {
  expireStyleReading,
  finishStyleRound,
  markAwaitingReading,
  markPaintUnknown,
  paintOneVariation,
  prepareVariationPlans,
  readReferenceRound,
  stopRound,
  type StyleGenerationJob,
} from '@/lib/brand/style-generation-run'

export async function readRoundStep(job: StyleGenerationJob) {
  'use step'
  return readReferenceRound(await createServiceClient(), job)
}
readRoundStep.maxRetries = 1

export async function markAwaitingStep(job: StyleGenerationJob) {
  'use step'
  await markAwaitingReading(await createServiceClient(), job)
}

export async function prepareSetsStep(job: StyleGenerationJob) {
  'use step'
  return prepareVariationPlans(await createServiceClient(), job)
}
prepareSetsStep.maxRetries = 0

export async function paintSetStep(job: StyleGenerationJob & { letter: StyleLetter }) {
  'use step'
  await paintOneVariation(await createServiceClient(), job, job.letter)
}
/**
 * Step routes run for 800 s; Workflow DevKit copies only `maxRetries` from a step, so a longer
 * window cannot be asked for here. `paintOneVariation` starts a paint only when its full window
 * is left and otherwise throws, and a re-run skips the slides already stored and keeps their cost.
 * Even when every paint takes its whole window an attempt stores two slides, so three attempts
 * cover a four-slide set; only slow repaints on most slides can still run out (the set is then unknown).
 */
paintSetStep.maxRetries = 2

export async function finishRoundStep(job: StyleGenerationJob) {
  'use step'
  await finishStyleRound(await createServiceClient(), job)
}

export async function expireReadingStep(job: StyleGenerationJob) {
  'use step'
  await expireStyleReading(await createServiceClient(), job)
}

export async function paintUnknownStep(job: StyleGenerationJob & { letter: StyleLetter }) {
  'use step'
  await markPaintUnknown(await createServiceClient(), job, job.letter)
}

export async function stopRoundStep(job: StyleGenerationJob) {
  'use step'
  await stopRound(await createServiceClient(), job)
}
