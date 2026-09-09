import type { SupabaseClient } from '@supabase/supabase-js'

import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { seedreamLayerDecompositionWorkflow } from '@/workflows/seedream-layer-decomposition'

import { assertSeedreamLayerRuntimeSafe } from './seedream-layer-runtime'

export type SeedreamLayerDispatchResult = {
  started: boolean
  bound: boolean | null
  runId?: string
}

function rpcBoolean(data: unknown): boolean {
  if (typeof data === 'boolean') return data
  if (Array.isArray(data)) return data[0] === true
  return false
}

export async function dispatchSeedreamLayerJob(
  client: SupabaseClient,
  decompositionId: string,
): Promise<SeedreamLayerDispatchResult> {
  const { originEnv } = assertSeedreamLayerRuntimeSafe()
  const { data: prepared, error: prepareError } = await client.rpc(
    'prepare_image_layer_workflow_dispatch',
    { p_decomposition_id: decompositionId, p_origin_env: originEnv },
  )
  if (prepareError) throw new Error(`Layer workflow dispatch could not be prepared: ${prepareError.message}`)
  if (!rpcBoolean(prepared)) return { started: false, bound: null }

  const enqueued = await enqueueWorkflowRun(
    seedreamLayerDecompositionWorkflow,
    { decompositionId },
    { label: '[seedream-layer]', context: { decompositionId, originEnv } },
  )
  if (!enqueued.started) return { started: false, bound: null }

  const { data: bound, error: bindError } = await client.rpc('bind_image_layer_workflow_run', {
    p_decomposition_id: decompositionId,
    p_workflow_run_id: enqueued.runId,
    p_origin_env: originEnv,
  })
  if (bindError) {
    console.error('[seedream-layer] workflow binding failed after enqueue', {
      decompositionId,
      runId: enqueued.runId,
      error: bindError.message,
    })
    return { started: true, bound: null, runId: enqueued.runId }
  }
  return { started: true, bound: rpcBoolean(bound), runId: enqueued.runId }
}

/**
 * The database reservation is already durable before dispatch starts. A temporary Workflow
 * service or dispatch-RPC failure must therefore leave the request successful and let the
 * recovery cron retry the same job instead of presenting a false failure to the user.
 */
export async function dispatchSeedreamLayerJobSafely(
  client: SupabaseClient,
  decompositionId: string,
): Promise<SeedreamLayerDispatchResult> {
  try {
    return await dispatchSeedreamLayerJob(client, decompositionId)
  } catch (error) {
    console.error('[seedream-layer] immediate dispatch failed; recovery cron will retry', {
      decompositionId,
      error: error instanceof Error ? error.message : String(error),
    })
    return { started: false, bound: null }
  }
}
