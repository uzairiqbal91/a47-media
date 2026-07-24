import { randomUUID } from 'node:crypto'
import { getRun } from 'workflow/api'

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { createServiceClient } from '@/lib/supabase/server'

import type { AgentTaskStatus, AgentWaitReason } from './contracts'
import { dispatchAgentTask } from './dispatcher'
import { settleTaskCancellation } from './cancellation'

export type ReconciliationAction =
  | 'dispatch_task'
  | 'repair_binding'
  | 'mirror_workflow_terminal'
  | 'resume_wait'
  | 'reclaim_pre_submit'
  | 'observe_submitted'
  | 'settle_cancellation'
  | 'release_capacity'
  | 'escalate'

export interface ReconciliationResult {
  taskId: string
  action: ReconciliationAction
  outcome: 'repaired' | 'unchanged' | 'escalated'
  errorId?: string
}

export interface ReconciliationTask {
  id: string
  workspaceId: string
  conversationId: string | null
  status: AgentTaskStatus
  statusReason: AgentWaitReason | null
  externalRunId: string | null
  reconciliationReason: string | null
  currentStage: string | null
  waitSequence: number
  computeClaimOwner: string | null
  computeLeaseExpiresAt: string | null
  cancelRequestedAt: string | null
  updatedAt: string
  createdAt: string
}

export type WorkflowRunStatus =
  | { status: 'running' | 'queued' | 'waiting' }
  | { status: 'completed'; output?: Record<string, unknown> }
  | { status: 'failed'; errorCode?: string; errorMessage?: string }
  | { status: 'cancelled' }

export interface ReconcilerDeps {
  now(): Date
  loadCandidates(batchSize: number): Promise<ReconciliationTask[]>
  dispatchTask(taskId: string): Promise<unknown>
  repairBinding(taskId: string): Promise<unknown>
  cancelDuplicateRun(taskId: string): Promise<unknown>
  getWorkflowRunStatus(runId: string): Promise<WorkflowRunStatus>
  mirrorWorkflowTerminal(taskId: string, status: WorkflowRunStatus): Promise<unknown>
  resumeWait(taskId: string, reason: AgentWaitReason, waitSequence: number): Promise<unknown>
  reclaimPreSubmitLease(taskId: string): Promise<unknown>
  observeSubmittedEffects(taskId: string): Promise<{ observed: number; indeterminate: readonly string[] }>
  settleCancellation(taskId: string): Promise<unknown>
  releaseCapacity(taskId: string, claimOwner: string): Promise<unknown>
  escalate(task: ReconciliationTask, kind: AgentReconciliationExceptionKind): Promise<string>
  reportAlert(report: {
    taskId: string
    action: ReconciliationAction
    errorId?: string
    workflowRunId?: string | null
    toolName?: string | null
    effectId?: string | null
  }): Promise<void>
}

export type AgentReconciliationExceptionKind =
  | 'agent_dispatch_stuck'
  | 'agent_wait_stuck'
  | 'agent_effect_indeterminate'
  | 'agent_cancel_pending'
  | 'agent_partial_publish'
  | 'agent_configuration_failed'

export interface ReconcileAgentTasksOptions {
  batchSize?: number
  deps?: ReconcilerDeps
}

const DEFAULT_BATCH_SIZE = 25

function isExpired(value: string | null, now: Date): boolean {
  return Boolean(value && new Date(value).getTime() <= now.getTime())
}

function terminalWorkflowStatus(status: WorkflowRunStatus): boolean {
  return status.status === 'completed' || status.status === 'failed' || status.status === 'cancelled'
}

function exceptionKind(task: ReconciliationTask): AgentReconciliationExceptionKind {
  if (task.status === 'cancelling') return 'agent_cancel_pending'
  if (task.status === 'waiting') return 'agent_wait_stuck'
  if (task.reconciliationReason?.includes('configuration')) return 'agent_configuration_failed'
  if (task.reconciliationReason?.includes('partial_publish')) return 'agent_partial_publish'
  if (task.reconciliationReason?.includes('effect')) return 'agent_effect_indeterminate'
  return 'agent_dispatch_stuck'
}

