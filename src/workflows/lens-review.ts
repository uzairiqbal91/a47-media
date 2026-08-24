import { z } from 'zod'

import { createServiceClient } from '@/lib/supabase/service'
import { runLensReview } from '@/lib/clients/lens-review-engine'
import { getMasterLensMarkdown } from '@/lib/clients/lens-persistence'

/**
 * ENG-404 U12 (R20, R24; KD12) — the Master Lens review, off the request's clock.
 *
 * The review reads four documents on Opus 5 and can take minutes. The generate route it fires from
 * already spends most of a 300s budget synthesising the Lens, so running the review inline would
 * make a slow review look like a failed GENERATION — the operator would lose the Lens they just
 * paid for over an advisory check that is allowed to fail (R24).
 *
 * Nothing here throws onward. A workflow that fails is a review that did not happen, and the run row
 * carries that fact; the Lens is already saved and promoted either way.
 */
const lensReviewInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  lensId: z.string().uuid(),
  lensVersionId: z.string().uuid(),
  trigger: z.enum(['auto', 'on_demand']),
})

export type LensReviewWorkflowInput = z.infer<typeof lensReviewInputSchema>

async function reviewFromStep(input: LensReviewWorkflowInput): Promise<void> {
  'use step'
  const client = await createServiceClient()

  // Re-read the version HERE rather than passing the markdown through the workflow input. The Lens
  // markdown is a large document, and a workflow input is serialised and stored per run; the id is
  // the fact worth carrying, and this way the review reads the row as it exists when the review
  // actually starts.
  const { data, error } = await client
    .from('lens_versions')
    .select('lens_type, json_payload')
    .eq('id', input.lensVersionId)
    .maybeSingle()

  if (error || !data) {
    console.error('[lens-review] version read failed', {
      lensVersionId: input.lensVersionId,
      error: error?.message ?? 'not found',
    })
    return
  }

  const markdown = getMasterLensMarkdown(data as { lens_type?: string | null; json_payload?: unknown })
  if (!markdown) {
    console.error('[lens-review] version carries no master lens markdown', {
      lensVersionId: input.lensVersionId,
    })
    return
  }

  const result = await runLensReview(client, {
    workspaceId: input.workspaceId,
    lensId: input.lensId,
    lensVersionId: input.lensVersionId,
    masterLensMarkdown: markdown,
    trigger: input.trigger,
  })

  if (result.status === 'failed') {
    console.error('[lens-review] review failed', {
      lensVersionId: input.lensVersionId,
      reason: result.reason,
    })
  }
}

export async function lensReviewWorkflow(input: LensReviewWorkflowInput): Promise<void> {
  'use workflow'
  const parsed = lensReviewInputSchema.parse(input)
  await reviewFromStep(parsed)
}
