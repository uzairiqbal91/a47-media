import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requestCancellation: vi.fn(),
  markTaskTerminal: vi.fn(),
  createServiceClient: vi.fn(),
  getRun: vi.fn(),
}))

vi.mock('@/lib/agent/durable/task-store', () => ({
  requestCancellation: mocks.requestCancellation,
  markTaskTerminal: mocks.markTaskTerminal,
}))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))

import {
  cancelAgentTask,
  assertTaskNotCancelling,
  settleTaskCancellation,
} from '../cancellation'

const taskId = '11111111-1111-4111-8111-111111111111'
const actorUserId = '22222222-2222-4222-8222-222222222222'

function taskService(externalRunId: string | null) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({
      data: { id: taskId, external_run_id: externalRunId },
      error: null,
    })),
  }
  return { from: vi.fn(() => query), schema: vi.fn(), query }
}

function settlementService(effects: Array<Record<string, unknown>>) {
  const publicQuery = {
    select: vi.fn(() => publicQuery),
    update: vi.fn(() => publicQuery),
    eq: vi.fn(() => publicQuery),
    maybeSingle: vi.fn(async () => ({
      data: { id: taskId, status: 'cancelling' },
      error: null,
    })),
  }
  const effectsQuery = {
    select: vi.fn(() => effectsQuery),
    eq: vi.fn(async () => ({ data: effects, error: null })),
  }
  return {
    from: vi.fn(() => publicQuery),
    schema: vi.fn(() => ({ from: vi.fn(() => effectsQuery) })),
  }
}

describe('durable task cancellation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('requests cancellation and best-effort cancels a bound workflow run', async () => {
    const cancel = vi.fn(async () => undefined)
    mocks.requestCancellation.mockResolvedValue(true)
    mocks.createServiceClient.mockResolvedValue(taskService('vendor-run-1'))
    mocks.getRun.mockReturnValue({ cancel })

    await expect(cancelAgentTask({ taskId, requestedBy: actorUserId, reason: 'stop' }))
      .resolves.toMatchObject({
        taskId,
        cancellationRequested: true,
        workflowRunId: 'vendor-run-1',
        workflowCancelDelivered: true,
      })
    expect(mocks.requestCancellation).toHaveBeenCalledWith(taskId, actorUserId, 'stop')
    expect(mocks.getRun).toHaveBeenCalledWith('vendor-run-1')
    expect(cancel).toHaveBeenCalled()
  })

  it('treats duplicate Stop as idempotent without starting a second workflow cancellation', async () => {
    mocks.requestCancellation.mockResolvedValue(false)
    mocks.createServiceClient.mockResolvedValue(taskService('vendor-run-1'))

    await expect(cancelAgentTask({ taskId, requestedBy: actorUserId }))
      .resolves.toMatchObject({ cancellationRequested: false, workflowCancelDelivered: null })
    expect(mocks.getRun).not.toHaveBeenCalled()
  })

  it('records failed workflow cancellation delivery as best-effort, leaving the task cancelling', async () => {
    mocks.requestCancellation.mockResolvedValue(true)
    mocks.createServiceClient.mockResolvedValue(taskService('vendor-run-1'))
    mocks.getRun.mockReturnValue({ cancel: vi.fn(async () => { throw new Error('workflow down') }) })

    await expect(cancelAgentTask({ taskId, requestedBy: actorUserId }))
      .resolves.toMatchObject({
        cancellationRequested: true,
        workflowCancelDelivered: false,
        workflowCancelError: 'workflow down',
      })
  })

  it('marks cancelled only after every effect has a proven terminal cancellation or failure', async () => {
    mocks.createServiceClient.mockResolvedValue(settlementService([
      { id: 'effect-1', state: 'cancelled', refunded_credits: 2 },
      { id: 'effect-2', state: 'failed', refunded_credits: 1 },
    ]))
    mocks.markTaskTerminal.mockResolvedValue(true)

    await expect(settleTaskCancellation(taskId)).resolves.toEqual({
      status: 'cancelled',
      refundedCredits: 3,
    })
    expect(mocks.markTaskTerminal).toHaveBeenCalledWith({
      taskId,
      status: 'cancelled',
      output: { refundedCredits: 3 },
    })
  })

  it('stays cancelling while submitted effects still have unresolved provider outcomes', async () => {
    mocks.createServiceClient.mockResolvedValue(settlementService([
      { id: 'effect-1', state: 'cancel_requested', refunded_credits: 0 },
      { id: 'effect-2', state: 'submitted', refunded_credits: 0 },
    ]))

    await expect(settleTaskCancellation(taskId)).resolves.toEqual({
      status: 'cancelling',
      pendingEffectIds: ['effect-1', 'effect-2'],
    })
    expect(mocks.markTaskTerminal).not.toHaveBeenCalled()
  })

  it('escalates indeterminate effects instead of issuing speculative refunds', async () => {
    mocks.createServiceClient.mockResolvedValue(settlementService([
      { id: 'effect-1', state: 'indeterminate', refunded_credits: 0 },
    ]))

    await expect(settleTaskCancellation(taskId)).resolves.toMatchObject({
      status: 'needs_reconciliation',
      effectIds: ['effect-1'],
    })
    expect(mocks.markTaskTerminal).not.toHaveBeenCalled()
  })

  it('does not mark a late successful callback as cancelled', async () => {
    mocks.createServiceClient.mockResolvedValue(settlementService([
      { id: 'effect-1', state: 'succeeded', refunded_credits: 0 },
    ]))

    await expect(settleTaskCancellation(taskId)).resolves.toMatchObject({
      status: 'needs_reconciliation',
      effectIds: ['effect-1'],
    })
    expect(mocks.markTaskTerminal).not.toHaveBeenCalled()
  })

  it('rejects executor work for a cancelling task at a provider submission boundary', () => {
    expect(() => assertTaskNotCancelling({
      status: 'cancelling',
      cancelRequestedAt: '2026-07-23T00:00:00.000Z',
    })).toThrow('Agent task is cancelling')
  })
})
