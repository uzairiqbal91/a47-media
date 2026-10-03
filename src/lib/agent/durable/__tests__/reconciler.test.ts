import { describe, expect, it, vi } from 'vitest'

import {
  reconcileAgentTasks,
  DISPATCH_STUCK_AFTER_MS,
  type ReconcilerDeps,
  type ReconciliationTask,
} from '@/lib/agent/durable/reconciler'

const baseTask: ReconciliationTask = {
  id: 'task-1',
  workspaceId: 'workspace-1',
  conversationId: 'conversation-1',
  status: 'queued',
  statusReason: null,
  externalRunId: null,
  reconciliationReason: null,
  currentStage: null,
  waitSequence: 0,
  computeClaimOwner: null,
  computeLeaseExpiresAt: null,
  cancelRequestedAt: null,
  updatedAt: '2026-07-23T00:00:00.000Z',
  createdAt: '2026-07-23T00:00:00.000Z',
}

function makeDeps(tasks: ReconciliationTask[]): ReconcilerDeps & {
  loadCandidates: ReturnType<typeof vi.fn>
  dispatchTask: ReturnType<typeof vi.fn>
  repairBinding: ReturnType<typeof vi.fn>
  cancelDuplicateRun: ReturnType<typeof vi.fn>
  getWorkflowRunStatus: ReturnType<typeof vi.fn>
  mirrorWorkflowTerminal: ReturnType<typeof vi.fn>
  recordDeadTurnNotice: ReturnType<typeof vi.fn>
  resumeWait: ReturnType<typeof vi.fn>
  reclaimPreSubmitLease: ReturnType<typeof vi.fn>
  observeSubmittedEffects: ReturnType<typeof vi.fn>
  settleCancellation: ReturnType<typeof vi.fn>
  releaseCapacity: ReturnType<typeof vi.fn>
  escalate: ReturnType<typeof vi.fn>
  markReconciliationAttempted: ReturnType<typeof vi.fn>
  reportAlert: ReturnType<typeof vi.fn>
} {
  return {
    now: () => new Date('2026-07-23T00:10:00.000Z'),
    loadCandidates: vi.fn(async () => tasks),
    dispatchTask: vi.fn(async () => ({ taskId: 'task-1', runId: 'run-1', started: true, won: true })),
    repairBinding: vi.fn(async () => undefined),
    cancelDuplicateRun: vi.fn(async () => undefined),
    getWorkflowRunStatus: vi.fn(async () => ({ status: 'running' as const })),
    mirrorWorkflowTerminal: vi.fn(async () => undefined),
    recordDeadTurnNotice: vi.fn(async () => undefined),
    resumeWait: vi.fn(async () => undefined),
    reclaimPreSubmitLease: vi.fn(async () => undefined),
    observeSubmittedEffects: vi.fn(async () => ({ observed: 1, indeterminate: [] })),
    settleCancellation: vi.fn(async () => ({ status: 'cancelled' as const, refundedCredits: 0 })),
    releaseCapacity: vi.fn(async () => undefined),
    escalate: vi.fn(async () => 'err-1'),
    markReconciliationAttempted: vi.fn(async () => undefined),
    reportAlert: vi.fn(async () => undefined),
  }
}

