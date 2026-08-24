/**
 * ENG-404 U12 (R24; KD12) — the one place a Master Lens review is started.
 *
 * Separate from the workflow module so a Next route can import it without pulling the workflow
 * bundle's VM constraints into the request runtime, and so both the auto-trigger and the on-demand
 * route enqueue through identical code.
 *
 * NEVER throws. The auto-trigger's caller is a generation that has already succeeded, and R24 makes
 * the review advisory: a client whose review could not be enqueued is exactly where they were
 * before this feature existed. The log is the record.
 */
import { start } from 'workflow/api'
import { lensReviewWorkflow } from '@/workflows/lens-review'

export async function enqueueLensReview(input: {
  workspaceId: string
  lensId: string
  lensVersionId: string
  trigger: 'auto' | 'on_demand'
}): Promise<{ started: boolean }> {
  try {
    await start(lensReviewWorkflow, [input])
    return { started: true }
  } catch (err) {
    console.error('[lens-review] enqueue failed', {
      workspaceId: input.workspaceId,
      lensVersionId: input.lensVersionId,
      error: err instanceof Error ? err.message : String(err),
    })
    return { started: false }
  }
}
