import { beforeEach, describe, expect, it, vi } from 'vitest'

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

import { dispatchAgentTask } from '../dispatcher'

const taskId = '11111111-1111-4111-8111-111111111111'

function serviceWithTask(externalRunId: string | null) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({
      data: { id: taskId, external_run_id: externalRunId },
      error: null,
    })),
    update: vi.fn(() => query),
  }
  return { from: vi.fn(() => query), query }
}

describe('dispatchAgentTask', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
