import { getRun } from 'workflow/api'

import { createServiceClient } from '@/lib/supabase/server'

import { markTaskTerminal, requestCancellation } from './task-store'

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

async function loadExternalRunId(taskId: string): Promise<string | null> {
  const service = await createServiceClient()
  const { data, error } = await service
    .from('agent_tasks')
    .select('id, external_run_id')
    .eq('id', taskId)
    .maybeSingle()
  if (error) throw new Error(`load cancellation task: ${error.message}`)
  if (!data) throw new Error('Agent task not found')
  return data.external_run_id ?? null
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
  const workflowRunId = await loadExternalRunId(input.taskId)
  if (!cancellationRequested || !workflowRunId) {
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
  return result
}
