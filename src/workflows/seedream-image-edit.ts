import { getWorkflowMetadata, sleep } from 'workflow'
import { z } from 'zod'
import { processSeedreamImageEditStep } from '@/lib/ai/seedream-image-edit-workflow-step'

const schema = z.strictObject({ editId: z.string().uuid() })

export async function seedreamImageEditWorkflow(input: z.infer<typeof schema>) {
  'use workflow'
  const { editId } = schema.parse(input)
  const { workflowRunId } = getWorkflowMetadata()
  for (let pass = 0; pass < 12; pass += 1) {
    const result = await processSeedreamImageEditStep({ editId, workflowRunId })
    if (result.status !== 'queued' && result.status !== 'persistence_incomplete') return result
    await sleep('5s')
  }
  return { editId, status: 'deferred' }
}
