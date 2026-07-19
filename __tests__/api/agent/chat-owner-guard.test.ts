/**
 * U9 — the staff post-guardrail (R13) + conversation-owner stamping (R12) in the chat route.
 *
 * A STAFF actor (via:'staff') may only post into a conversation they started; posting into a
 * conversation started by anyone else (the client or another staffer) is 403'd before any task is
 * created. The workspace owner (via:'owner') is unaffected on their own conversations, and a legacy
 * NULL-owner thread is treated as open (bounded fail-open). A NEW conversation is stamped
 * started_by = the sender. We mock only the DB/loop; this proves the wiring.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/agent/agent-loop', () => ({ runAgentLoop: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>(
    '@/lib/workspace/resolve-workspace-actor',
  )
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { POST } from '@/app/api/agent/[workspaceId]/chat/route'

const WS = '11111111-1111-1111-1111-111111111111'
const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const OTHER = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const getUser = vi.fn()

function req(body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/agent/${WS}/chat`, {
    method: 'POST',
    body: JSON.stringify({ message: 'hello', ...body }),
    headers: { 'content-type': 'application/json' },
  })
}
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

/** A chainable service client: agent_tasks count → 0; agent_conversations select → `conversation`;
 *  inserts capture their row + return an id. */
function makeServiceClient(cfg: {
  conversation?: { id: string; started_by: string | null } | null
  onConvInsert?: (row: Record<string, unknown>) => void
  onTaskInsert?: (row: Record<string, unknown>) => void
}) {
  const state = { table: '', op: 'select' as 'select' | 'insert' }
  const b: Record<string, unknown> = {}
  b.from = (t: string) => { state.table = t; state.op = 'select'; return b }
  b.select = () => b
  b.eq = () => b
  b.in = () => Promise.resolve({ count: 0 }) // agent_tasks concurrency check terminal
  b.insert = (row: Record<string, unknown>) => {
    state.op = 'insert'
    if (state.table === 'agent_conversations') cfg.onConvInsert?.(row)
    if (state.table === 'agent_tasks') cfg.onTaskInsert?.(row)
    return b
  }
  b.single = () => {
    if (state.table === 'agent_conversations' && state.op === 'select') {
      return Promise.resolve({ data: cfg.conversation ?? null, error: cfg.conversation ? null : { message: 'nf' } })
    }
    if (state.table === 'agent_conversations' && state.op === 'insert') {
      return Promise.resolve({ data: { id: 'new-conv' }, error: null })
    }
    if (state.table === 'agent_tasks' && state.op === 'insert') {
      return Promise.resolve({ data: { id: 'task-1' }, error: null })
    }
    return Promise.resolve({ data: null, error: null })
  }
  return b
}

function mockActor(via: 'owner' | 'staff') {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WS, created_by: via === 'owner' ? STAFF : OTHER, onboarding_status: 'onboarded' },
    client: {} as never,
    workspaceId: WS,
    actorUserId: STAFF,
    via,
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
})

describe('agent chat — staff post-guardrail (R13)', () => {
  it('403s a staffer posting into a conversation the CLIENT started', async () => {
    mockActor('staff')
    const onTaskInsert = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(
      makeServiceClient({ conversation: { id: 'c1', started_by: OTHER }, onTaskInsert }) as never,
    )
    const res = await POST(req({ conversation_id: 'c1' }), PARAMS)
    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/start a new chat/i)
    expect(onTaskInsert).not.toHaveBeenCalled() // rejected before any task/charge
  })

  it('403s a staffer posting into ANOTHER staffer’s conversation', async () => {
    mockActor('staff')
    const onTaskInsert = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(
      makeServiceClient({ conversation: { id: 'c2', started_by: 'cccccccc-cccc-cccc-cccc-cccccccccccc' }, onTaskInsert }) as never,
    )
    const res = await POST(req({ conversation_id: 'c2' }), PARAMS)
    expect(res.status).toBe(403)
    expect(onTaskInsert).not.toHaveBeenCalled()
  })

  it('lets a staffer continue a conversation they STARTED (→ task created, 200)', async () => {
    mockActor('staff')
    const onTaskInsert = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(
      makeServiceClient({ conversation: { id: 'c3', started_by: STAFF }, onTaskInsert }) as never,
    )
    const res = await POST(req({ conversation_id: 'c3' }), PARAMS)
    expect(res.status).toBe(200)
    expect(onTaskInsert).toHaveBeenCalledTimes(1)
  })

  it('does NOT block a legacy NULL-owner conversation (bounded fail-open)', async () => {
    mockActor('staff')
    const onTaskInsert = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(
      makeServiceClient({ conversation: { id: 'c4', started_by: null }, onTaskInsert }) as never,
    )
    const res = await POST(req({ conversation_id: 'c4' }), PARAMS)
    expect(res.status).toBe(200)
    expect(onTaskInsert).toHaveBeenCalledTimes(1)
  })

  it('lets the workspace OWNER post into any conversation in their workspace', async () => {
    mockActor('owner')
    const onTaskInsert = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(
      makeServiceClient({ conversation: { id: 'c5', started_by: OTHER }, onTaskInsert }) as never,
    )
    const res = await POST(req({ conversation_id: 'c5' }), PARAMS)
    expect(res.status).toBe(200)
    expect(onTaskInsert).toHaveBeenCalledTimes(1)
  })

  it('stamps started_by = the sender on a NEW conversation (R12)', async () => {
    mockActor('staff')
    const onConvInsert = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(
      makeServiceClient({ onConvInsert }) as never, // no conversation_id → create branch
    )
    const res = await POST(req({}), PARAMS)
    expect(res.status).toBe(200)
    expect(onConvInsert).toHaveBeenCalledTimes(1)
    expect(onConvInsert.mock.calls[0][0]).toMatchObject({ workspace_id: WS, started_by: STAFF })
  })
})
