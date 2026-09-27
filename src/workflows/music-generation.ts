import { getWorkflowMetadata } from 'workflow'
import { bindMusicWorkflowStep, markMusicIndeterminateStep, processMusicGenerationStep } from '@/lib/ai/music-workflow-steps'

export async function musicGenerationWorkflow(input: { generationId: string }) {
  'use workflow'
  const { workflowRunId } = getWorkflowMetadata()
  const work = { generationId: input.generationId, workflowRunId }
  const binding = await bindMusicWorkflowStep(work)
  if (!binding.owned) return { status: 'duplicate', generationId: input.generationId }
  try {
    return await processMusicGenerationStep(work)
  } catch {
    return await markMusicIndeterminateStep(work)
  }
}
