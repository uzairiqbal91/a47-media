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

/**
 * How long to wait for the workflow service to ACCEPT the job — not to run it.
 *
 * Enqueuing is a handshake and should take milliseconds. Found by hand-testing on a preview: the
 * call hung indefinitely, so the route never answered, and the operator watched a spinner with no
 * message and no way to tell a slow review from a dead one. An unbounded await on a remote service
 * is an outage that presents as a UI bug.
 */
const ENQUEUE_TIMEOUT_MS = 10_000

export async function enqueueLensReview(input: {
  workspaceId: string
  lensId: string
  lensVersionId: string
  trigger: 'auto' | 'on_demand'
}): Promise<{ started: boolean }> {
  // The handle is captured so the timer can be CLEARED. `Promise.race` does not cancel its losers:
  // a fast enqueue (the normal case, milliseconds) otherwise left a 10-second timer armed, holding
  // the invocation's event loop non-empty long after the response — and the on-demand route awaits
  // this inside the request — with an unhandled rejection at the end of it.
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      start(lensReviewWorkflow, [input]),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`workflow service did not accept the job within ${ENQUEUE_TIMEOUT_MS}ms`)),
          ENQUEUE_TIMEOUT_MS,
        )
      }),
    ])
    return { started: true }
  } catch (err) {
    console.error('[lens-review] enqueue failed', {
      workspaceId: input.workspaceId,
      lensVersionId: input.lensVersionId,
      error: err instanceof Error ? err.message : String(err),
    })
    return { started: false }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
