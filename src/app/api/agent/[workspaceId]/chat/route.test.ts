import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  createAgentTurn: vi.fn(),
  dispatchAgentTask: vi.fn(),
  getRun: vi.fn(),
  createUIMessageStreamResponse: vi.fn((input: { headers?: HeadersInit }) => {
    return new Response('stream', { headers: input.headers })
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(() => Response.json({ error: 'denied' }, { status: 403 })),
}))
vi.mock('@/lib/agent/durable/task-store', () => ({
  createAgentTurn: mocks.createAgentTurn,
}))
vi.mock('@/lib/agent/durable/dispatcher', () => ({
  dispatchAgentTask: mocks.dispatchAgentTask,
}))
vi.mock('workflow/api', () => ({
  getRun: mocks.getRun,
}))
vi.mock('@ai-sdk/workflow', () => ({
  createModelCallToUIChunkTransform: vi.fn(() => new TransformStream()),
}))
vi.mock('ai', () => ({
  createUIMessageStreamResponse: mocks.createUIMessageStreamResponse,
}))

import { POST } from './route'

const workspaceId = '11111111-1111-4111-8111-111111111111'
const actorUserId = '22222222-2222-4222-8222-222222222222'
const taskId = '33333333-3333-4333-8333-333333333333'
const conversationId = '44444444-4444-4444-8444-444444444444'
const clientRequestId = '55555555-5555-4555-8555-555555555555'
const attachmentBucket = 'agent-chat-attachments'

function actorClient(archivedAt: string | null = null) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(async () => ({ data: { archived_at: archivedAt }, error: null })),
  }
  query.select.mockReturnValue(query)
  query.eq.mockReturnValue(query)
  return { from: vi.fn(() => query) }
}

function body(message = 'Draft the post') {
  return {
    clientRequestId,
    conversation_id: conversationId,
    messages: [{ role: 'user', parts: [{ type: 'text', text: message }] }],
  }
}

describe('production agent chat route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUser.mockResolvedValue({ data: { user: { id: actorUserId } } })
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      via: 'owner',
      client: actorClient(),
    })
    mocks.createAgentTurn.mockResolvedValue({
      id: taskId,
      conversationId,
      messageId: '66666666-6666-4666-8666-666666666666',
      created: true,
    })
    mocks.dispatchAgentTask.mockResolvedValue({ taskId, runId: 'vendor-run-1', started: true, won: true })
    const readable = Object.assign(new ReadableStream(), {
      pipeThrough: vi.fn(() => new ReadableStream()),
    })
    mocks.getRun.mockReturnValue({ getReadable: vi.fn(() => readable) })
  })

  it('requires a valid workspace actor before creating a durable turn', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_onboarded' })

    const response = await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body()) }),
      { params: Promise.resolve({ workspaceId }) },
    )

    expect(response.status).toBe(403)
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()
  })

  it('returns 409 with a restore instruction when writing to archived history', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      via: 'owner',
      client: actorClient('2026-07-27T01:00:00.000Z'),
    })

    const response = await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body()) }),
      { params: Promise.resolve({ workspaceId }) },
    )

    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({
      error: 'This conversation is archived. Restore it before replying.',
    })
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()
    expect(mocks.dispatchAgentTask).not.toHaveBeenCalled()
  })

  it('persists an idempotent durable turn, dispatches it, and returns the A47 task id as the public run handle', async () => {
    const response = await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body()) }),
      { params: Promise.resolve({ workspaceId }) },
    )

    expect(response.status).toBe(200)
    expect(mocks.createAgentTurn).toHaveBeenCalledWith({
      workspaceId,
      actorUserId,
      conversationId,
      clientRequestId,
      instruction: 'Draft the post',
    })
    expect(mocks.dispatchAgentTask).toHaveBeenCalledWith(taskId)
    expect(response.headers.get('x-workflow-run-id')).toBe(taskId)
    expect(response.headers.get('x-a47-agent-task-id')).toBe(taskId)
    expect(response.headers.get('x-a47-conversation-id')).toBe(conversationId)
    expect(response.headers.get('x-vendor-workflow-run-id')).toBeNull()
    expect(mocks.getRun).toHaveBeenCalledWith('vendor-run-1')
  })

  it('rejects messages over the 10K production limit before committing a turn', async () => {
    const response = await POST(
      new Request('http://localhost/api', {
        method: 'POST',
        body: JSON.stringify(body('x'.repeat(10_001))),
      }),
      { params: Promise.resolve({ workspaceId }) },
    )

    expect(response.status).toBe(400)
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()
  })

  it('validates workspace attachments and carries them into the durable turn', async () => {
    const attachment = {
      path: `${attachmentBucket}/${workspaceId}/reference.png`,
      name: 'reference.png',
    }
    const response = await POST(
      new Request('http://localhost/api', {
        method: 'POST',
        body: JSON.stringify({
          clientRequestId,
          conversation_id: conversationId,
          message: '',
          attachments: [attachment],
        }),
      }),
      { params: Promise.resolve({ workspaceId }) },
    )

    expect(response.status).toBe(200)
    expect(mocks.createAgentTurn).toHaveBeenCalledWith({
      workspaceId,
      actorUserId,
      conversationId,
      clientRequestId,
      instruction: 'Attached 1 reference image.',
      attachments: [attachment],
    })
  })

  it('rejects a sibling-workspace attachment after actor authorization', async () => {
    const response = await POST(
      new Request('http://localhost/api', {
        method: 'POST',
        body: JSON.stringify({
          message: 'Use this',
          attachments: [{
            path: `${attachmentBucket}/99999999-9999-4999-8999-999999999999/stolen.png`,
          }],
        }),
      }),
      { params: Promise.resolve({ workspaceId }) },
    )

    expect(response.status).toBe(400)
    expect(mocks.resolveWorkspaceActor).toHaveBeenCalled()
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()
  })
})