describe('reconcileAgentTasks', () => {
  it('repairs preview failures without a live platform alert, including exception paths', async () => {
    const task = { ...baseTask, executionProfile: 'mission_control_preview' as const, status: 'running' as const, externalRunId: 'run-1' }
    const deps = makeDeps([task])
    deps.getWorkflowRunStatus.mockResolvedValueOnce({ status: 'failed' })
    await reconcileAgentTasks({ deps })
    expect(deps.mirrorWorkflowTerminal).toHaveBeenCalledWith('task-1', { status: 'failed' })
    expect(deps.recordDeadTurnNotice).toHaveBeenCalled()
    expect(deps.reportAlert).not.toHaveBeenCalled()
    deps.getWorkflowRunStatus.mockRejectedValueOnce(new Error('unavailable'))
    await reconcileAgentTasks({ deps })
    expect(deps.markReconciliationAttempted).toHaveBeenCalled()
    expect(deps.reportAlert).not.toHaveBeenCalled()
  })
  it('dispatches committed queued tasks without a workflow run idempotently', async () => {
    const deps = makeDeps([{ ...baseTask, status: 'queued', externalRunId: null }])

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.dispatchTask).toHaveBeenCalledWith('task-1')
    expect(results).toEqual([{ taskId: 'task-1', action: 'dispatch_task', outcome: 'repaired' }])
  })

  it('repairs unbound candidate runs and cancels the duplicate candidate', async () => {
    const deps = makeDeps([{
      ...baseTask,
      status: 'needs_reconciliation',
      reconciliationReason: 'workflow_started_unbound',
    }])

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.repairBinding).toHaveBeenCalledWith('task-1')
    expect(deps.cancelDuplicateRun).toHaveBeenCalledWith('task-1')
    expect(results[0]).toMatchObject({ action: 'repair_binding', outcome: 'repaired' })
  })

  it('mirrors terminal workflow state when the database missed the final write', async () => {
    const deps = makeDeps([{ ...baseTask, status: 'running', externalRunId: 'run-1' }])
    deps.getWorkflowRunStatus.mockResolvedValueOnce({ status: 'completed', output: { ok: true } })

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.mirrorWorkflowTerminal).toHaveBeenCalledWith('task-1', { status: 'completed', output: { ok: true } })
    expect(deps.recordDeadTurnNotice).not.toHaveBeenCalled()
    expect(results[0]).toMatchObject({ action: 'mirror_workflow_terminal', outcome: 'repaired' })
  })

  it('writes a chat notice when it mirrors a failed workflow run', async () => {
    const deps = makeDeps([{ ...baseTask, status: 'running', externalRunId: 'run-1' }])
    deps.getWorkflowRunStatus.mockResolvedValueOnce({
      status: 'failed',
      errorCode: 'workflow_run_not_found',
      errorMessage: 'gone',
    })

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.mirrorWorkflowTerminal).toHaveBeenCalledWith('task-1', expect.objectContaining({
      status: 'failed',
      errorCode: 'workflow_run_not_found',
    }))
    expect(deps.recordDeadTurnNotice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'task-1' }),
      'workflow_run_not_found',
    )
    expect(results[0]).toMatchObject({ action: 'mirror_workflow_terminal', outcome: 'repaired' })
  })

  it('fails a dispatching task that has not progressed past the Workflow bind', async () => {
    expect(DISPATCH_STUCK_AFTER_MS).toBe(2 * 60 * 1000)
    const deps = makeDeps([{
      ...baseTask,
      status: 'dispatching',
      currentStage: 'workflow_bound',
      externalRunId: 'run-1',
      updatedAt: '2026-07-23T00:00:00.000Z',
    }])

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.mirrorWorkflowTerminal).toHaveBeenCalledWith('task-1', {
      status: 'failed',
      errorCode: 'agent_dispatch_stuck',
      errorMessage: 'Dispatch never reached running after the Workflow bind.',
    })
    expect(deps.recordDeadTurnNotice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'task-1' }),
      'agent_dispatch_stuck',
    )
    expect(deps.escalate).not.toHaveBeenCalled()
    expect(results[0]).toMatchObject({ action: 'mirror_workflow_terminal', outcome: 'repaired' })
  })

  it('does not age out a dispatching task that bound recently', async () => {
    const deps = makeDeps([{
      ...baseTask,
      status: 'dispatching',
      currentStage: 'workflow_bound',
      externalRunId: 'run-1',
      updatedAt: '2026-07-23T00:09:30.000Z',
    }])

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.mirrorWorkflowTerminal).not.toHaveBeenCalled()
    expect(deps.recordDeadTurnNotice).not.toHaveBeenCalled()
    expect(results[0]).toMatchObject({ action: 'observe_submitted', outcome: 'unchanged' })
  })

  it('does not age out a running task on time alone', async () => {
    const deps = makeDeps([{
      ...baseTask,
      status: 'running',
      currentStage: 'agent_loop',
      externalRunId: 'run-1',
      updatedAt: '2026-07-23T00:00:00.000Z',
    }])

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.mirrorWorkflowTerminal).not.toHaveBeenCalled()
    expect(results[0]).toMatchObject({ action: 'observe_submitted', outcome: 'unchanged' })
  })

  it('retries private hook wakeups for approval and input waits', async () => {
    const deps = makeDeps([{ ...baseTask, status: 'waiting', statusReason: 'approval', waitSequence: 4 }])

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.resumeWait).toHaveBeenCalledWith('task-1', 'approval', 4)
    expect(results[0]).toMatchObject({ action: 'resume_wait', outcome: 'repaired' })
  })

  it('reclaims stale pre-submit claims but only observes submitted effects', async () => {
    const deps = makeDeps([
      { ...baseTask, status: 'running', currentStage: 'effect_claimed', computeLeaseExpiresAt: '2026-07-23T00:00:00.000Z' },
      { ...baseTask, id: 'task-2', status: 'running', currentStage: 'effect_submitted', externalRunId: 'run-2' },
    ])

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.reclaimPreSubmitLease).toHaveBeenCalledWith('task-1')
    expect(deps.observeSubmittedEffects).toHaveBeenCalledWith('task-2')
    expect(deps.dispatchTask).not.toHaveBeenCalledWith('task-2')
    expect(results.map((result) => result.action)).toEqual(['reclaim_pre_submit', 'observe_submitted'])
  })

  it('settles cancellation and releases stale capacity leases', async () => {
    const deps = makeDeps([
      { ...baseTask, status: 'cancelling', cancelRequestedAt: '2026-07-23T00:00:00.000Z' },
      { ...baseTask, id: 'task-2', status: 'running', computeClaimOwner: 'worker-1', computeLeaseExpiresAt: '2026-07-23T00:00:00.000Z' },
    ])

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.settleCancellation).toHaveBeenCalledWith('task-1')
    expect(deps.releaseCapacity).toHaveBeenCalledWith('task-2', 'worker-1')
    expect(results.map((result) => result.action)).toEqual(['settle_cancellation', 'release_capacity'])
  })

  // ENG-1018 — a turn that notices its own Stop ends its run normally (`completed`). The task was
  // stopped: it is mirrored cancelled, like a Stop that cancelled the run outright.
  it('mirrors a stopped task whose run completed as cancelled, never completed', async () => {
    const deps = makeDeps([
      { ...baseTask, status: 'cancelling', externalRunId: 'run-1', cancelRequestedAt: '2026-07-23T00:00:00.000Z' },
    ])
    deps.getWorkflowRunStatus.mockResolvedValue({ status: 'completed', output: { ok: true } })

    const results = await reconcileAgentTasks({ deps })

    expect(deps.mirrorWorkflowTerminal).toHaveBeenCalledWith('task-1', { status: 'cancelled' })
    expect(deps.recordDeadTurnNotice).not.toHaveBeenCalled()
    expect(results.map((result) => result.action)).toEqual(['mirror_workflow_terminal'])
  })

  it('still mirrors a completed run as completed on a task nobody stopped', async () => {
    const deps = makeDeps([{ ...baseTask, status: 'running', externalRunId: 'run-1' }])
    deps.getWorkflowRunStatus.mockResolvedValue({ status: 'completed', output: { ok: true } })

    await reconcileAgentTasks({ deps })

    expect(deps.mirrorWorkflowTerminal).toHaveBeenCalledWith('task-1', { status: 'completed', output: { ok: true } })
  })

  it('escalates indeterminate states and keeps processing later tasks', async () => {
    const deps = makeDeps([
      { ...baseTask, status: 'needs_reconciliation', reconciliationReason: 'effect_indeterminate' },
      { ...baseTask, id: 'task-2', status: 'queued' },
    ])
    deps.escalate.mockResolvedValueOnce('err-escalated')

    const results = await reconcileAgentTasks({ deps, batchSize: 10 })

    expect(deps.escalate).toHaveBeenCalledWith(expect.objectContaining({ id: 'task-1' }), 'agent_effect_indeterminate')
    expect(deps.dispatchTask).toHaveBeenCalledWith('task-2')
    expect(deps.reportAlert).toHaveBeenCalledWith(expect.objectContaining({
      taskId: 'task-1',
      action: 'escalate',
      errorId: 'err-escalated',
    }))
    expect(results).toEqual([
      { taskId: 'task-1', action: 'escalate', outcome: 'escalated', errorId: 'err-escalated' },
      { taskId: 'task-2', action: 'dispatch_task', outcome: 'repaired' },
    ])
  })

  /**
   * ENG-296 — an escalation has to MOVE the task, or the queue never gets past it.
   *
   * `reportAlert` writes to the ops-alert table; nothing there touches `agent_tasks`. Candidates
   * are loaded `ORDER BY updated_at ASC`, so a task that can only ever throw kept its original
   * timestamp, led the next batch, and threw again. Five tasks sat at the head of that queue for
   * up to 17 days that way. Alerting is not the same as advancing.
   */
  it('stamps an attempt when a task throws, so it cannot re-lead the candidate queue', async () => {
    const deps = makeDeps([{ ...baseTask, status: 'running', externalRunId: 'run-1' }])
    deps.getWorkflowRunStatus.mockRejectedValueOnce(new Error('boom'))

    const results = await reconcileAgentTasks({ deps })

    expect(results[0]).toMatchObject({ action: 'escalate', outcome: 'escalated' })
    expect(deps.markReconciliationAttempted).toHaveBeenCalledWith('task-1', expect.any(String))
  })

  it('still returns the batch when the attempt stamp itself fails', async () => {
    // The stamp is best-effort: a task must never be lost because the bookkeeping write failed.
    const deps = makeDeps([{ ...baseTask, status: 'running', externalRunId: 'run-1' }])
    deps.getWorkflowRunStatus.mockRejectedValueOnce(new Error('boom'))
    deps.markReconciliationAttempted.mockRejectedValueOnce(new Error('write failed'))

    const results = await reconcileAgentTasks({ deps })

    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ action: 'escalate', outcome: 'escalated' })
  })
})
