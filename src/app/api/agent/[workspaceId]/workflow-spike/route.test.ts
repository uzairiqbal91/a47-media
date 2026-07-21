import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createServiceClient: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  start: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: mocks.createServiceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(() => Response.json({ error: 'denied' }, { status: 403 })),
}))
vi.mock('@/workflows/agent-turn-spike', () => ({ runAgentTurnSpike: vi.fn() }))
vi.mock('workflow/api', () => ({ start: mocks.start }))
vi.mock('@ai-sdk/workflow', () => ({
  createModelCallToUIChunkTransform: vi.fn(() => new TransformStream()),
}))

import { POST } from './route'

const context = {
  params: Promise.resolve({ workspaceId: '11111111-1111-4111-8111-111111111111' }),
}

describe('workflow spike start route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.ENABLE_AGENT_WORKFLOW_SPIKE
  })

  afterEach(() => {
    delete process.env.ENABLE_AGENT_WORKFLOW_SPIKE
  })

  it('is invisible while the server-side flag is disabled', async () => {
    const response = await POST(new Request('http://localhost/api', { method: 'POST' }), context)

    expect(response.status).toBe(404)
    expect(mocks.getUser).not.toHaveBeenCalled()
  })

  it('requires an authenticated session before parsing or starting work', async () => {
    process.env.ENABLE_AGENT_WORKFLOW_SPIKE = 'true'
    mocks.getUser.mockResolvedValue({ data: { user: null } })

    const response = await POST(new Request('http://localhost/api', { method: 'POST' }), context)

    expect(response.status).toBe(401)
    expect(mocks.start).not.toHaveBeenCalled()
  })
})
