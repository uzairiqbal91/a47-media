import { start } from 'workflow/api'

/**
 * Best-effort workflow enqueue. Callers have already persisted the user-visible action,
 * so a workflow outage is logged, bounded, and reported as not-started rather than thrown.
 * The timer is cleared because `Promise.race` does not cancel the losing timeout.
 */

const ENQUEUE_TIMEOUT_MS = 10_000

export type EnqueuedWorkflowRun =
  | { started: true; runId: string }
  | { started: false; runId?: undefined }

export async function enqueueWorkflowRun<TInput>(
  workflow: ((input: TInput) => Promise<unknown>) | { workflowId: string },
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
  log: { label: string; context: Record<string, unknown> },
): Promise<{ started: boolean }> {
  const result = await enqueueWorkflowRun(workflow, input, log)
  return { started: result.started }
}
