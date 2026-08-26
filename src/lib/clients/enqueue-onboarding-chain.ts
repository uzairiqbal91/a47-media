/**
 * ENG-421 U2 — the one place the onboarding generation chain is started.
 *
 * Separate from the workflow module for the same reason `enqueue-lens-review.ts` is: a Next route
 * can import this without pulling the workflow bundle's VM constraints into the request runtime,
 * and every trigger enqueues through identical code.
 *
 * NEVER throws. Each caller has already done the thing the operator asked for — saved the intake,
 * confirmed the extraction — and a chain that could not be enqueued must not turn that into a
 * failed request. The board row is the record: a step with no run row renders as not-started, and
 * the operator can start it by hand.
 */
import { start } from 'workflow/api'
import { onboardingLensChainWorkflow } from '@/workflows/onboarding-lens-chain'

/**
 * How long to wait for the workflow service to ACCEPT the job — not to run it.
 *
 * Same bound and same reason as the lens review's: enqueuing is a handshake that should take
 * milliseconds, and an unbounded await on a remote service is an outage that presents as a UI bug.
 */
const ENQUEUE_TIMEOUT_MS = 10_000

export async function enqueueOnboardingChain(input: {
  workspaceId: string
  actorUserId: string
  stage: 'sample_lens' | 'interview_questions' | 'master_lens'
}): Promise<{ started: boolean }> {
  // The handle is captured so the timer can be CLEARED — `Promise.race` does not cancel its
  // losers, and a fast enqueue would otherwise leave a 10s timer holding the invocation's event
  // loop non-empty long after the response, with an unhandled rejection at the end of it.
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      start(onboardingLensChainWorkflow, [input]),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`workflow service did not accept the job within ${ENQUEUE_TIMEOUT_MS}ms`)),
          ENQUEUE_TIMEOUT_MS,
        )
      }),
    ])
    return { started: true }
  } catch (err) {
    console.error('[onboarding-chain] enqueue failed', {
      workspaceId: input.workspaceId,
      stage: input.stage,
      error: err instanceof Error ? err.message : String(err),
    })
    return { started: false }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
