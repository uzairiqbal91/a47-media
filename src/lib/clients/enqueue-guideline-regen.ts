/**
 * ENG-421 U3 — the one place a Master Lens save's follow-on work is started.
 *
 * Separate from the workflow module so a Next route can import it without pulling the workflow
 * bundle's VM constraints into the request runtime, and so every save enqueues identical code.
 *
 * NEVER throws. The save has already succeeded and the operator has their new version; a workflow
 * service that is down must not turn that into a failed save. The `guideline_regen_runs` row is
 * the record — a save with no run row shows the Rules chapter as not-regenerating, which is true.
 */
import { start } from 'workflow/api'
import { guidelineRegenWorkflow } from '@/workflows/guideline-regen'

/** How long to wait for the workflow service to ACCEPT the job — not to run it. */
const ENQUEUE_TIMEOUT_MS = 10_000

export async function enqueueGuidelineRegen(input: {
  workspaceId: string
  lensId: string
  versionId: string
  savedByUserId: string
  /** Read from the save route's session snapshot BEFORE any write. See the workflow's docblock. */
  savedFromLiveWorkspace: boolean
}): Promise<{ started: boolean }> {
  // The handle is captured so the timer can be CLEARED — `Promise.race` does not cancel its
  // losers, and a fast enqueue would otherwise leave a 10s timer holding the invocation's event
  // loop non-empty long after the response, with an unhandled rejection at the end of it.
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      start(guidelineRegenWorkflow, [input]),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`workflow service did not accept the job within ${ENQUEUE_TIMEOUT_MS}ms`)),
          ENQUEUE_TIMEOUT_MS,
        )
      }),
    ])
    return { started: true }
  } catch (err) {
    console.error('[guideline-regen] enqueue failed', {
      workspaceId: input.workspaceId,
      versionId: input.versionId,
      error: err instanceof Error ? err.message : String(err),
    })
    return { started: false }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
