/**
 * ENG-1271 (V7) — a style-matched video in the generic review route. Its PLAN is decided only on its
 * own card (styled-plan holds the charge and starts the make step); the finished video is approved
 * only with the person's "I've checked this" tick, and never by an external review-only user.
 * Drives the REAL route over an in-memory table.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: vi.fn() }
})
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>('@/lib/workspace/resolve-workspace-actor')
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanReview: vi.fn(async () => null), forbidIfExternal: vi.fn(async () => null) }))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))
vi.mock('@/lib/learning/record-rejection', () => ({ recordRejectionLearning: vi.fn(async () => undefined) }))
const started = vi.fn()
vi.mock('@/lib/editorial/morning-slideshow', () => ({ startAcceptedSlideshowAfterResponse: (...a: unknown[]) => started(...a) }))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { POST } from '@/app/api/content-feed/[id]/review/route'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

const WS = '11111111-1111-1111-1111-111111111111'
const PERSON = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const PIECE = 'sv000000-0000-0000-0000-000000000001'

type Row = Record<string, unknown>
let rows: Record<string, Row>
let updates: Array<{ id: unknown; patch: Row }>

/** A tiny content_outputs table: select/update by id, with `.eq` and `.in` filters honoured on writes. */
function service() {
  const query = () => {
    const filters: Array<(row: Row) => boolean> = []
    let patch: Row | null = null
    const run = () => {
      const match = Object.values(rows).filter((row) => filters.every((f) => f(row)))
      if (patch) for (const row of match) { Object.assign(row, patch); updates.push({ id: row.id, patch }) }
      return match
    }
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Row) => { patch = p; return q },
      // A jsonb column is compared as its JSON text, as PostgREST does.
      // A json path ("content->>plan_status") reads the key as text, as PostgREST does.
      eq: (col: string, val: unknown) => {
        const [base, key] = col.split('->>')
        filters.push((row) => (key !== undefined ? String((row[base] as Row | null)?.[key] ?? '') === val : row[col] === val || (typeof val === 'string' && JSON.stringify(row[col]) === val)))
        return q
      },
      in: (col: string, vals: unknown[]) => { filters.push((row) => vals.includes(row[col])); return q },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => { const [row] = run(); return row ? { data: { ...row, runs: { publisher_id: PERSON } }, error: null } : { data: null, error: { message: 'none' } } },
    }
    return q
  }
  return { from: () => query(), rpc: async () => ({ data: null, error: null }) }
}

const req = (id: string, body: Row) => new NextRequest(`http://localhost/api/content-feed/${id}/review`, {
  method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
})
const params = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  updates = []
  rows = { [PIECE]: piece('made') }
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: PERSON } } }) } } as never)
  vi.mocked(createServiceClient).mockResolvedValue(service() as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, workspaceId: WS } as never)
})

function piece(planStatus: string): Row {
  return { id: PIECE, review_status: planStatus === 'made' ? 'pending_review' : 'draft', client_workspace_id: WS, content: { kind: 'styled_video', format: 'reel', plan_status: planStatus, pages: [] }, carousel_copy: null, generated_image_urls: null, hero_image: null }
}

describe('a style-matched video in the review route', () => {
  it('never decides a plan that is waiting, being swapped or being made', async () => {
    for (const status of ['awaiting_approval', 'swapping', 'approved']) {
      rows = { [PIECE]: piece(status) }
      for (const action of ['approve', 'reject']) {
        const res = await POST(req(PIECE, { action, checked: true, rejection_reason: 'no' }), params(PIECE))
        expect(res.status).toBe(409)
      }
    }
    expect(updates).toHaveLength(0)
  })

  it('approves a finished video only with the tick', async () => {
    expect((await POST(req(PIECE, { action: 'approve' }), params(PIECE))).status).toBe(422)
    expect(updates).toHaveLength(0)
    const res = await POST(req(PIECE, { action: 'approve', checked: true }), params(PIECE))
    expect(res.status).toBe(200)
    expect(rows[PIECE].review_status).toBe('approved')
  })

  it('refuses an external review-only user', async () => {
    vi.mocked(forbidIfExternal).mockResolvedValueOnce(new Response('{}', { status: 403 }) as never)
    expect((await POST(req(PIECE, { action: 'approve', checked: true }), params(PIECE))).status).toBe(403)
    expect(updates).toHaveLength(0)
  })

  it('never approves a video a change started on since it was read', async () => {
    let reads = 0
    const svc = service() as unknown as { from: (t: string) => Record<string, unknown> }
    const from = svc.from
    svc.from = (t: string) => {
      const q = from(t)
      const single = q.single as () => Promise<unknown>
      // The change lands between the route's read and its write.
      q.single = async () => { const r = await single(); if (reads++ === 0) (rows[PIECE].content as Row).plan_status = 'remaking'; return r }
      return q
    }
    vi.mocked(createServiceClient).mockResolvedValue(svc as never)
    expect((await POST(req(PIECE, { action: 'approve', checked: true }), params(PIECE))).status).toBe(409)
    expect(rows[PIECE].review_status).toBe('pending_review')
  })

  it('a failed plan can be cleared away', async () => {
    rows = { [PIECE]: piece('failed') }
    expect((await POST(req(PIECE, { action: 'reject', rejection_reason: 'failed' }), params(PIECE))).status).toBe(200)
    expect((await POST(req(PIECE, { action: 'approve', checked: true }), params(PIECE))).status).toBe(409)
  })
})
