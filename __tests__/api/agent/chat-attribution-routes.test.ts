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
    expect(user.isOwn).toBe(true)
    expect(user.fromAutomation).toBe(false)
    expect(agent.senderName).toBeNull()
    expect(agent.isOwn).toBe(false)
    // sender_id / task_id (raw uuids) are not leaked to the client.
    expect(user).not.toHaveProperty('sender_id')
    expect(user).not.toHaveProperty('task_id')
  })

  it('does not mark an owner-sender automation turn as the viewer', async () => {
    const taskId = '22222222-2222-2222-2222-222222222222'
    const client = makeClient({ id: 'c1' }, (table) => {
      if (table === 'agent_messages') {
        return [
          {
            id: 'm-auto',
            role: 'user',
            message_type: 'text',
            content: 'Nightly brief',
            metadata: {},
            created_at: 't1',
            sender_id: STAFF,
            task_id: taskId,
          },
        ]
      }
      if (table === 'publishers') return [{ id: STAFF, display_name: 'Alice Staff', name: null }]
      if (table === 'agent_tasks') return [{ id: taskId, trigger_type: 'automation' }]
      return []
    })
    mockActor('staff', client)
    const res = await getMessages(new NextRequest('http://localhost/x'), {
      params: Promise.resolve({ workspaceId: WS, conversationId: 'c1' }),
    })
    expect(res.status).toBe(200)
    const { messages } = await res.json()
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      id: 'm-auto',
      senderName: 'Alice Staff',
      isOwn: false,
      fromAutomation: true,
    })
    expect(messages[0]).not.toHaveProperty('sender_id')
    expect(messages[0]).not.toHaveProperty('task_id')
  })

  it('treats cron the same as automation and leaves a chat task as the viewer', async () => {
    const cronId = '33333333-3333-3333-3333-333333333333'
    const chatId = '44444444-4444-4444-4444-444444444444'
    const client = makeClient({ id: 'c1' }, (table) => {
      if (table === 'agent_messages') {
        return [
          {
            id: 'm-cron',
            role: 'user',
            message_type: 'text',
            content: 'Cron brief',
            metadata: {},
            created_at: 't1',
            sender_id: STAFF,
            task_id: cronId,
          },
          {
            id: 'm-chat',
            role: 'user',
            message_type: 'text',
            content: 'hi',
            metadata: {},
            created_at: 't2',
            sender_id: STAFF,
            task_id: chatId,
          },
        ]
      }
      if (table === 'publishers') return [{ id: STAFF, display_name: 'Alice Staff', name: null }]
      if (table === 'agent_tasks') {
        return [
          { id: cronId, trigger_type: 'cron' },
          { id: chatId, trigger_type: 'chat' },
        ]
      }
      return []
    })
    mockActor('staff', client)
    const res = await getMessages(new NextRequest('http://localhost/x'), {
      params: Promise.resolve({ workspaceId: WS, conversationId: 'c1' }),
    })
    const { messages } = await res.json()
    const cron = messages.find((m: { id: string }) => m.id === 'm-cron')
    const chat = messages.find((m: { id: string }) => m.id === 'm-chat')
    expect(cron).toMatchObject({ isOwn: false, fromAutomation: true })
    expect(chat).toMatchObject({ isOwn: true, fromAutomation: false })
  })
})

describe('messages route — ENG-1936 video stills gallery', () => {
  it('signs a gallery\'s stills only on agent rows, only under this workspace, in the stills bucket', async () => {
    const OTHER = '99999999-9999-9999-9999-999999999999'
    const own = `chat-stills/${WS}/abcdef0123456789/still-90.jpg`
    const foreign = `chat-stills/${OTHER}/abcdef0123456789/still-91.jpg`
    const userOwn = `chat-stills/${WS}/abcdef0123456789/still-92.jpg`
    const client = makeClient({ id: 'c1' }, (table) => (table === 'agent_messages'
      ? [
          { id: 'g1', role: 'agent', message_type: 'text', content: '2 stills from the video', metadata: { videoStills: [{ path: own, at: 90 }, { path: foreign, at: 91 }] }, created_at: 't1', sender_id: null },
          { id: 'u1', role: 'user', message_type: 'text', content: 'hi', metadata: { videoStills: [{ path: userOwn, at: 92 }] }, created_at: 't2', sender_id: STAFF },
        ]
      : []))
    const signedFrom: string[] = []
    const asked: string[][] = []
    ;(client as Record<string, unknown>).storage = {
      from: (bucket: string) => ({
        createSignedUrls: async (paths: string[]) => {
          signedFrom.push(bucket)
          asked.push(paths)
          return { data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}` })), error: null }
        },
      }),
    }
    mockActor('staff', client)
    const res = await getMessages(new NextRequest('http://localhost/x'), { params: Promise.resolve({ workspaceId: WS, conversationId: 'c1' }) })
    const { messages } = await res.json()
    const gallery = messages.find((m: { id: string }) => m.id === 'g1').metadata.videoStills
    expect(gallery[0].url).toBe(`https://signed/${own}`)
    expect(gallery[1].url).toBeUndefined()
    expect(messages.find((m: { id: string }) => m.id === 'u1').metadata.videoStills[0].url).toBeUndefined()
    expect(signedFrom).toEqual(['A47'])
    expect(asked).toEqual([[own]])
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
