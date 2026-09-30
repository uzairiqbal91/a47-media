import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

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
  createServiceClient: vi.fn(async () => ({
    rpc: vi.fn(async () => ({ data: true, error: null })),
  })),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>(
    '@/lib/workspace/resolve-workspace-actor',
  )
  return { ...actual, resolveWorkspaceActor: mocks.resolveWorkspaceActor }
})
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

import { POST } from '@/app/api/agent/[workspaceId]/chat/route'

const WS = '11111111-1111-4111-8111-111111111111'
const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const TASK = '22222222-2222-4222-8222-222222222222'
const CONVERSATION = '33333333-3333-4333-8333-333333333333'
const MESSAGE = '44444444-4444-4444-8444-444444444444'

function req(body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/agent/${WS}/chat`, {
    method: 'POST',
    body: JSON.stringify({ message: 'hello', ...body }),
    headers: { 'content-type': 'application/json' },
  })
}
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

function mockActor(via: 'owner' | 'staff') {
  const conversationQuery = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(async () => ({ data: { archived_at: null }, error: null })),
  }
  conversationQuery.select.mockReturnValue(conversationQuery)
  conversationQuery.eq.mockReturnValue(conversationQuery)
  mocks.resolveWorkspaceActor.mockResolvedValue({
    ok: true,
    workspace: { id: WS, created_by: via === 'owner' ? STAFF : OTHER, onboarding_status: 'onboarded' },
    client: { from: vi.fn(() => conversationQuery) } as never,
    workspaceId: WS,
    actorUserId: STAFF,
    via,
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  mocks.createAgentTurn.mockResolvedValue({
    id: TASK,
    conversationId: CONVERSATION,
    messageId: MESSAGE,
    created: true,
  })
  mocks.dispatchAgentTask.mockResolvedValue({ taskId: TASK, runId: 'vendor-run-1', started: true, won: true })
  const readable = Object.assign(new ReadableStream(), {
    pipeThrough: vi.fn(() => new ReadableStream()),
  })
  mocks.getRun.mockReturnValue({ getReadable: vi.fn(() => readable) })
})

describe('agent chat conversation ownership guard', () => {
  it('maps the create_agent_turn conversation-owner guard to 403 before dispatching', async () => {
    mockActor('staff')
    mocks.createAgentTurn.mockRejectedValue(
      new Error('conversation was started by someone else; start a new chat'),
    )

    const res = await POST(req({ conversation_id: CONVERSATION }), PARAMS)

    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/start a new chat/i)
    expect(mocks.dispatchAgentTask).not.toHaveBeenCalled()
  })

  it('delegates an existing staff-started conversation to the durable turn RPC', async () => {
    mockActor('staff')

    const res = await POST(req({ conversation_id: CONVERSATION }), PARAMS)

    expect(res.status).toBe(200)
    expect(mocks.createAgentTurn).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: WS,
      actorUserId: STAFF,
      conversationId: CONVERSATION,
      instruction: 'hello',
    }))
    expect(mocks.dispatchAgentTask).toHaveBeenCalledWith(TASK)
  })

  it('lets the durable turn RPC create and stamp a new conversation', async () => {
    mockActor('staff')
    mocks.createAgentTurn.mockResolvedValue({
      id: TASK,
      conversationId: CONVERSATION,
      messageId: MESSAGE,
      created: true,
    })

    const res = await POST(req({}), PARAMS)

    expect(res.status).toBe(200)
    expect(mocks.createAgentTurn).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: WS,
      actorUserId: STAFF,
      conversationId: undefined,
    }))
    expect(res.headers.get('x-a47-conversation-id')).toBe(CONVERSATION)
  })
})
