import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  createAgentTurn: vi.fn(),
  dispatchAgentTask: vi.fn(),
  getRun: vi.fn(),
  isStaff: true,
  allowlisted: [] as Array<{ workspace_id: string }>,
  email: 'owner@example.com' as string | null,
  served: null as ReadableStream<unknown> | null,
  createUIMessageStreamResponse: vi.fn((input: { headers?: HeadersInit, stream?: ReadableStream }) => {
    mocks.served = input.stream ?? null
    return new Response('stream', { headers: input.headers })
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
  createServiceClient: vi.fn(async () => ({
    rpc: vi.fn(async (name: string) => {
      if (name === 'is_staff') return { data: mocks.isStaff, error: null }
      if (name === 'get_allowlisted_workspaces') return { data: mocks.allowlisted, error: null }
      return { data: null, error: null }
    }),
    from: (table: string) => {
      if (table !== 'external_workspace_allowlist_block') throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }
    },
    auth: {
      admin: {
        getUserById: vi.fn(async () => ({
          data: { user: mocks.email ? { email: mocks.email, email_confirmed_at: '2026-09-01T00:00:00Z' } : null },
          error: null,
        })),
      },
    },
  })),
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
// ENG-1016 — the stream asks the task row whether an early end of a read was a cut. It was not.
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => ({ from: () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { status: 'completed', status_reason: null }, error: null }) }
  return query
} }) }))
vi.mock('workflow/api', () => ({
  getRun: mocks.getRun,
}))
vi.mock('@ai-sdk/workflow', () => ({
  // Mirrors the real mapping: the SDK's model-level `finish` part has no UI chunk. The closing
  // UI `finish` comes from the route's own transform, BARE until stamped (ENG-424).
  toUIMessageChunk: vi.fn((part: { type?: string }) => (part.type === 'finish' ? undefined : part)),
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
    mocks.served = null
    mocks.isStaff = true
    mocks.allowlisted = []
    mocks.email = 'owner@example.com'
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
    // A real, closing stream with a real `pipeThrough`, so the chunks the route serves can be
    // read back. Stubbing `pipeThrough` hid ENG-424 here: nothing ever inspected the wire.
    const readable = new ReadableStream({
      start(controller) {
        controller.enqueue({ type: 'text-delta', id: 'text-1', delta: 'hi' })
        controller.close()
      },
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

  it.each(['owner', 'staff'])('denies forged preview chat from %s before parsing attachments or creating work', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'workspace_not_found' })
    const request = new Request('http://localhost/api', { method: 'POST', body: '{invalid attachments' })
    const json = vi.spyOn(request, 'json')
    const response = await POST(request, { params: Promise.resolve({ workspaceId }) })
    expect(response.status).toBe(403)
    expect(json).not.toHaveBeenCalled()
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()
    expect(mocks.dispatchAgentTask).not.toHaveBeenCalled()
    expect(mocks.getRun).not.toHaveBeenCalled()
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

  it('returns 403 for an allowlisted external user and still chats for a regular creator', async () => {
    mocks.isStaff = false
    mocks.email = 'client@example.com'
    mocks.allowlisted = [{ workspace_id: workspaceId }]

    const blocked = await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body()) }),
      { params: Promise.resolve({ workspaceId }) },
    )
    expect(blocked.status).toBe(403)
    expect(mocks.createAgentTurn).not.toHaveBeenCalled()

    mocks.allowlisted = []
    mocks.email = 'creator@example.com'
    const allowed = await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body()) }),
      { params: Promise.resolve({ workspaceId }) },
    )
    expect(allowed.status).toBe(200)
    expect(mocks.createAgentTurn).toHaveBeenCalled()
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

  it('ENG-588: saves a pasted signed Mission Control picture link as its stored pointer, never the token', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    try {
      const signed = 'https://proj.supabase.co/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-1.png?token=eyJh.eyJ1.c2ln'
      const response = await POST(
        new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body(`Use ${signed} as the cover`)) }),
        { params: Promise.resolve({ workspaceId }) },
      )
      expect(response.status).toBe(200)
      expect(mocks.createAgentTurn).toHaveBeenCalledWith(expect.objectContaining({
        instruction: 'Use https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png as the cover',
      }))
    } finally {
      vi.unstubAllEnvs()
    }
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

  it('closes the turn stream with a finishReason, or the panel re-attaches to a finished turn', async () => {
    // ENG-424. `createModelCallToUIChunkTransform()` flushes a bare `{ type: 'finish' }`, and the
    // AI SDK only records a reason inside `if (chunk.finishReason != null)` — so `handleTurnFinish`
    // saw none on every healthy turn and spent a reconnect on it. This is the FIRST stream of every
    // turn, so losing the stamp here re-arms the bug even if the reconnect route keeps it.
    await POST(
      new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body()) }),
      { params: Promise.resolve({ workspaceId }) },
    )

    if (!mocks.served) throw new Error('route served no stream')
    const chunks: Array<{ type?: string, finishReason?: unknown }> = []
    for await (const chunk of mocks.served as unknown as AsyncIterable<{ type?: string }>) {
      chunks.push(chunk)
    }

    expect(chunks.find((chunk) => chunk.type === 'finish')).toEqual({
      type: 'finish',
      finishReason: 'other',
    })
  })
})
