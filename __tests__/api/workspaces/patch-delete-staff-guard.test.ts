/**
 * Tests for `PATCH /api/workspaces/[id]` and `DELETE /api/workspaces/[id]`
 * staff guard (B5 / sec-09).
 *
 * GET already enforced `is_staff`. PATCH and DELETE previously relied only on
 * `.eq('created_by', user.id)` — currently safe because
 * `client_workspaces.created_by` is always a staff user (post-cutover), but
 * the divergence becomes exploitable when co-owner / shared-workspace
 * semantics land. The fix routes PATCH and DELETE through
 * `createStaffWorkspaceSession` so the gate matches GET.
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
import { PATCH, DELETE } from '@/app/api/workspaces/[id]/route'

const getUser = vi.fn()
const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'

function buildPatchRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/workspaces/' + WORKSPACE_ID, {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

function buildDeleteRequest(): NextRequest {
  return new NextRequest('http://localhost/api/workspaces/' + WORKSPACE_ID, {
    method: 'DELETE',
  })
}

const PARAMS = { params: Promise.resolve({ id: WORKSPACE_ID }) }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockImplementation(
    async () =>
      ({
        auth: { getUser },
      }) as never,
  )
})

describe('PATCH /api/workspaces/[id] — staff guard (B5 / sec-09)', () => {
  it('returns 401 when there is no authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await PATCH(buildPatchRequest({ name: 'New name' }), PARAMS)
    expect(res.status).toBe(401)
    expect(createStaffWorkspaceSession).not.toHaveBeenCalled()
  })

  it('returns 403 when authenticated user is not staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: false,
      reason: 'not_staff',
    })

    const res = await PATCH(buildPatchRequest({ name: 'New name' }), PARAMS)
    expect(res.status).toBe(403)
    expect(createStaffWorkspaceSession).toHaveBeenCalledWith(
      WORKSPACE_ID,
      STAFF_USER_ID,
    )
  })

  it('returns 403 when workspace not found / archived (collapsed to the staff-deny shape)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: false,
      reason: 'workspace_not_found',
    })

    const res = await PATCH(buildPatchRequest({ name: 'New name' }), PARAMS)
    expect(res.status).toBe(403)
  })

  it('returns 500 on infra error', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: false,
      reason: 'infra_error',
      error: 'db unreachable',
    })

    const res = await PATCH(buildPatchRequest({ name: 'New name' }), PARAMS)
    expect(res.status).toBe(500)
  })
})

describe('DELETE /api/workspaces/[id] — staff guard (B5 / sec-09)', () => {
  it('returns 401 when there is no authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await DELETE(buildDeleteRequest(), PARAMS)
    expect(res.status).toBe(401)
    expect(createStaffWorkspaceSession).not.toHaveBeenCalled()
  })

  it('returns 403 when authenticated user is not staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: false,
      reason: 'not_staff',
    })

    const res = await DELETE(buildDeleteRequest(), PARAMS)
    expect(res.status).toBe(403)
    expect(createStaffWorkspaceSession).toHaveBeenCalledWith(
      WORKSPACE_ID,
      STAFF_USER_ID,
    )
  })

  it('returns 403 when workspace not found / archived', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: false,
      reason: 'workspace_not_found',
    })

    const res = await DELETE(buildDeleteRequest(), PARAMS)
    expect(res.status).toBe(403)
  })

  it('returns 500 on infra error', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
      ok: false,
      reason: 'infra_error',
      error: 'db unreachable',
    })

    const res = await DELETE(buildDeleteRequest(), PARAMS)
    expect(res.status).toBe(500)
  })
})
