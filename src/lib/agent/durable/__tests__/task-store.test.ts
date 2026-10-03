import { describe, expect, it, vi } from 'vitest'

import {
  createTaskStore,
  type AgentTaskStoreClient,
} from '../task-store'

const taskId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const actorUserId = '33333333-3333-4333-8333-333333333333'
const conversationId = '44444444-4444-4444-8444-444444444444'
const clientRequestId = '55555555-5555-4555-8555-555555555555'

function clientWithRpc(rpc: ReturnType<typeof vi.fn>, from = timezoneStampFrom()): AgentTaskStoreClient {
  return { rpc, from } as unknown as AgentTaskStoreClient
}

/**
 * ENG-335 — a `from()` fake covering the post-create timezone stamp: read `publishers.timezone`,
 * read the task's input, write it back with the zone beside `message`. `updates` captures what the
 * stamp wrote so a test can assert on it.
 */
function timezoneStampFrom(timezone: string | null = 'Asia/Kuala_Lumpur') {
  const updates: Array<Record<string, unknown>> = []
  const from = vi.fn((table: string) => {
    if (table === 'publishers') {
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { timezone }, error: null }) }) }),
      }
    }
    return {
      select: () => ({ eq: () => ({ single: async () => ({ data: { input: { message: 'hello' } }, error: null }) }) }),
      update: (payload: Record<string, unknown>) => {
        updates.push(payload)
        return { eq: async () => ({ error: null }) }
      },
    }
  })
  return Object.assign(from, { updates })
}

