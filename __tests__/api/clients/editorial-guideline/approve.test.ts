/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve` (U5).
 *
 * Helper behaviour (CAS, markdown render, audit row write, idempotent
 * already_approved branch) is covered in
 * `__tests__/lib/clients/editorial-guideline-approve.test.ts`.
 *
 * The route is idempotent: already_approved → 200 (NOT 409), so callers that
 * retry on flaky networks get the same response shape twice.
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
import { POST } from '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve/route'

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_A = '11111111-1111-1111-1111-111111111111'
const WORKSPACE_B = '22222222-2222-2222-2222-222222222222'
const GUIDELINE_ID = '33333333-3333-3333-3333-333333333333'
const VERSION_ID = '44444444-4444-4444-4444-444444444444'

const getUser = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockImplementation(
    async () => ({ auth: { getUser } }) as never,
  )
})

function buildRequest(body: unknown): NextRequest {
  return new NextRequest(
    `http://localhost/api/clients/${WORKSPACE_A}/editorial-guideline/${GUIDELINE_ID}/approve`,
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

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve', () => {
  // B7 / test-001: cross-workspace probe — must reject before the version
  // lookup, so a caller can't probe "does version_id X exist anywhere on the
  // platform?" by binding it to a workspace they own.
  it('returns 403 when guideline does not belong to workspace (cross-workspace probe)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })

    const parentMaybeSingle = vi.fn().mockResolvedValue({
      data: { client_workspace_id: WORKSPACE_B },
      error: null,
    })
    const parentEq = vi.fn().mockReturnValue({ maybeSingle: parentMaybeSingle })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })
    const from = vi.fn().mockImplementation((table: string) => {
      if (table === 'editorial_guidelines') return { select: parentSelect }
      throw new Error(`unexpected from(${table}) — route should have stopped before this`)
    })

    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: true,
      workspace: { id: WORKSPACE_A } as never,
      client: { from } as never,
      workspaceId: WORKSPACE_A,
    })

    const res = await POST(
      buildRequest({
        expected_version: 1,
        version_id: VERSION_ID,
      }),
      PARAMS,
    )

    expect(res.status).toBe(403)
    expect(parentEq).toHaveBeenCalledWith('id', GUIDELINE_ID)
  })

  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo(
    '403 (same envelope) when target version_id belongs to a different guideline (B3 / api-005 — no probe leak)',
  )
  it.todo(
    '403 (same envelope) when target version_id does not exist at all (B3 / api-005 — collapsed from 404)',
  )
  it.todo(
    '400 with invalid_body envelope when expected_version is missing or not a number (B3 / api-007)',
  )
  it.todo(
    '400 with invalid_body envelope when version_id is missing or not a uuid (B3 / api-007)',
  )
  it.todo('400 with { error: not_current } when target version is not the current draft')
  it.todo('409 with { error: stale, current_version, current_version_id } on CAS miss (C-011)')
  it.todo(
    '200 with { status: ok, ... } and rendered_markdown populated on success (HTTP status is the primary discriminator; body status token is informational — B3 / api-008)',
  )
  it.todo('200 with { status: already_approved, ... } on idempotent re-call')
  it.todo('AE5 soft gate: approval succeeds with unresolved NEEDS_INTERVIEW markers')
  it.todo('AE8/R23: approval succeeds with NEEDS_TECH markers on §13 fields')
  it.todo('writes a client_workspace_audit_log row with field=editorial_guideline_approved on success')
})
