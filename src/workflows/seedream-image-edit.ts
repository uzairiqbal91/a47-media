import { getWorkflowMetadata, sleep } from 'workflow'
import { z } from 'zod'
import { processImageEditFallbackStep, processSeedreamImageEditStep } from '@/lib/ai/seedream-image-edit-workflow-step'

const schema = z.strictObject({ editId: z.string().uuid() })

export async function seedreamImageEditWorkflow(input: z.infer<typeof schema>) {
  'use workflow'
  const { editId } = schema.parse(input)
  const { workflowRunId } = getWorkflowMetadata()
  for (let pass = 0; pass < 12; pass += 1) {
    const result = await processSeedreamImageEditStep({ editId, workflowRunId })
    // ENG-2027 — Seedream refused on content grounds: the fallback editors get their own step. A
    // fallback picture that was saved but not yet persisted comes back `persistence_incomplete`, and
    // the loop resumes it through the Seedream step's persistence path.
    const refused = result.status === 'content_refused' && 'claimToken' in result
      && typeof result.claimToken === 'string' && typeof result.refusal === 'string'
      ? { claimToken: result.claimToken, refusal: result.refusal }
      : null
    const settled = refused
      ? await processImageEditFallbackStep({ editId, ...refused })
      : result
    if (settled.status !== 'queued' && settled.status !== 'persistence_incomplete') return settled
    await sleep('5s')
  }
  return { editId, status: 'deferred' }
}