async function reconcileOne(
  task: ReconciliationTask,
  deps: ReconcilerDeps,
): Promise<ReconciliationResult> {
  const now = deps.now()

  if (task.status === 'queued' && !task.externalRunId) {
    await deps.dispatchTask(task.id)
    return { taskId: task.id, action: 'dispatch_task', outcome: 'repaired' }
  }

  if (task.reconciliationReason === 'workflow_started_unbound') {
    await deps.repairBinding(task.id)
    await deps.cancelDuplicateRun(task.id)
    return { taskId: task.id, action: 'repair_binding', outcome: 'repaired' }
  }

  if (task.externalRunId && ['dispatching', 'running', 'waiting', 'cancelling'].includes(task.status)) {
    const status = await deps.getWorkflowRunStatus(task.externalRunId)
    if (terminalWorkflowStatus(status)) {
      await deps.mirrorWorkflowTerminal(task.id, status)
      return { taskId: task.id, action: 'mirror_workflow_terminal', outcome: 'repaired' }
    }
  }

  if (task.status === 'waiting' && task.statusReason && task.waitSequence > 0) {
    await deps.resumeWait(task.id, task.statusReason, task.waitSequence)
    return { taskId: task.id, action: 'resume_wait', outcome: 'repaired' }
  }

  if (task.status === 'running' && task.currentStage === 'effect_claimed' && isExpired(task.computeLeaseExpiresAt, now)) {
    await deps.reclaimPreSubmitLease(task.id)
    return { taskId: task.id, action: 'reclaim_pre_submit', outcome: 'repaired' }
  }

  if (task.status === 'running' && task.currentStage === 'effect_submitted') {
    const observed = await deps.observeSubmittedEffects(task.id)
    if (observed.indeterminate.length > 0) {
      const errorId = await deps.escalate(task, 'agent_effect_indeterminate')
      await deps.reportAlert({ taskId: task.id, action: 'escalate', errorId, workflowRunId: task.externalRunId })
      return { taskId: task.id, action: 'escalate', outcome: 'escalated', errorId }
    }
    return { taskId: task.id, action: 'observe_submitted', outcome: observed.observed > 0 ? 'repaired' : 'unchanged' }
  }

  if (task.status === 'cancelling') {
    await deps.settleCancellation(task.id)
    return { taskId: task.id, action: 'settle_cancellation', outcome: 'repaired' }
  }

  if (task.computeClaimOwner && isExpired(task.computeLeaseExpiresAt, now)) {
    await deps.releaseCapacity(task.id, task.computeClaimOwner)
    return { taskId: task.id, action: 'release_capacity', outcome: 'repaired' }
  }

  if (task.status === 'needs_reconciliation') {
    const kind = exceptionKind(task)
    const errorId = await deps.escalate(task, kind)
    await deps.reportAlert({ taskId: task.id, action: 'escalate', errorId, workflowRunId: task.externalRunId })
    return { taskId: task.id, action: 'escalate', outcome: 'escalated', errorId }
  }

  return { taskId: task.id, action: 'observe_submitted', outcome: 'unchanged' }
}

export async function reconcileAgentTasks(
  options: ReconcileAgentTasksOptions = {},
): Promise<ReconciliationResult[]> {
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE
  const deps = options.deps ?? await createDefaultReconcilerDeps()
  const tasks = await deps.loadCandidates(batchSize)
  const results: ReconciliationResult[] = []

  for (const task of tasks) {
    try {
      results.push(await reconcileOne(task, deps))
    } catch (error) {
      const errorId = randomUUID()
      await deps.reportAlert({
        taskId: task.id,
        action: 'escalate',
        errorId,
        workflowRunId: task.externalRunId,
      }).catch(() => undefined)
      results.push({ taskId: task.id, action: 'escalate', outcome: 'escalated', errorId })
    }
  }

  return results
}

function mapTaskRow(row: Record<string, unknown>): ReconciliationTask {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    conversationId: typeof row.conversation_id === 'string' ? row.conversation_id : null,
    status: row.status as AgentTaskStatus,
    statusReason: (row.status_reason ?? null) as AgentWaitReason | null,
    externalRunId: typeof row.external_run_id === 'string' ? row.external_run_id : null,
    reconciliationReason: typeof row.reconciliation_reason === 'string' ? row.reconciliation_reason : null,
    currentStage: typeof row.current_stage === 'string' ? row.current_stage : null,
    waitSequence: Number(row.wait_sequence ?? 0),
    computeClaimOwner: typeof row.compute_claim_owner === 'string' ? row.compute_claim_owner : null,
    computeLeaseExpiresAt: typeof row.compute_lease_expires_at === 'string' ? row.compute_lease_expires_at : null,
    cancelRequestedAt: typeof row.cancel_requested_at === 'string' ? row.cancel_requested_at : null,
    updatedAt: String(row.updated_at ?? row.created_at ?? new Date(0).toISOString()),
    createdAt: String(row.created_at ?? row.updated_at ?? new Date(0).toISOString()),
  }
}

