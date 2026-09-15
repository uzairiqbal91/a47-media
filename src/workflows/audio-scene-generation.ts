import { getWorkflowMetadata } from 'workflow'
import { bindAudioSceneWorkflowStep, markAudioSceneIndeterminateStep, processAudioSceneGenerationStep } from '@/lib/ai/audio-scene-workflow-steps'

export async function audioSceneGenerationWorkflow(input: { generationId: string }) {
  'use workflow'
  const { workflowRunId } = getWorkflowMetadata()
  const work = { generationId: input.generationId, workflowRunId }
  const binding = await bindAudioSceneWorkflowStep(work)
  if (!binding.owned) return { status: 'duplicate', generationId: input.generationId }
  try {
    return await processAudioSceneGenerationStep(work)
  } catch {
    return await markAudioSceneIndeterminateStep(work)
  }
}
