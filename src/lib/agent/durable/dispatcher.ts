import { getRun, start } from 'workflow/api'

import { agentTurnWorkflow } from '@/workflows/agent-turn'
import { createServiceClient } from '@/lib/supabase/server'

import { currentOriginEnv } from './origin-env'
import { bindWorkflowRun } from './task-store'

export type DispatchAgentTaskResult = Readonly<{
  taskId: string
  runId: string
  started: boolean
  won: boolean | null
}>

/**
 * ENG-1292 — the task is waiting for a person (`needs_reconciliation`) or already finished, and no
 * run is bound to it: starting one would only make a run its own first step refuses to bind. Thrown
 * BEFORE `start()`, so no orphan run is ever created; the caller sets its work aside for a person.
 */
export class TaskNotDispatchableError extends Error {
  constructor(readonly taskId: string, readonly status: string) {
    super(`Agent task ${taskId} cannot be started from status ${status}`)
    this.name = 'TaskNotDispatchableError'
  }
}

/** The statuses a task with no bound run may be started from (`bind_agent_workflow_run` accepts only these). */
const DISPATCHABLE_STATUSES = new Set(['queued', 'dispatching'])

function assertUuid(value: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error('taskId must be a UUID')
  }
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, 1000)
}

async function loadTaskForDispatch(taskId: string): Promise<{ runId: string | null; status: string }> {
  const service = await createServiceClient()
  const { data, error } = await service
    .from('agent_tasks')
    .select('id, external_run_id, status')
    .eq('id', taskId)
    .maybeSingle()
  if (error) throw new Error(`load agent task: ${error.message}`)
  if (!data) throw new Error('Agent task not found')
  return { runId: data.external_run_id ?? null, status: String(data.status) }
}

async function markStartFailureRepairable(taskId: string, error: unknown): Promise<void> {
  const service = await createServiceClient()
  await service
    .from('agent_tasks')
    .update({
      status: 'needs_reconciliation',
      reconciliation_reason: 'workflow_start_failed',
      last_error_code: 'workflow_start_failed',
      last_error_message: safeErrorMessage(error),
    })
    .eq('id', taskId)
    .is('external_run_id', null)
    .in('status', ['queued', 'dispatching', 'needs_reconciliation'])
}

/**
 * Record which environment is about to own this task's workflow run.
 *
 * Stamped BEFORE `start()`, not after binding. The reconcile cron runs every minute and picks up
 * `queued` and `dispatching` rows, so any gap between the run existing and the row saying who owns
 * it is a window in which production can settle a preview task — exactly the defect being closed.
 * Stamping first makes that window empty.
 *
 * `.is('origin_env', null)` so a second dispatcher can never re-attribute a task another environment
 * already claimed; the first writer wins, which is the same first-writer-wins rule
 * `bind_agent_workflow_run` applies to the run id itself.
 *
 * Best-effort by design. A failure here means the row goes unstamped and is therefore treated as
 * own-environment — i.e. precisely the behaviour that shipped before this column existed. Throwing
 * instead would trade a rare, self-healing misattribution for a hard chat failure on a turn that
 * would otherwise have worked.
 */
async function stampOriginEnv(taskId: string): Promise<void> {
  const originEnv = currentOriginEnv()
  if (!originEnv) return
  const service = await createServiceClient()
  const { error } = await service
    .from('agent_tasks')
    .update({ origin_env: originEnv })
    .eq('id', taskId)
    .is('origin_env', null)
  if (error) {
    console.error('[dispatch] origin_env stamp failed:', taskId, error.message)
  }
}

async function cancelCandidateRun(runId: string): Promise<void> {
  const run = getRun(runId) as { cancel?: () => Promise<void> | void }
  await run.cancel?.()
}

export async function dispatchAgentTask(taskId: string): Promise<DispatchAgentTaskResult> {
  assertUuid(taskId)

  const task = await loadTaskForDispatch(taskId)
  if (task.runId) {
    return { taskId, runId: task.runId, started: false, won: null }
  }
  if (!DISPATCHABLE_STATUSES.has(task.status)) throw new TaskNotDispatchableError(taskId, task.status)

  await stampOriginEnv(taskId).catch(() => undefined)

  let candidateRunId: string
  try {
    const run = await start(agentTurnWorkflow, [{ taskId }])
    candidateRunId = run.runId
  } catch (error) {
    await markStartFailureRepairable(taskId, error).catch(() => undefined)
    throw error
  }

  const binding = await bindWorkflowRun(taskId, candidateRunId)
  if (!binding.won) {
    await cancelCandidateRun(candidateRunId).catch(() => undefined)
  }

  return {
    taskId,
    runId: binding.runId,
    started: true,
    won: binding.won,
  }
}
