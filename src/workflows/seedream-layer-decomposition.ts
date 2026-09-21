import { getWorkflowMetadata, sleep } from 'workflow'
import { z } from 'zod'

import {
  bindSeedreamLayerWorkflowStep,
  processSeedreamLayerJobStep,
  releaseSeedreamLayerWorkflowStep,
} from '@/lib/ai/seedream-layer-workflow-steps'

const inputSchema = z.strictObject({ decompositionId: z.string().uuid() })
const MAX_PROCESSING_PASSES = 12
// Waiting for provider capacity is not progress, so it has its own budget. A carousel queues
// every slide at once behind a small provider limit; releasing after a minute left jobs with no
// worker wherever the re-dispatch cron does not run (preview, local). 720 x 10s = 2 hours,
// matching the slide workflow's wait.
const MAX_CAPACITY_WAITS = 720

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

  let progressPasses = 0
  let capacityWaits = 0
  while (progressPasses < MAX_PROCESSING_PASSES) {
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
      // Stale-run recovery handed the job to another run, so that run carries it from here.
      if (!result.claimed && result.ownedElsewhere) {
        return { decompositionId: parsed.decompositionId, status: 'superseded' }
      }
      if (result.status === 'queued') {
        if (capacityWaits >= MAX_CAPACITY_WAITS) break
        capacityWaits += 1
        await sleep('10s')
        continue
      }
      progressPasses += 1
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
