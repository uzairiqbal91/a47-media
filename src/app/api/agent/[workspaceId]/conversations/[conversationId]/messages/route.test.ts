/**
 * U4 (plan 2026-07-22-004) — the messages route signs chat-attachment previews, but RE-VALIDATES
 * each persisted `metadata.attachments[].path` against THIS workspace first. Message metadata is
 * client-influenced, so a forged sibling-workspace path must NEVER be signed with the service
 * client (an IDOR into another tenant's private object). This is the route-wiring test for that
 * guard — the guard's own rejection logic is covered in workspace-references.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { GET } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'

const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '22222222-2222-2222-2222-222222222222'
const USER = 'user-1'

function makeClient(messages: Array<Record<string, unknown>>) {
  const signedCalls: Array<{ bucket: string; paths: string[] }> = []
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.eq = () => b
  b.order = () => b
  b.single = async () =>
    table === 'agent_conversations' ? { data: { id: 'conv-1' }, error: null } : { data: null, error: null }
  b.limit = async () =>
    table === 'agent_messages' ? { data: messages, error: null } : { data: [], error: null }
  b.in = async () => ({ data: [], error: null })
  const client = {
    ...b,
    storage: {
      from: (bucket: string) => ({
        createSignedUrls: async (paths: string[]) => {
          signedCalls.push({ bucket, paths })
          return { data: paths.map((p) => ({ path: p, signedUrl: `signed:${bucket}/${p}` })), error: null }
        },
      }),
    },
  }
  return { client, signedCalls }
}

const params = Promise.resolve({ workspaceId: WS, conversationId: 'conv-1' })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
})

describe('messages route — attachment signing re-validates against the workspace', () => {
  it('signs an own-workspace attachment but NEVER a forged sibling-workspace path', async () => {
    const messages = [
      {
        id: 'm-1',
        role: 'user',
        message_type: 'text',
        content: 'make it like this',
        created_at: '2026-07-22T00:00:00Z',
        sender_id: null,
        metadata: {
          attachments: [
            { path: `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/mine.png`, name: 'mine' },
            { path: `${TRANSIENT_ATTACHMENT_BUCKET}/${OTHER_WS}/stolen.png`, name: 'stolen' },
          ],
        },
      },
    ]
    const { client, signedCalls } = makeClient(messages)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client } as never)

    const res = await GET({} as unknown as NextRequest, { params })
    const body = await res.json()
    const atts = body.messages[0].metadata.attachments as Array<{ path: string; url?: string }>

    // The own-workspace attachment is signed…
    expect(atts[0].url).toBe(`signed:${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/mine.png`)
    // …the forged sibling path is NOT signed (no url handed back to the browser).
    expect(atts[1].url).toBeUndefined()
    // …and the service client was only ever asked to sign the OWN path — the sibling never reached it.
    const allSignedPaths = signedCalls.flatMap((c) => c.paths)
    expect(allSignedPaths).toContain(`${WS}/mine.png`)
    expect(allSignedPaths).not.toContain(`${OTHER_WS}/stolen.png`)
  })
})
