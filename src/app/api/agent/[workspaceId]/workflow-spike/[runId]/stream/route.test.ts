import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  queryEq: vi.fn(),
  maybeSingle: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  getRun: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: vi.fn(async () => {
    const query = {
      select: vi.fn(() => query),
      eq: mocks.queryEq,
      maybeSingle: mocks.maybeSingle,
    }
    mocks.queryEq.mockImplementation(() => query)
    return { from: vi.fn(() => query) }
  }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: vi.fn(() => Response.json({ error: 'denied' }, { status: 403 })),
}))
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))
vi.mock('@ai-sdk/workflow', () => ({
  createModelCallToUIChunkTransform: vi.fn(() => new TransformStream()),
}))

import { GET } from './route'

describe('workflow spike reconnect route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.ENABLE_AGENT_WORKFLOW_SPIKE = 'true'
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'staff' })
  })

  afterEach(() => {
    delete process.env.ENABLE_AGENT_WORKFLOW_SPIKE
  })

  it('does not open a run that is not mapped to the requested workspace', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null })

    const response = await GET(
      new Request('http://localhost/api?startIndex=0'),
      {
        params: Promise.resolve({
          workspaceId: '11111111-1111-4111-8111-111111111111',
          runId: 'wrun_01HXYZ123ABC456DEF789GHJ',
        }),
      },
    )

    expect(response.status).toBe(404)
    expect(mocks.queryEq).toHaveBeenCalledWith(
      'workspace_id',
      '11111111-1111-4111-8111-111111111111',
    )
    expect(mocks.queryEq).toHaveBeenCalledWith(
      'external_run_id',
      'wrun_01HXYZ123ABC456DEF789GHJ',
    )
    expect(mocks.getRun).not.toHaveBeenCalled()
  })
})
