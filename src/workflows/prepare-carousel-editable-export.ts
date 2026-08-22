import { getWorkflowMetadata } from 'workflow'
import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/service'
import { prepareCarouselEditableExport } from '@/lib/content/prepare-carousel-editable-export'

const inputSchema = z.strictObject({
  variantId: z.string().uuid(),
  requestToken: z.string().uuid(),
})

async function prepareFromStep(input: {
  variantId: string
  requestToken: string
  workflowRunId: string
}) {
  'use step'
  const client = await createServiceClient()
  return await prepareCarouselEditableExport({ client, ...input })
}

export async function prepareCarouselEditableExportWorkflow(input: z.infer<typeof inputSchema>) {
  'use workflow'
  const parsed = inputSchema.parse(input)
  const { workflowRunId } = getWorkflowMetadata()
  return await prepareFromStep({ ...parsed, workflowRunId })
}