async function createDefaultReconcilerDeps(): Promise<ReconcilerDeps> {
  const service = await createServiceClient()

  return {
    now: () => new Date(),
    async loadCandidates(batchSize) {
      const { data, error } = await service
        .from('agent_tasks')
        .select([
          'id',
          'workspace_id',
          'conversation_id',
          'status',
          'status_reason',
          'external_run_id',
          'reconciliation_reason',
          'current_stage',
          'wait_sequence',
          'cancel_requested_at',
          'updated_at',
          'created_at',
        ].join(', '))
        .in('status', ['queued', 'dispatching', 'running', 'waiting', 'cancelling', 'needs_reconciliation'])
        .order('updated_at', { ascending: true })
        .limit(batchSize)
      if (error) throw new Error(`load reconciliation candidates: ${error.message}`)
      const rows = (data ?? []) as unknown as Record<string, unknown>[]
      if (rows.length === 0) return []

      const taskIds = Array.from(new Set(rows.map((row) => String(row.id))))
      const { data: slots, error: slotsError } = await service
        .from('agent_workspace_compute_slots')
        .select('task_id, claim_owner, lease_expires_at')
        .in('task_id', taskIds)
      if (slotsError) throw new Error(`load reconciliation capacity slots: ${slotsError.message}`)
      const slotsByTask = new Map(
        ((slots ?? []) as Array<{
          task_id: string
          claim_owner: string
          lease_expires_at: string
        }>).map((slot) => [slot.task_id, slot]),
      )

      return rows.map((row) => {
        const slot = slotsByTask.get(String(row.id))
        return mapTaskRow({
          ...row,
          compute_claim_owner: slot?.claim_owner ?? null,
          compute_lease_expires_at: slot?.lease_expires_at ?? null,
        })
      })
    },
    dispatchTask: dispatchAgentTask,
    async repairBinding(taskId) {
      await service
        .from('agent_tasks')
        .update({ reconciliation_reason: null, last_reconciled_at: new Date().toISOString() })
        .eq('id', taskId)
    },
    async cancelDuplicateRun() {
      // Duplicate candidate run IDs are intentionally not browser-visible or persisted in the public
      // task row. Task 11 cancels losers during binding; this reconciler only marks the binding window
      // as observed if no candidate identifier is available.
    },
    async getWorkflowRunStatus(runId) {
      const run = getRun(runId) as unknown as {
        status?: Promise<WorkflowRunStatus | string> | (() => Promise<WorkflowRunStatus | string>)
        getStatus?: () => Promise<WorkflowRunStatus | string>
      }
      const statusValue = typeof run.status === 'function' ? run.status() : run.status
      const status = await (statusValue ?? run.getStatus?.() ?? Promise.resolve('running'))
      if (typeof status !== 'string') return status
      if (status === 'completed') return { status: 'completed' }
      if (status === 'failed') return { status: 'failed' }
      if (status === 'cancelled') return { status: 'cancelled' }
      if (status === 'pending') return { status: 'queued' }
      return { status: 'running' }
    },
    async mirrorWorkflowTerminal(taskId, status) {
      const patch = status.status === 'completed'
        ? { status: 'completed', output: status.output ?? {}, finished_at: new Date().toISOString() }
        : status.status === 'cancelled'
          ? { status: 'cancelled', finished_at: new Date().toISOString() }
          : status.status === 'failed'
            ? {
                status: 'failed',
                last_error_code: status.errorCode ?? 'workflow_failed',
                last_error_message: status.errorMessage ?? 'Workflow failed',
                finished_at: new Date().toISOString(),
              }
            : { last_reconciled_at: new Date().toISOString() }
      const { error } = await service.from('agent_tasks').update(patch).eq('id', taskId)
      if (error) throw new Error(`mirror workflow terminal: ${error.message}`)
    },
    async resumeWait(taskId, reason, waitSequence) {
      await service.from('agent_tasks').update({
        last_reconciled_at: new Date().toISOString(),
        reconciliation_reason: `resume_${reason}_${waitSequence}`,
      }).eq('id', taskId)
    },
    async reclaimPreSubmitLease(taskId) {
      await service.from('agent_tasks').update({
        current_stage: 'effect_reclaimed',
        compute_claim_owner: null,
        compute_lease_expires_at: null,
        last_reconciled_at: new Date().toISOString(),
      }).eq('id', taskId)
    },
    async observeSubmittedEffects(taskId) {
      const { data, error } = await (service as any)
        .schema('agent_runtime')
        .from('effects')
        .select('id, state')
        .eq('task_id', taskId)
        .in('state', ['submitted', 'indeterminate'])
      if (error) throw new Error(`observe submitted effects: ${error.message}`)
      const rows = (data ?? []) as Array<{ id: string; state: string }>
      return {
        observed: rows.filter((row) => row.state === 'submitted').length,
        indeterminate: rows.filter((row) => row.state === 'indeterminate').map((row) => row.id),
      }
    },
    settleCancellation: settleTaskCancellation,
    async releaseCapacity(taskId, claimOwner) {
      await service.rpc('release_agent_compute_slot', {
        p_task_id: taskId,
        p_claim_owner: claimOwner,
      })
    },
    async escalate(task, kind) {
      const errorId = randomUUID()
      await service.from('agent_tasks').update({
        status: 'needs_reconciliation',
        reconciliation_reason: kind,
        error_id: errorId,
        last_reconciled_at: new Date().toISOString(),
      }).eq('id', task.id)
      return errorId
    },
    async reportAlert(report) {
      await reportOpsAlert(service as never, {
        kind: 'agent_reconciliation',
        dedupeKey: report.taskId,
        message: `Agent reconciliation ${report.action} for task ${report.taskId}`,
        context: {
          taskId: report.taskId,
          workflowRunId: report.workflowRunId ?? null,
          action: report.action,
          errorId: report.errorId ?? null,
          toolName: report.toolName ?? null,
          effectId: report.effectId ?? null,
        },
      })
    },
  }
}
