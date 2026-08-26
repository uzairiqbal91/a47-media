/**
 * ENG-421 U3 — the one place a Master Lens save's follow-on work is started.
 *
 * Separate from the workflow module so a Next route can import it without pulling the workflow
 * bundle's VM constraints into the request runtime, and so every save enqueues identical code.
 *
 * NEVER throws — see `enqueueWorkflow`. The save has already succeeded and the operator has their
 * new version; a workflow service that is down must not turn that into a failed save. The
 * `guideline_regen_runs` row is the record — a save with no run row shows the Rules chapter as
 * not-regenerating, which is true.
 */
import { enqueueWorkflow } from '@/lib/workflow/enqueue'
import { guidelineRegenWorkflow } from '@/workflows/guideline-regen'

export async function enqueueGuidelineRegen(input: {
  workspaceId: string
  lensId: string
  versionId: string
  savedByUserId: string
  /** Read from the save route's session snapshot BEFORE any write. See the workflow's docblock. */
  savedFromLiveWorkspace: boolean
}): Promise<{ started: boolean }> {
  return enqueueWorkflow(guidelineRegenWorkflow, input, {
    label: '[guideline-regen]',
    context: { workspaceId: input.workspaceId, versionId: input.versionId },
  })
}
