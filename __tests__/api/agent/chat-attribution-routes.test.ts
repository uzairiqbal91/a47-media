/**
 * U11 — the conversations + messages list routes expose attribution the UI needs:
 *  · messages: each human ('user') message carries `senderName`; agent/tool messages carry null.
 *  · conversations: each carries `owner: {id,name}` and `canReply` (false for a staff viewer on the
 *    client's/another's thread, true on their own — the composer gate, R13).
 * We mock resolveWorkspaceActor's service client + the auth user; this proves the shaping/wiring.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>(
    '@/lib/workspace/resolve-workspace-actor',
  )
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { GET as getMessages } from '@/app/api/agent/[workspaceId]/conversations/[conversationId]/messages/route'
import { GET as getConversations } from '@/app/api/agent/[workspaceId]/conversations/route'

const WS = '11111111-1111-1111-1111-111111111111'
const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const CLIENT = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const getUser = vi.fn()

/** A thenable chainable client: `.single()` resolves `singleData`; awaiting the chain resolves the
 *  list for the current table (routed via `listFor`). */
function makeClient(singleData: unknown, listFor: (table: string) => unknown[]) {
  let table = ''
  const b: Record<string, unknown> = {}
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.eq = () => b
  b.in = () => b
  // ENG-119: the conversations route now filters on `archived_at` (`.is(...)` for the active list,
  // `.not(...)` for `?archived=1`). Both are pass-through here — the split's own behavior is pinned
  // in src/app/api/agent/[workspaceId]/conversations/route.test.ts.
  b.is = () => b
  b.not = () => b
  b.order = () => b
  b.limit = () => b
  b.single = () => Promise.resolve({ data: singleData, error: singleData ? null : { message: 'nf' } })
  b.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve({ data: listFor(table), error: null }).then(resolve, reject)
  return b
}

function mockActor(via: 'owner' | 'staff', client: unknown) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WS, created_by: via === 'owner' ? STAFF : CLIENT },
    client,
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

describe('messages route — senderName (U11, R11)', () => {
  it('labels a user message with its sender and leaves agent messages unlabelled', async () => {
    const client = makeClient({ id: 'c1' }, (table) => {
      if (table === 'agent_messages') {
        return [
          { id: 'm1', role: 'user', message_type: 'text', content: 'hi', metadata: {}, created_at: 't1', sender_id: STAFF },
          { id: 'm2', role: 'agent', message_type: 'text', content: 'yo', metadata: {}, created_at: 't2', sender_id: null },
        ]
      }
      if (table === 'publishers') return [{ id: STAFF, display_name: 'Alice Staff', name: null }]
      return []
    })
    mockActor('staff', client)
    const res = await getMessages(new NextRequest('http://localhost/x'), {
      params: Promise.resolve({ workspaceId: WS, conversationId: 'c1' }),
    })
    expect(res.status).toBe(200)
    const { messages } = await res.json()
    const user = messages.find((m: { id: string }) => m.id === 'm1')
    const agent = messages.find((m: { id: string }) => m.id === 'm2')
    expect(user.senderName).toBe('Alice Staff')
    expect(agent.senderName).toBeNull()
    // sender_id (the raw uuid) is not leaked to the client.
    expect(user).not.toHaveProperty('sender_id')
  })
})

describe('conversations route — owner + canReply (U11, R12/R13)', () => {
  const owners = [
    { id: CLIENT, display_name: 'Berita KS', name: null },
    { id: STAFF, display_name: 'Alice Staff', name: null },
  ]

  it('staff viewer: canReply=false on the client’s thread, true on their own', async () => {
    const client = makeClient(null, (table) => {
      if (table === 'agent_conversations') {
        return [
          { id: 'c-client', title: 'Client thread', created_at: 't1', started_by: CLIENT },
          { id: 'c-mine', title: 'My thread', created_at: 't2', started_by: STAFF },
        ]
      }
      if (table === 'publishers') return owners
      return []
    })
    mockActor('staff', client)
    const res = await getConversations(new NextRequest('http://localhost/x'), {
      params: Promise.resolve({ workspaceId: WS }),
    })
    expect(res.status).toBe(200)
    const { conversations } = await res.json()
    const clientThread = conversations.find((c: { id: string }) => c.id === 'c-client')
    const mine = conversations.find((c: { id: string }) => c.id === 'c-mine')
    expect(clientThread.owner).toMatchObject({ id: CLIENT, name: 'Berita KS' })
    expect(clientThread.canReply).toBe(false)
    expect(mine.owner).toMatchObject({ id: STAFF, name: 'Alice Staff' })
    expect(mine.canReply).toBe(true)
  })

  it('a legacy NULL-owner thread is open (canReply true, owner null)', async () => {
    const client = makeClient(null, (table) => {
      if (table === 'agent_conversations') return [{ id: 'c-legacy', title: 'Old', created_at: 't', started_by: null }]
      return []
    })
    mockActor('staff', client)
    const res = await getConversations(new NextRequest('http://localhost/x'), {
      params: Promise.resolve({ workspaceId: WS }),
    })
    const { conversations } = await res.json()
    expect(conversations[0].owner).toBeNull()
    expect(conversations[0].canReply).toBe(true)
  })
})
