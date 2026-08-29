/**
 * Tests for `PATCH /api/clients/[workspaceId]` (U5).
 *
 * The route owns:
 *   - 401 when no auth
 *   - 403 when `createStaffWorkspaceClient` returns null
 *   - 400 body validation (expected_version, name/slug/am_user_id shapes)
 *   - mapping `patchClientWorkspace` discriminated results to HTTP statuses
 *
 * The business logic (CAS UPDATE, audit write, version compare) lives in
 * `__tests__/lib/clients/client-crud.test.ts`. Here we only verify the route's
 * own guard rails and body validation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// `vi.mock` is hoisted above all imports — keep the factories self-contained
// and pull the resulting mocks out via `vi.mocked(...)` after the imports.
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  // Legacy helper — still exported so other callers keep working. The
  // tests below drive the route via the new discriminated helper.
  createStaffWorkspaceClient: vi.fn(),
  // B4 / rel-005: routes now consume the discriminated session result.
  createStaffWorkspaceSession: vi.fn(),
  // B4 / rel-005: response mapper for failure cases. Re-imported from
  // the real module would require importOriginal; for the tests we just
  // stub it to a NextResponse with the appropriate status.
  staffSessionErrorResponse: vi.fn(),
}))

vi.mock('@/lib/clients/client-crud', () => ({
  patchClientWorkspace: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceClient,
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { patchClientWorkspace } from '@/lib/clients/client-crud'
import { GET, PATCH } from '@/app/api/clients/[workspaceId]/route'
import { NextResponse } from 'next/server'

const getUser = vi.fn()
const createStaffWorkspaceClientMock = vi.mocked(createStaffWorkspaceClient)
const createStaffWorkspaceSessionMock = vi.mocked(createStaffWorkspaceSession)
const staffSessionErrorResponseMock = vi.mocked(staffSessionErrorResponse)
const patchClientWorkspaceMock = vi.mocked(patchClientWorkspace)

// Default behavior for staffSessionErrorResponse: map the discriminated
// failure to a NextResponse with the appropriate status. Mirrors the real
// implementation closely enough for the route tests.
staffSessionErrorResponseMock.mockImplementation(result => {
  if (result.reason === 'infra_error') {
    return NextResponse.json(
      { error: 'staff_check_failed', detail: result.error },
      { status: 500 },
    )
  }
  return NextResponse.json(
    { error: 'Workspace not found or staff access denied' },
    { status: 403 },
  )
})
vi.mocked(createClient).mockImplementation(
  async () => ({ auth: { getUser } }) as never
)

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const USER_ID = '22222222-2222-2222-2222-222222222222'

function buildPatchRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/clients/x', {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

const ROUTE_PARAMS = {
  params: Promise.resolve({ workspaceId: WORKSPACE_ID }),
}

beforeEach(() => {
  vi.clearAllMocks()
})

// ────────────────────────────────────────────────────────────
// GET — auth + staff gate
// ────────────────────────────────────────────────────────────

describe('GET /api/clients/[workspaceId]', () => {
  it('returns 401 when no user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await GET(
      new NextRequest('http://localhost/api/clients/x'),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(401)
  })

  it('returns 403 when staff session is denied (B4 / rel-005)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: USER_ID } } })
    createStaffWorkspaceSessionMock.mockResolvedValue({
      ok: false,
      reason: 'not_staff',
    })
    const res = await GET(
      new NextRequest('http://localhost/api/clients/x'),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(403)
  })

  it('returns 500 when staff session encounters infra error (B4 / rel-005)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: USER_ID } } })
    createStaffWorkspaceSessionMock.mockResolvedValue({
      ok: false,
      reason: 'infra_error',
      error: 'pg connection lost',
    })
    const res = await GET(
      new NextRequest('http://localhost/api/clients/x'),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(500)
  })

  it('returns 200 with workspace when staff session is valid', async () => {
    getUser.mockResolvedValue({ data: { user: { id: USER_ID } } })
    createStaffWorkspaceSessionMock.mockResolvedValue({
      ok: true,
      client: {} as never,
      workspace: { id: WORKSPACE_ID, name: 'Acme', version: 3 } as never,
      workspaceId: WORKSPACE_ID,
    })
    const res = await GET(
      new NextRequest('http://localhost/api/clients/x'),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.workspace.name).toBe('Acme')
  })
})

// ────────────────────────────────────────────────────────────
// PATCH — guard rails + result mapping
// ────────────────────────────────────────────────────────────

describe('PATCH /api/clients/[workspaceId]', () => {
  function stubStaffSession() {
    getUser.mockResolvedValue({ data: { user: { id: USER_ID } } })
    createStaffWorkspaceSessionMock.mockResolvedValue({
      ok: true,
      client: {
        // Minimal stub for the am_user_id validation path; tests that hit it
        // override `from('publishers').select(...).eq(...).maybeSingle()`.
        from: vi.fn(),
      } as never,
      workspace: { id: WORKSPACE_ID, name: 'Acme', version: 3 } as never,
      workspaceId: WORKSPACE_ID,
    })
  }

  it('returns 401 when no user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await PATCH(buildPatchRequest({ expected_version: 1, name: 'x' }), ROUTE_PARAMS)
    expect(res.status).toBe(401)
  })

  it('returns 403 when staff session is denied', async () => {
    getUser.mockResolvedValue({ data: { user: { id: USER_ID } } })
    createStaffWorkspaceSessionMock.mockResolvedValue({
      ok: false,
      reason: 'not_staff',
    })
    const res = await PATCH(buildPatchRequest({ expected_version: 1, name: 'x' }), ROUTE_PARAMS)
    expect(res.status).toBe(403)
  })

  it('returns 400 when expected_version is missing', async () => {
    stubStaffSession()
    const res = await PATCH(buildPatchRequest({ name: 'New' }), ROUTE_PARAMS)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/expected_version/)
  })

  it('returns 400 when no updatable fields are provided', async () => {
    stubStaffSession()
    const res = await PATCH(buildPatchRequest({ expected_version: 3 }), ROUTE_PARAMS)
    expect(res.status).toBe(400)
  })

  it('returns 400 when name is empty', async () => {
    stubStaffSession()
    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, name: '   ' }),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(400)
  })

  it('returns 400 when slug fails format validation', async () => {
    stubStaffSession()
    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, slug: 'NOT A SLUG' }),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(400)
  })

  it('returns 400 when next_refresh_due is not an ISO date', async () => {
    stubStaffSession()
    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, next_refresh_due: 'tomorrow' }),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(400)
  })

  it('maps result.status="stale" to 409 with current_version payload', async () => {
    stubStaffSession()
    patchClientWorkspaceMock.mockResolvedValue({
      status: 'stale',
      currentVersion: 5,
    })
    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, name: 'New' }),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.current_version).toBe(5)
  })

  it('maps result.status="not_found" to 404', async () => {
    stubStaffSession()
    patchClientWorkspaceMock.mockResolvedValue({ status: 'not_found' })
    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, name: 'New' }),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(404)
  })

  it('maps result.status="slug_conflict" to 409', async () => {
    stubStaffSession()
    patchClientWorkspaceMock.mockResolvedValue({ status: 'slug_conflict' })
    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, slug: 'taken' }),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toMatch(/Slug/)
  })

  it('maps result.status="ok" to 200 with the workspace', async () => {
    stubStaffSession()
    patchClientWorkspaceMock.mockResolvedValue({
      status: 'ok',
      workspace: { id: WORKSPACE_ID, name: 'New', version: 4 },
    })
    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, name: 'New' }),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.workspace.version).toBe(4)
  })

  it('returns 400 when am_user_id references a non-staff publisher', async () => {
    getUser.mockResolvedValue({ data: { user: { id: USER_ID } } })
    // Stub the publishers.is_staff lookup → returns a non-staff publisher
    const maybeSingle = vi
      .fn()
      .mockResolvedValue({ data: { id: 'someone', is_staff: false }, error: null })
    const eq = vi.fn().mockReturnValue({ maybeSingle })
    const select = vi.fn().mockReturnValue({ eq })
    createStaffWorkspaceSessionMock.mockResolvedValue({
      ok: true,
      client: { from: vi.fn().mockReturnValue({ select }) } as never,
      workspace: { id: WORKSPACE_ID, name: 'Acme', version: 3 } as never,
      workspaceId: WORKSPACE_ID,
    })

    const res = await PATCH(
      buildPatchRequest({
        expected_version: 3,
        am_user_id: 'somebody',
      }),
      ROUTE_PARAMS
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/staff/)
  })

  // ─── ENG-436 U2 — the test-client switch ───

  it('accepts is_test: true and passes it through to the patch', async () => {
    stubStaffSession()
    patchClientWorkspaceMock.mockResolvedValue({
      status: 'ok',
      workspace: { id: WORKSPACE_ID, is_test: true, version: 4 },
    })

    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, is_test: true }),
      ROUTE_PARAMS
    )

    expect(res.status).toBe(200)
    expect(patchClientWorkspaceMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ updates: { is_test: true } })
    )
    const body = await res.json()
    expect(body.workspace.is_test).toBe(true)
  })

  it('accepts is_test: false so the flag can be cleared (R16)', async () => {
    // The unflag path is the one that matters most: the migration pre-flagged workspaces by name,
    // and this is how staff correct it. `false` must not be read as "field absent".
    stubStaffSession()
    patchClientWorkspaceMock.mockResolvedValue({
      status: 'ok',
      workspace: { id: WORKSPACE_ID, is_test: false, version: 4 },
    })

    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, is_test: false }),
      ROUTE_PARAMS
    )

    expect(res.status).toBe(200)
    expect(patchClientWorkspaceMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ updates: { is_test: false } })
    )
  })

  it('returns 400 and writes nothing when is_test is not a boolean', async () => {
    stubStaffSession()

    const res = await PATCH(
      buildPatchRequest({ expected_version: 3, is_test: 'yes' }),
      ROUTE_PARAMS
    )

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/is_test/)
    // The guard must reject BEFORE the write, not coerce a truthy string.
    expect(patchClientWorkspaceMock).not.toHaveBeenCalled()
  })

  it('sends is_test alone, with no name field, when only the switch changed', async () => {
    // The edit dialog's save is enabled when EITHER the name or the switch changed. A patch that
    // carries an unchanged `name` would make every switch flip look like a rename in the audit log.
    stubStaffSession()
    patchClientWorkspaceMock.mockResolvedValue({
      status: 'ok',
      workspace: { id: WORKSPACE_ID, is_test: true, version: 4 },
    })

    await PATCH(buildPatchRequest({ expected_version: 3, is_test: true }), ROUTE_PARAMS)

    const updates = patchClientWorkspaceMock.mock.calls[0][1].updates
    expect(updates).not.toHaveProperty('name')
  })

  it.todo('accepts am_user_id = null to unassign')
  it.todo('concurrent PATCHes: one wins, the other gets 409')
})
