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
import { HEADLESS_DIRECTIVE } from '@/lib/automation/agent-runner'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { TRANSIENT_ATTACHMENT_BUCKET, TRANSIENT_VIDEO_BUCKET } from '@/lib/workspace/workspace-references'

const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '22222222-2222-2222-2222-222222222222'
const USER = 'user-1'

function makeClient(messages: Array<Record<string, unknown>>, tasks: Array<Record<string, unknown>> = []) {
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
  b.in = async () => ({ data: table === 'agent_tasks' ? tasks : [], error: null })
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

describe('messages route — ENG-841 a turn’s attachments come back from its task', () => {
  const REQUEST = '44444444-4444-4444-8444-444444444444'
  const TASK = 'task-1'
  const turnRow = (id: string, metadata: Record<string, unknown> | null) => ({
    id, role: 'user', message_type: 'text', content: 'Watch this', created_at: '2026-09-26T00:00:00Z',
    sender_id: USER, task_id: TASK, metadata,
  })

  it('puts the task’s attachments on the row that turn wrote, re-validated before signing', async () => {
    const { client, signedCalls } = makeClient(
      [turnRow('m-turn', { clientRequestId: REQUEST })],
      [{
        id: TASK, trigger_type: 'chat', client_request_id: REQUEST,
        attachments: [
          { path: `${TRANSIENT_VIDEO_BUCKET}/${WS}/clip.mov`, name: 'IMG_0101.MOV' },
          { path: `${TRANSIENT_ATTACHMENT_BUCKET}/${OTHER_WS}/stolen.png` },
          { name: 'no path' },
        ],
      }],
    )
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client } as never)

    const body = await (await GET({} as unknown as NextRequest, { params })).json()
    const atts = body.messages[0].metadata.attachments as Array<{ path: string; name?: string; url?: string }>

    expect(body.messages[0].metadata.clientRequestId).toBe(REQUEST)
    expect(atts).toHaveLength(2)
    expect(atts[0]).toEqual({
      path: `${TRANSIENT_VIDEO_BUCKET}/${WS}/clip.mov`,
      name: 'IMG_0101.MOV',
      url: `signed:${TRANSIENT_VIDEO_BUCKET}/${WS}/clip.mov`,
    })
    expect(atts[1].url).toBeUndefined()
    expect(signedCalls.flatMap((c) => c.paths)).not.toContain(`${OTHER_WS}/stolen.png`)
  })

  it('leaves a row the turn did not write (a legacy duplicate, or another request) without tiles', async () => {
    const { client } = makeClient(
      [turnRow('m-legacy', { taskId: TASK }), turnRow('m-other', { clientRequestId: '55555555-5555-4555-8555-555555555555' })],
      [{
        id: TASK, trigger_type: 'chat', client_request_id: REQUEST,
        attachments: [{ path: `${TRANSIENT_VIDEO_BUCKET}/${WS}/clip.mov` }],
      }],
    )
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client } as never)

    const body = await (await GET({} as unknown as NextRequest, { params })).json()
    for (const m of body.messages) expect(m.metadata.attachments).toBeUndefined()
  })
})

describe('messages route — ENG-492 strips the automation standing order', () => {
  it('returns the client brief only and flags fromAutomation on a leaked historical row', async () => {
    const messages = [
      {
        id: 'm-auto',
        role: 'user',
        message_type: 'text',
        content: `Write a carousel about rates.\n\n${HEADLESS_DIRECTIVE}`,
        created_at: '2026-09-14T00:00:00Z',
        sender_id: USER,
        metadata: { clientRequestId: '33333333-3333-4333-8333-333333333333' },
      },
      {
        id: 'm-human',
        role: 'user',
        message_type: 'text',
        content: 'Also make the cover punchier.',
        created_at: '2026-09-14T00:01:00Z',
        sender_id: USER,
        metadata: null,
      },
    ]
    const { client } = makeClient(messages)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client } as never)

    const res = await GET({} as unknown as NextRequest, { params })
    const body = await res.json() as {
      messages: Array<{ id: string; content: string; fromAutomation: boolean }>
    }

    const leaked = body.messages.find((m) => m.id === 'm-auto')
    const typed = body.messages.find((m) => m.id === 'm-human')
    expect(leaked).toMatchObject({
      content: 'Write a carousel about rates.',
      fromAutomation: true,
    })
    expect(leaked?.content).not.toMatch(/complete_task|research_topic|no human is watching/)
    expect(typed).toMatchObject({
      content: 'Also make the cover punchier.',
      fromAutomation: false,
    })
  })
})

describe('messages route — ENG-1020 hides model-directed failure notices', () => {
  it('drops a failure notice the same turn answered, and never returns its text', async () => {
    const row = (id: string, at: string, extra: Record<string, unknown>) => ({
      id, role: 'agent', message_type: 'text', created_at: at, sender_id: null, task_id: 'task-1', metadata: {}, ...extra,
    })
    // Newest first, the order the query returns before the route flips it.
    const messages = [
      row('m-3', '2026-10-02T19:51:29Z', { content: 'The post is saved as a draft.' }),
      row('m-2', '2026-10-02T19:48:52Z', {
        content: 'Generation did not complete and nothing was saved. Do NOT tell the operator this is a backend fault.',
        metadata: { generation_failure: { tool: 'generate_full_pipeline', run_id: null } },
      }),
      row('m-1', '2026-10-02T19:48:24Z', { role: 'user', content: 'write a post' }),
    ]
    const { client } = makeClient(messages)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client } as never)

    const body = await (await GET({} as unknown as NextRequest, { params })).json()

    expect(body.messages.map((m: { id: string }) => m.id)).toEqual(['m-1', 'm-3'])
    expect(JSON.stringify(body)).not.toMatch(/nothing was saved|Do NOT/)
  })
})
