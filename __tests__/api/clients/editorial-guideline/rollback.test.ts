/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/rollback` (U5).
 *
 * Helper behaviour (copy-forward semantics — new version_number = MAX + 1,
 * is_approved=false even when source was approved, source row untouched)
 * is covered in `__tests__/lib/clients/editorial-guideline-rollback.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return {
    ...actual,
    createStaffWorkspaceSession: vi.fn(),
  }
})

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { POST } from '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/rollback/route'

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_A = '11111111-1111-1111-1111-111111111111'
const WORKSPACE_B = '22222222-2222-2222-2222-222222222222'
const GUIDELINE_ID = '33333333-3333-3333-3333-333333333333'
const SOURCE_VERSION_ID = '44444444-4444-4444-4444-444444444444'

const getUser = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockImplementation(
    async () => ({ auth: { getUser } }) as never,
  )
})

function buildRequest(body: unknown): NextRequest {
  return new NextRequest(
    `http://localhost/api/clients/${WORKSPACE_A}/editorial-guideline/${GUIDELINE_ID}/rollback`,
    {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    },
  )
}

const PARAMS = {
  params: Promise.resolve({
    workspaceId: WORKSPACE_A,
    guidelineId: GUIDELINE_ID,
  }),
}

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/rollback', () => {
  // B7 / test-001: cross-workspace probe — rejected before the source
  // version lookup, before the atomic RPC fires.
  it('returns 403 when guideline does not belong to workspace (cross-workspace probe)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })

    const parentMaybeSingle = vi.fn().mockResolvedValue({
      data: { client_workspace_id: WORKSPACE_B },
      error: null,
    })
    const parentEq = vi.fn().mockReturnValue({ maybeSingle: parentMaybeSingle })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })
    const rpc = vi.fn()
    const from = vi.fn().mockImplementation((table: string) => {
      if (table === 'editorial_guidelines') return { select: parentSelect }
      throw new Error(`unexpected from(${table}) — route should have stopped before this`)
    })

    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: true,
      workspace: { id: WORKSPACE_A } as never,
      client: { from, rpc } as never,
      workspaceId: WORKSPACE_A,
    })

    const res = await POST(
      buildRequest({ source_version_id: SOURCE_VERSION_ID }),
      PARAMS,
    )

    expect(res.status).toBe(403)
    expect(parentEq).toHaveBeenCalledWith('id', GUIDELINE_ID)
    // The atomic-rollback RPC must NOT fire — the gate runs first.
    expect(rpc).not.toHaveBeenCalled()
  })

  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('403 when source_version_id belongs to a different workspace (cross-workspace probe)')
  it.todo(
    '400 with invalid_body envelope when source_version_id is missing or not a uuid (B3 / api-007)',
  )
  it.todo(
    '403 (same envelope) when source_version_id does not exist at all (B3 / api-005 — collapsed from 404 to prevent probe distinguishing "exists elsewhere" vs "doesn\'t exist")',
  )
  it.todo('201 with the new version row on success (version_number = MAX + 1, is_approved=false)')
  it.todo('R27: rolling back from an Approved source produces a new draft (is_approved=false)')
  it.todo('writes a client_workspace_audit_log row with field=editorial_guideline_rolled_back on success')
})
