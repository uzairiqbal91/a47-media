import { start } from 'workflow/api'

/**
 * Hand a job to the workflow service, and never let that take down the caller.
 *
 * ─── Why this is one function and not three ───
 *
 * ENG-404 wrote this shape once for the lens review; ENG-421 needed it twice more (the onboarding
 * chain and the lens-saved pipeline) and copied it. Three copies of a bounded, never-throwing
 * enqueue is three places for the timeout to drift, and the second and third copies existed only
 * because the first one had no home to be imported from.
 *
 * ─── The contract, and why each half of it is load-bearing ───
 *
 * NEVER THROWS. Every caller has already done the thing the operator asked for — generated a lens,
 * saved a section, confirmed an extraction. A workflow service that is down must not turn a
 * completed action into a failed request; the run rows and the board are the record, and a job that
 * was never accepted shows there as a step that has not started.
 *
 * BOUNDED. Enqueuing is a handshake and should take milliseconds. Found by hand-testing on a
 * preview: the call hung indefinitely, the route never answered, and the operator watched a spinner
 * with no message and no way to tell a slow job from a dead one. An unbounded await on a remote
 * service is an outage that presents as a UI bug.
 *
 * THE TIMER IS CLEARED. `Promise.race` does not cancel its losers: a fast enqueue — the normal case,
 * milliseconds — would otherwise leave the timer armed, holding the invocation's event loop
 * non-empty long after the response, with an unhandled rejection at the end of it.
 */

const ENQUEUE_TIMEOUT_MS = 10_000

export type EnqueuedWorkflowRun =
  | { started: true; runId: string }
  | { started: false; runId?: undefined }

export async function enqueueWorkflowRun<TInput>(
  workflow: (input: TInput) => Promise<unknown>,
  input: TInput,
  log: { label: string; context: Record<string, unknown> },
): Promise<EnqueuedWorkflowRun> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const run = await Promise.race([
      start(workflow, [input]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`workflow service did not accept the job within ${ENQUEUE_TIMEOUT_MS}ms`)),
          ENQUEUE_TIMEOUT_MS,
        )
      }),
    ])
    return { started: true, runId: run.runId }
  } catch (err) {
    console.error(`${log.label} enqueue failed`, {
      ...log.context,
      error: err instanceof Error ? err.message : String(err),
    })
    return { started: false }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function enqueueWorkflow<TInput>(
  workflow: (input: TInput) => Promise<void>,
  input: TInput,
  /** What to say in the log when it fails. `label` prefixes it; `context` locates the client. */
  log: { label: string; context: Record<string, unknown> },
): Promise<{ started: boolean }> {
  const result = await enqueueWorkflowRun(workflow, input, log)
  return { started: result.started }
}
