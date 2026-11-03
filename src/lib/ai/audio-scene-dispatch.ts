import type { SupabaseClient } from '@supabase/supabase-js'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { audioSceneGenerationWorkflow } from '@/workflows/audio-scene-generation'

export async function dispatchAudioSceneGeneration(
  client: SupabaseClient,
  generationId: string,
  workflow: typeof audioSceneGenerationWorkflow | { workflowId: string } = audioSceneGenerationWorkflow,
): Promise<{ started: boolean; bound: boolean | null; runId?: string }> {
  const enqueued = await enqueueWorkflowRun(workflow, { generationId }, { label: '[audio-scene]', context: { generationId } })
  if (!enqueued.started) return { started: false, bound: null }
  try { // rpc-trycatch-ok: { error } checked below; an unbound run still has to win claim_audio_scene_generation, so a re-dispatch cannot run twice
    const { data, error } = await client.rpc('bind_audio_scene_workflow_run', { p_generation_id: generationId, p_workflow_run_id: enqueued.runId })
    if (error) throw new Error('binding')
    return { started: true, bound: data === true || (Array.isArray(data) && data[0] === true), runId: enqueued.runId }
  } catch {
    console.error('[audio-scene] workflow binding deferred', { generationId, runId: enqueued.runId })
    return { started: true, bound: null, runId: enqueued.runId }
  }
}
