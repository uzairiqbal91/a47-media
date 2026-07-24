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

function clientWithRpc(rpc: ReturnType<typeof vi.fn>): AgentTaskStoreClient {
  return { rpc, from: vi.fn() } as unknown as AgentTaskStoreClient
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
