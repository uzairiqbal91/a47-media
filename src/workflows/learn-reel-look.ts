import { failReelLearningStep, learnReelLookStep, type LearnReelLookJob } from '@/lib/clip-reel/learn-reel-look-steps'

/**
 * ENG-2018 — learn a reel look from ONE example reel (Brand setup → Styles → Learn a look). The read
 * takes about a minute, at worst about 15, which no request can wait for. A step that throws leaves
 * the style failed with a plain reason, never "Learning…" for good.
 */
export async function learnReelLookWorkflow(input: LearnReelLookJob) {
  'use workflow'
  try {
    const status = await learnReelLookStep(input)
    return { styleId: input.styleId, status }
  } catch {
    await failReelLearningStep(input)
    return { styleId: input.styleId, status: 'failed' as const }
  }
}
