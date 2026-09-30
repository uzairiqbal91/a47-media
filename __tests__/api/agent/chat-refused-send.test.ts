import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

/**
 * ENG-540 — the route refused the send correctly and then told nobody anything useful.
 *
 * The body it returned was the raw database sentence ("conversation already has a nonterminal
 * task"), which names an index and gives the operator no action; and nothing was logged, so the
 * refusal appeared in the production request log as a bare `429` with no way to tell a busy
 * conversation from any other error that maps to the same status.
 */

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  createAgentTurn: vi.fn(),
  dispatchAgentTask: vi.fn(),
  getRun: vi.fn(),
  createUIMessageStreamResponse: vi.fn(() => new Response('stream')),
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
vi.mock('@/lib/agent/durable/task-store', () => ({ createAgentTurn: mocks.createAgentTurn }))
vi.mock('@/lib/agent/durable/dispatcher', () => ({ dispatchAgentTask: mocks.dispatchAgentTask }))
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))
vi.mock('@ai-sdk/workflow', () => ({
  createModelCallToUIChunkTransform: vi.fn(() => new TransformStream()),
}))
vi.mock('ai', () => ({ createUIMessageStreamResponse: mocks.createUIMessageStreamResponse }))

import { POST } from '@/app/api/agent/[workspaceId]/chat/route'
import { AGENT_BUSY_CODE } from '@/lib/agent/client/chat-send-errors'

const WS = '11111111-1111-4111-8111-111111111111'
const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CONVERSATION = '33333333-3333-4333-8333-333333333333'

/** Verbatim from `create_agent_turn` (20260722090000_agent_workflow_production.sql). */
const DB_REFUSAL = 'create agent turn: conversation already has a nonterminal task'

const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

function req() {
  return new NextRequest(`http://localhost/api/agent/${WS}/chat`, {
    method: 'POST',
    body: JSON.stringify({ message: 'hello', conversation_id: CONVERSATION }),
    headers: { 'content-type': 'application/json' },
  })
}

let errorLog: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  const conversationQuery = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn(async () => ({ data: { archived_at: null }, error: null })),
  }
  conversationQuery.select.mockReturnValue(conversationQuery)
  conversationQuery.eq.mockReturnValue(conversationQuery)
  mocks.resolveWorkspaceActor.mockResolvedValue({
    ok: true,
    workspace: { id: WS, created_by: STAFF, onboarding_status: 'onboarded' },
    client: { from: vi.fn(() => conversationQuery) },
    workspaceId: WS,
    actorUserId: STAFF,
    via: 'owner',
  } as never)
})

afterEach(() => {
  errorLog.mockRestore()
})

describe('agent chat — a send refused because the conversation is busy', () => {
  it('answers 429 with a stable code the client can act on', async () => {
    mocks.createAgentTurn.mockRejectedValue(new Error(DB_REFUSAL))

    const res = await POST(req(), PARAMS)
    const body = await res.json() as { error: string; code?: string }

    expect(res.status).toBe(429)
    expect(body.code).toBe(AGENT_BUSY_CODE)
    expect(mocks.dispatchAgentTask).not.toHaveBeenCalled()
  })

  it('does not hand the operator the database sentence', async () => {
    mocks.createAgentTurn.mockRejectedValue(new Error(DB_REFUSAL))

    const body = await (await POST(req(), PARAMS)).json() as { error: string }

    // "nonterminal" names an index; it is not a thing anyone can do something about.
    expect(body.error).not.toMatch(/nonterminal|create agent turn/i)
    expect(body.error).toMatch(/still finishing the previous message/i)
  })

  it('logs the real reason, so a production refusal is not a bare status code', async () => {
    mocks.createAgentTurn.mockRejectedValue(new Error(DB_REFUSAL))

    await POST(req(), PARAMS)

    expect(errorLog).toHaveBeenCalledWith('[agent-chat] send failed', expect.objectContaining({
      workspaceId: WS,
      conversationId: CONVERSATION,
      status: 429,
      reason: DB_REFUSAL,
    }))
  })

  it('leaves every other failure reporting its own message', async () => {
    // The busy branch must not swallow unrelated errors into one wrong sentence.
    mocks.createAgentTurn.mockRejectedValue(new Error('workspace not found'))

    const res = await POST(req(), PARAMS)
    const body = await res.json() as { error: string; code?: string }

    expect(res.status).toBe(404)
    expect(body.error).toBe('workspace not found')
    expect(body.code).toBeUndefined()
  })
})
