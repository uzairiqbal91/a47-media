/**
 * U4 (plan 2026-07-22-004, R11/R12) — the chat route's attachment contract: the workspace guard
 * runs AFTER authorization, a sibling-workspace or foreign path 400s the whole send before any
 * task exists, the per-turn cap holds, and an attachment-only send is legal.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const runAgentLoopMock = vi.fn(async (..._a: unknown[]) => {})
vi.mock('@/lib/agent/agent-loop', () => ({
  runAgentLoop: (...a: unknown[]) => runAgentLoopMock(...a),
}))

const getUserMock = vi.fn()
let serviceClient: Record<string, unknown>
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
  createServiceClient: async () => serviceClient,
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const SIBLING = '22222222-2222-2222-2222-222222222222'
const USER = 'user-1'
const BUCKET = 'agent-chat-attachments'

/** `archived_at` the conversation read should report (ENG-119). Null = active. */
let convArchivedAt: string | null = null

function makeServiceClient() {
  const insertedTasks: Array<Record<string, unknown>> = []
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  b.select = (_cols?: string, opts?: { count?: string; head?: boolean }) => {
    b._countHead = Boolean(opts?.head)
    return b
  }
  b.eq = () => b
  b.in = () => b
  b.is = () => b
  b.order = () => b
  b.limit = () => b
  b.single = async () => {
    if (table === 'agent_conversations') {
      return { data: { id: 'conv-1', started_by: USER, archived_at: convArchivedAt }, error: null }
    }
    if (table === 'agent_tasks') return { data: { id: 'task-1' }, error: null }
    return { data: null, error: null }
  }
  // count query: .select('*', {count:'exact', head:true}) then terminal is the chain itself
  Object.defineProperty(b, 'count', { get: () => 0 })
  b.then = undefined
  b.insert = (row: Record<string, unknown>) => {
    if (table === 'agent_tasks') insertedTasks.push(row)
    return {
      select: () => ({ single: async () => ({ data: { id: table === 'agent_tasks' ? 'task-1' : 'conv-1' }, error: null }) }),
    }
  }
  return { client: b, insertedTasks }
}

let insertedTasks: Array<Record<string, unknown>>

function req(body: unknown) {
  return {
    json: async () => body,
  } as never
}

const params = Promise.resolve({ workspaceId: WS })

beforeEach(() => {
  vi.clearAllMocks()
  convArchivedAt = null
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
  const sc = makeServiceClient()
  serviceClient = sc.client
  insertedTasks = sc.insertedTasks
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client: serviceClient,
    actorUserId: USER,
    workspaceId: WS,
    via: 'owner',
  } as never)
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
})

describe('POST chat — attachment guard (KTD3: AFTER authorization)', () => {
  it('a SIBLING-workspace attachment 400s the whole send; no task, no loop', async () => {
    const res = await POST(
      req({ message: 'make it like this', attachments: [{ path: `${BUCKET}/${SIBLING}/stolen.png` }] }),
      { params },
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/re-attach/)
    expect(insertedTasks).toHaveLength(0)
    expect(runAgentLoopMock).not.toHaveBeenCalled()
  })

  it('a foreign (non-own-storage) attachment path 400s', async () => {
    const res = await POST(
      req({ message: 'use this', attachments: [{ path: 'ai-generated-images/someone/x.png' }] }),
      { params },
    )
    expect(res.status).toBe(400)
    expect(runAgentLoopMock).not.toHaveBeenCalled()
  })

  it('over the per-turn cap (5) → 400 before any validation work', async () => {
    const res = await POST(
      req({
        message: 'x',
        attachments: [1, 2, 3, 4, 5].map((n) => ({ path: `${BUCKET}/${WS}/a${n}.png` })),
      }),
      { params },
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/Too many attachments/)
  })

  it('an attachment-ONLY send (empty message) is legal and reaches the loop', async () => {
    const res = await POST(
      req({ message: '', attachments: [{ path: `${BUCKET}/${WS}/att-1.png`, name: 'look.png' }] }),
      { params },
    )
    expect(res.status).toBe(200)
    expect(runAgentLoopMock).toHaveBeenCalledTimes(1)
    const input = runAgentLoopMock.mock.calls[0][0] as unknown as { attachments?: Array<{ path: string; name?: string }> }
    expect(input.attachments).toEqual([{ path: `${BUCKET}/${WS}/att-1.png`, name: 'look.png' }])
    // …and the task audit row carries them too.
    expect(insertedTasks[0]?.input).toMatchObject({
      attachments: [{ path: `${BUCKET}/${WS}/att-1.png`, name: 'look.png' }],
    })
  })

  it('empty message AND no attachments → still 400 (message required)', async () => {
    const res = await POST(req({ message: '   ' }), { params })
    expect(res.status).toBe(400)
    expect(runAgentLoopMock).not.toHaveBeenCalled()
  })

  it('a plain message without attachments passes NO attachments to the loop', async () => {
    const res = await POST(req({ message: 'hello agent' }), { params })
    expect(res.status).toBe(200)
    const input = runAgentLoopMock.mock.calls[0][0] as unknown as { attachments?: unknown }
    expect(input.attachments).toBeUndefined()
  })
})

describe('POST chat — an archived conversation is read-only (ENG-119)', () => {
  it('409s a send into an archived chat, and starts no task or loop', async () => {
    // Archive hides a chat from the active list, so a reply posted into it would be invisible to
    // everyone including its author — and posting does NOT auto-restore. 409 not 403: it is a state
    // conflict, and the same actor may post the moment the chat is restored. The composer also closes
    // client-side, but that is only an affordance; this is the enforcement.
    convArchivedAt = '2026-07-25T02:00:00Z'

    const res = await POST(
      req({ message: 'still here?', conversation_id: 'conv-1' }),
      { params } as never,
    )

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'This chat is archived — restore it to reply.' })
    expect(insertedTasks).toHaveLength(0)
    expect(runAgentLoopMock).not.toHaveBeenCalled()
  })

  it('an ACTIVE conversation is unaffected', async () => {
    const res = await POST(
      req({ message: 'hello', conversation_id: 'conv-1' }),
      { params } as never,
    )

    expect(res.status).not.toBe(409)
    expect(runAgentLoopMock).toHaveBeenCalled()
  })
})
