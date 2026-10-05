import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requestCancellation: vi.fn(),
  markTaskTerminal: vi.fn(),
  createServiceClient: vi.fn(),
  getRun: vi.fn(),
  upsertTaskMessage: vi.fn(),
}))

vi.mock('@/lib/agent/durable/task-store', () => ({
  requestCancellation: mocks.requestCancellation,
  markTaskTerminal: mocks.markTaskTerminal,
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/agent/durable/message-store', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/agent/durable/message-store')>(),
  upsertTaskMessage: mocks.upsertTaskMessage,
}))
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))

import {
  cancelAgentTask,
  assertTaskNotCancelling,
  settleTaskCancellation,
  STOPPED_NOTICE,
} from '../cancellation'
import { agentMessageMetadataSchema } from '../message-store'

const taskId = '11111111-1111-4111-8111-111111111111'
const actorUserId = '22222222-2222-4222-8222-222222222222'
const workspaceId = '44444444-4444-4444-8444-444444444444'
const conversationId = '55555555-5555-4555-8555-555555555555'

function taskService(externalRunId: string | null, conversation: string | null = conversationId) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({
      data: {
        id: taskId,
        external_run_id: externalRunId,
        workspace_id: workspaceId,
        conversation_id: conversation,
      },
      error: null,
    })),
  }
  return { from: vi.fn(() => query), schema: vi.fn(), query }
}

function settlementService(effects: Array<Record<string, unknown>>) {
  const pendingEffectIds = effects
    .filter((effect) => ['pending', 'claimed', 'submitted', 'cancel_requested'].includes(String(effect.state)))
    .map((effect) => String(effect.id))
  const unresolvedEffectIds = effects
    // ENG-1019: a succeeded effect is finished, so it no longer blocks cancellation.
    .filter((effect) => String(effect.state) === 'indeterminate')
    .map((effect) => String(effect.id))
  const refundedCredits = effects.reduce(
    (total, effect) => total + Number(effect.refunded_credits ?? 0),
    0,
  )
  const data = pendingEffectIds.length > 0
    ? { status: 'cancelling', pendingEffectIds }
    : unresolvedEffectIds.length > 0
      ? {
          status: 'needs_reconciliation',
          effectIds: unresolvedEffectIds,
          errorId: '33333333-3333-4333-8333-333333333333',
        }
      : { status: 'cancelled', refundedCredits }
  const rpc = vi.fn(async () => ({ data, error: null }))
  return {
    rpc,
  }
}

