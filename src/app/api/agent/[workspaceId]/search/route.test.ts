/**
 * ENG-120 (plan 2026-07-25-002, U10) — the chat-search route.
 *
 * Three assertions here exist to catch specific, plausible regressions:
 *   - the RPC receives the RESOLVED workspace id, never the raw route param (KTD6 — the function is
 *     service_role-only precisely because the id is a parameter, so the route is the tenancy boundary);
 *   - archived conversations ARE returned and flagged (R21) — this is the exact inverse of the
 *     conversations list route's `archived_at IS NULL` filter, and a copy-paste of that filter into
 *     the search path is the most likely way to silently break it;
 *   - a blank query is 200-with-nothing, not 400 (R25) and not "everything".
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

const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '99999999-9999-9999-9999-999999999999'
const CONV = '22222222-2222-2222-2222-222222222222'
const USER = 'user-1'

type Hit = Record<string, unknown>

function makeClient(hits: Hit[], publishers: Array<Record<string, unknown>> = []) {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = []
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args })
      return { data: hits, error: null }
    },
    from: () => ({
      select: () => ({ in: async () => ({ data: publishers, error: null }) }),
    }),
  }
  return { client, rpcCalls }
}

function hit(over: Hit = {}): Hit {
  return {
    conversation_id: CONV,
    title: 'Q3 campaign',
    message_id: 'msg-1',
    snippet: 'we should run the <mark>carousel</mark> next week',
    sender_id: 'pub-1',
    created_at: '2026-07-25T00:00:00Z',
    archived: false,
    rank: 0.9,
    ...over,
  }
}

const params = Promise.resolve({ workspaceId: WS })
const request = (qs: string) => ({ url: `http://t/api/agent/${WS}/search${qs}` }) as unknown as NextRequest

/** Authorize as a resolved actor whose VERIFIED workspace id is `WS`. */
function authorize(client: unknown) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true, client, workspaceId: WS, actorUserId: USER, via: 'owner',
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
})

describe('search route — auth ladder', () => {
  it('401s unauthenticated', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })
    expect((await GET(request('?q=hello'), { params })).status).toBe(401)
  })

  it('403s an unauthorized actor, without ever reaching the RPC', async () => {
    const { client, rpcCalls } = makeClient([hit()])
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const res = await GET(request('?q=hello'), { params })
    expect(res.status).toBe(403)
    expect(rpcCalls).toHaveLength(0)
    void client
  })
})

describe('search route — empty and no-match queries (R25)', () => {
  it.each(['', '?q=', '?q=%20%20'])('returns 200 with an empty array for %s', async (qs) => {
    const { client, rpcCalls } = makeClient([hit()])
    authorize(client)
    const res = await GET(request(qs), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ results: [], query: '' })
    // Nothing was asked of the database — an empty box must not become "the whole history".
    expect(rpcCalls).toHaveLength(0)
  })

  it('a no-match query is 200 with an empty array, not an error', async () => {
    const { client } = makeClient([])
    authorize(client)
    const res = await GET(request('?q=zzzznothing'), { params })
    expect(res.status).toBe(200)
    expect((await res.json()).results).toEqual([])
  })
})

describe('search route — results (R22/R24)', () => {
  it('returns conversation id, message id, snippet, sender name, timestamp and archived', async () => {
    const { client } = makeClient([hit()], [{ id: 'pub-1', display_name: 'Andre T', name: null }])
    authorize(client)

    const body = await (await GET(request('?q=carousel'), { params })).json()

    expect(body.results).toHaveLength(1)
    expect(body.results[0]).toMatchObject({
      conversationId: CONV,
      title: 'Q3 campaign',
      messageId: 'msg-1',
      senderName: 'Andre T',
      createdAt: '2026-07-25T00:00:00Z',
      archived: false,
    })
    // The snippet reaches the client as PLAIN TEXT plus structured segments — never as HTML, because
    // ts_headline does not escape the user-authored message around its sentinels.
    expect(body.results[0].snippet).toBe('we should run the carousel next week')
    expect(body.results[0].snippetSegments).toEqual([
      { text: 'we should run the ', match: false },
      { text: 'carousel', match: true },
      { text: ' next week', match: false },
    ])
  })

  it('R21/R24 — ARCHIVED conversations are included and flagged', async () => {
    const { client } = makeClient([hit({ archived: true })])
    authorize(client)

    const body = await (await GET(request('?q=carousel'), { params })).json()

    expect(body.results).toHaveLength(1)
    expect(body.results[0].archived).toBe(true)
  })

  it('KTD8 — a title-only match returns a null messageId and a null sender', async () => {
    const { client } = makeClient([
      hit({ message_id: null, sender_id: null, snippet: '<mark>Q3</mark> campaign' }),
    ])
    authorize(client)

    const body = await (await GET(request('?q=Q3'), { params })).json()

    expect(body.results[0].messageId).toBeNull()
    expect(body.results[0].senderName).toBeNull()
    expect(body.results[0].snippet).toBe('Q3 campaign')
  })

  it('an agent turn (no sender_id) carries a null sender name', async () => {
    const { client } = makeClient([hit({ sender_id: null })])
    authorize(client)
    const body = await (await GET(request('?q=carousel'), { params })).json()
    expect(body.results[0].senderName).toBeNull()
  })
})

describe('search route — tenancy (KTD6, R25)', () => {
  it('passes the RESOLVED workspace id to the RPC, never the raw route param', async () => {
    const { client, rpcCalls } = makeClient([hit()])
    authorize(client)

    // A crafted request for a workspace the actor does NOT have — the resolver already rejected it,
    // so what matters is that a resolved actor's own verified id is what reaches the function.
    await GET(
      { url: `http://t/api/agent/${OTHER_WS}/search?q=carousel` } as unknown as NextRequest,
      { params: Promise.resolve({ workspaceId: OTHER_WS }) },
    )

    expect(rpcCalls[0].fn).toBe('search_workspace_chats')
    expect(rpcCalls[0].args.p_workspace_id).toBe(WS)
    expect(rpcCalls[0].args.p_workspace_id).not.toBe(OTHER_WS)
  })

  it('trims the query and clamps the limit before it reaches the RPC', async () => {
    const { client, rpcCalls } = makeClient([])
    authorize(client)

    await GET(request('?q=%20carousel%20&limit=5000'), { params })

    expect(rpcCalls[0].args.p_query).toBe('carousel')
    expect(rpcCalls[0].args.p_limit).toBe(200)
  })

  it('defaults the limit to 50 when absent or unparseable', async () => {
    const { client, rpcCalls } = makeClient([])
    authorize(client)
    await GET(request('?q=carousel'), { params })
    await GET(request('?q=carousel&limit=abc'), { params })
    expect(rpcCalls[0].args.p_limit).toBe(50)
    expect(rpcCalls[1].args.p_limit).toBe(50)
  })
})
