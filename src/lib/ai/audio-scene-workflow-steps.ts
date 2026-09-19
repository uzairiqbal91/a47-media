import { createServiceClient } from '@/lib/supabase/service'
import { markAudioSceneIndeterminate, processAudioSceneGeneration } from './process-audio-scene'

export async function bindAudioSceneWorkflowStep(input: { generationId: string; workflowRunId: string }): Promise<{ owned: boolean }> {
  'use step'
  const client = await createServiceClient()
  const { data, error } = await client.rpc('bind_audio_scene_workflow_run', { p_generation_id: input.generationId, p_workflow_run_id: input.workflowRunId })
  if (error) throw new Error('Sound Scene workflow binding failed')
  return { owned: data === true || (Array.isArray(data) && data[0] === true) }
}
export async function processAudioSceneGenerationStep(input: { generationId: string; workflowRunId: string }) {
  'use step'
  return processAudioSceneGeneration(input)
}
processAudioSceneGenerationStep.maxRetries = 0

export async function markAudioSceneIndeterminateStep(input: { generationId: string; workflowRunId: string }) {
  'use step'
  return markAudioSceneIndeterminate(input)
}
