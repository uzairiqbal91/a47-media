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
  stopRoundStep,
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
  try {
    const read = await readRoundStep(input)
    if (!read.continue) return { generationId: input.generationId, status: 'failed' as const }
    // ENG-1550 — a trends round has nothing to approve; ENG-1766 — nor does one started with the
    // go-ahead (`paintAfterReading`). Both go straight to painting.
    if (!read.skipReading) {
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
    }
    const prepared = await prepareSetsStep(input)
    if (!prepared.ok) return { generationId: input.generationId, status: 'failed' as const }
    const settled = await Promise.all(STYLE_LETTERS.map((letter) => paintLetter(input, letter)))
    // A set that could not even be marked would keep the round running; stop it instead.
    if (settled.every(Boolean)) await finishRoundStep(input)
    else await stopRoundStep(input)
    return { generationId: input.generationId, status: 'done' as const }
  } catch {
    // A step that ran out of retries must not leave the round running: that locks the brand.
    await stopRoundStep(input)
    return { generationId: input.generationId, status: 'failed' as const }
  }
}

/** False when the set could not be painted nor marked: the caller stops the round, which marks it. */
async function paintLetter(input: StyleGenerationWorkflowInput, letter: StyleLetter): Promise<boolean> {
  try {
    await paintSetStep({ ...input, letter })
    return true
  } catch {
    try {
      await paintUnknownStep({ ...input, letter })
      return true
    } catch {
      return false
    }
  }
}

/** A failed set, painted again. A new version row already exists. It does not count toward the weekly cap. */
export async function styleGenerationRetryWorkflow(input: StyleGenerationWorkflowInput & { letter: StyleLetter }) {
  'use workflow'
  const settled = await paintLetter(input, input.letter)
  try {
    if (!settled) throw new Error('the set could not be marked')
    await finishRoundStep(input)
  } catch {
    await stopRoundStep(input)
  }
  return { generationId: input.generationId, letter: input.letter }
}
