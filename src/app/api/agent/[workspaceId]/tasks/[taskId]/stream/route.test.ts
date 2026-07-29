import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  maybeSingle: vi.fn(),
  getRun: vi.fn(),
  createUIMessageStreamResponse: vi.fn((input: { headers?: HeadersInit }) => {
    return new Response('stream', { headers: input.headers })
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: vi.fn(async () => {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      maybeSingle: mocks.maybeSingle,
    }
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
vi.mock('ai', () => ({
  createUIMessageStreamResponse: mocks.createUIMessageStreamResponse,
}))

import { GET } from './route'

const workspaceId = '11111111-1111-4111-8111-111111111111'
const taskId = '33333333-3333-4333-8333-333333333333'

describe('production task stream route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getUser.mockResolvedValue({ data: { user: { id: '22222222-2222-4222-8222-222222222222' } } })
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner' })
    mocks.maybeSingle.mockResolvedValue({
      data: { id: taskId, conversation_id: 'conv-1', external_run_id: 'vendor-run-1' },
      error: null,
    })
    const readable = Object.assign(new ReadableStream(), {
      getTailIndex: vi.fn(async () => 42),
      pipeThrough: vi.fn(() => new ReadableStream()),
    })
    mocks.getRun.mockReturnValue({ getReadable: vi.fn(() => readable) })
  })

  it('rejects invalid replay cursors before opening a workflow stream', async () => {
    const response = await GET(
      new Request('http://localhost/api?startIndex=nope'),
      { params: Promise.resolve({ workspaceId, taskId }) },
    )

    expect(response.status).toBe(400)
    expect(mocks.getRun).not.toHaveBeenCalled()
  })

  it('maps the A47 task id to the private vendor run and never exposes the vendor id', async () => {
    const response = await GET(
      new Request('http://localhost/api?startIndex=-50'),
      { params: Promise.resolve({ workspaceId, taskId }) },
    )

    expect(response.status).toBe(200)
    expect(mocks.getRun).toHaveBeenCalledWith('vendor-run-1')
    expect(response.headers.get('x-workflow-run-id')).toBe(taskId)
    expect(response.headers.get('x-a47-agent-task-id')).toBe(taskId)
    expect(response.headers.get('x-workflow-stream-tail-index')).toBe('42')
    expect(response.headers.get('x-vendor-workflow-run-id')).toBeNull()
  })
})
