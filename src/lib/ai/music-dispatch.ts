import type { SupabaseClient } from '@supabase/supabase-js'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { musicGenerationWorkflow } from '@/workflows/music-generation'

export async function dispatchMusicGeneration(
  client: SupabaseClient,
  generationId: string,
  workflow: typeof musicGenerationWorkflow | { workflowId: string } = musicGenerationWorkflow,
): Promise<{ started: boolean; bound: boolean | null; runId?: string }> {
  const enqueued = await enqueueWorkflowRun(workflow, { generationId },
    { label: '[music]', context: { generationId } })
  if (!enqueued.started) return { started: false, bound: null }
  try { // rpc-trycatch-ok: checks the RPC error and also catches a transport failure after enqueue.
    const { data, error } = await client.rpc('bind_music_workflow_run', {
      p_generation_id: generationId, p_workflow_run_id: enqueued.runId,
    })
    if (error) throw new Error('binding')
    return { started: true, bound: data === true || (Array.isArray(data) && data[0] === true), runId: enqueued.runId }
  } catch {
    console.error('[music] workflow binding deferred', { generationId, runId: enqueued.runId })
    return { started: true, bound: null, runId: enqueued.runId }
  }
}
