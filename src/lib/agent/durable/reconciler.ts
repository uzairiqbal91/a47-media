import { randomUUID } from 'node:crypto'
import { getRun } from 'workflow/api'

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { createServiceClient } from '@/lib/supabase/server'

import type { AgentTaskStatus, AgentWaitReason } from './contracts'
import { dispatchAgentTask } from './dispatcher'
import { ownEnvironmentFilter } from './origin-env'
import { settleTaskCancellation } from './cancellation'
import { closeRunsOfStoppedTask } from './stopped-task-runs'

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
  executionProfile?: string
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
  /**
   * Operator-facing chat row for a turn the reconciler just marked failed. Required (not optional):
   * an optional dep here is a dep that silently does not run, and the defect this exists to prevent
   * is a spinner that never resolves because nothing was written into the conversation.
   */
  recordDeadTurnNotice(task: ReconciliationTask, errorCode: string): Promise<unknown>
  resumeWait(taskId: string, reason: AgentWaitReason, waitSequence: number): Promise<unknown>
  reclaimPreSubmitLease(taskId: string): Promise<unknown>
  observeSubmittedEffects(taskId: string): Promise<{ observed: number; indeterminate: readonly string[] }>
  settleCancellation(taskId: string): Promise<unknown>
  releaseCapacity(taskId: string, claimOwner: string): Promise<unknown>
  escalate(task: ReconciliationTask, kind: AgentReconciliationExceptionKind): Promise<string>
  /**
   * Stamp that a reconciliation attempt happened, even a failed one. Required, not optional:
   * an optional dep here is a dep that silently does not run, and the whole defect this exists
   * to prevent is a task that never advances.
   */
  markReconciliationAttempted(taskId: string, errorId: string): Promise<unknown>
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

/**
 * Reads a task's `submitted` / `indeterminate` effects from the private ledger
 * (migration 20260927_01_list_agent_task_effects_to_observe; service_role only).
 */
export const OBSERVE_EFFECTS_RPC = 'list_agent_task_effects_to_observe'

/**
 * How long a task may sit at `dispatching` after Workflow bind before it is a zombie.
 * Shorter than the 15-minute stranded reaper, which does not touch WorkflowAgent statuses.
 * Local `next dev` restart after bind orphans the run until this fires (or Stop).
 */
export const DISPATCH_STUCK_AFTER_MS = 2 * 60 * 1000

export function deadTurnNotice(errorCode: string): string {
  if (errorCode === 'agent_dispatch_stuck') {
    return 'The agent never started. You can send the message again.'
  }
  return "This turn stopped before it finished. If the article already appeared in the feed, it's saved — you can keep going."
}

function isExpired(value: string | null, now: Date): boolean {
  return Boolean(value && new Date(value).getTime() <= now.getTime())
}

function isOlderThan(iso: string, now: Date, ms: number): boolean {
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return false
  return now.getTime() - t >= ms
}

function terminalWorkflowStatus(status: WorkflowRunStatus): boolean {
  return status.status === 'completed' || status.status === 'failed' || status.status === 'cancelled'
}

/**
 * Did this error mean "the Workflow store has no such run"?
 *
 * Checked by NAME first — @workflow/core throws `WorkflowRunNotFoundError`, and the production
 * stack confirms the name survives the bundler (`Error [WorkflowRunNotFoundError]: Workflow run
 * "wrun_…" not found`). The message pattern is a deliberate second arm, not belt-and-braces: a
 * minifier that renames the class would otherwise turn this predicate silently false, and a
 * false here does not fail loudly — it re-throws, and the task goes back to wedging the queue.
 *
 * Deliberately NOT matching on "not found" alone: plenty of unrelated failures say that, and
 * treating one of those as terminal would settle a task whose run is alive.
 */
function isWorkflowRunNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { name, message } = error as { name?: unknown; message?: unknown }
  if (name === 'WorkflowRunNotFoundError') return true
  return typeof message === 'string' && /workflow run .*not found/i.test(message)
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
    const runStatus = await deps.getWorkflowRunStatus(task.externalRunId)
    // ENG-1018 — a turn that notices its own Stop ends its run normally, so the run reads
    // `completed`. The task was stopped, not completed: mirror it as cancelled, the same thing a
    // Stop that cancelled the run outright is mirrored as.
    const status: WorkflowRunStatus = task.status === 'cancelling' && runStatus.status === 'completed'
      ? { status: 'cancelled' }
      : runStatus
    if (terminalWorkflowStatus(status)) {
      await deps.mirrorWorkflowTerminal(task.id, status)
      if (status.status === 'failed') {
        const errorCode = status.errorCode ?? 'workflow_failed'
        await deps.recordDeadTurnNotice(task, errorCode).catch(() => undefined)
        await deps.reportAlert({
          taskId: task.id,
          action: 'mirror_workflow_terminal',
          workflowRunId: task.externalRunId,
        }).catch(() => undefined)
      }
      return { taskId: task.id, action: 'mirror_workflow_terminal', outcome: 'repaired' }
    }
  }

  // Age to `failed`, not `needs_reconciliation`: the chat spinner keeps spinning on the latter.
  if (
    task.status === 'dispatching'
    && isOlderThan(task.updatedAt, now, DISPATCH_STUCK_AFTER_MS)
  ) {
    await deps.mirrorWorkflowTerminal(task.id, {
      status: 'failed',
      errorCode: 'agent_dispatch_stuck',
      errorMessage: 'Dispatch never reached running after the Workflow bind.',
    })
    await deps.recordDeadTurnNotice(task, 'agent_dispatch_stuck').catch(() => undefined)
    await deps.reportAlert({
      taskId: task.id,
      action: 'mirror_workflow_terminal',
      workflowRunId: task.externalRunId,
    }).catch(() => undefined)
    return { taskId: task.id, action: 'mirror_workflow_terminal', outcome: 'repaired' }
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
    const taskDeps = task.executionProfile === 'mission_control_preview' ? {
      ...deps,
      reportAlert: async (report: Parameters<ReconcilerDeps['reportAlert']>[0]) => {
        console.info('[agent.preview.reconciliation]', report)
      },
    } : deps
    try {
      results.push(await reconcileOne(task, taskDeps))
    } catch (error) {
      const errorId = randomUUID()
      await taskDeps.reportAlert({
        taskId: task.id,
        action: 'escalate',
        errorId,
        workflowRunId: task.externalRunId,
      }).catch(() => undefined)
      // An escalation has to MOVE the task, or the queue never advances past it.
      //
      // `reportAlert` writes to the ops-alert table and never touches `agent_tasks`, while
      // `loadCandidates` orders by `updated_at` ascending. So a task that can only ever throw kept
      // its original timestamp, led every batch, and threw again — which is how five of them
      // stayed at the head of the queue for up to 17 days. Stamping the attempt lets the next tick
      // reach the tasks behind it, whether or not this one was repaired.
      await deps.markReconciliationAttempted(task.id, errorId).catch(() => undefined)
      results.push({ taskId: task.id, action: 'escalate', outcome: 'escalated', errorId })
    }
  }

  return results
}

