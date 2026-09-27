import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  taskMaybeSingle: vi.fn(),
  eventMaybeSingle: vi.fn(),
  approvalsLimit: vi.fn(),
  loadPipelineProgress: vi.fn(),
}))

vi.mock('@/lib/agent/pipeline-progress', () => ({
  loadPipelineProgress: mocks.loadPipelineProgress,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: vi.fn(async () => {
    const taskQuery = {
      select: vi.fn(() => taskQuery),
      eq: vi.fn(() => taskQuery),
      in: vi.fn(() => taskQuery),
      order: vi.fn(() => taskQuery),
      limit: vi.fn(() => taskQuery),
      maybeSingle: mocks.taskMaybeSingle,
    }
    const eventQuery = {
      select: vi.fn(() => eventQuery),
      eq: vi.fn(() => eventQuery),
      order: vi.fn(() => eventQuery),
      limit: vi.fn(() => eventQuery),
      maybeSingle: mocks.eventMaybeSingle,
    }
    const approvalsQuery = {
      select: vi.fn(() => approvalsQuery),
      eq: vi.fn(() => approvalsQuery),
      order: vi.fn(() => approvalsQuery),
      limit: mocks.approvalsLimit,
    }
    return {
      from: vi.fn((table: string) => {
        if (table === 'agent_task_events') return eventQuery
        if (table === 'agent_approval_requests') return approvalsQuery
        return taskQuery
      }),
    }
  }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(() => Response.json({ error: 'denied' }, { status: 403 })),
}))

import { GET } from './route'

const workspaceId = '11111111-1111-4111-8111-111111111111'
const conversationId = '44444444-4444-4444-8444-444444444444'
const taskId = '33333333-3333-4333-8333-333333333333'

describe('active production task recovery route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUser.mockResolvedValue({ data: { user: { id: '22222222-2222-4222-8222-222222222222' } } })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner' })
    mocks.taskMaybeSingle.mockResolvedValue({
      data: {
        id: taskId,
        conversation_id: conversationId,
        status: 'waiting',
        status_reason: 'approval',
        current_stage: 'publish_content',
        wait_sequence: 7,
        created_at: '2026-07-23T00:00:00.000Z',
        updated_at: '2026-07-23T00:01:00.000Z',
        external_run_id: 'vendor-run-private',
        input: { message: 'private prompt' },
      },
      error: null,
    })
    mocks.eventMaybeSingle.mockResolvedValue({
      data: {
        id: '77777777-7777-4777-8777-777777777777',
        created_at: '2026-07-23T00:01:00.000Z',
        event_key: 'task:event',
        event_type: 'approval_requested',
      },
      error: null,
    })
    mocks.approvalsLimit.mockResolvedValue({
      data: [{
        id: '88888888-8888-4888-8888-888888888888',
        tool_call_id: 'tool-1',
        action_type: 'publish_content',
        safe_summary: 'Publish approved draft',
        quoted_max_credits: 0,
        expires_at: '2026-07-24T00:00:00.000Z',
      }],
      error: null,
    })
  })

  it('returns an active waiting task document without vendor ids or private inputs', async () => {
    const response = await GET(
      new Request('http://localhost/api'),
      { params: Promise.resolve({ workspaceId, conversationId }) },
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.task).toMatchObject({
      id: taskId,
      status: 'waiting',
      waitReason: 'approval',
      currentStage: 'publish_content',
      latestEventCursor: {
        id: '77777777-7777-4777-8777-777777777777',
        eventKey: 'task:event',
      },
      pendingApprovals: [{
        id: '88888888-8888-4888-8888-888888888888',
        actionType: 'publish_content',
        safeSummary: 'Publish approved draft',
      }],
    })
    expect(JSON.stringify(body)).not.toContain('vendor-run-private')
    expect(JSON.stringify(body)).not.toContain('private prompt')
  })

  // ENG-848 (C3) — the progress line rides on the same poll, only while the task is running.
  it('adds the pipeline progress line to a running task', async () => {
    mocks.taskMaybeSingle.mockResolvedValue({
      data: {
        id: taskId,
        conversation_id: conversationId,
        status: 'running',
        status_reason: null,
        current_stage: 'running',
        wait_sequence: 0,
        created_at: '2026-07-23T00:00:00.000Z',
        updated_at: '2026-07-23T00:01:00.000Z',
      },
      error: null,
    })
    mocks.loadPipelineProgress.mockResolvedValue('Painting the slides (3 of 5 done)')

    const response = await GET(
      new Request('http://localhost/api'),
      { params: Promise.resolve({ workspaceId, conversationId }) },
    )
    const body = await response.json()

    expect(body.task.progress).toBe('Painting the slides (3 of 5 done)')
    expect(mocks.loadPipelineProgress).toHaveBeenCalledWith(expect.anything(), {
      taskId,
      workspaceId,
      conversationId,
      since: '2026-07-23T00:00:00.000Z',
    })
  })

  it('does not look for progress on a task that is waiting', async () => {
    const response = await GET(
      new Request('http://localhost/api'),
      { params: Promise.resolve({ workspaceId, conversationId }) },
    )
    const body = await response.json()

    expect(body.task.progress).toBeNull()
    expect(mocks.loadPipelineProgress).not.toHaveBeenCalled()
  })
})