describe('durable task store', () => {
  it('creates an idempotent server-owned turn through the lifecycle RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{
        task_id: taskId,
        conversation_id: conversationId,
        message_id: 'message-1',
        created: false,
      }],
      error: null,
    })
    const store = createTaskStore(clientWithRpc(rpc))

    await expect(store.createAgentTurn({
      workspaceId,
      actorUserId,
      conversationId,
      clientRequestId,
      instruction: '  produce a brief  ',
    })).resolves.toEqual({
      id: taskId,
      conversationId,
      messageId: 'message-1',
      created: false,
    })

    expect(rpc).toHaveBeenCalledWith('create_agent_turn', {
      p_workspace_id: workspaceId,
      p_actor_user_id: actorUserId,
      p_conversation_id: conversationId,
      p_client_request_id: clientRequestId,
      p_instruction: 'produce a brief',
      p_attachments: [],
      p_trigger_type: 'chat',
      p_forbidden_tools: [],
    })
  })

  it('lets the server atomically create and return a conversation when omitted', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{
        task_id: taskId,
        conversation_id: conversationId,
        message_id: 'message-1',
        created: true,
      }],
      error: null,
    })
    const store = createTaskStore(clientWithRpc(rpc))

    await expect(store.createAgentTurn({
      workspaceId,
      actorUserId,
      clientRequestId,
      instruction: 'produce a brief',
    })).resolves.toMatchObject({ conversationId, created: true })

    expect(rpc).toHaveBeenCalledWith('create_agent_turn', {
      p_workspace_id: workspaceId,
      p_actor_user_id: actorUserId,
      p_conversation_id: null,
      p_client_request_id: clientRequestId,
      p_instruction: 'produce a brief',
      p_attachments: [],
      p_trigger_type: 'chat',
      p_forbidden_tools: [],
    })
  })

  it('records unattended trigger policy in the atomic turn RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{
        task_id: taskId,
        conversation_id: conversationId,
        message_id: 'message-1',
        created: true,
      }],
      error: null,
    })
    const store = createTaskStore(clientWithRpc(rpc))

    await store.createAgentTurn({
      workspaceId,
      actorUserId,
      clientRequestId,
      instruction: 'produce one reviewable draft',
      triggerType: 'automation',
      forbiddenTools: ['publish_content', 'reframe_as_opinion'],
    })

    expect(rpc).toHaveBeenCalledWith('create_agent_turn', expect.objectContaining({
      p_trigger_type: 'automation',
      p_forbidden_tools: ['publish_content', 'reframe_as_opinion'],
    }))
  })

  it('reports the bound winner and returns the existing run to a binding loser', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: true, error: null })
    const from = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({
          data: { external_run_id: 'winner-run' }, error: null,
        }) }),
      }),
    })
    const store = createTaskStore({ rpc, from } as unknown as AgentTaskStoreClient)

    await expect(store.bindWorkflowRun(taskId, 'candidate-run')).resolves.toEqual({
      won: true,
      runId: 'candidate-run',
    })

    rpc.mockResolvedValueOnce({ data: false, error: null })
    await expect(store.bindWorkflowRun(taskId, 'loser-run')).resolves.toEqual({
      won: false,
      runId: 'winner-run',
    })
  })

  it('only sends legal lifecycle transitions to their server-owned RPCs', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 3, error: null })
    const store = createTaskStore(clientWithRpc(rpc))

    await expect(store.beginWait({
      taskId,
      expectedStatus: 'running',
      reason: 'approval',
      currentStage: 'approval_requested',
    })).resolves.toBe(3)
    expect(() => store.beginWait({
      taskId,
      expectedStatus: 'queued' as never,
      reason: 'approval',
      currentStage: 'approval_requested',
    })).toThrow('cannot begin a wait')
  })

  it('marks only an allowed terminal status through the terminal RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null })
    const store = createTaskStore(clientWithRpc(rpc))

    await expect(store.markTaskTerminal({
      taskId,
      status: 'failed',
      errorCode: 'model_unavailable',
      errorMessage: 'Try again later',
    })).resolves.toBe(true)
    expect(() => store.markTaskTerminal({ taskId, status: 'running' as never })).toThrow()
  })

  it('forwards acquire, release, and cancellation arguments exactly', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null })
    const store = createTaskStore(clientWithRpc(rpc))

    await expect(store.acquireComputeSlot(taskId, 'worker-1', 300)).resolves.toBe(true)
    await expect(store.releaseComputeSlot(taskId, 'worker-1')).resolves.toBe(true)
    await expect(store.requestCancellation(taskId, actorUserId, 'operator request')).resolves.toBe(true)

    expect(rpc).toHaveBeenNthCalledWith(1, 'acquire_agent_compute_slot', {
      p_task_id: taskId,
      p_claim_owner: 'worker-1',
      p_lease_seconds: 300,
    })
    expect(rpc).toHaveBeenNthCalledWith(2, 'release_agent_compute_slot', {
      p_task_id: taskId,
      p_claim_owner: 'worker-1',
    })
    expect(rpc).toHaveBeenNthCalledWith(3, 'request_agent_cancellation', {
      p_task_id: taskId,
      p_requested_by: actorUserId,
      p_reason: 'operator request',
    })
  })

  it.each([
    ['acquire', (store: ReturnType<typeof createTaskStore>) => store.acquireComputeSlot(taskId, 'worker-1')],
    ['release', (store: ReturnType<typeof createTaskStore>) => store.releaseComputeSlot(taskId, 'worker-1')],
    ['cancel', (store: ReturnType<typeof createTaskStore>) => store.requestCancellation(taskId, actorUserId)],
  ])('surfaces %s RPC errors with operation context', async (_name, invoke) => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'database rejected it' } })
    const store = createTaskStore(clientWithRpc(rpc))

    await expect(invoke(store)).rejects.toThrow(/database rejected it/)
  })
})

