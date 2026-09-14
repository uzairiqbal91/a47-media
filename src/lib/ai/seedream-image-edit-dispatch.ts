import type { SupabaseClient } from '@supabase/supabase-js'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { seedreamImageEditWorkflow } from '@/workflows/seedream-image-edit'
import { assertSeedreamLayerRuntimeSafe } from './seedream-layer-runtime'

export async function dispatchSeedreamImageEditSafely(_client: SupabaseClient, editId: string) {
  try {
    const { originEnv } = assertSeedreamLayerRuntimeSafe()
    return await enqueueWorkflowRun(seedreamImageEditWorkflow, { editId }, {
      label: '[seedream-edit]', context: { editId, originEnv },
    })
  } catch (error) {
    console.error('[seedream-edit] immediate dispatch failed; recovery will retry', { editId, error })
    return { started: false as const }
  }
}
