import { getWorkflowMetadata, sleep } from 'workflow'
import { z } from 'zod'

import {
  bindSeedreamLayerWorkflowStep,
  processSeedreamLayerJobStep,
  releaseSeedreamLayerWorkflowStep,
} from '@/lib/ai/seedream-layer-workflow-steps'

const inputSchema = z.strictObject({ decompositionId: z.string().uuid() })
const MAX_PROCESSING_PASSES = 12

export type SeedreamLayerWorkflowResult = {
  decompositionId: string
  status: string
}

export async function seedreamLayerDecompositionWorkflow(
  input: z.infer<typeof inputSchema>,
): Promise<SeedreamLayerWorkflowResult> {
  'use workflow'
  const parsed = inputSchema.parse(input)
  const { workflowRunId } = getWorkflowMetadata()
  const binding = await bindSeedreamLayerWorkflowStep({
    decompositionId: parsed.decompositionId,
    workflowRunId,
  })
  if (!binding.won) return { decompositionId: parsed.decompositionId, status: 'duplicate_start' }

  for (let pass = 0; pass < MAX_PROCESSING_PASSES; pass += 1) {
    try {
      const result = await processSeedreamLayerJobStep({
        decompositionId: parsed.decompositionId,
        workflowRunId,
        originEnv: binding.originEnv,
        providerConcurrency: binding.providerConcurrency,
      })
      if (result.status === 'ready' || result.status === 'failed' || result.status === 'expired') {
        return { decompositionId: parsed.decompositionId, status: result.status }
      }
      if (result.status === 'provider_unknown') {
        return { decompositionId: parsed.decompositionId, status: 'provider_unknown' }
      }
      if (result.status === 'queued') await sleep('5s')
    } catch {
      await releaseSeedreamLayerWorkflowStep({
        decompositionId: parsed.decompositionId,
        workflowRunId,
        originEnv: binding.originEnv,
      }).catch(() => false)
      return { decompositionId: parsed.decompositionId, status: 'deferred' }
    }
  }

  await releaseSeedreamLayerWorkflowStep({
    decompositionId: parsed.decompositionId,
    workflowRunId,
    originEnv: binding.originEnv,
  })
  return { decompositionId: parsed.decompositionId, status: 'deferred' }
}
