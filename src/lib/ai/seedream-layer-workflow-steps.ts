import { createServiceClient } from '@/lib/supabase/service'

import { processSeedreamLayerJob } from './seedream-layer-queue'
import {
  assertSeedreamLayerRuntimeSafe,
  seedreamLayerProviderConcurrency,
  type SeedreamLayerOriginEnv,
} from './seedream-layer-runtime'

export async function bindSeedreamLayerWorkflowStep(input: {
  decompositionId: string
  workflowRunId: string
}): Promise<{ won: boolean; originEnv: SeedreamLayerOriginEnv; providerConcurrency: number }> {
  'use step'
  const { originEnv } = assertSeedreamLayerRuntimeSafe()
  const client = await createServiceClient()
  const { data, error } = await client.rpc('bind_image_layer_workflow_run', {
    p_decomposition_id: input.decompositionId,
    p_workflow_run_id: input.workflowRunId,
    p_origin_env: originEnv,
  })
  if (error) throw new Error(`Layer workflow binding failed: ${error.message}`)
  const won = typeof data === 'boolean' ? data : Array.isArray(data) && data[0] === true
  return {
    won,
    originEnv,
    providerConcurrency: seedreamLayerProviderConcurrency(),
  }
}

export async function processSeedreamLayerJobStep(input: {
  decompositionId: string
  workflowRunId: string
  originEnv: SeedreamLayerOriginEnv
  providerConcurrency: number
}) {
  'use step'
  assertSeedreamLayerRuntimeSafe()
  const client = await createServiceClient()
  return await processSeedreamLayerJob(client, input)
}

processSeedreamLayerJobStep.maxRetries = 0

export async function releaseSeedreamLayerWorkflowStep(input: {
  decompositionId: string
  workflowRunId: string
  originEnv: SeedreamLayerOriginEnv
}): Promise<boolean> {
  'use step'
  assertSeedreamLayerRuntimeSafe()
  const client = await createServiceClient()
  const { data, error } = await client.rpc('release_image_layer_workflow_binding', {
    p_decomposition_id: input.decompositionId,
    p_workflow_run_id: input.workflowRunId,
    p_origin_env: input.originEnv,
  })
  if (error) throw new Error(`Layer workflow binding could not be released: ${error.message}`)
  return typeof data === 'boolean' ? data : Array.isArray(data) && data[0] === true
}
