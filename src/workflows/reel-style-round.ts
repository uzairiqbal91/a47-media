import { STYLE_LETTERS } from '@/lib/brand/style-generation-contract'
import {
  finishReelRoundStep,
  planReelLooksStep,
  readReelExamplesStep,
  renderReelLookStep,
  stopReelRoundStep,
} from '@/lib/brand/reel-style-round-steps'

export interface ReelStyleRoundWorkflowInput {
  generationId: string
  workspaceId: string
  actorUserId: string
}

/**
 * ENG-1548 — one reel style round: read the examples, plan five looks, render each look's samples
 * (each its own step, so one failure does not lose the other four), then close the round.
 */
export async function reelStyleRoundWorkflow(input: ReelStyleRoundWorkflowInput) {
  'use workflow'
  try {
    const read = await readReelExamplesStep(input)
    if (!read.continue) return { generationId: input.generationId, status: 'failed' as const }
    const planned = await planReelLooksStep(input)
    if (!planned.ok) return { generationId: input.generationId, status: 'failed' as const }
    const settled = await Promise.all(STYLE_LETTERS.map(async (letter) => {
      try {
        await renderReelLookStep({ ...input, letter })
        return true
      } catch {
        return false
      }
    }))
    // A look that could not even be marked would keep the round running; stop it instead.
    if (settled.every(Boolean)) await finishReelRoundStep(input)
    else await stopReelRoundStep(input)
    return { generationId: input.generationId, status: 'done' as const }
  } catch {
    // A step that ran out of retries must not leave the round running: that locks the brand.
    await stopReelRoundStep(input)
    return { generationId: input.generationId, status: 'failed' as const }
  }
}
