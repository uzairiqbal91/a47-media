import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  getRun: vi.fn(),
  bindWorkflowRun: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('workflow/api', () => ({
  start: mocks.start,
  getRun: mocks.getRun,
}))
vi.mock('@/workflows/agent-turn', () => ({
  agentTurnWorkflow: vi.fn(),
}))
vi.mock('@/lib/agent/durable/task-store', () => ({
  bindWorkflowRun: mocks.bindWorkflowRun,
}))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: mocks.createServiceClient,
}))

import { TaskNotDispatchableError, dispatchAgentTask } from '../dispatcher'

const taskId = '11111111-1111-4111-8111-111111111111'

/**
 * The builder is THENABLE on purpose.
 *
 * Both writes this module makes end their chain on a filter and await it — `markStartFailureRepairable`
 * on `.is(...).in(...)`, the origin-env stamp on `.is(...)`. Without `is`, `in` and `then`, those
 * chains threw a TypeError that both call sites swallow by design, so the assertions below would have
 * been checking that `update()` was reached and nothing after it.
 */
function serviceWithTask(externalRunId: string | null, status = 'queued') {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    is: vi.fn(() => query),
    in: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({
      data: { id: taskId, external_run_id: externalRunId, status },
      error: null,
    })),
    update: vi.fn(() => query),
    then: (onOk: (value: unknown) => unknown) =>
      Promise.resolve({ data: null, error: null }).then(onOk),
  }
  return { from: vi.fn(() => query), query }
}

describe('dispatchAgentTask', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('ENG-1292 — a task waiting for a person (or already over) with no run is never started: no orphan run', async () => {
    for (const status of ['needs_reconciliation', 'failed', 'completed', 'cancelled']) {
      mocks.createServiceClient.mockResolvedValue(serviceWithTask(null, status))
      await expect(dispatchAgentTask(taskId)).rejects.toBeInstanceOf(TaskNotDispatchableError)
    }
    expect(mocks.start).not.toHaveBeenCalled()
    expect(mocks.bindWorkflowRun).not.toHaveBeenCalled()
  })

  it('returns an already-bound workflow run without starting another run', async () => {
    const service = serviceWithTask('run-existing')
    mocks.createServiceClient.mockResolvedValue(service)

    await expect(dispatchAgentTask(taskId)).resolves.toMatchObject({
      taskId,
      runId: 'run-existing',
      started: false,
    })
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('starts the production workflow and CAS-binds the candidate run', async () => {
    const service = serviceWithTask(null)
    mocks.createServiceClient.mockResolvedValue(service)
    mocks.start.mockResolvedValue({ runId: 'run-candidate' })
    mocks.bindWorkflowRun.mockResolvedValue({ won: true, runId: 'run-candidate' })

    await expect(dispatchAgentTask(taskId)).resolves.toMatchObject({
      taskId,
      runId: 'run-candidate',
      started: true,
      won: true,
    })
    expect(mocks.start).toHaveBeenCalledWith(expect.any(Function), [{ taskId }])
    expect(mocks.bindWorkflowRun).toHaveBeenCalledWith(taskId, 'run-candidate')
  })

  it('cancels a loser run and returns the winning binding', async () => {
    const cancel = vi.fn()
    const service = serviceWithTask(null)
    mocks.createServiceClient.mockResolvedValue(service)
    mocks.start.mockResolvedValue({ runId: 'run-loser' })
    mocks.bindWorkflowRun.mockResolvedValue({ won: false, runId: 'run-winner' })
    mocks.getRun.mockReturnValue({ cancel })

    await expect(dispatchAgentTask(taskId)).resolves.toMatchObject({
      taskId,
      runId: 'run-winner',
      started: true,
      won: false,
    })
    expect(cancel).toHaveBeenCalled()
  })

  /**
   * The stamp is what lets the reconcile and reap crons tell "not mine" from "gone". It is written
   * BEFORE `start()`: the reconcile cron picks up `queued` and `dispatching` rows every minute, so
   * any gap between a run existing and the row naming its owner is a window in which production can
   * settle a live preview turn — the 2026-08-16 defect.
   */
  describe('origin_env stamp', () => {
    const ORIGINAL = process.env.VERCEL_ENV
    afterEach(() => {
      if (ORIGINAL === undefined) delete process.env.VERCEL_ENV
      else process.env.VERCEL_ENV = ORIGINAL
    })

    it('claims the task for this environment before the run is started', async () => {
      process.env.VERCEL_ENV = 'preview'
      const service = serviceWithTask(null)
      mocks.createServiceClient.mockResolvedValue(service)
      mocks.start.mockImplementation(async () => {
        // Ordering is the property under test, not merely that both happened.
        expect(service.query.update).toHaveBeenCalledWith({ origin_env: 'preview' })
        return { runId: 'run-candidate' }
      })
      mocks.bindWorkflowRun.mockResolvedValue({ won: true, runId: 'run-candidate' })

      await dispatchAgentTask(taskId)

      expect(service.query.update).toHaveBeenCalledWith({ origin_env: 'preview' })
      // First-writer-wins: a second dispatcher must never re-attribute someone else's task.
      expect(service.query.is).toHaveBeenCalledWith('origin_env', null)
      expect(mocks.start).toHaveBeenCalled()
    })

    it('writes nothing off-platform, so local rows stay unstamped', async () => {
      delete process.env.VERCEL_ENV
      const service = serviceWithTask(null)
      mocks.createServiceClient.mockResolvedValue(service)
      mocks.start.mockResolvedValue({ runId: 'run-candidate' })
      mocks.bindWorkflowRun.mockResolvedValue({ won: true, runId: 'run-candidate' })

      await dispatchAgentTask(taskId)

      expect(service.query.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ origin_env: expect.anything() }),
      )
    })

    it('does not re-stamp a task that is already bound to a run', async () => {
      process.env.VERCEL_ENV = 'preview'
      const service = serviceWithTask('run-existing')
      mocks.createServiceClient.mockResolvedValue(service)

      await dispatchAgentTask(taskId)

      expect(service.query.update).not.toHaveBeenCalled()
    })
  })

  it('leaves a committed task repairable when workflow start fails', async () => {
    const service = serviceWithTask(null)
    mocks.createServiceClient.mockResolvedValue(service)
    mocks.start.mockRejectedValue(new Error('workflow unavailable'))

    await expect(dispatchAgentTask(taskId)).rejects.toThrow('workflow unavailable')
    expect(service.query.update).toHaveBeenCalledWith({
      status: 'needs_reconciliation',
      reconciliation_reason: 'workflow_start_failed',
      last_error_code: 'workflow_start_failed',
      last_error_message: 'workflow unavailable',
    })
  })
})