function mapTaskRow(row: Record<string, unknown>): ReconciliationTask {
  return {
    executionProfile: typeof row.execution_profile === 'string' ? row.execution_profile : undefined,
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

/**
 * The statuses this reconciler will pick up — every NON-TERMINAL agent-task status.
 *
 * Written out rather than derived from `AGENT_TASK_STATUSES`, on purpose: taking on a status is a
 * decision, and a derived list would silently enrol a new one before anybody wrote the branch that
 * settles it. `agent-turn-status-ownership.test.ts` asserts this list covers the non-terminal set,
 * so adding a status without an owner reds instead of stranding tasks in it.
 *
 * This is the ONLY thing that settles a non-terminal task. `reap-stranded-tasks` deliberately does
 * not touch `agent_tasks` (ENG-427) — it judges by age, and a durable turn's wall clock legitimately
 * runs far past any age a reaper could safely use.
 */
export const RECONCILER_CANDIDATE_STATUSES = [
  'queued',
  'dispatching',
  'running',
  'waiting',
  'cancelling',
  'needs_reconciliation',
] as const satisfies readonly AgentTaskStatus[]

/**
 * ENG-624 — cheap existence probe before the 12-column candidate load + slot join.
 * Fail open toward work. Mirrors `loadCandidates` status + origin-env filters.
 */
export async function hasReconcilerCandidates(): Promise<boolean> {
  const service = await createServiceClient()
  const ownEnvironment = ownEnvironmentFilter()
  const statusScoped = service
    .from('agent_tasks')
    .select('id')
    .in('status', RECONCILER_CANDIDATE_STATUSES as unknown as string[])
  const { data, error } = await (ownEnvironment ? statusScoped.or(ownEnvironment) : statusScoped).limit(1)
  if (error) {
    console.error('[agent-reconcile] idle probe failed:', error.message)
    return true
  }
  return (data?.length ?? 0) > 0
}

async function createDefaultReconcilerDeps(): Promise<ReconcilerDeps> {
  const service = await createServiceClient()

  return {
    now: () => new Date(),
    async loadCandidates(batchSize) {
      // A run held in ANOTHER environment's Workflow store is indistinguishable from a run that no
      // longer exists, so a foreign task reaching the not-found branch below gets settled `failed`
      // while its agent is still working. Filtering here — at load, not in the settle path — means a
      // foreign row is never a candidate, never eats a batch slot, and never has its `updated_at`
      // bumped. `origin-env.ts` carries the incident and the reason NULL counts as own-environment.
      const ownEnvironment = ownEnvironmentFilter()
      const statusScoped = service
        .from('agent_tasks')
        .select([
          'id',
          'execution_profile',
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
        .in('status', RECONCILER_CANDIDATE_STATUSES as unknown as string[])
      const { data, error } = await (ownEnvironment ? statusScoped.or(ownEnvironment) : statusScoped)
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
      try {
        const run = getRun(runId) as unknown as {
          status?: Promise<WorkflowRunStatus | string> | (() => Promise<WorkflowRunStatus | string>)
          getStatus?: () => Promise<WorkflowRunStatus | string>
        }
        // Read the accessor EXACTLY ONCE.
        //
        // `Run.status` in @workflow/core is a getter that returns a NEW promise on every access
        // (`@workflow/core/dist/runtime/run.d.ts:107`). The previous spelling —
        // `typeof run.status === 'function' ? run.status() : run.status` — touched it twice: the
        // `typeof` test invoked the getter and threw that promise away, then the else branch
        // invoked it again for the value. For a run the store had pruned, the discarded promise
        // rejected with nobody listening, and an unhandled rejection kills the whole serverless
        // invocation — so the per-task try/catch below caught the SECOND promise and escalated
        // correctly while the FIRST one took the process down anyway. Every minute, for 17 days.
        //
        // The existing default-deps test could not see it: its mock sets `status` to a plain
        // resolved promise, and reading a plain property twice is harmless. Only a getter
        // reproduces it.
        const statusAccessor = run.status
        const statusValue = typeof statusAccessor === 'function'
          ? statusAccessor.call(run)
          : statusAccessor
        const status = await (statusValue ?? run.getStatus?.() ?? Promise.resolve('running'))
        if (typeof status !== 'string') return status
        if (status === 'completed') return { status: 'completed' }
        if (status === 'failed') return { status: 'failed' }
        if (status === 'cancelled') return { status: 'cancelled' }
        if (status === 'pending') return { status: 'queued' }
        return { status: 'running' }
      } catch (error) {
        // A run the Workflow store no longer holds is TERMINAL, not transient. There is nothing
        // left to resume, so reporting it as `failed` lets the existing settle path finish the
        // task — which also bumps `updated_at` and moves it off the head of the candidate queue.
        // Retrying instead is what wedged five tasks between 27 July and 5 August.
        if (isWorkflowRunNotFound(error)) {
          return {
            status: 'failed',
            errorCode: 'workflow_run_not_found',
            errorMessage: `Workflow run ${runId} no longer exists; settling the task as failed.`,
          }
        }
        throw error
      }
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
      // ENG-1022 — a stopped turn's pipeline run is over too. Best-effort: the stale-run sweep
      // still catches it, and a failure here must not undo the terminal write above.
      if (status.status === 'cancelled') {
        await closeRunsOfStoppedTask(service, taskId).catch(() => 0)
      }
    },
    async recordDeadTurnNotice(task, errorCode) {
      // Best-effort: this runs on a path that is already settling the turn. A thrown insert must
      // not re-wedge the reconciler (ENG-296) or undo the terminal write above.
      if (!task.conversationId) return
      const content = deadTurnNotice(errorCode)
      const { error } = await service.from('agent_messages').insert({
        conversation_id: task.conversationId,
        workspace_id: task.workspaceId,
        task_id: task.id,
        event_key: `dead-turn:${task.id}`,
        role: 'agent',
        message_type: 'text',
        content,
        metadata: {},
      })
      if (error && error.code !== '23505') {
        console.error('[reconciler] dead-turn notice not persisted:', error.message)
      }
    },
    async markReconciliationAttempted(taskId, errorId) {
      // `last_reconciled_at` is the human-readable record; the ordering column `updated_at` is
      // moved by the `set_agent_tasks_updated_at` trigger as a side effect of any write here.
      await service.from('agent_tasks').update({
        last_reconciled_at: new Date().toISOString(),
        reconciliation_reason: `escalated_${errorId}`,
      }).eq('id', taskId)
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
      // Through the service-role-only function, never a REST read of the `agent_runtime` schema:
      // PostgREST does not expose it and service_role has no grant on it, so that read failed every
      // time with `Invalid schema: agent_runtime` (ENG-851). The effect ledger is only reached
      // through `public.*` SECURITY DEFINER functions.
      const { data, error } = await service.rpc(OBSERVE_EFFECTS_RPC, { p_task_id: taskId })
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
