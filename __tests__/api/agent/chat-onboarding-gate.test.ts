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
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/resolve-workspace-actor')
  >('@/lib/workspace/resolve-workspace-actor')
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
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const TASK = '22222222-2222-4222-8222-222222222222'
const CONVERSATION = '33333333-3333-4333-8333-333333333333'
const MESSAGE = '44444444-4444-4444-8444-444444444444'

function req() {
  return new NextRequest(`http://localhost/api/agent/${WS}/chat`, {
    method: 'POST',
    body: JSON.stringify({ message: 'hello' }),
    headers: { 'content-type': 'application/json' },
  })
}
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

const WORKSPACE = (onboardingStatus: 'onboarding' | 'onboarded') => ({
  id: WS,
  name: 'c',
  slug: 'c',
  created_by: USER,
  lens_id: null,
  brand_kit_id: null,
  agent_config: {},
  archived_at: null,
  onboarding_status: onboardingStatus,
  content_language: null,
})

function mockActor(onboardingStatus: 'onboarding' | 'onboarded') {
  const workspace = WORKSPACE(onboardingStatus)
  mocks.resolveWorkspaceActor.mockResolvedValue(
    onboardingStatus === 'onboarded'
      ? ({ ok: true, workspace, client: {} as never, workspaceId: WS, actorUserId: USER, via: 'staff' } as never)
      : ({ ok: false, reason: 'not_onboarded', workspace } as never),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUser.mockResolvedValue({ data: { user: { id: USER } } })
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

describe('agent chat onboarding gate', () => {
  it('403s an onboarding workspace before creating a durable turn', async () => {
    mockActor('onboarding')

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('workspace_not_onboarded')
    expect(body.error).toContain('still onboarding')
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()
    expect(mocks.resolveWorkspaceActor).toHaveBeenCalledWith(WS, USER, undefined, { requireOnboarded: true })
  })

  it('lets an onboarded workspace create and dispatch a WorkflowAgent task', async () => {
    mockActor('onboarded')

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(200)
    expect(mocks.createAgentTurn).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: WS,
      actorUserId: USER,
      instruction: 'hello',
    }))
    expect(mocks.dispatchAgentTask).toHaveBeenCalledWith(TASK)
  })
})
