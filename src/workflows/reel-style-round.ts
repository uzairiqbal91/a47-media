import { REEL_LOOK_LETTERS } from '@/lib/brand/reel-style-round-contract'
import type { StyleLetter } from '@/lib/brand/style-generation-contract'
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
 * ENG-1548 / ENG-1855 — one reel style round: read the example, queue three looks, render each look's
 * samples (each its own step, one after another, so one failure does not lose the others), then close
 * the round.
 */
export async function reelStyleRoundWorkflow(input: ReelStyleRoundWorkflowInput) {
  'use workflow'
  try {
    const read = await readReelExamplesStep(input)
    if (!read.continue) return { generationId: input.generationId, status: 'failed' as const }
    const planned = await planReelLooksStep(input)
    if (!planned.ok) return { generationId: input.generationId, status: 'failed' as const }
    // ENG-1741 — one look at a time. Started together, the five steps landed on one server and its
    // ffmpeg renders ran out of memory (killed with exit 137): three of five looks were lost on 27 Oct.
    const settled: boolean[] = []
    for (const letter of REEL_LOOK_LETTERS) {
      try {
        await renderReelLookStep({ ...input, letter })
        settled.push(true)
      } catch {
        settled.push(false)
      }
    }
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

export interface ReelLookNoteWorkflowInput extends ReelStyleRoundWorkflowInput {
  letter: StyleLetter
}

/**
 * ENG-1855 — a look's new version from a typed note (queued by the note route): render it, then
 * close the round again. The round stays the brand's one running round meanwhile.
 */
export async function reelLookNoteWorkflow(input: ReelLookNoteWorkflowInput) {
  'use workflow'
  try {
    await renderReelLookStep(input)
    await finishReelRoundStep(input)
    return { generationId: input.generationId, status: 'done' as const }
  } catch {
    await stopReelRoundStep(input)
    return { generationId: input.generationId, status: 'failed' as const }
  }
}
