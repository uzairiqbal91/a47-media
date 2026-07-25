/**
 * ENG-119 (plan 2026-07-25-002, U7) — the conversations list splits into active vs archived.
 *
 * Two things here are easy to get subtly wrong and are pinned explicitly:
 *   - the default list must FILTER archived rows out, and `?archived=1` must invert that filter AND
 *     the ordering (by `archived_at`, not `created_at`);
 *   - an archived row whose archiver's publisher account was DELETED (`archived_by` NULL,
 *     `archived_at` set — the KTD4 case the one-directional CHECK exists to permit) must still read
 *     as archived, with a null archiver. Treating "no archiver" as "not archived" would resurrect
 *     retired chats into the active list.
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
const OWNER = 'owner-1'

type Row = Record<string, unknown>

/** Records the filters/order the route applied to `agent_conversations`, and serves canned rows. */
function makeClient(conversations: Row[], publishers: Row[] = []) {
  const applied = { is: {} as Record<string, unknown>, not: [] as string[], order: [] as string[] }
  let table = ''
  const b: Record<string, unknown> = {}
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.eq = () => b
  b.is = (col: string, val: unknown) => { if (table === 'agent_conversations') applied.is[col] = val; return b }
  b.not = (col: string, op: string, val: unknown) => {
    if (table === 'agent_conversations') applied.not.push(`${col} ${op} ${val}`)
    return b
  }
  b.order = (col: string, o?: { ascending?: boolean }) => {
    if (table === 'agent_conversations') applied.order.push(`${col} ${o?.ascending ? 'asc' : 'desc'}`)
    // The untitled-fallback query on agent_messages awaits the .order() chain directly.
    return table === 'agent_messages' ? Promise.resolve({ data: [], error: null }) : b
  }
  b.limit = async () => ({ data: conversations, error: null })
  b.in = async () => ({ data: publishers, error: null })
  return { client: b, applied }
}

function request(qs = '') {
  return { url: `http://t/api/agent/${WS}/conversations${qs}` } as unknown as NextRequest
}
const params = Promise.resolve({ workspaceId: WS })

function conv(over: Row = {}): Row {
  return {
    id: 'conv-1',
    title: 'Q3 campaign',
    created_at: '2026-07-25T00:00:00Z',
    started_by: OWNER,
    archived_at: null,
    archived_by: null,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: OWNER } } })
})

describe('conversations list — active vs archived (R14)', () => {
  it('the default list filters archived rows out and orders by created_at DESC', async () => {
    const { client, applied } = makeClient([conv()])
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, via: 'owner' } as never)

    const res = await GET(request(), { params })

    expect(res.status).toBe(200)
    expect(applied.is).toEqual({ archived_at: null })
    expect(applied.not).toEqual([])
    expect(applied.order).toEqual(['created_at desc'])
  })

  it('?archived=1 INVERTS the filter and orders by archived_at DESC', async () => {
    const { client, applied } = makeClient([
      conv({ archived_at: '2026-07-25T02:00:00Z', archived_by: 'staff-2' }),
    ])
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, via: 'owner' } as never)

    await GET(request('?archived=1'), { params })

    expect(applied.not).toEqual(['archived_at is null'])
    expect(applied.is).toEqual({})
    expect(applied.order).toEqual(['archived_at desc'])
  })

  it('resolves the archiver’s name from the SAME batched publishers lookup as the owner', async () => {
    const { client } = makeClient(
      [conv({ archived_at: '2026-07-25T02:00:00Z', archived_by: 'staff-2' })],
      [
        { id: OWNER, display_name: 'Andre T', name: null },
        { id: 'staff-2', display_name: null, name: 'Bob B' },
      ],
    )
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, via: 'owner' } as never)

    const body = await (await GET(request('?archived=1'), { params })).json()

    expect(body.conversations[0].owner).toEqual({ id: OWNER, name: 'Andre T' })
    expect(body.conversations[0].archivedBy).toEqual({ id: 'staff-2', name: 'Bob B' })
    expect(body.conversations[0].archived_at).toBe('2026-07-25T02:00:00Z')
  })

  it('KTD4 — a row whose archiver was DELETED still reads as archived, with a null archiver', async () => {
    const { client } = makeClient([
      // archived_at set, archived_by nulled by the FK's ON DELETE SET NULL.
      conv({ archived_at: '2026-07-25T02:00:00Z', archived_by: null, started_by: null }),
    ])
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, via: 'owner' } as never)

    const body = await (await GET(request('?archived=1'), { params })).json()

    expect(body.conversations[0].archived_at).toBe('2026-07-25T02:00:00Z')
    expect(body.conversations[0].archivedBy).toBeNull()
  })

  it('an active row reports archived_at null and archivedBy null', async () => {
    const { client } = makeClient([conv()])
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, via: 'owner' } as never)

    const body = await (await GET(request(), { params })).json()

    expect(body.conversations[0].archived_at).toBeNull()
    expect(body.conversations[0].archivedBy).toBeNull()
  })

  it('401s unauthenticated and 403s an unauthorized actor', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })
    expect((await GET(request(), { params })).status).toBe(401)

    getUserMock.mockResolvedValue({ data: { user: { id: OWNER } } })
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    expect((await GET(request(), { params })).status).toBe(403)
  })
})
