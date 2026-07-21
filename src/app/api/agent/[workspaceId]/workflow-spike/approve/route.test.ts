import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { WorkflowApprovalError } from '@/lib/agent/durable/approval'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createServiceClient: vi.fn(async () => ({})),
  authorizeWorkflowApproval: vi.fn(),
  resume: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/agent/durable/approval', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/agent/durable/approval')>()
  return { ...original, authorizeWorkflowApproval: mocks.authorizeWorkflowApproval }
})
vi.mock('@/workflows/agent-turn-spike-hooks', () => ({
  workflowApprovalHook: { resume: mocks.resume },
  workflowApprovalToken: (taskId: string, toolCallId: string) =>
    `agent-turn:${taskId}:${toolCallId}`,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
}))

import { POST } from './route'

const workspaceId = '11111111-1111-4111-8111-111111111111'
const taskId = '22222222-2222-4222-8222-222222222222'
const serverUserId = '33333333-3333-4333-8333-333333333333'
const context = { params: Promise.resolve({ workspaceId }) }

function request(body: unknown) {
  return new Request('http://localhost/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('workflow spike approval route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.ENABLE_AGENT_WORKFLOW_SPIKE = 'true'
    mocks.getUser.mockResolvedValue({ data: { user: { id: serverUserId } } })
  })

  afterEach(() => {
    delete process.env.ENABLE_AGENT_WORKFLOW_SPIKE
  })

  it('returns 403 when the server authorization rejects self-approval', async () => {
    mocks.authorizeWorkflowApproval.mockRejectedValue(
      new WorkflowApprovalError('self_approval', 'The task author cannot approve their own action'),
    )

    const response = await POST(request({
      taskId,
      toolCallId: 'tool-1',
      approved: true,
    }), context)

    expect(response.status).toBe(403)
    expect(mocks.resume).not.toHaveBeenCalled()
  })

  it('resumes with the authenticated server identity, not a browser-supplied identity', async () => {
    mocks.authorizeWorkflowApproval.mockResolvedValue({ approvedBy: serverUserId })
    mocks.resume.mockResolvedValue({ runId: 'run-1' })

    const response = await POST(request({
      taskId,
      toolCallId: 'tool-1',
      approved: true,
      comment: 'Ship the probe',
    }), context)

    expect(response.status).toBe(200)
    expect(mocks.authorizeWorkflowApproval).toHaveBeenCalledWith(
      expect.objectContaining({ approverUserId: serverUserId }),
      expect.any(Object),
    )
    expect(mocks.resume).toHaveBeenCalledWith(
      `agent-turn:${taskId}:tool-1`,
      {
        approved: true,
        approvedBy: serverUserId,
        comment: 'Ship the probe',
      },
    )
  })
})