describe('workspace timezone stamp (ENG-335 KTD1)', () => {
  const createdRow = {
    data: [{ task_id: taskId, conversation_id: conversationId, message_id: 'message-1', created: true }],
    error: null,
  }

  it('stamps the publisher timezone onto a NEWLY created turn, beside the message', async () => {
    const from = timezoneStampFrom('Asia/Kuala_Lumpur')
    const store = createTaskStore(clientWithRpc(vi.fn().mockResolvedValue(createdRow), from))

    await store.createAgentTurn({ workspaceId, actorUserId, clientRequestId, instruction: 'hello' })

    expect(from.updates).toEqual([{ input: { message: 'hello', timezone: 'Asia/Kuala_Lumpur' } }])
  })

  it('does NOT re-stamp an idempotent replay — the turn keeps the zone it started in', async () => {
    const from = timezoneStampFrom('Asia/Kuala_Lumpur')
    const store = createTaskStore(clientWithRpc(vi.fn().mockResolvedValue({
      data: [{ task_id: taskId, conversation_id: conversationId, message_id: 'message-1', created: false }],
      error: null,
    }), from))

    await store.createAgentTurn({ workspaceId, actorUserId, clientRequestId, instruction: 'hello' })

    expect(from.updates).toEqual([])
  })

  it('writes nothing when the publisher has no timezone — the window falls back to UTC', async () => {
    const from = timezoneStampFrom(null)
    const store = createTaskStore(clientWithRpc(vi.fn().mockResolvedValue(createdRow), from))

    await store.createAgentTurn({ workspaceId, actorUserId, clientRequestId, instruction: 'hello' })

    expect(from.updates).toEqual([])
  })

  it('a stamp failure never fails the turn', async () => {
    const exploding = vi.fn(() => { throw new Error('publishers unreachable') }) as never
    const store = createTaskStore(clientWithRpc(vi.fn().mockResolvedValue(createdRow), exploding))

    await expect(store.createAgentTurn({
      workspaceId, actorUserId, clientRequestId, instruction: 'hello',
    })).resolves.toMatchObject({ id: taskId })
  })
})

describe('markWaitingForSlot (ENG-1001)', () => {
  function taskFrom(status: string, updatedRows: Array<{ id: string }> = [{ id: taskId }]) {
    const updates: Array<{ patch: Record<string, unknown>; filters: Array<[string, unknown]> }> = []
    const from = vi.fn(() => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: { status }, error: null }) }) }),
      update: (patch: Record<string, unknown>) => {
        const entry = { patch, filters: [] as Array<[string, unknown]> }
        updates.push(entry)
        const chain = {
          eq: (column: string, value: unknown) => {
            entry.filters.push([column, value])
            return chain
          },
          select: async () => ({ data: updatedRows, error: null }),
        }
        return chain
      },
    }))
    return Object.assign(from, { updates })
  }

  it.each(['dispatching', 'running'])('parks a %s task through the locked begin_agent_wait RPC', async (status) => {
    const rpc = vi.fn().mockResolvedValue({ data: 1, error: null })
    const from = taskFrom(status)
    const store = createTaskStore(clientWithRpc(rpc, from as never))

    await expect(store.markWaitingForSlot(taskId)).resolves.toBe(true)
    expect(rpc).toHaveBeenCalledWith('begin_agent_wait', {
      p_task_id: taskId,
      p_expected_status: status,
      p_status_reason: 'external_job',
      p_current_stage: 'waiting_for_slot',
    })
    expect(from.updates).toEqual([])
  })

  it('re-points an already-waiting task (back from an approval) at the slot, guarded on status', async () => {
    const rpc = vi.fn()
    const from = taskFrom('waiting')
    const store = createTaskStore(clientWithRpc(rpc, from as never))

    await expect(store.markWaitingForSlot(taskId)).resolves.toBe(true)
    expect(rpc).not.toHaveBeenCalled()
    expect(from.updates).toEqual([{
      patch: { status_reason: 'external_job', current_stage: 'waiting_for_slot' },
      filters: [['id', taskId], ['status', 'waiting']],
    }])
  })

  it.each(['cancelling', 'failed', 'completed'])('leaves a %s task alone and says so', async (status) => {
    const rpc = vi.fn()
    const from = taskFrom(status)
    const store = createTaskStore(clientWithRpc(rpc, from as never))

    await expect(store.markWaitingForSlot(taskId)).resolves.toBe(false)
    expect(rpc).not.toHaveBeenCalled()
    expect(from.updates).toEqual([])
  })

  it('surfaces a refused transition instead of swallowing it', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'task state mismatch' } })
    const store = createTaskStore(clientWithRpc(rpc, taskFrom('dispatching') as never))

    await expect(store.markWaitingForSlot(taskId)).rejects.toThrow(/task state mismatch/)
  })
})
