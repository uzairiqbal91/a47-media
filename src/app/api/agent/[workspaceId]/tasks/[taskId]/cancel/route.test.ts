import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  cancelAgentTask: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: vi.fn(async () => ({
    rpc: vi.fn(async (name: string) => {
      if (name === 'is_staff') return { data: true, error: null }
      return { data: [], error: null }
    }),
  })),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(() => Response.json({ error: 'denied' }, { status: 403 })),
}))
vi.mock('@/lib/agent/durable/cancellation', () => ({
  cancelAgentTask: mocks.cancelAgentTask,
}))

import { POST } from './route'

const workspaceId = '11111111-1111-4111-8111-111111111111'
const taskId = '33333333-3333-4333-8333-333333333333'
const actorUserId = '22222222-2222-4222-8222-222222222222'

describe('agent task cancel route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUser.mockResolvedValue({ data: { user: { id: actorUserId } } })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner' })
    mocks.cancelAgentTask.mockResolvedValue({
      taskId,
      status: 'cancelling',
      cancellationRequested: true,
      workflowRunId: 'vendor-run-1',
      workflowCancelDelivered: true,
    })
  })

  it('rejects forged workspace actors before mutating cancellation state', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_onboarded' })

    const response = await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify({ reason: 'stop' }) }),
      { params: Promise.resolve({ workspaceId, taskId }) },
    )

    expect(response.status).toBe(403)
    expect(mocks.cancelAgentTask).not.toHaveBeenCalled()
  })

  it('records Stop as the authenticated human and does not expose the vendor workflow id', async () => {
    const response = await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify({ reason: 'operator stop' }) }),
      { params: Promise.resolve({ workspaceId, taskId }) },
    )
    const body = await response.json()

    expect(response.status).toBe(202)
    expect(mocks.cancelAgentTask).toHaveBeenCalledWith({
      taskId,
      requestedBy: actorUserId,
      reason: 'operator stop',
    })
    expect(body).toEqual({
      taskId,
      status: 'cancelling',
      cancellationRequested: true,
      workflowCancelDelivered: true,
    })
    expect(JSON.stringify(body)).not.toContain('vendor-run-1')
  })

  it('is idempotent for duplicate Stop requests', async () => {
    mocks.cancelAgentTask.mockResolvedValue({
      taskId,
      status: 'cancelling',
      cancellationRequested: false,
      workflowRunId: 'vendor-run-1',
      workflowCancelDelivered: null,
    })

    const response = await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify({}) }),
      { params: Promise.resolve({ workspaceId, taskId }) },
    )
    const body = await response.json()

    expect(response.status).toBe(202)
    expect(body).toMatchObject({
      taskId,
      status: 'cancelling',
      cancellationRequested: false,
      workflowCancelDelivered: null,
    })
  })

  it('returns the actual terminal workflow state instead of perpetual cancelling', async () => {
    mocks.cancelAgentTask.mockResolvedValue({
      taskId,
      status: 'failed',
      cancellationRequested: true,
      workflowRunId: 'vendor-run-1',
      workflowCancelDelivered: null,
    })

    const response = await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify({}) }),
      { params: Promise.resolve({ workspaceId, taskId }) },
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      taskId,
      status: 'failed',
    })
  })
})
