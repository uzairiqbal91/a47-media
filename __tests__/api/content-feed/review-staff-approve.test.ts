/**
 * U13 — the human review route.
 *  · A STAFFER approving a client's/colleague's NON-regulated content succeeds (200): the fetch AND
 *    update go through the SERVICE client, so the owner-only content_outputs RLS can't 0-row it into
 *    a false 404 (R10).
 *  · A regulated workspace routes the decision to the compliance gate (403), never a review_status
 *    shadow-flip (R14).
 * We mock the auth user + service client + the authorizer; this proves the wiring.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>(
    '@/lib/workspace/resolve-workspace-actor',
  )
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { POST } from '@/app/api/content-feed/[id]/review/route'

const WS = '11111111-1111-1111-1111-111111111111'
const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const CLIENT = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' // the run publisher (owner), NOT the staff viewer
const CO = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
const getUser = vi.fn()

function req(body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/content-feed/${CO}/review`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}
const PARAMS = { params: Promise.resolve({ id: CO }) }

/** Service client: content_outputs select→single, compliance_workspace_config→maybeSingle (regulated
 *  or not), content_outputs update→single. Captures whether update ran. */
function makeService(cfg: { regulated: boolean; onUpdate?: () => void }) {
  let table = ''
  let op: 'select' | 'update' = 'select'
  const b: Record<string, unknown> = {}
  b.from = (t: string) => { table = t; op = 'select'; return b }
  b.select = () => b
  b.eq = () => b
  b.update = () => { op = 'update'; cfg.onUpdate?.(); return b }
  b.maybeSingle = () => Promise.resolve({ data: cfg.regulated ? { jurisdiction: 'AE' } : null, error: null })
  b.single = () => {
    if (table === 'content_outputs' && op === 'select') {
      return Promise.resolve({
        data: { id: CO, review_status: 'pending_review', client_workspace_id: WS, runs: { publisher_id: CLIENT } },
        error: null,
      })
    }
    if (table === 'content_outputs' && op === 'update') {
      return Promise.resolve({
        data: { id: CO, review_status: 'approved', reviewed_by: STAFF, reviewed_at: 't', rejection_reason: null },
        error: null,
      })
    }
    return Promise.resolve({ data: null, error: null })
  }
  return b
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true, workspace: { id: WS, created_by: CLIENT }, client: {} as never, workspaceId: WS, actorUserId: STAFF, via: 'staff',
  } as never)
})

describe('content-feed review route (U13)', () => {
  it('lets a staffer approve a client-generated NON-regulated output (service client → 200)', async () => {
    const onUpdate = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(makeService({ regulated: false, onUpdate }) as never)
    const res = await POST(req({ action: 'approve' }), PARAMS)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.contentOutput.review_status).toBe('approved')
    expect(onUpdate).toHaveBeenCalledTimes(1) // the update actually ran (not RLS-0-rowed into a 404)
  })

  it('routes a REGULATED workspace to the compliance gate (403), never a review_status flip', async () => {
    const onUpdate = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(makeService({ regulated: true, onUpdate }) as never)
    const res = await POST(req({ action: 'approve' }), PARAMS)
    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/regulated/i)
    expect(onUpdate).not.toHaveBeenCalled() // no shadow approval
  })

  it('blocks a regulated REJECT via this path too', async () => {
    const onUpdate = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(makeService({ regulated: true, onUpdate }) as never)
    const res = await POST(req({ action: 'reject', rejection_reason: 'off-brand' }), PARAMS)
    expect(res.status).toBe(403)
    expect(onUpdate).not.toHaveBeenCalled()
  })
})
