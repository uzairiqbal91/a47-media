import { getRun } from 'workflow/api'

// `service`, not `server`: `settleTaskCancellation` also runs inside the agent-turn workflow's steps
// (ENG-1018), and `server` pulls in `next/headers`.
import { createServiceClient } from '@/lib/supabase/service'

import { upsertTaskMessage } from './message-store'
import { closeRunsOfStoppedTask } from './stopped-task-runs'
import { markTaskTerminal, requestCancellation } from './task-store'

/**
 * ENG-1018 — the line Stop leaves in the chat. Before this a stopped request left nothing behind:
 * the question card or the "Waiting for a free slot" bubble just vanished, and on reload there was
 * no sign the request had ever been stopped. Worded to stay true when a paid long step had already
 * been sent and may still finish: the agent does nothing more, which is all Stop promises.
 */
export const STOPPED_NOTICE = 'You stopped this request, so I won\'t do any more on it.'

export type CancellationSettlement =
  | { status: 'cancelling'; pendingEffectIds: string[] }
  | { status: 'cancelled'; refundedCredits: number }
  | { status: 'needs_reconciliation'; effectIds: string[]; errorId: string }

export type CancelAgentTaskInput = Readonly<{
  taskId: string
  requestedBy: string
  reason?: string
}>

export type CancelAgentTaskResult = Readonly<{
  taskId: string
  status: 'cancelling' | 'cancelled' | 'failed' | 'needs_reconciliation'
  cancellationRequested: boolean
  workflowRunId: string | null
  workflowCancelDelivered: boolean | null
  workflowCancelError?: string
}>

type CancellationTask = Readonly<{
  status: string
  cancelRequestedAt: string | null
}>

const WORKFLOW_CANCEL_TIMEOUT_MS = 2_000

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, 1000)
}

function assertUuid(value: string, field: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${field} must be a UUID`)
  }
}

async function withTimeout<T>(promise: PromiseLike<T>, message: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(message)), WORKFLOW_CANCEL_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

export function assertTaskNotCancelling(task: CancellationTask): void {
  if (task.status === 'cancelling' || task.status === 'cancelled' || task.cancelRequestedAt !== null) {
    throw new Error('Agent task is cancelling')
  }
}

type CancellationTaskRow = Readonly<{
  externalRunId: string | null
  workspaceId: string | null
  conversationId: string | null
}>

async function loadCancellationTask(taskId: string): Promise<CancellationTaskRow> {
  const service = await createServiceClient()
  const { data, error } = await service
    .from('agent_tasks')
    .select('id, external_run_id, workspace_id, conversation_id')
    .eq('id', taskId)
    .maybeSingle()
  if (error) throw new Error(`load cancellation task: ${error.message}`)
  if (!data) throw new Error('Agent task not found')
  return {
    externalRunId: data.external_run_id ?? null,
    workspaceId: data.workspace_id ?? null,
    conversationId: data.conversation_id ?? null,
  }
}

/** Best-effort: the stop itself has already been recorded, and a missing line must not undo it. */
async function recordStoppedNotice(taskId: string, task: CancellationTaskRow): Promise<void> {
  if (!task.conversationId || !task.workspaceId) return
  await upsertTaskMessage({
    taskId,
    workspaceId: task.workspaceId,
    conversationId: task.conversationId,
    eventKey: `${taskId}:stopped`,
    role: 'agent',
    content: STOPPED_NOTICE,
    metadata: { taskId, done: true },
  }).catch(() => undefined)
}

export async function cancelAgentTask(input: CancelAgentTaskInput): Promise<CancelAgentTaskResult> {
  assertUuid(input.taskId, 'taskId')
  assertUuid(input.requestedBy, 'requestedBy')
  if (input.reason && input.reason.length > 1000) throw new Error('reason is too long')

  const cancellationRequested = await requestCancellation(
    input.taskId,
    input.requestedBy,
    input.reason,
  )
  const task = await loadCancellationTask(input.taskId)
  const workflowRunId = task.externalRunId
  // Only the request that actually moved the task to `cancelling` writes the line; a second Stop
  // on the same task is a no-op here as it is in the database. Not on the already-failed branch
  // below: that task ends `failed`, not stopped, so the line would be untrue there.
  if (!cancellationRequested || !workflowRunId) {
    if (cancellationRequested) await recordStoppedNotice(input.taskId, task)
    return {
      taskId: input.taskId,
      status: 'cancelling',
      cancellationRequested,
      workflowRunId,
      workflowCancelDelivered: cancellationRequested && !workflowRunId ? null : null,
    }
  }

  const run = getRun(workflowRunId) as {
    status?: Promise<string> | (() => Promise<string>)
    cancel?: () => Promise<void> | void
  }
  const statusValue = typeof run.status === 'function' ? run.status() : run.status
  const workflowStatus = statusValue
    ? await withTimeout(statusValue, 'Workflow status check timed out').catch(() => 'running')
    : 'running'
  if (workflowStatus === 'failed') {
    await markTaskTerminal({
      taskId: input.taskId,
      status: 'failed',
      errorCode: 'workflow_failed',
      errorMessage: 'Workflow failed before cancellation completed',
    })
    return {
      taskId: input.taskId,
      status: 'failed',
      cancellationRequested,
      workflowRunId,
      workflowCancelDelivered: null,
    }
  }
  await recordStoppedNotice(input.taskId, task)

  try {
    if (run.cancel) {
      await withTimeout(
        Promise.resolve(run.cancel()),
        'Workflow cancellation timed out',
      )
    }
    const settlement = await settleTaskCancellation(input.taskId).catch(() => null)
    return {
      taskId: input.taskId,
      status: settlement?.status ?? 'cancelling',
      cancellationRequested,
      workflowRunId,
      workflowCancelDelivered: true,
    }
  } catch (error) {
    return {
      taskId: input.taskId,
      status: 'cancelling',
      cancellationRequested,
      workflowRunId,
      workflowCancelDelivered: false,
      workflowCancelError: safeErrorMessage(error),
    }
  }
}

export async function settleTaskCancellation(taskId: string): Promise<CancellationSettlement> {
  assertUuid(taskId, 'taskId')

  const service = await createServiceClient()
  const { data, error } = await service.rpc('settle_agent_task_cancellation', {
    p_task_id: taskId,
  })
  if (error) throw new Error(`settle task cancellation: ${error.message}`)
  if (!data || typeof data !== 'object') {
    throw new Error('settle task cancellation: no result returned')
  }
  const result = data as unknown as CancellationSettlement
  if (!['cancelling', 'cancelled', 'needs_reconciliation'].includes(result.status)) {
    throw new Error('settle task cancellation: invalid status')
  }
  // ENG-1022 — a stopped turn's pipeline run is over too; without this the feed painted "Creating
  // content…" until the stale-run sweep. Best-effort: the sweep still catches anything missed.
  if (result.status === 'cancelled') {
    await closeRunsOfStoppedTask(service, taskId).catch(() => 0)
  }
  return result
}