describe('durable task cancellation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.upsertTaskMessage.mockResolvedValue({})
  })

  // ENG-1018 — a stopped request used to leave nothing in the chat: the question card or the
  // "Waiting for a free slot" bubble just vanished, and a reload showed no sign of the stop.
  it('says in the chat that the request was stopped, once, for the Stop that moved it', async () => {
    mocks.requestCancellation.mockResolvedValue(true)
    mocks.createServiceClient.mockResolvedValue(taskService(null))

    await cancelAgentTask({ taskId, requestedBy: actorUserId })

    expect(mocks.upsertTaskMessage).toHaveBeenCalledTimes(1)
    expect(mocks.upsertTaskMessage).toHaveBeenCalledWith({
      taskId,
      workspaceId,
      conversationId,
      eventKey: `${taskId}:stopped`,
      role: 'agent',
      content: STOPPED_NOTICE,
      metadata: { taskId, done: true },
    })
    const [notice] = mocks.upsertTaskMessage.mock.calls[0]
    expect(agentMessageMetadataSchema.safeParse(notice.metadata).success).toBe(true)
  })

  it('writes no second line for a repeated Stop, and none for a task with no chat', async () => {
    mocks.requestCancellation.mockResolvedValue(false)
    mocks.createServiceClient.mockResolvedValue(taskService('vendor-run-1'))
    await cancelAgentTask({ taskId, requestedBy: actorUserId })

    mocks.requestCancellation.mockResolvedValue(true)
    mocks.createServiceClient.mockResolvedValue(taskService(null, null))
    await cancelAgentTask({ taskId, requestedBy: actorUserId })

    expect(mocks.upsertTaskMessage).not.toHaveBeenCalled()
  })

  it('still stops the request when the chat line cannot be written', async () => {
    const cancel = vi.fn(async () => undefined)
    mocks.requestCancellation.mockResolvedValue(true)
    mocks.createServiceClient.mockResolvedValue(taskService('vendor-run-1'))
    mocks.getRun.mockReturnValue({ cancel })
    mocks.upsertTaskMessage.mockRejectedValue(new Error('insert failed'))

    await expect(cancelAgentTask({ taskId, requestedBy: actorUserId }))
      .resolves.toMatchObject({ cancellationRequested: true, workflowCancelDelivered: true })
    expect(cancel).toHaveBeenCalled()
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

  it('settles immediately after workflow cancellation when no effects remain', async () => {
    const cancel = vi.fn(async () => undefined)
    const settlement = settlementService([])
    mocks.requestCancellation.mockResolvedValue(true)
    mocks.createServiceClient
      .mockResolvedValueOnce(taskService('vendor-run-1'))
      .mockResolvedValueOnce(settlement)
    mocks.getRun.mockReturnValue({ cancel })

    await expect(cancelAgentTask({ taskId, requestedBy: actorUserId }))
      .resolves.toMatchObject({ workflowCancelDelivered: true })

    expect(settlement.rpc).toHaveBeenCalledWith('settle_agent_task_cancellation', {
      p_task_id: taskId,
    })
  })

  it('mirrors an already-failed workflow instead of trying to cancel it', async () => {
    const cancel = vi.fn(async () => undefined)
    mocks.requestCancellation.mockResolvedValue(true)
    mocks.createServiceClient.mockResolvedValue(taskService('vendor-run-1'))
    mocks.getRun.mockReturnValue({
      status: Promise.resolve('failed'),
      cancel,
    })
    mocks.markTaskTerminal.mockResolvedValue(true)

    await expect(cancelAgentTask({ taskId, requestedBy: actorUserId }))
      .resolves.toMatchObject({
        status: 'failed',
        workflowCancelDelivered: null,
      })

    expect(cancel).not.toHaveBeenCalled()
    expect(mocks.markTaskTerminal).toHaveBeenCalledWith({
      taskId,
      status: 'failed',
      errorCode: 'workflow_failed',
      errorMessage: 'Workflow failed before cancellation completed',
    })
    // ENG-1018 — the task ends failed, not stopped; the chat must not claim otherwise.
    expect(mocks.upsertTaskMessage).not.toHaveBeenCalled()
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

  it('bounds workflow cancellation delivery so the request cannot hang forever', async () => {
    vi.useFakeTimers()
    try {
      mocks.requestCancellation.mockResolvedValue(true)
      mocks.createServiceClient.mockResolvedValue(taskService('vendor-run-1'))
      mocks.getRun.mockReturnValue({
        status: Promise.resolve('running'),
        cancel: vi.fn(() => new Promise<void>(() => {})),
      })

      const cancellation = cancelAgentTask({ taskId, requestedBy: actorUserId })
      await vi.advanceTimersByTimeAsync(5_000)

      await expect(cancellation).resolves.toMatchObject({
        status: 'cancelling',
        workflowCancelDelivered: false,
        workflowCancelError: 'Workflow cancellation timed out',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('settles through the service-only RPC without exposing the private runtime schema', async () => {
    const rpc = vi.fn(async () => ({
      data: { status: 'cancelled', refundedCredits: 0 },
      error: null,
    }))
    const schema = vi.fn(() => {
      throw new Error('private schema must not be queried through PostgREST')
    })
    mocks.createServiceClient.mockResolvedValue({ rpc, schema })

    await expect(settleTaskCancellation(taskId)).resolves.toEqual({
      status: 'cancelled',
      refundedCredits: 0,
    })
    expect(rpc).toHaveBeenCalledWith('settle_agent_task_cancellation', {
      p_task_id: taskId,
    })
    expect(schema).not.toHaveBeenCalled()
  })

  // ENG-1022 — a Stop that settles `cancelled` closes the task's pipeline run straight away, so the
  // feed stops painting "Creating content…"; a Stop still waiting on its effects leaves it alone.
  it('closes the stopped task\'s in-flight runs only once the cancellation has settled', async () => {
    const runFilters: Array<[string, string]> = []
    const runsQuery = {
      select: vi.fn(() => runsQuery),
      eq: vi.fn((column: string, value: string) => {
        runFilters.push([column, value])
        return runsQuery
      }),
      then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
    }
    const from = vi.fn(() => runsQuery)
    const settled = { rpc: vi.fn(async () => ({ data: { status: 'cancelled', refundedCredits: 0 }, error: null })), from }
    mocks.createServiceClient.mockResolvedValue(settled)
    await settleTaskCancellation(taskId)
    expect(from).toHaveBeenCalledWith('runs')
    expect(runFilters).toEqual([['status', 'generating'], ['metadata->>agent_task_id', taskId]])

    const waiting = { rpc: vi.fn(async () => ({ data: { status: 'cancelling', pendingEffectIds: ['e1'] }, error: null })), from: vi.fn() }
    mocks.createServiceClient.mockResolvedValue(waiting)
    await settleTaskCancellation(taskId)
    expect(waiting.from).not.toHaveBeenCalled()
  })

  it('marks cancelled only after every effect has a proven terminal cancellation or failure', async () => {
    const settlement = settlementService([
      { id: 'effect-1', state: 'cancelled', refunded_credits: 2 },
      { id: 'effect-2', state: 'failed', refunded_credits: 1 },
    ])
    mocks.createServiceClient.mockResolvedValue(settlement)

    await expect(settleTaskCancellation(taskId)).resolves.toEqual({
      status: 'cancelled',
      refundedCredits: 3,
    })
    expect(settlement.rpc).toHaveBeenCalledWith('settle_agent_task_cancellation', {
      p_task_id: taskId,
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

  it('settles cancelled when a step had already succeeded, keeping its charge (ENG-1019)', async () => {
    mocks.createServiceClient.mockResolvedValue(settlementService([
      { id: 'effect-1', state: 'succeeded', refunded_credits: 0 },
    ]))

    await expect(settleTaskCancellation(taskId)).resolves.toEqual({
      status: 'cancelled',
      refundedCredits: 0,
    })
  })

  it('rejects executor work for a cancelling task at a provider submission boundary', () => {
    expect(() => assertTaskNotCancelling({
      status: 'cancelling',
      cancelRequestedAt: '2026-07-23T00:00:00.000Z',
    })).toThrow('Agent task is cancelling')
  })
})
