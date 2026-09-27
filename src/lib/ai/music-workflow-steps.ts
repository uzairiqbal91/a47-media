import { createServiceClient } from '@/lib/supabase/service'
import { markMusicIndeterminate, processMusicGeneration } from './process-music'

type Work = { generationId: string; workflowRunId: string }

export async function bindMusicWorkflowStep(input: Work): Promise<{ owned: boolean }> {
  'use step'
  const client = await createServiceClient()
  const { data, error } = await client.rpc('bind_music_workflow_run', {
    p_generation_id: input.generationId, p_workflow_run_id: input.workflowRunId,
  })
  if (error) throw new Error('Music workflow binding failed')
  return { owned: data === true || (Array.isArray(data) && data[0] === true) }
}

export async function processMusicGenerationStep(input: Work) {
  'use step'
  return processMusicGeneration(input)
}
processMusicGenerationStep.maxRetries = 0

export async function markMusicIndeterminateStep(input: Work) {
  'use step'
  return markMusicIndeterminate(input)
}
