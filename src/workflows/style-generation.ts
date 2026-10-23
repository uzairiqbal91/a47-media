import { createHook, sleep } from 'workflow'

import { STYLE_LETTERS, styleReadingHookToken, type StyleLetter } from '@/lib/brand/style-generation-contract'
import {
  expireReadingStep,
  finishRoundStep,
  markAwaitingStep,
  paintSetStep,
  paintUnknownStep,
  prepareSetsStep,
  readRoundStep,
} from '@/lib/brand/style-generation-steps'

export interface StyleGenerationWorkflowInput {
  generationId: string
  workspaceId: string
  actorUserId: string
}

type ReadingWake = { outcome: 'approved' } | { outcome: 'expired' }

/**
 * ENG-1543 — one Make-it-mine round. Reading is free. Painting starts when the reading is
 * approved, and each set is its own step so one failure does not throw the other four away.
 */
export async function styleGenerationWorkflow(input: StyleGenerationWorkflowInput) {
  'use workflow'
  const read = await readRoundStep(input)
  if (!read.continue) return { generationId: input.generationId, status: 'failed' as const }
  const hook = createHook<ReadingWake>({ token: styleReadingHookToken(input.generationId) })
  const conflict = await hook.getConflict()
  if (conflict) return { generationId: input.generationId, status: 'duplicate' as const }
  await markAwaitingStep(input)
  const decision = await Promise.race([
    hook,
    sleep('24h').then(() => ({ outcome: 'expired' as const })),
  ])
  if (decision.outcome !== 'approved') {
    await expireReadingStep(input)
    return { generationId: input.generationId, status: 'expired' as const }
  }
  const prepared = await prepareSetsStep(input)
  if (!prepared.ok) return { generationId: input.generationId, status: 'failed' as const }
  await Promise.all(STYLE_LETTERS.map(async (letter) => {
    try {
      await paintSetStep({ ...input, letter })
    } catch {
      await paintUnknownStep({ ...input, letter })
    }
  }))
  await finishRoundStep(input)
  return { generationId: input.generationId, status: 'done' as const }
}

/** A failed set, painted again. A new version row already exists. It does not count toward the weekly cap. */
export async function styleGenerationRetryWorkflow(input: StyleGenerationWorkflowInput & { letter: StyleLetter }) {
  'use workflow'
  try {
    await paintSetStep(input)
  } catch {
    await paintUnknownStep(input)
  }
  await finishRoundStep(input)
  return { generationId: input.generationId, letter: input.letter }
}
