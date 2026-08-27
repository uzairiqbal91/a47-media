/**
 * ENG-421 U2 — the one place the onboarding generation chain is started.
 *
 * Separate from the workflow module for the same reason `enqueue-lens-review.ts` is: a Next route
 * can import this without pulling the workflow bundle's VM constraints into the request runtime,
 * and every trigger enqueues through identical code.
 *
 * NEVER throws — see `enqueueWorkflow`. Each caller has already done the thing the operator asked
 * for (saved the intake, confirmed the extraction), and a chain that could not be enqueued must not
 * turn that into a failed request. The board row is the record: a step with no run row renders as
 * not-started, and the operator can start it by hand.
 */
import { enqueueWorkflow } from '@/lib/workflow/enqueue'
import { onboardingLensChainWorkflow } from '@/workflows/onboarding-lens-chain'

export async function enqueueOnboardingChain(input: {
  workspaceId: string
  actorUserId: string
  stage: 'sample_lens' | 'interview_questions' | 'master_lens'
}): Promise<{ started: boolean }> {
  return enqueueWorkflow(onboardingLensChainWorkflow, input, {
    label: '[onboarding-chain]',
    context: { workspaceId: input.workspaceId, stage: input.stage },
  })
}
