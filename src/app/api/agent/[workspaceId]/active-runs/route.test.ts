/**
 * ENG-179 — `/active-runs` answers "what work of mine is still moving?", and the graphics queue
 * broke the proxy it used to answer with.
 *
 * The 30-minute `created_at` window meant "might still be active". A retried graphic keeps its
 * original `created_at`, and a backlog drains at one render per minute, so a perfectly healthy
 * queued graphic can be hours old. Filtered out, it is invisible to the feed's poll, which then
 * never notices the picture landing and never refetches — the card sits on "Image queued" forever.
 *
 * The queue rows are also the OLDEST rows in the union, so a single `created_at desc` page would
 * have truncated exactly them. Hence two queries with separate budgets, which is what these tests
 * pin: the window still governs everything else, and neither arm can crowd out the other.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

interface Query {
  table: string
  filters: { op: string; column: string; value: unknown }[]
}

let queries: Query[] = []
/** Rows the windowed (`gte created_at`) arm returns. */
let recentRows: Record<string, unknown>[] = []
/** Rows the queue-status (`in status`) arm returns. */
let queuedRows: Record<string, unknown>[] = []
let recentError: { message: string } | null = null
let queuedError: { message: string } | null = null

const actorClient = {
  from(table: string) {
    const q: Query = { table, filters: [] }
    queries.push(q)
    const chain = (op: string) => (column: string, value?: unknown) => {
      q.filters.push({ op, column, value })
      return builder
    }
    const builder: Record<string, unknown> = {}
    Object.assign(builder, {
      select: () => builder,
      eq: chain('eq'),
      gte: chain('gte'),
      in: chain('in'),
      order: () => builder,
      // The arm is identified by which filter it used, so the two can return different rows.
      limit: () => {
        const isQueueArm = q.filters.some((f) => f.op === 'in' && f.column === 'status')
        return Promise.resolve(
          isQueueArm
            ? { data: queuedRows, error: queuedError }
            : { data: recentRows, error: recentError },
        )
      },
    })
    return builder
  },
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => ({ ok: true, client: actorClient }),
  workspaceActorErrorResponse: () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
}))

import { GET } from './route'

const params = Promise.resolve({ workspaceId: 'ws-1' })
const run = (over: Record<string, unknown>) => ({
  id: 'r1',
  status: 'generating',
  created_at: '2026-07-26T12:00:00.000Z',
  conversation_id: null,
  ...over,
})

beforeEach(() => {
  queries = []
  recentRows = []
  queuedRows = []
  recentError = null
  queuedError = null
})

describe('GET /api/agent/[workspaceId]/active-runs', () => {
  it('reports a queued graphic that is FAR outside the freshness window', async () => {
    // The windowed arm cannot see it — it is a year old.
    recentRows = []
    queuedRows = [run({ id: 'old-graphic', status: 'awaiting_image', created_at: '2025-01-01T00:00:00.000Z' })]

    const res = await GET({} as never, { params })
    const body = (await res.json()) as { runs: { id: string }[] }

    expect(res.status).toBe(200)
    expect(body.runs.map((r) => r.id)).toEqual(['old-graphic'])
  })

  it('asks BOTH questions — a window arm and a queue-status arm', async () => {
    await GET({} as never, { params })

    const windowArm = queries.find((q) => q.filters.some((f) => f.op === 'gte' && f.column === 'created_at'))
    const queueArm = queries.find((q) => q.filters.some((f) => f.op === 'in' && f.column === 'status'))
    expect(windowArm).toBeTruthy()
    expect(queueArm).toBeTruthy()
    // Both are scoped to the workspace — the queue arm must not be a cross-tenant read.
    for (const arm of [windowArm!, queueArm!]) {
      expect(arm.filters.some((f) => f.op === 'eq' && f.column === 'client_workspace_id' && f.value === 'ws-1')).toBe(true)
    }
    expect(queueArm!.filters.find((f) => f.column === 'status')!.value).toEqual(['awaiting_image', 'rendering'])
    // AGE-BLIND, asserted on the query rather than on returned rows. This double routes the two arms
    // by their filter shape and never date-filters anything, so re-adding a freshness bound to the
    // queue arm — the exact ENG-179 regression, a healthy old queued graphic going invisible — would
    // otherwise leave every test in this file green.
    expect(queueArm!.filters.some((f) => f.op === 'gte' && f.column === 'created_at')).toBe(false)
    // …and the window arm keeps its bound, so the split did not quietly widen the general case.
    expect(windowArm!.filters.some((f) => f.op === 'gte' && f.column === 'created_at')).toBe(true)
  })

  it('DEDUPES a graphic that satisfies both arms — a duplicate reads as two pieces in flight', async () => {
    const both = run({ id: 'r-dupe', status: 'awaiting_image' })
    recentRows = [both]
    queuedRows = [both]

    const res = await GET({} as never, { params })
    const body = (await res.json()) as { runs: { id: string }[] }

    expect(body.runs).toHaveLength(1)
    expect(body.runs[0].id).toBe('r-dupe')
  })

  it('still reports recent runs of any status, so a caller can watch one FINISH', async () => {
    recentRows = [run({ id: 'r-done', status: 'completed' })]

    const res = await GET({} as never, { params })
    const body = (await res.json()) as { runs: { id: string; status: string }[] }

    expect(body.runs).toEqual([expect.objectContaining({ id: 'r-done', status: 'completed' })])
  })

  it('carries conversationId, so the chat-scoped feed can filter without widening its scope', async () => {
    recentRows = [run({ id: 'r-chat', conversation_id: 'conv-a' })]

    const res = await GET({} as never, { params })
    const body = (await res.json()) as { runs: { conversationId: string | null }[] }

    expect(body.runs[0].conversationId).toBe('conv-a')
  })

  /**
   * Fail CLOSED on a partial failure. Returning the surviving arm as if it were the whole answer is
   * the dangerous direction: a caller that cannot see its `generating` run concludes the work
   * stalled and tells the operator so, about a run that is fine.
   */
  it('500s when EITHER arm fails, rather than returning half an answer', async () => {
    recentRows = [run({ id: 'r-fine' })]
    queuedError = { message: 'connection reset' }

    const res = await GET({} as never, { params })

    expect(res.status).toBe(500)
    await expect(res.json()).resolves.toMatchObject({ error: 'Failed to load active runs' })
  })

  it('500s when the WINDOW arm fails too', async () => {
    recentError = { message: 'connection reset' }
    queuedRows = [run({ id: 'r-queued', status: 'rendering' })]

    const res = await GET({} as never, { params })

    expect(res.status).toBe(500)
  })
})
