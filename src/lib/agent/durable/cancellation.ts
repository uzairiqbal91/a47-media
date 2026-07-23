import { randomUUID } from 'node:crypto'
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
  cancellationRequested: boolean
  workflowRunId: string | null
  workflowCancelDelivered: boolean | null
  workflowCancelError?: string
}>

type CancellationTask = Readonly<{
  status: string
  cancelRequestedAt: string | null
}>

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.slice(0, 1000)
}

function assertUuid(value: string, field: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${field} must be a UUID`)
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

async function markNeedsReconciliation(taskId: string, effectIds: string[]): Promise<string> {
  const errorId = randomUUID()
  const service = await createServiceClient()
  await service
    .from('agent_tasks')
    .update({
      status: 'needs_reconciliation',
      reconciliation_reason: 'cancellation_unresolved_effects',
      last_error_code: 'cancellation_unresolved_effects',
      last_error_message: `Cancellation requires reconciliation for effects: ${effectIds.join(', ')}`.slice(0, 1000),
      error_id: errorId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .eq('status', 'cancelling')
  return errorId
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
      cancellationRequested,
      workflowRunId,
      workflowCancelDelivered: cancellationRequested && !workflowRunId ? null : null,
    }
  }

  try {
    await (getRun(workflowRunId) as { cancel?: () => Promise<void> | void }).cancel?.()
    return {
      taskId: input.taskId,
      cancellationRequested,
      workflowRunId,
      workflowCancelDelivered: true,
    }
  } catch (error) {
    return {
      taskId: input.taskId,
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
  const { data: task, error } = await service
    .from('agent_tasks')
    .select('id, status')
    .eq('id', taskId)
    .maybeSingle()
  if (error) throw new Error(`load cancellation task: ${error.message}`)
  if (!task) throw new Error('Agent task not found')
  if (task.status === 'cancelled') return { status: 'cancelled', refundedCredits: 0 }
  if (task.status !== 'cancelling') {
    throw new Error(`task is not cancelling from status ${task.status}`)
  }

  const effectsResult = await (service as any)
    .schema('agent_runtime')
    .from('effects')
    .select('id, state, refunded_credits')
    .eq('task_id', taskId)
  if (effectsResult.error) {
    throw new Error(`load cancellation effects: ${effectsResult.error.message}`)
  }

  const effects = (effectsResult.data ?? []) as Array<{
    id: string
    state: string
    refunded_credits: number
  }>
  const pending = effects
    .filter((effect) => ['pending', 'claimed', 'submitted', 'cancel_requested'].includes(effect.state))
    .map((effect) => effect.id)
  if (pending.length > 0) return { status: 'cancelling', pendingEffectIds: pending }

  const unresolved = effects
    .filter((effect) => effect.state === 'indeterminate' || effect.state === 'succeeded')
    .map((effect) => effect.id)
  if (unresolved.length > 0) {
    return {
      status: 'needs_reconciliation',
      effectIds: unresolved,
      errorId: await markNeedsReconciliation(taskId, unresolved),
    }
  }

  const refundedCredits = effects.reduce((sum, effect) => {
    const value = Number(effect.refunded_credits ?? 0)
    return sum + (Number.isFinite(value) ? value : 0)
  }, 0)
  await markTaskTerminal({
    taskId,
    status: 'cancelled',
    output: { refundedCredits },
  })
  return { status: 'cancelled', refundedCredits }
}
