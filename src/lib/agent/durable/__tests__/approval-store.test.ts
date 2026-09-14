import { describe, expect, it, vi } from 'vitest'

import {
  createApprovalStore,
  isRetryablePostgresSqlstate,
  isRetryableTaskInputFailure,
  TaskInputConflictError,
  type AgentApprovalStoreClient,
} from '../approval-store'

const approvalId = '11111111-1111-4111-8111-111111111111'
const workspaceId = '22222222-2222-4222-8222-222222222222'
const taskId = '33333333-3333-4333-8333-333333333333'
const actorUserId = '44444444-4444-4444-8444-444444444444'
const clientRequestId = '55555555-5555-4555-8555-555555555555'
const inputId = '66666666-6666-4666-8666-666666666666'
const toolCallId = 'call-1'

function clientWithRpc(rpc: ReturnType<typeof vi.fn>): AgentApprovalStoreClient {
  return { rpc, from: vi.fn() } as unknown as AgentApprovalStoreClient
}

describe('durable approval and input store', () => {
  it('forwards stable approval identity including toolCallId', async () => {
    const insert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: { id: approvalId }, error: null }),
      }),
    })
    const from = vi.fn().mockReturnValue({ insert })
    const store = createApprovalStore({ from, rpc: vi.fn() } as unknown as AgentApprovalStoreClient)

    await store.createApproval({
      workspaceId,
      taskId,
      toolCallId,
      actionType: 'publish_content',
      safeSummary: 'Publish the approved draft',
      actionHash: 'sha256:action',
      requestedBy: actorUserId,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      resourceVersions: { draft: 3, account: 'v2' },
    })

    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      tool_call_id: toolCallId,
      resource_versions: { draft: 3, account: 'v2' },
    }))
  })

  it('preserves exact nonblank toolCallId bytes through create and decide', async () => {
    const exactToolCallId = ` ${'c'.repeat(254)} `
    const insert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: { id: approvalId }, error: null }),
      }),
    })
    const from = vi.fn().mockReturnValue({ insert })
    const rpc = vi.fn().mockResolvedValue({
      data: { id: approvalId, status: 'approved' },
      error: null,
    })
    const store = createApprovalStore({ from, rpc } as unknown as AgentApprovalStoreClient)

    await store.createApproval({
      workspaceId,
      taskId,
      toolCallId: exactToolCallId,
      actionType: 'publish_content',
      safeSummary: 'Publish the approved draft',
      actionHash: 'sha256:action',
      requestedBy: actorUserId,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })
    await store.decideApproval({
      approvalId,
      workspaceId,
      taskId,
      toolCallId: exactToolCallId,
      decidedBy: actorUserId,
      decision: 'approved',
      actionHash: 'sha256:action',
    })

    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      tool_call_id: exactToolCallId,
    }))
    expect(rpc).toHaveBeenCalledWith(
      'decide_agent_approval',
      expect.objectContaining({ p_tool_call_id: exactToolCallId }),
    )
  })

  it.each([' '.repeat(3), 'c'.repeat(257)])(
    'rejects invalid toolCallId %j before database I/O',
    async (invalidToolCallId) => {
      const from = vi.fn()
      const rpc = vi.fn()
      const store = createApprovalStore({ from, rpc } as unknown as AgentApprovalStoreClient)
      const common = {
        workspaceId,
        taskId,
        toolCallId: invalidToolCallId,
        actionHash: 'sha256:action',
      }

      await expect(store.createApproval({
        ...common,
        actionType: 'publish_content',
        safeSummary: 'Publish the approved draft',
        requestedBy: actorUserId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      })).rejects.toThrow()
      await expect(store.decideApproval({
        ...common,
        approvalId,
        decidedBy: actorUserId,
        decision: 'approved',
      })).rejects.toThrow()
      expect(from).not.toHaveBeenCalled()
      expect(rpc).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['too many versions', Object.fromEntries(Array.from({ length: 51 }, (_, index) => [`v${index}`, index]))],
    ['oversized version value', { draft: 'x'.repeat(501) }],
    ['unsafe version key', { 'secret key': 'v1' }],
    ['oversized serialized versions', Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [`resource.${index}`, 'x'.repeat(500)]),
    )],
  ])('rejects %s before a database call', async (_name, resourceVersions) => {
    const from = vi.fn()
    const rpc = vi.fn()
    const store = createApprovalStore({ from, rpc } as unknown as AgentApprovalStoreClient)

    await expect(store.createApproval({
      workspaceId,
      taskId,
      toolCallId,
      actionType: 'publish_content',
      safeSummary: 'Publish the approved draft',
      actionHash: 'sha256:action',
      requestedBy: actorUserId,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      resourceVersions,
    })).rejects.toThrow()
    expect(from).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('decides an approval through the atomic database CAS', async () => {
    const committed = { id: approvalId, status: 'approved', tool_call_id: toolCallId }
    const rpc = vi.fn().mockResolvedValue({ data: committed, error: null })
    const store = createApprovalStore(clientWithRpc(rpc))

    await expect(store.decideApproval({
      approvalId,
      workspaceId,
      taskId,
      toolCallId,
      decidedBy: actorUserId,
      decision: 'approved',
      actionHash: 'sha256:action',
      comment: 'Approved for release',
    })).resolves.toEqual(committed)

    expect(rpc).toHaveBeenCalledWith('decide_agent_approval', {
      p_approval_id: approvalId,
      p_workspace_id: workspaceId,
      p_task_id: taskId,
      p_tool_call_id: toolCallId,
      p_decided_by: actorUserId,
      p_decision: 'approved',
      p_action_hash: 'sha256:action',
      p_comment: 'Approved for release',
    })
  })

  it('records user input through the atomic wait-consumption RPC', async () => {
    const committed = { id: inputId, wait_sequence: 4 }
    const rpc = vi.fn().mockResolvedValue({ data: committed, error: null })
    const store = createApprovalStore(clientWithRpc(rpc))

    await expect(store.recordTaskInput({
      workspaceId,
      taskId,
      actorUserId,
      clientRequestId,
      waitSequence: 4,
      content: { message: 'Continue with option two' },
    })).resolves.toEqual(committed)

    expect(rpc).toHaveBeenCalledWith('record_agent_task_input', {
      p_workspace_id: workspaceId,
      p_task_id: taskId,
      p_actor_user_id: actorUserId,
      p_client_request_id: clientRequestId,
      p_wait_sequence: 4,
      p_content: { message: 'Continue with option two' },
    })
  })

  it('treats already-consumed and stale waits as terminal conflicts', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '22023', message: 'task input wait has already been consumed' },
    })
    const store = createApprovalStore(clientWithRpc(rpc))

    await expect(store.recordTaskInput({
      workspaceId,
      taskId,
      actorUserId,
      clientRequestId,
      waitSequence: 4,
      content: { message: 'Continue with option two' },
    })).rejects.toMatchObject({
      name: 'TaskInputConflictError',
      code: '22023',
      retryable: false,
      message: expect.stringContaining('already been consumed'),
    })

    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '22023', message: 'task input wait sequence is stale' },
    })
    await expect(store.recordTaskInput({
      workspaceId,
      taskId,
      actorUserId,
      clientRequestId,
      waitSequence: 4,
      content: { message: 'Continue with option two' },
    })).rejects.toBeInstanceOf(TaskInputConflictError)
  })

  it('does not classify consumed or stale task-input failures as retryable', () => {
    expect(isRetryablePostgresSqlstate('40001')).toBe(true)
    expect(isRetryablePostgresSqlstate('40P01')).toBe(true)
    expect(isRetryablePostgresSqlstate('22023')).toBe(false)
    expect(isRetryablePostgresSqlstate('P0001')).toBe(false)

    expect(isRetryableTaskInputFailure({
      code: '22023',
      message: 'task input wait has already been consumed',
    })).toBe(false)
    expect(isRetryableTaskInputFailure({
      code: '22023',
      message: 'task input wait sequence is stale',
    })).toBe(false)
    expect(isRetryableTaskInputFailure({
      code: '40001',
      message: 'task input wait has already been consumed',
    })).toBe(false)
    expect(isRetryableTaskInputFailure({
      code: '40001',
      message: 'deadlock detected',
    })).toBe(true)
  })

  it('records monotonic resume attempts without accepting caller counters', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: { id: approvalId, resume_attempts: 2 }, error: null })
      .mockResolvedValueOnce({ data: { id: inputId, resume_attempts: 3 }, error: null })
    const store = createApprovalStore(clientWithRpc(rpc))

    await store.recordApprovalResumeAttempt(approvalId, {
      succeeded: false,
      lastResumeError: 'hook unavailable',
    })
    await store.recordInputResumeAttempt(inputId, { succeeded: true })

    expect(rpc).toHaveBeenNthCalledWith(1, 'record_agent_approval_resume_attempt', {
      p_approval_id: approvalId,
      p_succeeded: false,
      p_last_resume_error: 'hook unavailable',
    })
    expect(rpc).toHaveBeenNthCalledWith(2, 'record_agent_input_resume_attempt', {
      p_input_id: inputId,
      p_succeeded: true,
      p_last_resume_error: null,
    })
  })

  it('rejects oversized approval comments and input before database calls', async () => {
    const rpc = vi.fn()
    const from = vi.fn()
    const store = createApprovalStore({ rpc, from } as unknown as AgentApprovalStoreClient)

    await expect(store.decideApproval({
      approvalId,
      workspaceId,
      taskId,
      toolCallId,
      decidedBy: actorUserId,
      decision: 'approved',
      actionHash: 'sha256:action',
      comment: 'x'.repeat(1001),
    })).rejects.toThrow()
    await expect(store.recordTaskInput({
      workspaceId,
      taskId,
      actorUserId,
      clientRequestId,
      waitSequence: 4,
      content: { message: 'x'.repeat(10_001) },
    })).rejects.toThrow()
    expect(rpc).not.toHaveBeenCalled()
    expect(from).not.toHaveBeenCalled()
  })
})
